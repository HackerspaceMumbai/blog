import {
  ARCHIVE_FETCH_TIMEOUT_MS,
  getArchiveRawFileUrl,
  getGitHubContentsApiUrl,
  isIngestibleArchiveUrl,
  isIngestibleRawArchiveUrl,
  parseSpeakerFrontmatter,
} from './pastEventArchive.ts';
import type { ArchivedSpeakerFile } from './recordingRoutes.ts';

/**
 * GitHub's Contents API returns at most 1,000 entries for a directory and does
 * not paginate it. A listing that reaches this size cannot be proven complete.
 */
export const CONTENTS_API_DIRECTORY_LIMIT = 1000;

export type ArchiveRetrievalFailure =
  | 'rate-limited'
  | 'http'
  | 'network'
  | 'schema'
  | 'parse'
  | 'incomplete';

/** A strict archive retrieval failure. Messages never include request headers. */
export class ArchiveRetrievalError extends Error {
  readonly kind: ArchiveRetrievalFailure;
  readonly url: string;

  constructor(kind: ArchiveRetrievalFailure, url: string, detail: string) {
    super(`[recordings] Archive retrieval failed (${kind}) for ${url}: ${detail}`);
    this.name = 'ArchiveRetrievalError';
    this.kind = kind;
    this.url = url;
  }
}

const API_HEADERS = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'hackmum-blog-build',
} as const;

const API_PAGE_URL = /^https:\/\/api\.github\.com\/repos\/HackerspaceMumbai\/events\/contents\//;

async function request<T>(
  url: string,
  accept: Record<string, string>,
  fetchImpl: typeof fetch,
  readBody: (response: Response) => Promise<T>,
  timeoutMs: number
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const pendingRequest = (async () => {
    let response: Response;
    try {
      response = await fetchImpl(url, { headers: accept, signal: controller.signal });
    } catch (error) {
      throw new ArchiveRetrievalError(
        'network',
        url,
        error instanceof Error ? error.message : 'request failed'
      );
    }
    if (!response.ok) {
      const remaining = response.headers.get('x-ratelimit-remaining');
      const retryAfter = response.headers.get('retry-after');
      if (response.status === 429 || (response.status === 403 && (remaining === '0' || retryAfter))) {
        const reset = Number(response.headers.get('x-ratelimit-reset'));
        const resetText = Number.isFinite(reset) && reset > 0
          ? ` until ${new Date(reset * 1000).toISOString()}`
          : retryAfter ? ` for ${retryAfter}s` : '';
        throw new ArchiveRetrievalError('rate-limited', url, `HTTP ${response.status}, rate limited${resetText}`);
      }
      throw new ArchiveRetrievalError('http', url, `HTTP ${response.status}`);
    }
    try {
      return await readBody(response);
    } catch (error) {
      throw new ArchiveRetrievalError(
        'incomplete',
        url,
        error instanceof Error ? error.message : 'response body could not be read'
      );
    }
  })();
  const timeout = new Promise<T>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ArchiveRetrievalError('incomplete', url, `response exceeded ${timeoutMs}ms timeout`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([pendingRequest, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function nextPageUrl(link: string | null): { url: string | null; malformed: boolean } {
  if (!link) return { url: null, malformed: false };
  const parts = link.split(',');
  for (const part of parts) {
    if (!/(?:^|;)\s*rel\s*=\s*"?next"?\s*(?:;|$)/i.test(part)) continue;
    const match = part.match(/<([^<>]+)>\s*;\s*rel\s*=\s*"next"/i);
    return match ? { url: match[1], malformed: false } : { url: null, malformed: true };
  }
  return { url: null, malformed: false };
}

interface ContentsEntry {
  name: string;
  type: string;
}

/**
 * List a Contents API directory, following any `Link: rel="next"` pages and
 * rejecting malformed, truncated, or unverifiably saturated listings.
 */
export async function listArchiveDirectoryStrict(
  treeUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = ARCHIVE_FETCH_TIMEOUT_MS
): Promise<ContentsEntry[]> {
  const firstUrl = getGitHubContentsApiUrl(treeUrl);
  if (!firstUrl) {
    throw new ArchiveRetrievalError('schema', treeUrl, 'not an ingestible HackerspaceMumbai/events tree URL');
  }

  const entries: ContentsEntry[] = [];
  const visited = new Set<string>();
  let url: string | null = firstUrl;
  let paged = false;

  while (url) {
    if (visited.has(url) || !API_PAGE_URL.test(url)) {
      throw new ArchiveRetrievalError('incomplete', url, 'unexpected pagination link');
    }
    visited.add(url);

    const { body, link } = await request(url, API_HEADERS, fetchImpl, async (response) => ({
      body: await response.json() as unknown,
      link: response.headers.get('link'),
    }), timeoutMs);
    if (!Array.isArray(body)) {
      throw new ArchiveRetrievalError('schema', url, 'listing is not a directory array');
    }
    if (body.length > 0 && typeof body[0] === 'object' && body[0] && 'truncated' in body[0]) {
      throw new ArchiveRetrievalError('incomplete', url, 'listing reports truncation');
    }
    for (const item of body) {
      if (
        typeof item !== 'object' || item === null ||
        typeof (item as ContentsEntry).name !== 'string' ||
        typeof (item as ContentsEntry).type !== 'string'
      ) {
        throw new ArchiveRetrievalError('schema', url, 'listing entry is missing name/type');
      }
      entries.push({ name: (item as ContentsEntry).name, type: (item as ContentsEntry).type });
    }

    const next = nextPageUrl(link);
    if (next.malformed) {
      throw new ArchiveRetrievalError('incomplete', url, 'listing advertises a malformed next-page link');
    }
    url = next.url;
    paged ||= Boolean(url);
  }

  if (!paged && entries.length >= CONTENTS_API_DIRECTORY_LIMIT) {
    throw new ArchiveRetrievalError(
      'incomplete',
      firstUrl,
      `listing reached the Contents API limit of ${CONTENTS_API_DIRECTORY_LIMIT} entries and cannot be verified as complete`
    );
  }
  return entries;
}

/**
 * Strictly load every `speakers/<dir>/speaker.md` under an archive speakers
 * folder. Any retrieval or parse failure throws; nothing is silently dropped.
 */
export async function loadArchiveSpeakersStrict(
  speakersUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = ARCHIVE_FETCH_TIMEOUT_MS
): Promise<ArchivedSpeakerFile[]> {
  if (!isIngestibleArchiveUrl(speakersUrl)) {
    throw new ArchiveRetrievalError('schema', speakersUrl, 'not an ingestible HackerspaceMumbai/events tree URL');
  }

  const dirs = (await listArchiveDirectoryStrict(speakersUrl, fetchImpl, timeoutMs))
    .filter((entry) => entry.type === 'dir')
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  return Promise.all(dirs.map(async (dir) => {
    const rawUrl = getArchiveRawFileUrl(speakersUrl, `${dir}/speaker.md`);
    if (!rawUrl || !isIngestibleRawArchiveUrl(rawUrl)) {
      throw new ArchiveRetrievalError('schema', `${speakersUrl}/${dir}`, 'speaker file URL is not ingestible');
    }
    const markdown = await request(
      rawUrl,
      { Accept: 'text/plain', 'User-Agent': 'hackmum-blog-build' },
      fetchImpl,
      (response) => response.text(),
      timeoutMs
    );
    try {
      const fields = parseSpeakerFrontmatter(markdown);
      fields.github ||= dir;
      return { dir, folderUrl: `${speakersUrl.replace(/\/$/, '')}/${encodeURIComponent(dir)}`, fields };
    } catch (error) {
      throw new ArchiveRetrievalError('parse', rawUrl, error instanceof Error ? error.message : 'invalid speaker frontmatter');
    }
  }));
}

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

async function request(url: string, accept: Record<string, string>, fetchImpl: typeof fetch): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ARCHIVE_FETCH_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetchImpl(url, { headers: accept, signal: controller.signal });
  } catch (error) {
    throw new ArchiveRetrievalError(
      'network',
      url,
      error instanceof Error ? error.message : 'request failed'
    );
  } finally {
    clearTimeout(timer);
  }

  if (response.ok) {
    return response;
  }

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

function nextPageUrl(link: string | null): string | null {
  const match = link?.split(',').map((part) => part.match(/<([^>]+)>\s*;\s*rel="next"/)).find(Boolean);
  return match ? match[1] : null;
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
  fetchImpl: typeof fetch = fetch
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

    const response = await request(url, API_HEADERS, fetchImpl);
    let body: unknown;
    try {
      body = await response.json();
    } catch (error) {
      throw new ArchiveRetrievalError(
        'incomplete',
        url,
        `listing body is not complete JSON (${error instanceof Error ? error.message : 'parse error'})`
      );
    }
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

    url = nextPageUrl(response.headers.get('link'));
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
  fetchImpl: typeof fetch = fetch
): Promise<ArchivedSpeakerFile[]> {
  if (!isIngestibleArchiveUrl(speakersUrl)) {
    throw new ArchiveRetrievalError('schema', speakersUrl, 'not an ingestible HackerspaceMumbai/events tree URL');
  }

  const dirs = (await listArchiveDirectoryStrict(speakersUrl, fetchImpl))
    .filter((entry) => entry.type === 'dir')
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  return Promise.all(dirs.map(async (dir) => {
    const rawUrl = getArchiveRawFileUrl(speakersUrl, `${dir}/speaker.md`);
    if (!rawUrl || !isIngestibleRawArchiveUrl(rawUrl)) {
      throw new ArchiveRetrievalError('schema', `${speakersUrl}/${dir}`, 'speaker file URL is not ingestible');
    }
    const response = await request(rawUrl, { Accept: 'text/plain', 'User-Agent': 'hackmum-blog-build' }, fetchImpl);
    let markdown: string;
    try {
      markdown = await response.text();
    } catch (error) {
      throw new ArchiveRetrievalError('incomplete', rawUrl, error instanceof Error ? error.message : 'body read failed');
    }
    try {
      const fields = parseSpeakerFrontmatter(markdown);
      fields.github ||= dir;
      return { dir, folderUrl: `${speakersUrl.replace(/\/$/, '')}/${dir}`, fields };
    } catch (error) {
      throw new ArchiveRetrievalError('parse', rawUrl, error instanceof Error ? error.message : 'invalid speaker frontmatter');
    }
  }));
}

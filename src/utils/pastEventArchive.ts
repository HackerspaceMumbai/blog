import { parse } from 'yaml';
import { isValidResourceUrl, resolveResourceUrl } from './resourceUrl.ts';

export interface PastEventArchiveLinks {
  archiveUrl?: string;
  mediaUrl?: string;
  photosUrl?: string;
  videosUrl?: string;
  recapUrl?: string;
  speakersUrl?: string;
  resourcesUrl?: string;
  communityUrl?: string;
}

export interface ArchiveLink {
  label: string;
  href: string;
}

export interface GalleryImage {
  src: string;
  alt: string;
}

interface GitHubContentItem {
  name: string;
  type: string;
  download_url?: string | null;
}

const ARCHIVE_LINK_LABELS: Array<[keyof PastEventArchiveLinks, string]> = [
  ['archiveUrl', 'Canonical Archive'],
  ['mediaUrl', 'Media Archive'],
  ['photosUrl', 'Photos'],
  ['videosUrl', 'Videos'],
  ['recapUrl', 'Recap'],
  ['speakersUrl', 'Speakers'],
  ['resourcesUrl', 'Resources'],
  ['communityUrl', 'Community Contributions'],
];

const SUPPORTED_PHOTO_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.avif']);

export function isSafeArchiveUrl(url: string | undefined): url is string {
  return typeof url === 'string' && /^https:\/\/github\.com\/HackerspaceMumbai\/events(\/|$)/.test(url);
}

export function isSafeRawArchiveUrl(url: string | undefined | null): url is string {
  return typeof url === 'string' && /^https:\/\/raw\.githubusercontent\.com\/HackerspaceMumbai\/events\//.test(url);
}

/** Community paths may be linked for browsing but must never be fetched into public pages. */
export function isCommunityArchivePath(url: string | undefined | null): boolean {
  if (!url) {
    return false;
  }

  try {
    const { pathname } = new URL(url);
    return /\/community(?:\/|$)/i.test(pathname);
  } catch {
    return /\/community(?:\/|$)/i.test(url);
  }
}

/** Official event content eligible for build-time ingest (excludes community/**). */
export function isIngestibleArchiveUrl(url: string | undefined): url is string {
  return isSafeArchiveUrl(url) && !isCommunityArchivePath(url);
}

export function isIngestibleRawArchiveUrl(url: string | undefined | null): url is string {
  return isSafeRawArchiveUrl(url) && !isCommunityArchivePath(url);
}

export function getArchiveLinks(archiveLinks?: PastEventArchiveLinks): ArchiveLink[] {
  if (!archiveLinks) {
    return [];
  }

  return ARCHIVE_LINK_LABELS
    .map(([key, label]) => {
      const href = archiveLinks[key];
      return isSafeArchiveUrl(href) ? { label, href } : null;
    })
    .filter((link): link is ArchiveLink => Boolean(link));
}

export function getExternalMediaLinks(archiveLinks?: PastEventArchiveLinks): ArchiveLink[] {
  const mediaLinkKeys: Array<[keyof PastEventArchiveLinks, string]> = [
    ['photosUrl', 'Browse Photos'],
    ['videosUrl', 'Browse Videos'],
    ['mediaUrl', 'Open Media Archive'],
    ['archiveUrl', 'Open Event Archive'],
  ];

  if (!archiveLinks) {
    return [];
  }

  return mediaLinkKeys
    .map(([key, label]) => {
      const href = archiveLinks[key];
      return isSafeArchiveUrl(href) ? { label, href } : null;
    })
    .filter((link): link is ArchiveLink => Boolean(link));
}

export function getGitHubContentsApiUrl(treeUrl: string | undefined): string | null {
  if (!isIngestibleArchiveUrl(treeUrl)) {
    return null;
  }

  const match = treeUrl.match(/^https:\/\/github\.com\/HackerspaceMumbai\/events\/tree\/([^/]+)\/(.+)$/);
  if (!match) {
    return null;
  }

  const [, ref, path] = match;
  const encodedPath = path
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');

  return `https://api.github.com/repos/HackerspaceMumbai/events/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`;
}

export function isSupportedPhotoFile(fileName: string): boolean {
  const extension = fileName.includes('.')
    ? fileName.slice(fileName.lastIndexOf('.')).toLowerCase()
    : '';

  return SUPPORTED_PHOTO_EXTENSIONS.has(extension);
}

const GITHUB_API_HEADERS = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'hackmum-blog-build',
} as const;

/** Per-request timeout for GitHub archive fetches during static builds. */
export const ARCHIVE_FETCH_TIMEOUT_MS = 10_000;

const metadataCache = new Map<string, Promise<ArchiveEventMetadata | null>>();
const speakerResourcesCache = new Map<string, Promise<ArchiveSpeakerResource[]>>();

export type ArchiveSpeakerResourceType =
  | 'slides'
  | 'video'
  | 'recording'
  | 'documentation'
  | 'blog'
  | 'github'
  | 'other';

export interface ArchiveSpeakerResource {
  speakerName: string;
  speakerGithub?: string;
  coSpeakers?: string[];
  sessionTitle?: string;
  resourceTitle: string;
  resourceUrl: string;
  resourceType: ArchiveSpeakerResourceType;
  description?: string;
}

export interface SessionResourceGroup {
  title: string;
  speakers: string[];
  description?: string;
  resources: ArchiveSpeakerResource[];
}

const RESOURCE_TYPE_SUFFIX =
  /\s+[—–-]\s+(Slides|Repository|Recording|Video|Documentation|Blog Post|GitHub|Resource)$/i;

const RESOURCE_CHIP_LABELS: Record<ArchiveSpeakerResourceType, string> = {
  slides: 'Slides',
  video: 'Video',
  recording: 'Recording',
  documentation: 'Docs',
  blog: 'Blog',
  github: 'Repository',
  other: 'Resource',
};

/** Human-readable label for a session resource action chip. */
export function getResourceChipLabel(resourceType: ArchiveSpeakerResourceType): string {
  return RESOURCE_CHIP_LABELS[resourceType] ?? 'Resource';
}

/**
 * Event-level artifacts (canonical archive roots, etc.) belong in the archive
 * footer — not under Sessions.
 */
export function isEventLevelResource(resource: ArchiveSpeakerResource): boolean {
  if (/^event archive$/i.test(resource.speakerName.trim())) {
    return true;
  }

  if (/canonical archive/i.test(resource.resourceTitle)) {
    return true;
  }

  if (resource.resourceType !== 'github') {
    return false;
  }

  try {
    const { pathname } = new URL(resource.resourceUrl);
    const isEventsRepo =
      /^\/HackerspaceMumbai\/events(?:\/|$)/i.test(pathname);
    const looksLikeSessionArtifact =
      /\/speakers\//i.test(pathname) || /\/sessions\//i.test(pathname);
    return isEventsRepo && !looksLikeSessionArtifact;
  } catch {
    return false;
  }
}

function stripResourceTypeSuffix(title: string): string {
  return title.replace(RESOURCE_TYPE_SUFFIX, '').trim();
}

/** Derive a stable session grouping key from a flat resource row. */
export function getSessionGroupKey(resource: ArchiveSpeakerResource): string {
  const explicit = resource.sessionTitle?.trim();
  if (explicit && !/^session resources$/i.test(explicit)) {
    return explicit;
  }

  const stripped = stripResourceTypeSuffix(resource.resourceTitle);
  if (stripped) {
    return stripped;
  }

  return resource.speakerName.trim() || 'Session';
}

function normalizeSessionKey(title: string): string {
  return title.trim().replace(/\s+/g, ' ').toLowerCase();
}

function normalizeSpeakerHandle(handle: string): string {
  return handle.trim().replace(/^@/, '').toLowerCase();
}

/**
 * Archive sessions without slides/repository/recording are kept as credit-only
 * rows (empty resourceUrl) so their title and speakers still render.
 */
export function isSessionCreditOnly(resource: ArchiveSpeakerResource): boolean {
  return resource.resourceUrl === '';
}

/**
 * Validate and resolve resource URLs for rendering, keeping credit-only rows.
 */
export function resolveSpeakerResourceUrls(
  resources: ArchiveSpeakerResource[],
  eventSlug: string
): ArchiveSpeakerResource[] {
  return resources.flatMap((resource) => {
    if (isSessionCreditOnly(resource)) {
      return [resource];
    }
    if (!isValidResourceUrl(resource.resourceUrl)) {
      return [];
    }
    const resourceUrl = resolveResourceUrl(resource.resourceUrl, eventSlug);
    return resourceUrl ? [{ ...resource, resourceUrl }] : [];
  });
}

export interface GroupResourcesOptions {
  /** Keep event-level rows (e.g. legacy cards without an archive footer). */
  includeEventLevel?: boolean;
}

/**
 * Group flat speaker resources into session cards.
 * Event-level archive rows are excluded unless requested. Credit-only rows add
 * the session and its speakers without adding a resource link. Order follows
 * first appearance.
 */
export function groupResourcesBySession(
  resources: ArchiveSpeakerResource[] = [],
  { includeEventLevel = false }: GroupResourcesOptions = {}
): SessionResourceGroup[] {
  const groups = new Map<string, SessionResourceGroup>();
  const speakerNames = new Map<string, string>();
  for (const resource of resources) {
    if (!resource.speakerGithub) {
      continue;
    }
    const handle = normalizeSpeakerHandle(resource.speakerGithub);
    const name = resource.speakerName?.trim();
    if (!name) {
      continue;
    }
    const current = speakerNames.get(handle);
    // Keep the first real name; a later row may only replace a handle fallback.
    if (!current || (normalizeSpeakerHandle(current) === handle && normalizeSpeakerHandle(name) !== handle)) {
      speakerNames.set(handle, name);
    }
  }

  for (const resource of resources) {
    if (!includeEventLevel && isEventLevelResource(resource)) {
      continue;
    }
    const creditOnly = isSessionCreditOnly(resource);

    const title = getSessionGroupKey(resource);
    const key = normalizeSessionKey(title);
    const speakers = [
      resource.speakerGithub
        ? speakerNames.get(normalizeSpeakerHandle(resource.speakerGithub)) ?? resource.speakerName
        : resource.speakerName,
      ...(resource.coSpeakers ?? []).map((handle) =>
        speakerNames.get(normalizeSpeakerHandle(handle)) ?? normalizeSpeakerHandle(handle)
      ),
    ];
    const existing = groups.get(key);

    if (!existing) {
      groups.set(key, {
        title,
        speakers: [...new Set(speakers)],
        description: resource.description?.trim() &&
          resource.description.trim() !== title
          ? resource.description.trim()
          : undefined,
        resources: creditOnly ? [] : [resource],
      });
      continue;
    }

    for (const speaker of speakers) {
      if (!existing.speakers.includes(speaker)) {
        existing.speakers.push(speaker);
      }
    }
    if (
      !existing.description &&
      resource.description?.trim() &&
      resource.description.trim() !== title
    ) {
      existing.description = resource.description.trim();
    }
    if (!creditOnly && !existing.resources.some((item) =>
      item.resourceType === resource.resourceType && item.resourceUrl === resource.resourceUrl
    )) {
      existing.resources.push(resource);
    }
  }

  return Array.from(groups.values());
}

export interface ArchiveEventMetadata {
  title?: string;
  date?: Date;
  location?: string;
  description?: string;
  status?: string;
}

export interface LocalPastEventFields {
  title: string;
  date: Date;
  location: string;
  description: string;
  speakerResources?: ArchiveSpeakerResource[];
}

export interface EnrichedPastEventFields extends LocalPastEventFields {
  speakerResources: ArchiveSpeakerResource[];
}

/** Build a raw.githubusercontent.com URL for a file under an events tree URL. */
export function getArchiveRawFileUrl(
  archiveTreeUrl: string | undefined,
  relativePath = ''
): string | null {
  if (!isIngestibleArchiveUrl(archiveTreeUrl)) {
    return null;
  }

  const match = archiveTreeUrl.match(
    /^https:\/\/github\.com\/HackerspaceMumbai\/events\/tree\/([^/]+)\/(.+)$/
  );
  if (!match) {
    return null;
  }

  const [, ref, path] = match;
  const fullPath = relativePath ? `${path.replace(/\/$/, '')}/${relativePath}` : path;
  if (isCommunityArchivePath(`https://github.com/HackerspaceMumbai/events/tree/${ref}/${fullPath}`)) {
    return null;
  }

  const encodedPath = fullPath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');

  return `https://raw.githubusercontent.com/HackerspaceMumbai/events/${encodeURIComponent(ref)}/${encodedPath}`;
}

/** True for YAML block/flow scalars this lightweight parser cannot expand. */
export function isUnsupportedYamlScalar(value: string): boolean {
  // Allow trailing whitespace/comments after markers (e.g. `| # folded`).
  return /^(?:[|>][-+]?(?:\s|$)|&\w*(?:\s|$)|\*\w+(?:\s|$))/.test(value.trim());
}

/** Parse simple scalar YAML / frontmatter key-value pairs (no nested structures). */
export function parseSimpleYamlMapping(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  const body = text.replace(/^\uFEFF/, '');
  const frontmatter = body.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const yamlText = frontmatter ? frontmatter[1] : body;

  for (const rawLine of yamlText.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line || line.trimStart().startsWith('#') || line.startsWith(' ') || line.startsWith('-')) {
      continue;
    }

    const kv = line.match(/^([A-Za-z0-9_]+):\s*(.*)$/);
    if (!kv) {
      continue;
    }

    let value = kv[2].trim();
    if (value.startsWith('#')) {
      continue;
    }
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    // Skip block/alias markers so values like `description: |` never override local metadata.
    if (!value || isUnsupportedYamlScalar(value)) {
      continue;
    }

    result[kv[1]] = value;
  }

  return result;
}

export interface ArchiveSpeakerSession {
  sessionTitle?: string;
  coSpeakers?: string[];
  slides?: string;
  repository?: string;
  recording?: string;
}

export interface ArchiveSpeakerFrontmatter extends ArchiveSpeakerSession {
  name?: string;
  github?: string;
  additionalSessions?: ArchiveSpeakerSession[];
}

function isMapping(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseSpeakerSession(fields: Record<string, unknown>): ArchiveSpeakerSession {
  const session: ArchiveSpeakerSession = {};
  for (const key of ['sessionTitle', 'slides', 'repository', 'recording'] as const) {
    if (fields[key] !== undefined && fields[key] !== null) {
      if (typeof fields[key] !== 'string') {
        throw new Error(`Speaker ${key} must be a string`);
      }
      session[key] = fields[key].trim();
    }
  }
  if (fields.coSpeakers !== undefined && fields.coSpeakers !== null) {
    if (!Array.isArray(fields.coSpeakers) || !fields.coSpeakers.every((handle) =>
      typeof handle === 'string' && /^@?[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(handle.trim())
    )) {
      throw new Error('Speaker coSpeakers must be an array of GitHub handles');
    }
    session.coSpeakers = [...new Set(fields.coSpeakers.map(normalizeSpeakerHandle))];
  }
  return session;
}

export function parseSpeakerFrontmatter(markdown: string): ArchiveSpeakerFrontmatter {
  const frontmatter = markdown.replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!frontmatter) {
    throw new Error('Missing speaker frontmatter');
  }
  const fields: unknown = parse(frontmatter[1], { maxAliasCount: 0 });
  if (!isMapping(fields)) {
    throw new Error('Speaker frontmatter must be a mapping');
  }
  const speaker: ArchiveSpeakerFrontmatter = parseSpeakerSession(fields);
  for (const key of ['name', 'github'] as const) {
    if (fields[key] !== undefined && fields[key] !== null) {
      if (typeof fields[key] !== 'string') {
        throw new Error(`Speaker ${key} must be a string`);
      }
      speaker[key] = fields[key].trim();
    }
  }
  if (fields.additionalSessions !== undefined && fields.additionalSessions !== null) {
    if (!Array.isArray(fields.additionalSessions)) {
      throw new Error('Speaker additionalSessions must be an array');
    }
    speaker.additionalSessions = fields.additionalSessions.map((session) => {
      if (!isMapping(session)) {
        throw new Error('Additional session must be a mapping');
      }
      return parseSpeakerSession(session);
    });
  }
  return speaker;
}

/**
 * Parse YYYY-MM-DD as UTC midnight and reject calendar-normalized invalid dates
 * (for example 2026-02-30).
 */
export function parseArchiveDate(value: string | undefined): Date | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return undefined;
  }

  const [yearText, monthText, dayText] = value.split('-');
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const parsed = new Date(Date.UTC(year, month - 1, day));

  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return undefined;
  }

  return parsed;
}

function isHttpUrl(value: string | undefined): value is string {
  return typeof value === 'string' && /^https?:\/\//i.test(value);
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
  timeoutMs = ARCHIVE_FETCH_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetchImpl(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/** Map speaker.md frontmatter resource fields to PastEventCard speakerResources. */
export function speakerResourcesFromFrontmatter(
  fields: ArchiveSpeakerFrontmatter
): ArchiveSpeakerResource[] {
  const speakerName = fields.name?.trim() || fields.github?.trim() || 'Speaker';
  const speakerGithub = fields.github ? normalizeSpeakerHandle(fields.github) : undefined;
  const resources: ArchiveSpeakerResource[] = [];

  const candidates: Array<[
    'slides' | 'repository' | 'recording', ArchiveSpeakerResourceType, string
  ]> = [
    ['slides', 'slides', 'Slides'],
    ['repository', 'github', 'Repository'],
    ['recording', 'recording', 'Recording'],
  ];

  for (const session of [fields, ...(fields.additionalSessions ?? [])]) {
    const explicitTitle = session.sessionTitle?.trim();
    const sessionTitle = explicitTitle || 'Session resources';
    const hasResource = candidates.some(([key]) => isHttpUrl(session[key]));
    if (!hasResource) {
      if (explicitTitle) {
        resources.push({
          speakerName,
          ...(speakerGithub ? { speakerGithub } : {}),
          ...(session.coSpeakers ? { coSpeakers: session.coSpeakers } : {}),
          sessionTitle: explicitTitle,
          resourceTitle: explicitTitle,
          resourceUrl: '',
          resourceType: 'other',
        });
      }
      continue;
    }
    for (const [key, resourceType, label] of candidates) {
      const resourceUrl = session[key];
      if (!isHttpUrl(resourceUrl)) {
        continue;
      }
      resources.push({
        speakerName,
        ...(speakerGithub ? { speakerGithub } : {}),
        ...(session.coSpeakers ? { coSpeakers: session.coSpeakers } : {}),
        sessionTitle,
        resourceTitle: `${sessionTitle} — ${label}`,
        resourceUrl,
        resourceType,
      });
    }
  }

  return resources;
}

export function mergeSpeakerResources(
  fromArchive: ArchiveSpeakerResource[] = [],
  local: ArchiveSpeakerResource[] = []
): ArchiveSpeakerResource[] {
  const seen = new Set<string>();
  const merged: ArchiveSpeakerResource[] = [];
  const linkKey = (resource: ArchiveSpeakerResource) =>
    JSON.stringify([resource.resourceType, resource.resourceUrl]);
  // Presenters (main + co-speakers) credited on each archive link.
  const archivePresenters = new Map<string, Set<string>>();
  for (const resource of fromArchive) {
    if (!resource.resourceUrl) {
      continue;
    }
    const presenters = archivePresenters.get(linkKey(resource)) ?? new Set<string>();
    for (const handle of [resource.speakerGithub, ...(resource.coSpeakers ?? [])]) {
      if (handle) {
        presenters.add(normalizeSpeakerHandle(handle));
      }
    }
    archivePresenters.set(linkKey(resource), presenters);
  }
  const archiveSet = new Set(fromArchive);

  for (const resource of [...fromArchive, ...local]) {
    // A local fallback for a link the archive already lists (possibly under a
    // newer title) is superseded when it has no presenter handle or names a
    // presenter of that archive row. Distinct local talks sharing the link stay.
    const presenters = resource.resourceUrl && !archiveSet.has(resource)
      ? archivePresenters.get(linkKey(resource))
      : undefined;
    if (
      presenters &&
      (!resource.speakerGithub || presenters.has(normalizeSpeakerHandle(resource.speakerGithub)))
    ) {
      continue;
    }
    const key = JSON.stringify([
      normalizeSessionKey(resource.sessionTitle ?? ''),
      resource.speakerGithub ? normalizeSpeakerHandle(resource.speakerGithub) : resource.speakerName,
      resource.resourceType,
      resource.resourceUrl,
      [...(resource.coSpeakers ?? [])].map(normalizeSpeakerHandle).sort(),
    ]);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    merged.push(resource);
  }

  return merged;
}

async function fetchText(
  url: string,
  fetchImpl: typeof fetch
): Promise<string | null> {
  try {
    const response = await fetchWithTimeout(
      url,
      {
        headers: {
          Accept: 'text/plain',
          'User-Agent': 'hackmum-blog-build',
        },
      },
      fetchImpl
    );
    if (!response.ok) {
      console.warn(`Unable to load archive file from ${url}: ${response.status}`);
      return null;
    }
    return await response.text();
  } catch (error) {
    console.warn(`Unable to load archive file from ${url}`, error);
    return null;
  }
}

async function fetchGitHubJson(
  apiUrl: string,
  fetchImpl: typeof fetch
): Promise<unknown | null> {
  try {
    const response = await fetchWithTimeout(
      apiUrl,
      { headers: GITHUB_API_HEADERS },
      fetchImpl
    );
    if (!response.ok) {
      console.warn(`Unable to load GitHub API ${apiUrl}: ${response.status}`);
      return null;
    }
    return await response.json();
  } catch (error) {
    console.warn(`Unable to load GitHub API ${apiUrl}`, error);
    return null;
  }
}

export async function getArchiveEventMetadata(
  archiveUrl: string | undefined,
  fetchImpl: typeof fetch = fetch
): Promise<ArchiveEventMetadata | null> {
  if (!archiveUrl || !isIngestibleArchiveUrl(archiveUrl)) {
    return null;
  }

  const cached = metadataCache.get(archiveUrl);
  if (cached) {
    return cached;
  }

  const pending = (async (): Promise<ArchiveEventMetadata | null> => {
    const rawUrl = getArchiveRawFileUrl(archiveUrl, 'event.yml');
    if (!rawUrl || !isIngestibleRawArchiveUrl(rawUrl)) {
      return null;
    }

    const text = await fetchText(rawUrl, fetchImpl);
    if (!text) {
      metadataCache.delete(archiveUrl);
      return null;
    }

    const fields = parseSimpleYamlMapping(text);
    const metadata: ArchiveEventMetadata = {};

    if (fields.title) {
      metadata.title = fields.title;
    }
    if (fields.description) {
      metadata.description = fields.description;
    }
    if (fields.status) {
      metadata.status = fields.status;
    }

    const parsedDate = parseArchiveDate(fields.date);
    if (parsedDate) {
      metadata.date = parsedDate;
    }

    const venue = fields.venue?.trim();
    const city = fields.city?.trim();
    if (venue && city) {
      metadata.location = `${venue}, ${city}`;
    } else if (venue) {
      metadata.location = venue;
    } else if (city) {
      metadata.location = city;
    }

    return metadata;
  })();

  metadataCache.set(archiveUrl, pending);
  return pending;
}

export async function getArchiveSpeakerResources(
  speakersUrl: string | undefined,
  fetchImpl: typeof fetch = fetch
): Promise<ArchiveSpeakerResource[]> {
  if (!speakersUrl || !isIngestibleArchiveUrl(speakersUrl)) {
    return [];
  }

  const cached = speakerResourcesCache.get(speakersUrl);
  if (cached) {
    return cached;
  }

  const pending = (async (): Promise<ArchiveSpeakerResource[]> => {
    const apiUrl = getGitHubContentsApiUrl(speakersUrl);
    if (!apiUrl) {
      return [];
    }

    const items = await fetchGitHubJson(apiUrl, fetchImpl);
    if (!Array.isArray(items)) {
      speakerResourcesCache.delete(speakersUrl);
      return [];
    }

    const speakerDirs = items
      .filter((item): item is GitHubContentItem => (
        typeof item === 'object' &&
        item !== null &&
        typeof (item as GitHubContentItem).name === 'string' &&
        typeof (item as GitHubContentItem).type === 'string'
      ))
      .filter((item) => item.type === 'dir')
      .sort((a, b) => a.name.localeCompare(b.name));

    const perSpeaker = await Promise.all(
      speakerDirs.map(async (dir) => {
        const speakerMdUrl = getArchiveRawFileUrl(speakersUrl, `${dir.name}/speaker.md`);
        if (!speakerMdUrl || !isIngestibleRawArchiveUrl(speakerMdUrl)) {
          return { failed: false, fields: undefined };
        }

        const markdown = await fetchText(speakerMdUrl, fetchImpl);
        if (markdown === null) {
          return { failed: true, fields: undefined };
        }

        try {
          const fields = parseSpeakerFrontmatter(markdown);
          fields.github ||= dir.name;
          return { failed: false, fields };
        } catch (error) {
          console.warn(`Unable to parse archive speaker from ${speakerMdUrl}`, error);
          return { failed: true, fields: undefined };
        }
      })
    );

    if (perSpeaker.some((result) => result.failed)) {
      speakerResourcesCache.delete(speakersUrl);
    }

    const speakerNames = new Map<string, string>();
    for (const { fields } of perSpeaker) {
      if (fields?.github) {
        speakerNames.set(normalizeSpeakerHandle(fields.github), fields.name || fields.github);
      }
    }
    return perSpeaker.flatMap(({ fields }) => {
      if (!fields) {
        return [];
      }
      // Keep attribution rows for co-presenters without resource-bearing files;
      // grouping combines these credits before collapsing shared links.
      return speakerResourcesFromFrontmatter(fields).flatMap((resource) => [
        resource,
        ...(resource.coSpeakers ?? []).map((handle) => ({
          ...resource,
          speakerName: speakerNames.get(normalizeSpeakerHandle(handle)) ?? normalizeSpeakerHandle(handle),
          speakerGithub: normalizeSpeakerHandle(handle),
        })),
      ]);
    });
  })();

  speakerResourcesCache.set(speakersUrl, pending);
  return pending;
}

/**
 * Enrich local past-event frontmatter with canonical archive event.yml + speaker.md resources.
 * Local fields remain the fallback when archive fetch fails. Community paths are never fetched.
 * Metadata/speaker fetches are memoized per archive URL for the duration of the build.
 */
export async function enrichPastEventFromArchive(
  archiveLinks: PastEventArchiveLinks | undefined,
  local: LocalPastEventFields,
  fetchImpl: typeof fetch = fetch
): Promise<EnrichedPastEventFields> {
  if (!archiveLinks?.archiveUrl && !archiveLinks?.speakersUrl) {
    return {
      ...local,
      speakerResources: local.speakerResources ?? [],
    };
  }

  const speakersUrl =
    archiveLinks.speakersUrl ??
    (archiveLinks.archiveUrl
      ? `${archiveLinks.archiveUrl.replace(/\/$/, '')}/speakers`
      : undefined);

  const [metadata, archiveResources] = await Promise.all([
    archiveLinks.archiveUrl
      ? getArchiveEventMetadata(archiveLinks.archiveUrl, fetchImpl)
      : Promise.resolve(null),
    getArchiveSpeakerResources(speakersUrl, fetchImpl),
  ]);

  return {
    title: metadata?.title || local.title,
    date: metadata?.date || local.date,
    location: metadata?.location || local.location,
    description: metadata?.description || local.description,
    speakerResources: mergeSpeakerResources(archiveResources, local.speakerResources ?? []),
  };
}

export async function getGitHubArchivePhotoImages(
  photosUrl: string | undefined,
  eventTitle: string,
  fetchImpl: typeof fetch = fetch
): Promise<GalleryImage[]> {
  const apiUrl = getGitHubContentsApiUrl(photosUrl);
  if (!apiUrl) {
    return [];
  }

  const items = await fetchGitHubJson(apiUrl, fetchImpl);
  if (!Array.isArray(items)) {
    console.warn(`Unexpected canonical archive photos response from ${apiUrl}`);
    return [];
  }

  return items
    .filter((item): item is GitHubContentItem => (
      typeof item === 'object' &&
      item !== null &&
      typeof (item as GitHubContentItem).name === 'string' &&
      typeof (item as GitHubContentItem).type === 'string'
    ))
    .filter((item) => item.type === 'file')
    .filter((item) => isSupportedPhotoFile(item.name))
    .filter((item) => isIngestibleRawArchiveUrl(item.download_url))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((item) => ({
      src: item.download_url as string,
      alt: `${eventTitle} - ${item.name}`,
    }));
}

/** Test helper: clear build-time memoization between cases. */
export function clearArchiveEnrichmentCache(): void {
  metadataCache.clear();
  speakerResourcesCache.clear();
}

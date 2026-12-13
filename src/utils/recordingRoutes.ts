import type { ArchiveSpeakerFrontmatter } from './pastEventArchive.ts';
import {
  getPremiereTimeBounds,
  getYouTubeVideoId,
  isPremiereSession,
  type FeaturedSessionPremiere,
} from './premiere.ts';

/** Absolute origin used for canonical, og:url and sitemap entries. */
export const SITE_ORIGIN = 'https://hackmum.in';

export interface RecordingResourceLink {
  label: string;
  href: string;
}

/** One archived session recording that gets a permanent /recordings/ page. */
export interface RecordingRoute {
  eventSlug: string;
  key: string;
  path: string;
  canonicalUrl: string;
  title: string;
  speakers: string[];
  recordingUrl: string;
  youTubeId: string | null;
  /** Slides / repository links from the same archived session. */
  resources: RecordingResourceLink[];
  /** GitHub folders of the presenters' archived speaker files. */
  speakerArchiveLinks: RecordingResourceLink[];
}

/** A parsed speaker.md with the archive folder it came from. */
export interface ArchivedSpeakerFile {
  dir: string;
  folderUrl: string;
  fields: ArchiveSpeakerFrontmatter;
}

export interface ArchivedEventSpeakers {
  eventSlug: string;
  speakers: ArchivedSpeakerFile[];
}

export interface RecordingIssue {
  eventSlug: string;
  source: string;
  title?: string;
  speakers?: string[];
  recording: string;
  reason: string;
}

export interface RecordingRouteResult {
  routes: RecordingRoute[];
  skipped: RecordingIssue[];
}

export function formatSpeakerList(speakers: string[]): string {
  if (speakers.length < 2) return speakers[0] ?? '';
  if (speakers.length === 2) return `${speakers[0]} and ${speakers[1]}`;
  return `${speakers.slice(0, -1).join(', ')}, and ${speakers[speakers.length - 1]}`;
}

export function getRecordingShareDescription(
  route: Pick<RecordingRoute, 'title' | 'speakers'>
): string {
  return `Watch "${route.title}" by ${formatSpeakerList(route.speakers)}, a session recording from Hackerspace Mumbai.`;
}

const NON_YOUTUBE_KEY_PREFIX = 'r-';

function normalizeTitle(title: string): string {
  return title.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
}

function normalizeHandle(handle: string): string {
  return handle.trim().replace(/^@/, '').toLowerCase();
}

function isYouTubeHost(hostname: string): boolean {
  return /^(?:www\.|m\.|music\.)?(?:youtube\.com|youtube-nocookie\.com)$|^youtu\.be$/i.test(hostname);
}

/** FNV-1a (two seeds) for a short, deterministic, runtime-independent key. */
function stableHash(value: string): string {
  const hash = (seed: number) => {
    let h = seed >>> 0;
    for (let i = 0; i < value.length; i++) {
      h ^= value.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  };
  return `${hash(0x811c9dc5)}${hash(0x01000193)}`.slice(0, 12);
}

/** Normalize a non-YouTube recording URL so cosmetic variants share one key. */
export function normalizeRecordingUrl(url: URL): string {
  const normalized = new URL(url.href);
  normalized.hash = '';
  normalized.hostname = normalized.hostname.toLowerCase().replace(/^www\./, '');
  normalized.pathname = normalized.pathname.replace(/\/+$/, '') || '/';
  normalized.searchParams.sort();
  return normalized.href;
}

export type RecordingIdentity =
  | { ok: true; key: string; youTubeId: string | null; url: string }
  | { ok: false; reason: string };

/**
 * Resolve the route key for an archived `recording:` value. YouTube recordings
 * use the case-sensitive video ID; other https recordings use a hash of the
 * normalized URL.
 */
export function getRecordingIdentity(recording: string | undefined): RecordingIdentity {
  const value = recording?.trim();
  if (!value) {
    return { ok: false, reason: 'recording is empty' };
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return { ok: false, reason: 'recording is not an absolute URL' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'recording must use https' };
  }

  if (isYouTubeHost(parsed.hostname)) {
    const youTubeId = getYouTubeVideoId(value);
    return youTubeId
      ? { ok: true, key: youTubeId, youTubeId, url: value }
      : { ok: false, reason: 'YouTube recording has no valid video ID' };
  }

  return {
    ok: true,
    key: `${NON_YOUTUBE_KEY_PREFIX}${stableHash(normalizeRecordingUrl(parsed))}`,
    youTubeId: null,
    url: value,
  };
}

export function getRecordingPath(eventSlug: string, key: string): string {
  return `/recordings/${encodeURIComponent(eventSlug)}/${encodeURIComponent(key)}/`;
}

/** Permanent recording page for the configured premiere, derived only from config. */
export function getPremiereRecordingPath(premiere?: FeaturedSessionPremiere | null): string | null {
  if (!premiere?.enabled || !getPremiereTimeBounds(premiere)) {
    return null;
  }
  const identity = getRecordingIdentity(premiere.watchUrl);
  return identity.ok ? getRecordingPath(premiere.eventSlug, identity.key) : null;
}

/** Compare two site paths ignoring a trailing slash. */
export function isSameSitePath(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) {
    return false;
  }
  const normalize = (path: string) => {
    let decoded = path;
    try {
      decoded = decodeURI(path);
    } catch {
      /* keep raw path */
    }
    return decoded.replace(/\/+$/, '') || '/';
  };
  return normalize(a) === normalize(b);
}

interface RecordingCandidate {
  eventSlug: string;
  identity: Extract<RecordingIdentity, { ok: true }>;
  title: string;
  speakers: string[];
  resources: RecordingResourceLink[];
  speakerArchiveLinks: RecordingResourceLink[];
  source: string;
}

interface SessionSource {
  eventSlug: string;
  source: string;
  title: string;
  speakers: string[];
  folderUrl: string;
  recording?: string;
  slides?: string;
  repository?: string;
}

function isHttpResourceUrl(value: string | undefined): value is string {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function collectCandidates(
  events: ArchivedEventSpeakers[],
  skipped: RecordingIssue[]
): RecordingCandidate[] {
  const candidates: RecordingCandidate[] = [];

  for (const event of events) {
    const names = new Map<string, string>();
    for (const { dir, fields } of event.speakers) {
      const handle = normalizeHandle(fields.github || dir);
      names.set(handle, fields.name?.trim() || fields.github?.trim() || dir);
    }

    const sessions: SessionSource[] = [];
    for (const { dir, folderUrl, fields } of event.speakers) {
      const speakerName = fields.name?.trim() || fields.github?.trim() || dir;
      [fields, ...(fields.additionalSessions ?? [])].forEach((session, index) => {
        const source = `${event.eventSlug}/speakers/${dir}/speaker.md${index ? ` (additionalSessions[${index - 1}])` : ''}`;
        const title = session.sessionTitle?.trim() ?? '';
        const coSpeakers = (session.coSpeakers ?? []).map(
          (handle) => names.get(normalizeHandle(handle)) ?? normalizeHandle(handle)
        );
        const speakers = [...new Set([speakerName, ...coSpeakers])];
        sessions.push({
          eventSlug: event.eventSlug,
          source,
          title,
          speakers,
          folderUrl,
          recording: session.recording,
          slides: session.slides,
          repository: session.repository,
        });
      });
    }

    for (const session of sessions) {
      if (session.recording === undefined) {
        continue;
      }
      const identity = getRecordingIdentity(session.recording);
      if (!identity.ok) {
        skipped.push({
          eventSlug: event.eventSlug,
          source: session.source,
          title: session.title || undefined,
          speakers: session.speakers,
          recording: session.recording,
          reason: identity.reason,
        });
        continue;
      }

      const sessionKey = normalizeTitle(session.title);
      const related = sessionKey
        ? sessions.filter((candidate) => normalizeTitle(candidate.title) === sessionKey)
        : [session];
      const resources: RecordingResourceLink[] = [];
      const addResource = (label: string, href: string | undefined) => {
        if (isHttpResourceUrl(href) && !resources.some((resource) => resource.href === href)) {
          resources.push({ label, href });
        }
      };
      for (const relatedSession of related) {
        addResource('Slides', relatedSession.slides);
        addResource('Repository', relatedSession.repository);
      }

      const speakerArchiveLinks = related
        .filter((relatedSession, index) =>
          related.findIndex((candidate) => candidate.folderUrl === relatedSession.folderUrl) === index
        )
        .map((relatedSession) => ({
          label: `${relatedSession.speakers[0]} in the event archive`,
          href: relatedSession.folderUrl,
        }));
      const speakers = [...new Set(related.flatMap((relatedSession) => relatedSession.speakers))];

      candidates.push({
        eventSlug: event.eventSlug,
        identity,
        title: session.title,
        speakers,
        resources,
        speakerArchiveLinks,
        source: session.source,
      });
    }
  }

  return candidates;
}

/**
 * Build deduplicated recording routes. Co-presenter files repeating the same
 * session and recording merge into one page. A recording key claimed by
 * different sessions (or events) is ambiguous: every claimant is skipped so no
 * page is silently overwritten.
 */
export function buildRecordingRoutes(events: ArchivedEventSpeakers[]): RecordingRouteResult {
  const skipped: RecordingIssue[] = [];
  const byKey = new Map<string, RecordingCandidate[]>();

  for (const candidate of collectCandidates(events, skipped)) {
    const list = byKey.get(candidate.identity.key) ?? [];
    list.push(candidate);
    byKey.set(candidate.identity.key, list);
  }

  const routes: RecordingRoute[] = [];
  for (const [key, claims] of byKey) {
    const identities = new Set(
      claims.map((claim) => JSON.stringify([claim.eventSlug, normalizeTitle(claim.title)]))
    );
    if (identities.size > 1) {
      for (const claim of claims) {
        skipped.push({
          eventSlug: claim.eventSlug,
          source: claim.source,
          title: claim.title,
          speakers: claim.speakers,
          recording: claim.identity.url,
          reason: `recording key "${key}" is claimed by ${identities.size} different sessions`,
        });
      }
      continue;
    }

    const [first, ...rest] = claims;
    if (!first.title) {
      for (const claim of claims) {
        skipped.push({
          eventSlug: claim.eventSlug,
          source: claim.source,
          speakers: claim.speakers,
          recording: claim.identity.url,
          reason: 'session has no sessionTitle',
        });
      }
      continue;
    }
    const route: RecordingRoute = {
      eventSlug: first.eventSlug,
      key,
      path: getRecordingPath(first.eventSlug, key),
      canonicalUrl: `${SITE_ORIGIN}${getRecordingPath(first.eventSlug, key)}`,
      title: first.title,
      speakers: [...first.speakers],
      recordingUrl: first.identity.url,
      youTubeId: first.identity.youTubeId,
      resources: [...first.resources],
      speakerArchiveLinks: [...first.speakerArchiveLinks],
    };
    for (const claim of rest) {
      for (const speaker of claim.speakers) {
        if (!route.speakers.includes(speaker)) route.speakers.push(speaker);
      }
      for (const resource of claim.resources) {
        if (!route.resources.some((item) => item.href === resource.href)) route.resources.push(resource);
      }
      for (const link of claim.speakerArchiveLinks) {
        if (!route.speakerArchiveLinks.some((item) => item.href === link.href)) {
          route.speakerArchiveLinks.push(link);
        }
      }
    }
    routes.push(route);
  }

  routes.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { routes, skipped };
}

/**
 * The enabled premiere must resolve to exactly one valid recording page, and
 * no invalid or ambiguous archive entry may claim the promoted session.
 * Throws a descriptive error (failing the build) otherwise.
 */
export function resolveActivePremiereRoute(
  result: RecordingRouteResult,
  premiere: FeaturedSessionPremiere | null | undefined,
  scannedEventSlugs: string[]
): RecordingRoute | null {
  if (!premiere?.enabled || !getPremiereTimeBounds(premiere)) {
    return null;
  }

  const prefix = `[recordings] Active premiere "${premiere.sessionTitle}" (${premiere.eventSlug})`;
  if (!scannedEventSlugs.includes(premiere.eventSlug)) {
    throw new Error(`${prefix}: event has no archiveLinks.speakersUrl, so its recording cannot be verified.`);
  }

  const identity = getRecordingIdentity(premiere.watchUrl);
  if (!identity.ok) {
    throw new Error(`${prefix}: watchUrl is invalid (${identity.reason}).`);
  }

  const claimsPremiere = (title?: string, speakers?: string[]) =>
    isPremiereSession({ title, speakers }, premiere);

  const blocking = result.skipped.filter((issue) => {
    if (issue.eventSlug === premiere.eventSlug && claimsPremiere(issue.title, issue.speakers)) {
      return true;
    }
    const issueIdentity = getRecordingIdentity(issue.recording);
    return issueIdentity.ok && issueIdentity.key === identity.key;
  });
  if (blocking.length) {
    throw new Error(
      `${prefix}: archived recording metadata is invalid or ambiguous: ` +
        blocking.map((issue) => `${issue.source}: ${issue.reason}`).join('; ')
    );
  }

  const matches = result.routes.filter(
    (route) => route.eventSlug === premiere.eventSlug && claimsPremiere(route.title, route.speakers)
  );
  if (matches.length !== 1) {
    throw new Error(
      `${prefix}: expected exactly one archived session with a valid recording, found ${matches.length}. ` +
        'Publish the session\'s `recording:` in the events archive before building the blog.'
    );
  }

  const [route] = matches;
  if (route.key !== identity.key) {
    throw new Error(
      `${prefix}: archived recording key "${route.key}" does not match watchUrl key "${identity.key}".`
    );
  }
  return route;
}

/** Diagnostics for unrelated recordings skipped from the build. */
export function formatSkippedRecordingWarning(issue: RecordingIssue): string {
  return `[recordings] Skipped recording page for ${issue.source}` +
    `${issue.title ? ` ("${issue.title}")` : ''}: ${issue.reason}.`;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function renderRecordingSitemap(routes: RecordingRoute[]): string {
  const urls = routes
    .map((route) => `  <url><loc>${escapeXml(route.canonicalUrl)}</loc></url>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}${urls ? '\n' : ''}</urlset>\n`;
}

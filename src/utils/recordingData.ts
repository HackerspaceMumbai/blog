import { loadArchiveSpeakersStrict } from './archiveStrictRetrieval.ts';
import type { FeaturedSessionPremiere } from './premiere.ts';
import {
  buildRecordingRoutes,
  formatSkippedRecordingWarning,
  resolveActivePremiereRoute,
  type RecordingIssue,
  type RecordingRoute,
} from './recordingRoutes.ts';

export interface RecordingSourceEvent {
  slug: string;
  speakersUrl?: string;
}

export interface LoadedRecordings {
  routes: RecordingRoute[];
  activeRoute: RecordingRoute | null;
  skipped: RecordingIssue[];
}

/**
 * Build-time source of truth for /recordings/ pages and their sitemap. Only
 * events with an explicit `archiveLinks.speakersUrl` are scanned, and their
 * listings/files are retrieved strictly: any incomplete retrieval throws.
 */
export async function loadRecordings(
  events: RecordingSourceEvent[],
  premiere: FeaturedSessionPremiere | null | undefined,
  fetchImpl: typeof fetch = fetch,
  warn: (message: string) => void = console.warn
): Promise<LoadedRecordings> {
  const sources = events
    .filter((event): event is Required<RecordingSourceEvent> => Boolean(event.speakersUrl))
    .sort((a, b) => a.slug.localeCompare(b.slug));

  const archived = await Promise.all(sources.map(async (event) => ({
    eventSlug: event.slug,
    speakers: await loadArchiveSpeakersStrict(event.speakersUrl, fetchImpl),
  })));

  const result = buildRecordingRoutes(archived);
  for (const issue of result.skipped) {
    warn(formatSkippedRecordingWarning(issue));
  }
  const activeRoute = resolveActivePremiereRoute(result, premiere, sources.map((event) => event.slug));
  return { ...result, activeRoute };
}

let pending: Promise<LoadedRecordings> | null = null;

/** Memoized per build so the route and the sitemap share one retrieval. */
export function loadRecordingsOnce(
  events: RecordingSourceEvent[],
  premiere: FeaturedSessionPremiere | null | undefined
): Promise<LoadedRecordings> {
  pending ??= loadRecordings(events, premiere).catch((error) => {
    pending = null;
    throw error;
  });
  return pending;
}

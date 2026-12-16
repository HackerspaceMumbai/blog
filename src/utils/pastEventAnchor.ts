/**
 * Permanent archive deep links for /past-events/.
 *
 * Anchors are derived from the collection entry id (the event folder name), never from
 * mutable titles or display order, so a published fragment survives retitling and reordering.
 */

const MONTH_YEAR_PREFIX =
  /^(?:january|february|march|april|may|june|july|august|september|october|november|december)-\d{4}-/;
const ANCHOR_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Heading ids frozen by collection id so they never change with titles, ordering, or anchor
 * overrides. All but April are the published title-derived ids that still resolve today.
 * April's old id duplicated September's (which always won), so September keeps it and April
 * gets its own pinned id.
 */
export const LEGACY_PAST_EVENT_HEADING_IDS: Readonly<Record<string, string>> = Object.freeze({
  'november-2026-github-universe-recap-mumbai':
    'event-github-universe-26-recap-x-net-conf-2026-local-x-docker-meetup-mumbai',
  'october-2026-hacktoberfest-hack-day-mumbai': 'event-hacktoberfest-hack-day-mumbai',
  'september-2026-github-copilot-dev-days-mumbai': 'event-github-copilot-dev-days-mumbai',
  'june-2026-build-localhost-mumbai': 'event-build-localhost-mumbai',
  'april-2026-github-copilot-dev-days': 'github-copilot-dev-days-title',
  'april-2026-global-azure': 'event-global-azure-2026-mumbai',
});

/** Ids already used elsewhere on /past-events/ (layout, header, section heading). */
export const RESERVED_PAST_EVENTS_PAGE_IDS: readonly string[] = [
  'navigation',
  'mobile-menu-button',
  'mobile-menu',
  'main-content',
  'past-events',
];

export const isValidPastEventAnchor = (value: string): boolean => ANCHOR_PATTERN.test(value);

const toEntrySlug = (id: string): string => id.replace(/\/index$/, '');

/** Resolve the card anchor: explicit `anchor` override, else the folder name minus `<month>-<yyyy>-`. */
export function getPastEventAnchor(id: string, anchorOverride?: string): string {
  const anchor = anchorOverride ?? toEntrySlug(id).replace(MONTH_YEAR_PREFIX, '');
  if (!isValidPastEventAnchor(anchor)) {
    throw new Error(
      `Past event "${id}" resolves to invalid anchor "${anchor}". ` +
        'Use lowercase letters, digits, and single hyphens, or set a valid `anchor` in its frontmatter.'
    );
  }
  return anchor;
}

/** Heading id: the preserved legacy id when one was published, otherwise `<anchor>-title`. */
export function getPastEventHeadingId(id: string, anchor: string): string {
  const slug = toEntrySlug(id);
  return Object.prototype.hasOwnProperty.call(LEGACY_PAST_EVENT_HEADING_IDS, slug)
    ? LEGACY_PAST_EVENT_HEADING_IDS[slug]
    : `${anchor}-title`;
}

export interface PastEventIds {
  id: string;
  anchor: string;
  headingId: string;
}

/** Fail the build when any generated id collides, so published permalinks are never silently reassigned. */
export function assertUniquePastEventIds(
  events: readonly PastEventIds[],
  reservedIds: readonly string[] = RESERVED_PAST_EVENTS_PAGE_IDS
): void {
  const owners = new Map<string, string>(reservedIds.map((reserved) => [reserved, 'the /past-events/ page']));
  for (const { id, anchor, headingId } of events) {
    for (const value of [anchor, headingId]) {
      const owner = owners.get(value);
      if (owner) {
        throw new Error(
          `Past event "${id}" generates id "${value}", which is already used by ${owner}. ` +
            'Keep the previously published event unchanged and add a unique `anchor` to the newer event\'s frontmatter.'
        );
      }
      owners.set(value, `past event "${id}"`);
    }
  }
}

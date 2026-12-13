# Session Premiere Promotion

A single configuration drives the site-wide promotion of a YouTube session premiere:
the announcement bar, the featured premiere section on the event page and on the session's
permanent recording page, and the timed "Watch Premiere" chip on the matching session card.
The homepage hero takeover is configured separately in
[`src/data/featuredPremiere.ts`](../../src/data/featuredPremiere.ts).

**The canonical destination for every announcement is the session's permanent recording page
on hackmum.in** (`/recordings/<event-slug>/<recording-key>/`), not YouTube. Only explicit watch
buttons go to YouTube. Recording pages never redirect, and `/premiere/` is not a route.

## Configuration

[`src/data/featuredSessionPremiere.ts`](../../src/data/featuredSessionPremiere.ts) exports
`FEATURED_SESSION_PREMIERE` (type `FeaturedSessionPremiere` from
[`src/utils/premiere.ts`](../../src/utils/premiere.ts)):

| Field | Purpose |
| --- | --- |
| `enabled` | Set to `false` (or export `null`) to retire the promotion everywhere. |
| `eventSlug` | Past-event slug the premiere belongs to; the featured section renders on that event page and on the recording page. |
| `eventUrl` | The event page. The announcement bar links to the recording page derived from `eventSlug` + `watchUrl`. |
| `sessionTitle` | Promotional title; also the primary match key against the archive `sessionTitle`. |
| `sessionTitleAliases` | Extra titles to accept when the archive renames the session. |
| `speakerName` | Fallback match key, used only when a card has no title. |
| `speakerTitle`, `description` | Speaker and abstract copy for the featured section. |
| `watchUrl` | YouTube URL (premiere and recording share one URL). Its video ID must equal the archived `recording:` ID. |
| `thumbnailUrl` | Defaults to the YouTube thumbnail via `getYouTubeThumbnailUrl(watchUrl)`. |
| `startAt`, `endAt` | ISO timestamps (with offset). `endAt` is an explicit site cutoff, not derived from the video length. |
| `announcementPrefix`, `announcementLivePrefix`, `announcementCtaText` | Announcement bar copy. |

## Lifecycle states

`resolvePremiereState()` returns `upcoming`, `live`, or `post`. Pages are statically rendered
with the build-time state, and [`premiere-promo.js`](../../public/scripts/premiere-promo.js)
(event and recording pages) and [`premiere-hero.js`](../../public/scripts/premiere-hero.js)
(homepage) keep the visible state accurate from the visitor's clock while the page is open.

| State | Announcement bar | Featured section (event + recording page) | Session card | Homepage hero |
| --- | --- | --- | --- | --- |
| `upcoming` | Visible, links to the recording page | Badge + countdown, "Watch YouTube Premiere" | Timed `Watch Premiere` chip | Countdown |
| `live` | Visible, "premiering now" | "Premiering now" badge | Timed `Watch Premiere` chip | Live card |
| `post` | Removed | Recording badge, "Watch Recording" | Timed `Watch Recording` chip | Community hero |

- The announcement bar is never rendered on its own destination (the active recording page).
- While the timed chip is shown, the card hides the archived link to the **same** YouTube video
  (matched by case-sensitive video ID across `youtu.be`, `watch?v=`, `live/` and links with
  extra parameters). Other resources are untouched. When the promotion is retired the archived
  link renders as a normal `Recording` chip.
- The homepage hero root always carries the single `id="youtube-premiere"`: in all three states and
  when no premiere is configured. Its `scroll-margin-top: 80px` keeps the target below the sticky
  header. Recording pages never carry it.

## Permanent recording pages

[`src/pages/recordings/[event]/[key]/index.astro`](../../src/pages/recordings/[event]/[key]/index.astro)
and the static sitemap [`/recordings/sitemap.xml`](../../src/pages/recordings/sitemap.xml.ts) are
generated from one deduplicated route list
([`recordingRoutes.ts`](../../src/utils/recordingRoutes.ts)):

- Source: every past event with an explicit `archiveLinks.speakersUrl`; every archived session
  (including `additionalSessions`) with a `recording:` value.
- Key: the case-sensitive YouTube video ID, or `r-<hash>` of the normalized https URL for other
  hosts. Co-presenter files repeating the same session and recording merge into one page.
- A key claimed by different sessions or events is ambiguous: all claimants are skipped so no page
  is overwritten. A recording without `sessionTitle`, without https, or with no valid YouTube ID is
  skipped. Skipped unrelated recordings are reported as `[recordings] Skipped recording page …`
  build warnings.
- Share metadata comes only from the archive (session title as `og:title`, an evergreen
  description, the YouTube thumbnail with `og:image:width`/`height`, absolute canonical equal to
  `og:url`, `summary_large_image`). It is identical before, during and after a premiere and after
  the promotion rotates. The page reuses `FeaturedPremiereSection` only while it is the active
  premiere, and otherwise shows a normal "Watch Recording" call to action. Both variants link back
  to the event page, slides/repository, the speaker's archive folder, and the event archive.
- The sitemap is not referenced from `robots.txt`; submit it to search consoles if needed.

## Build integrity gate

Recording data uses strict retrieval
([`archiveStrictRetrieval.ts`](../../src/utils/archiveStrictRetrieval.ts)), separate from the
lenient event/speaker enrichment, which keeps its local-fallback behavior. The blog build
**fails** when:

| Failure | Diagnostic |
| --- | --- |
| Archive listing or file returns HTTP 403/429 with an exhausted rate limit | `Archive retrieval failed (rate-limited) … until <reset time>` |
| Listing or file request fails or times out | `(http) … HTTP <status>` or `(network)` |
| Listing body is truncated, not an array, has malformed entries, a broken `Link: rel="next"` chain, or reaches the Contents API limit of 1,000 entries without pagination | `(incomplete)` or `(schema)` |
| A required `speakers/<dir>/speaker.md` cannot be fetched or its frontmatter cannot be parsed | `(http)` or `(parse)` with the file URL |
| The enabled premiere's event has no `speakersUrl`, its `watchUrl` is invalid, no or several archived sessions match it, the match has invalid/ambiguous `recording:`, or the archived ID differs from `watchUrl` | `[recordings] Active premiere "<title>" (<event>): …` |

Unrelated invalid or ambiguous recordings only warn and are skipped. There is no hard-coded
expected count and no automatic retry.

**Distinguishing causes:** `(rate-limited)`, `(network)`, `(http)` and `(incomplete)` are
retrieval problems; retry the same authorized build/deployment run after the reset time. `(parse)`,
`(schema)` on a file, and `Active premiere …` messages are archive metadata problems; fix the
events repository first, then rebuild.

**Effect on production:** the build runs before the deploy step in
`.github/workflows/production-deploy.yml`, so a failed build never deploys and the currently
deployed site stays unchanged. New archive data (including new `recording:` values and their share
metadata) appears only after a successful rebuild and deploy. The events archive must be published
before the blog build that depends on it.

**Credentials:** archive requests are unauthenticated today (no `Authorization` header, no archive
token in the workflow), so they share GitHub's anonymous API limit. If rate limits recur, the
smallest secure option is an optional, build-only, read-only token scoped to `HackerspaceMumbai/events`
stored as a GitHub Actions secret. This is a recommendation, not implemented. Prerendering runs
in workerd, and `import.meta.env` values are inlined into the deployed Worker bundle, so a token
must never be read through `import.meta.env` in page code.

## Share previews after deploy

Social platforms cache previews. After deploying new or changed recording metadata, refresh the
preview with each platform's tool (for example the LinkedIn Post Inspector, Facebook Sharing
Debugger, or by re-posting on X). Changing the archive alone does not update a preview until the
blog is rebuilt and deployed.

## Rotating the promotion

1. Publish the session's `recording:` in the events archive (`speakers/<handle>/speaker.md`).
2. Update `FEATURED_SESSION_PREMIERE` (and `FEATURED_PREMIERE` for the homepage hero) with the
   archive's session title, YouTube `watchUrl`, `startAt` and `endAt`.
3. Rebuild and deploy. The previous recording keeps its URL and share metadata and reverts to a
   normal recording page; its event card shows the normal `Recording` chip.

## Session card matching

`isPremiereSession()` matches **title-first**. The card title is compared against `sessionTitle`
and `sessionTitleAliases` (case-, punctuation-, apostrophe- and whitespace-insensitive), so a
speaker's other talks never bind. Speaker names are compared only when a card has no title. If no
card matches, `PastEventDetail.astro` logs a build-time `[premiere]` warning.

## Script contract

`premiere-promo.js` initialises once per page and handles every element marked
`data-premiere-promo` with `data-start-at` / `data-end-at` (epoch milliseconds):

- `data-premiere-state="upcoming live"`: the element is shown only in the listed states.
- `data-premiere-label` with `data-label-upcoming` / `data-label-live` / `data-label-post`:
  text content swapped per state.
- `data-premiere-countdown` (and `data-premiere-countdown-a11y`): countdown target.
- `data-hide-after-end="true"`: remove the element once the premiere ends.
- `data-dismiss-key` plus `data-premiere-dismiss`: dismissible, persisted in `localStorage`.

import type { FeaturedSessionPremiere } from '../utils/premiere';
import { getYouTubeThumbnailUrl } from '../utils/premiere';

const WATCH_URL = 'https://www.youtube.com/watch?v=d5SxJFL4gyQ';

/**
 * Site-wide promoted session premiere. Every announcement links to `eventUrl`
 * (the canonical event page) so traffic, SEO value, and session discovery
 * stay on hackmum.in instead of going straight to YouTube.
 *
 * Set `enabled: false` (or replace the object with `null`) to retire the promotion.
 */
export const FEATURED_SESSION_PREMIERE: FeaturedSessionPremiere | null = {
  enabled: true,
  eventSlug: 'november-2026-github-universe-recap-mumbai',
  eventUrl: '/past-events/november-2026-github-universe-recap-mumbai/',
  sessionTitle: "A Brief History of Code Review (And What's Next)",
  speakerName: 'Santosh Yadav',
  description:
    'Santosh Yadav traces how code review evolved and what comes next as software factories and AI-generated changes reshape the work of human maintainers.',
  watchUrl: WATCH_URL,
  thumbnailUrl: getYouTubeThumbnailUrl(WATCH_URL) ?? undefined,
  thumbnailAlt:
    "A Brief History of Code Review (And What's Next) — session premiere with Santosh Yadav",
  startAt: '2026-12-16T19:30:00+05:30',
  endAt: '2026-12-16T20:15:00+05:30',
  announcementLivePrefix: 'PREMIERING NOW',
  announcementCtaText: 'Watch Now',
};

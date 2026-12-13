import type { PremiereHeroConfig } from '../utils/premiere';

const WATCH_URL = 'https://www.youtube.com/watch?v=d5SxJFL4gyQ';

export const FEATURED_PREMIERE: PremiereHeroConfig | null = {
  enabled: true,
  title: "A Brief History of Code Review (And What's Next)",
  subtitle: 'Join the #Nov26MTP session premiere with Santosh Yadav as he traces how code review evolved and where it goes next.',
  startAt: '2026-12-16T19:30:00+05:30',
  // Explicit site cutoff for the 31:41 premiere; not derived from the video duration.
  endAt: '2026-12-16T20:15:00+05:30',
  watchUrl: WATCH_URL,
  notifyUrl: WATCH_URL,
  upcomingBadgeText: 'LIVE PREMIERE',
  liveBadgeText: 'LIVE NOW',
  watchButtonText: 'Watch on YouTube',
  notifyButtonText: 'Notify Me',
  liveButtonText: 'Join Live Stream',
};

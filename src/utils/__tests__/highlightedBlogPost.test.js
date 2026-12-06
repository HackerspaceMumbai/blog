import { describe, it, expect } from 'vitest';
import {
  DEFAULT_HIGHLIGHT_WINDOW_DAYS,
  getBlogPostHighlightExpiryMs,
  getBlogPostSlug,
  getHighlightedBlogPost,
} from '../highlightedBlogPost.ts';

function makePost(id, overrides = {}) {
  return {
    id,
    data: {
      title: `Post ${id}`,
      date: new Date('2026-12-01T00:00:00Z'),
      description: 'Summary description',
      draft: false,
      featured: false,
      ...overrides,
    },
  };
}

describe('getHighlightedBlogPost', () => {
  const now = new Date('2026-12-04T12:00:00Z');

  it('uses a 14-day default highlight window', () => {
    expect(DEFAULT_HIGHLIGHT_WINDOW_DAYS).toBe(14);
  });

  it('automatically selects the newest post within the 14-day recency window', () => {
    const olderRecent = makePost('older-recent/index', {
      date: new Date('2026-11-25T00:00:00Z'),
    });
    const newestRecent = makePost('github-universe-2026-recap-mumbai/index', {
      slug: 'github-universe-2026-recap-mumbai',
      date: new Date('2026-12-04T00:00:00Z'),
    });

    const result = getHighlightedBlogPost([olderRecent, newestRecent], now);
    expect(result).toBe(newestRecent);
  });

  it('includes a post published exactly 14 days ago and excludes one older than 14 days', () => {
    const exactBoundary = makePost('boundary', {
      date: new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000),
    });
    const stale = makePost('stale', {
      date: new Date(now.getTime() - (14 * 24 * 60 * 60 * 1000 + 1)),
    });

    expect(getHighlightedBlogPost([exactBoundary], now)).toBe(exactBoundary);
    expect(getHighlightedBlogPost([stale], now)).toBeNull();
  });

  it('returns null when all posts are stale and none are featured', () => {
    const oldPost = makePost('old-post', {
      date: new Date('2026-11-01T00:00:00Z'),
    });

    expect(getHighlightedBlogPost([oldPost], now)).toBeNull();
    expect(getHighlightedBlogPost([], now)).toBeNull();
  });

  it('allows featured: true to override recency and newer non-featured posts', () => {
    const olderFeatured = makePost('pinned-guide', {
      date: new Date('2026-09-01T00:00:00Z'),
      featured: true,
    });
    const newerNonFeatured = makePost('newer-post', {
      date: new Date('2026-12-03T00:00:00Z'),
      featured: false,
    });

    const result = getHighlightedBlogPost([newerNonFeatured, olderFeatured], now);
    expect(result).toBe(olderFeatured);
  });

  it('picks the newest post when multiple posts have featured: true', () => {
    const olderFeatured = makePost('featured-old', {
      date: new Date('2026-10-01T00:00:00Z'),
      featured: true,
    });
    const newerFeatured = makePost('featured-new', {
      date: new Date('2026-11-15T00:00:00Z'),
      featured: true,
    });

    expect(getHighlightedBlogPost([olderFeatured, newerFeatured], now)).toBe(newerFeatured);
  });

  it('keeps a featured post active when highlightUntil is >= now and skips it once expired', () => {
    const activeExact = makePost('featured-active-exact', {
      date: new Date('2026-10-01T00:00:00Z'),
      featured: true,
      highlightUntil: new Date(now.getTime()),
    });
    expect(getHighlightedBlogPost([activeExact], now)).toBe(activeExact);

    const expiredFeatured = makePost('featured-expired', {
      date: new Date('2026-10-01T00:00:00Z'),
      featured: true,
      highlightUntil: new Date(now.getTime() - 1000),
    });
    const recentFallback = makePost('recent-fallback', {
      date: new Date('2026-12-02T00:00:00Z'),
    });

    expect(getHighlightedBlogPost([expiredFeatured], now)).toBeNull();
    expect(getHighlightedBlogPost([expiredFeatured, recentFallback], now)).toBe(recentFallback);
  });

  it('respects highlightUntil expiry on non-featured recent posts', () => {
    const expiredRecent = makePost('expired-recent', {
      date: new Date('2026-12-03T00:00:00Z'),
      highlightUntil: new Date('2026-12-04T11:59:59Z'),
    });

    expect(getHighlightedBlogPost([expiredRecent], now)).toBeNull();
  });

  it('excludes draft posts even if featured or recently dated', () => {
    const draftFeatured = makePost('draft-featured', {
      date: new Date('2026-12-04T00:00:00Z'),
      draft: true,
      featured: true,
    });
    const publishedRecent = makePost('published-recent', {
      date: new Date('2026-12-01T00:00:00Z'),
    });

    expect(getHighlightedBlogPost([draftFeatured], now)).toBeNull();
    expect(getHighlightedBlogPost([draftFeatured, publishedRecent], now)).toBe(publishedRecent);
  });

  it('excludes future-dated and undated posts', () => {
    const futurePost = makePost('future-post', {
      date: new Date('2026-12-10T00:00:00Z'),
      featured: true,
    });
    const undatedPost = makePost('undated-post', {
      date: undefined,
      featured: true,
    });

    expect(getHighlightedBlogPost([futurePost, undatedPost], now)).toBeNull();
  });

  it('supports a custom recencyDays option', () => {
    const tenDayOldPost = makePost('ten-days', {
      date: new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000),
    });

    expect(getHighlightedBlogPost([tenDayOldPost], now, { recencyDays: 7 })).toBeNull();
    expect(getHighlightedBlogPost([tenDayOldPost], now, { recencyDays: 14 })).toBe(tenDayOldPost);
  });
});

describe('getBlogPostSlug & getBlogPostHighlightExpiryMs', () => {
  it('prefers frontmatter slug and falls back to entry id without /index', () => {
    expect(
      getBlogPostSlug(makePost('github-universe-2026-recap-mumbai/index', { slug: 'custom-slug' }))
    ).toBe('custom-slug');
    expect(getBlogPostSlug(makePost('github-universe-2026-recap-mumbai/index'))).toBe(
      'github-universe-2026-recap-mumbai'
    );
  });

  it('computes client-side expiry from highlightUntil or 14-day window', () => {
    const until = new Date('2026-12-20T00:00:00Z');
    expect(
      getBlogPostHighlightExpiryMs(makePost('a', { highlightUntil: until }))
    ).toBe(until.getTime());

    expect(
      getBlogPostHighlightExpiryMs(makePost('b', { featured: true }))
    ).toBeNull();

    const published = new Date('2026-12-04T00:00:00Z');
    expect(
      getBlogPostHighlightExpiryMs(makePost('c', { date: published }))
    ).toBe(published.getTime() + 14 * 24 * 60 * 60 * 1000);
  });
});

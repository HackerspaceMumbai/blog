export const DEFAULT_HIGHLIGHT_WINDOW_DAYS = 14;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface HighlightableBlogPostData {
  title: string;
  date?: Date | string;
  description?: string;
  slug?: string;
  draft?: boolean;
  featured?: boolean;
  highlightUntil?: Date | string;
}

export interface HighlightableBlogPost {
  id: string;
  data: HighlightableBlogPostData;
}

export interface HighlightSelectionOptions {
  recencyDays?: number;
}

function parseValidDateMs(value: Date | string | undefined): number | null {
  if (value === undefined || value === null) {
    return null;
  }

  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function isHighlightExpired(
  highlightUntil: Date | string | undefined,
  nowMs: number
): boolean {
  if (highlightUntil === undefined || highlightUntil === null) {
    return false;
  }

  const untilMs = parseValidDateMs(highlightUntil);
  // Treat an unparseable expiry as invalid/expired rather than keeping it pinned forever.
  if (untilMs === null) {
    return true;
  }

  return untilMs < nowMs;
}

/**
 * Resolves the canonical blog post URL slug, matching `src/pages/blog/[slug].astro`.
 */
export function getBlogPostSlug(post: HighlightableBlogPost): string {
  const frontmatterSlug = post.data?.slug;
  if (typeof frontmatterSlug === 'string' && frontmatterSlug.trim().length > 0) {
    return frontmatterSlug.trim();
  }

  return post.id.replace(/\/index$/, '');
}

/**
 * Computes the timestamp (epoch ms) after which a highlighted post expires,
 * or `null` when explicitly pinned (`featured: true`) with no `highlightUntil`.
 */
export function getBlogPostHighlightExpiryMs(
  post: HighlightableBlogPost,
  recencyDays: number = DEFAULT_HIGHLIGHT_WINDOW_DAYS
): number | null {
  const untilMs = parseValidDateMs(post.data.highlightUntil);
  if (untilMs !== null) {
    return untilMs;
  }

  if (post.data.featured === true) {
    return null;
  }

  const postDateMs = parseValidDateMs(post.data.date);
  if (postDateMs === null) {
    return null;
  }

  const safeDays = Number.isFinite(recencyDays) && recencyDays > 0 ? recencyDays : DEFAULT_HIGHLIGHT_WINDOW_DAYS;
  return postDateMs + safeDays * MS_PER_DAY;
}

/**
 * Selects a single blog post to spotlight on the homepage:
 * 1. Ignores drafts and future-dated (or undated) posts.
 * 2. Sorts published posts by `date` descending.
 * 3. Picks the newest `featured: true` post whose `highlightUntil` is unset or `>= now`.
 * 4. Otherwise picks the newest post published within `recencyDays` (default 14) whose
 *    `highlightUntil` (if set) has not passed.
 * 5. Returns `null` if no post qualifies.
 */
export function getHighlightedBlogPost<T extends HighlightableBlogPost>(
  posts: readonly T[],
  now: Date = new Date(),
  options: HighlightSelectionOptions = {}
): T | null {
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs) || !Array.isArray(posts) || posts.length === 0) {
    return null;
  }

  const recencyDays =
    typeof options.recencyDays === 'number' && Number.isFinite(options.recencyDays) && options.recencyDays >= 0
      ? options.recencyDays
      : DEFAULT_HIGHLIGHT_WINDOW_DAYS;
  const recencyWindowMs = recencyDays * MS_PER_DAY;

  const publishedPosts = posts
    .map((post) => ({
      post,
      dateMs: parseValidDateMs(post.data?.date),
    }))
    .filter((entry): entry is { post: T; dateMs: number } => {
      if (entry.post.data?.draft === true) return false;
      if (entry.dateMs === null) return false;
      return entry.dateMs <= nowMs;
    })
    .sort((a, b) => b.dateMs - a.dateMs);

  const featuredCandidate = publishedPosts.find(
    ({ post }) => post.data.featured === true && !isHighlightExpired(post.data.highlightUntil, nowMs)
  );
  if (featuredCandidate) {
    return featuredCandidate.post;
  }

  const recentCandidate = publishedPosts.find(({ post, dateMs }) => {
    const ageMs = nowMs - dateMs;
    return ageMs <= recencyWindowMs && !isHighlightExpired(post.data.highlightUntil, nowMs);
  });

  return recentCandidate ? recentCandidate.post : null;
}

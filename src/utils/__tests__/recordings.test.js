import { describe, expect, it, vi } from 'vitest';
import {
  ArchiveRetrievalError,
  CONTENTS_API_DIRECTORY_LIMIT,
  loadArchiveSpeakersStrict,
} from '../archiveStrictRetrieval.ts';
import { loadRecordings } from '../recordingData.ts';
import {
  getRecordingShareDescription,
  buildRecordingRoutes,
  getPremiereRecordingPath,
  getRecordingIdentity,
  isSameSitePath,
  renderRecordingSitemap,
  resolveActivePremiereRoute,
} from '../recordingRoutes.ts';

const TREE = 'https://github.com/HackerspaceMumbai/events/tree/main/events/2026/2026-11-28-recap/speakers';
const API = 'https://api.github.com/repos/HackerspaceMumbai/events/contents/events/2026/2026-11-28-recap/speakers?ref=main';
const RAW = 'https://raw.githubusercontent.com/HackerspaceMumbai/events/main/events/2026/2026-11-28-recap/speakers';

const speakerMd = (fields) => `---\n${fields}\n---\n\n# Talk\n`;
const santosh = speakerMd([
  'name: Santosh Yadav',
  'github: santoshyadavdev',
  'sessionTitle: "A Brief History of Code Review (And What\'s Next)"',
  'recording: https://www.youtube.com/watch?v=d5SxJFL4gyQ',
].join('\n'));

function json(body, init = {}) {
  return new Response(JSON.stringify(body), { status: 200, ...init });
}

function archiveFetch(routes) {
  return vi.fn(async (url) => {
    const handler = routes[url];
    if (!handler) return new Response('not found', { status: 404 });
    return typeof handler === 'function' ? handler() : handler.clone();
  });
}

const premiere = {
  enabled: true,
  eventSlug: 'november-recap',
  eventUrl: '/past-events/november-recap/',
  sessionTitle: "A Brief History of Code Review (And What's Next)",
  speakerName: 'Santosh Yadav',
  description: 'Code review.',
  watchUrl: 'https://www.youtube.com/watch?v=d5SxJFL4gyQ',
  startAt: '2026-12-16T19:30:00+05:30',
  endAt: '2026-12-16T20:15:00+05:30',
};

const speakerFile = (dir, fields) => ({ dir, folderUrl: `${TREE}/${dir}`, fields });

describe('strict archive retrieval', () => {
  it('loads every speaker file, skipping non-directory entries', async () => {
    const fetchImpl = archiveFetch({
      [API]: json([{ name: '.gitkeep', type: 'file' }, { name: 'santoshyadavdev', type: 'dir' }]),
      [`${RAW}/santoshyadavdev/speaker.md`]: new Response(santosh),
    });
    const speakers = await loadArchiveSpeakersStrict(TREE, fetchImpl);
    expect(speakers).toHaveLength(1);
    expect(speakers[0].fields.recording).toBe('https://www.youtube.com/watch?v=d5SxJFL4gyQ');
    expect(speakers[0].folderUrl).toBe(`${TREE}/santoshyadavdev`);
  });

  it('keeps the timeout active while reading a stalled response body', async () => {
    const fetchImpl = vi.fn(async (_url, { signal }) => new Response(new ReadableStream({
      start(controller) {
        signal.addEventListener('abort', () => controller.error(new Error('aborted')), { once: true });
      },
    })));
    await expect(loadArchiveSpeakersStrict(TREE, fetchImpl, 10))
      .rejects.toMatchObject({ kind: 'incomplete' });
  });

  it('rejects a malformed advertised next-page link', async () => {
    const fetchImpl = archiveFetch({
      [API]: json([], {
        headers: {
          link: '<https://api.github.com/repos/HackerspaceMumbai/events/contents/events/2026/next?ref=main; rel="next"',
        },
      }),
    });
    await expect(loadArchiveSpeakersStrict(TREE, fetchImpl))
      .rejects.toMatchObject({ kind: 'incomplete' });
  });

  it('encodes speaker folder names in generated archive links', async () => {
    const dir = 'alice#talk';
    const raw = `${RAW}/alice%23talk/speaker.md`;
    const fetchImpl = archiveFetch({
      [API]: json([{ name: dir, type: 'dir' }]),
      [raw]: new Response(speakerMd('name: Alice\nsessionTitle: Talk')),
    });
    const [speaker] = await loadArchiveSpeakersStrict(TREE, fetchImpl);
    expect(speaker.folderUrl).toBe(`${TREE}/alice%23talk`);
  });

  it('follows Link pagination and fails when a later page fails', async () => {
    const page2 = 'https://api.github.com/repos/HackerspaceMumbai/events/contents/events/2026/2026-11-28-recap/speakers?ref=main&page=2';
    const first = () => json([{ name: 'a', type: 'dir' }], { headers: { link: `<${page2}>; rel="next"` } });
    const ok = archiveFetch({
      [API]: first,
      [page2]: json([{ name: 'santoshyadavdev', type: 'dir' }]),
      [`${RAW}/a/speaker.md`]: new Response(speakerMd('name: A')),
      [`${RAW}/santoshyadavdev/speaker.md`]: new Response(santosh),
    });
    expect((await loadArchiveSpeakersStrict(TREE, ok)).map((s) => s.dir)).toEqual(['a', 'santoshyadavdev']);

    const failing = archiveFetch({ [API]: first, [page2]: new Response('boom', { status: 502 }) });
    await expect(loadArchiveSpeakersStrict(TREE, failing)).rejects.toMatchObject({ kind: 'http' });
  });

  it('skips a valid recording when an untitled session claims the same identity', () => {
    const { routes, skipped } = buildRecordingRoutes([
      { eventSlug: 'e1', speakers: [
        speakerFile('titled', { name: 'Titled', sessionTitle: 'Known talk', recording: 'https://youtu.be/AAAAAAAAAAA' }),
      ] },
      { eventSlug: 'e2', speakers: [
        speakerFile('untitled', { name: 'Untitled', recording: 'https://youtu.be/AAAAAAAAAAA' }),
      ] },
    ]);
    expect(routes).toEqual([]);
    expect(skipped).toHaveLength(2);
    expect(skipped.every((issue) => issue.reason.includes('claimed by 2 different sessions'))).toBe(true);
  });

  it.each([
    ['truncated JSON', () => new Response('[{"name":"a","type":"dir"}', { status: 200 }), 'incomplete'],
    ['non-array listing', () => json({ message: 'Not a directory' }), 'schema'],
    ['malformed entry', () => json([{ name: 'a' }]), 'schema'],
    ['HTTP failure', () => new Response('nope', { status: 500 }), 'http'],
    ['primary rate limit', () => new Response('{}', {
      status: 403,
      headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1797000000' },
    }), 'rate-limited'],
    ['secondary rate limit', () => new Response('{}', { status: 429, headers: { 'retry-after': '60' } }), 'rate-limited'],
    ['saturated listing', () => json(Array.from({ length: CONTENTS_API_DIRECTORY_LIMIT }, (_, i) => ({ name: `s${i}`, type: 'dir' }))), 'incomplete'],
  ])('fails on %s', async (_label, listing, kind) => {
    const error = await loadArchiveSpeakersStrict(TREE, archiveFetch({ [API]: listing })).catch((e) => e);
    expect(error).toBeInstanceOf(ArchiveRetrievalError);
    expect(error.kind).toBe(kind);
    expect(error.message).toContain('[recordings]');
  });

  describe('recording share description', () => {
    it('depends only on archived recording title and speakers', () => {
      expect(getRecordingShareDescription({
        title: 'A talk',
        speakers: ['Alice', 'Bob', 'Carol'],
      })).toBe('Watch "A talk" by Alice, Bob, and Carol, a session recording from Hackerspace Mumbai.');
    });
  });

  it('fails when a required file cannot be fetched or parsed', async () => {
    const listing = () => json([{ name: 'santoshyadavdev', type: 'dir' }]);
    await expect(loadArchiveSpeakersStrict(TREE, archiveFetch({ [API]: listing })))
      .rejects.toMatchObject({ kind: 'http' });
    await expect(loadArchiveSpeakersStrict(TREE, archiveFetch({
      [API]: listing,
      [`${RAW}/santoshyadavdev/speaker.md`]: new Response('---\nrecording: [unclosed\n---\n'),
    }))).rejects.toMatchObject({ kind: 'parse' });
    await expect(loadArchiveSpeakersStrict(TREE, archiveFetch({
      [API]: listing,
      [`${RAW}/santoshyadavdev/speaker.md`]: new Response('no frontmatter'),
    }))).rejects.toMatchObject({ kind: 'parse' });
  });

  it('fails on network errors without leaking request headers', async () => {
    const fetchImpl = vi.fn(async () => { throw new Error('ECONNRESET'); });
    const error = await loadArchiveSpeakersStrict(TREE, fetchImpl).catch((e) => e);
    expect(error.kind).toBe('network');
    expect(error.message).not.toMatch(/authorization|token/i);
  });
});

describe('recording identity', () => {
  it('normalizes short, watch and live links with extra parameters to the exact-case ID', () => {
    for (const url of [
      'https://youtu.be/d5SxJFL4gyQ?si=abc',
      'https://www.youtube.com/watch?v=d5SxJFL4gyQ&t=42s&list=PL1',
      'https://youtube.com/live/d5SxJFL4gyQ?feature=share',
      'https://m.youtube.com/watch?feature=share&v=d5SxJFL4gyQ',
      'https://music.youtube.com/watch?v=d5SxJFL4gyQ',
    ]) {
      expect(getRecordingIdentity(url)).toMatchObject({ ok: true, key: 'd5SxJFL4gyQ' });
    }
    expect(getRecordingIdentity('https://youtu.be/D5SxJFL4gyQ')).toMatchObject({ key: 'D5SxJFL4gyQ' });
  });

  it('gives other https recordings a deterministic URL-based key', () => {
    const a = getRecordingIdentity('https://vimeo.com/123456/?b=2&a=1#t=5');
    const b = getRecordingIdentity('https://www.VIMEO.com/123456?a=1&b=2');
    expect(a.ok && b.ok && a.key).toBe(b.key);
    expect(a.key).toMatch(/^r-[0-9a-f]{12}$/);
    expect(getRecordingIdentity('https://vimeo.com/999').key).not.toBe(a.key);
  });

  it('rejects invalid recordings', () => {
    for (const value of ['', 'not a url', 'http://youtu.be/d5SxJFL4gyQ', 'https://www.youtube.com/watch?v=short', 'javascript:alert(1)']) {
      expect(getRecordingIdentity(value).ok).toBe(false);
    }
  });
});

describe('buildRecordingRoutes', () => {
  it('merges co-presenter files and keeps IDs differing only by case as separate pages', () => {
    const { routes, skipped } = buildRecordingRoutes([{
      eventSlug: 'november-recap',
      speakers: [
        speakerFile('alice', { name: 'Alice', github: 'alice', sessionTitle: 'Pairing', coSpeakers: ['bob'], recording: 'https://youtu.be/AbCdEfGhIjK', slides: 'https://example.com/s.pdf' }),
        speakerFile('bob', { name: 'Bob', github: 'bob', sessionTitle: 'pairing!', recording: 'https://www.youtube.com/watch?v=AbCdEfGhIjK&t=1' }),
        speakerFile('carol', { name: 'Carol', github: 'carol', sessionTitle: 'Other', recording: 'https://youtu.be/abcdefghijk' }),
      ],
    }]);
    expect(skipped).toEqual([]);
    expect(routes.map((route) => route.path)).toEqual([
      '/recordings/november-recap/AbCdEfGhIjK/',
      '/recordings/november-recap/abcdefghijk/',
    ]);
    expect(routes[0].speakers).toEqual(['Alice', 'Bob']);
    expect(routes[0].resources).toEqual([{ label: 'Slides', href: 'https://example.com/s.pdf' }]);
    expect(routes[0].canonicalUrl).toBe('https://hackmum.in/recordings/november-recap/AbCdEfGhIjK/');
  });

  it('collects links and archive folders from co-presenter files without a recording field', () => {
    const { routes } = buildRecordingRoutes([{
      eventSlug: 'november-recap',
      speakers: [
        speakerFile('alice', {
          name: 'Alice',
          github: 'alice',
          sessionTitle: 'Pairing',
          coSpeakers: ['bob'],
          recording: 'https://youtu.be/AbCdEfGhIjK',
        }),
        speakerFile('bob', {
          name: 'Bob',
          github: 'bob',
          sessionTitle: 'Pairing!',
          slides: 'http://example.com/slides.pdf',
          repository: 'https://github.com/example/project',
        }),
      ],
    }]);
    expect(routes).toHaveLength(1);
    expect(routes[0].speakers).toEqual(['Alice', 'Bob']);
    expect(routes[0].resources).toEqual([
      { label: 'Slides', href: 'http://example.com/slides.pdf' },
      { label: 'Repository', href: 'https://github.com/example/project' },
    ]);
    expect(routes[0].speakerArchiveLinks.map((link) => link.href)).toEqual([
      `${TREE}/alice`,
      `${TREE}/bob`,
    ]);
  });

  it('skips invalid and ambiguous recordings instead of overwriting pages', () => {
    const { routes, skipped } = buildRecordingRoutes([
      { eventSlug: 'e1', speakers: [
        speakerFile('x', { name: 'X', sessionTitle: 'Talk X', recording: 'https://youtu.be/AAAAAAAAAAA' }),
        speakerFile('y', { name: 'Y', sessionTitle: 'Talk Y', recording: 'https://youtu.be/AAAAAAAAAAA' }),
        speakerFile('z', { name: 'Z', sessionTitle: 'Talk Z', recording: 'ftp://example.com/video' }),
        speakerFile('n', { name: 'N', recording: 'https://youtu.be/BBBBBBBBBBB' }),
      ] },
      { eventSlug: 'e2', speakers: [
        speakerFile('ok', { name: 'Ok', sessionTitle: 'Fine', recording: 'https://youtu.be/CCCCCCCCCCC' }),
      ] },
    ]);
    expect(routes.map((route) => route.key)).toEqual(['CCCCCCCCCCC']);
    expect(skipped.map((issue) => issue.reason)).toEqual(expect.arrayContaining([
      'recording must use https',
      'session has no sessionTitle',
      'recording key "AAAAAAAAAAA" is claimed by 2 different sessions',
    ]));
    expect(skipped).toHaveLength(4);
  });

  it('renders a sitemap of exactly the route URLs', () => {
    const { routes } = buildRecordingRoutes([{ eventSlug: 'e', speakers: [
      speakerFile('a', { name: 'A', sessionTitle: 'T & U', recording: 'https://youtu.be/AAAAAAAAAAA' }),
    ] }]);
    const xml = renderRecordingSitemap(routes);
    expect(xml.match(/<loc>/g)).toHaveLength(1);
    expect(xml).toContain('<loc>https://hackmum.in/recordings/e/AAAAAAAAAAA/</loc>');
  });
});

describe('active premiere resolution', () => {
  const events = (fields) => [{ eventSlug: 'november-recap', speakers: [speakerFile('santoshyadavdev', fields)] }];
  const base = {
    name: 'Santosh Yadav',
    github: 'santoshyadavdev',
    sessionTitle: "A Brief History of Code Review (And What's Next)",
    recording: 'https://youtu.be/d5SxJFL4gyQ?si=share',
  };

  it('resolves exactly one page, matching curly apostrophes, punctuation and whitespace', () => {
    const result = buildRecordingRoutes(events({ ...base, sessionTitle: '  A brief history of code review — (and what’s next)  ' }));
    const route = resolveActivePremiereRoute(result, premiere, ['november-recap']);
    expect(route.path).toBe('/recordings/november-recap/d5SxJFL4gyQ/');
    expect(getPremiereRecordingPath(premiere)).toBe(route.path);
  });

  it('uses aliases when the archive renames the session', () => {
    const result = buildRecordingRoutes(events({ ...base, sessionTitle: 'Code Review: Past and Future' }));
    expect(() => resolveActivePremiereRoute(result, premiere, ['november-recap'])).toThrow(/exactly one/);
    expect(resolveActivePremiereRoute(result, { ...premiere, sessionTitleAliases: ['Code review — past and future!'] }, ['november-recap']).key)
      .toBe('d5SxJFL4gyQ');
  });

  it('fails when the active recording is missing, invalid, ambiguous, or a different video', () => {
    const scanned = ['november-recap'];
    expect(() => resolveActivePremiereRoute(buildRecordingRoutes(events({ ...base, recording: undefined })), premiere, scanned))
      .toThrow(/found 0/);
    expect(() => resolveActivePremiereRoute(buildRecordingRoutes(events({ ...base, recording: 'https://youtu.be/bad' })), premiere, scanned))
      .toThrow(/invalid or ambiguous/);
    expect(() => resolveActivePremiereRoute(buildRecordingRoutes(events({ ...base, recording: 'https://youtu.be/D5SxJFL4gyQ' })), premiere, scanned))
      .toThrow(/does not match watchUrl/);
    expect(() => resolveActivePremiereRoute(buildRecordingRoutes([
      ...events(base),
      { eventSlug: 'other', speakers: [speakerFile('dup', { name: 'Dup', sessionTitle: 'Dup', recording: base.recording })] },
    ]), premiere, [...scanned, 'other'])).toThrow(/invalid or ambiguous/);
    expect(() => resolveActivePremiereRoute(buildRecordingRoutes(events(base)), premiere, []))
      .toThrow(/speakersUrl/);
  });

  it('ignores a disabled premiere', () => {
    expect(resolveActivePremiereRoute(buildRecordingRoutes([]), { ...premiere, enabled: false }, [])).toBeNull();
    expect(getPremiereRecordingPath({ ...premiere, enabled: false })).toBeNull();
  });

  it('compares site paths regardless of trailing slash', () => {
    expect(isSameSitePath('/recordings/november-recap/d5SxJFL4gyQ', '/recordings/november-recap/d5SxJFL4gyQ/')).toBe(true);
    expect(isSameSitePath('/recordings/november-recap/D5SxJFL4gyQ/', '/recordings/november-recap/d5SxJFL4gyQ/')).toBe(false);
    expect(isSameSitePath('/', null)).toBe(false);
  });
});

describe('loadRecordings', () => {
  it('builds active and unrelated pages and warns about skipped unrelated recordings', async () => {
    const fetchImpl = archiveFetch({
      [API]: json([{ name: 'santoshyadavdev', type: 'dir' }, { name: 'zed', type: 'dir' }]),
      [`${RAW}/santoshyadavdev/speaker.md`]: new Response(santosh),
      [`${RAW}/zed/speaker.md`]: new Response(speakerMd('name: Zed\nsessionTitle: Zed talk\nrecording: not-a-url')),
    });
    const warn = vi.fn();
    const loaded = await loadRecordings(
      [{ slug: 'november-recap', speakersUrl: TREE }, { slug: 'no-archive' }],
      premiere,
      fetchImpl,
      warn
    );
    expect(loaded.routes.map((route) => route.path)).toEqual(['/recordings/november-recap/d5SxJFL4gyQ/']);
    expect(loaded.activeRoute?.title).toBe(premiere.sessionTitle);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('zed/speaker.md ("Zed talk"): recording is not an absolute URL'));
  });

  it('fails the build when retrieval is incomplete', async () => {
    const fetchImpl = archiveFetch({ [API]: () => new Response('[', { status: 200 }) });
    await expect(loadRecordings([{ slug: 'november-recap', speakersUrl: TREE }], premiere, fetchImpl, vi.fn()))
      .rejects.toBeInstanceOf(ArchiveRetrievalError);
  });
});

import { describe, expect, it, beforeEach } from 'vitest';
import {
  clearArchiveEnrichmentCache,
  enrichPastEventFromArchive,
  getArchiveEventMetadata,
  getArchiveLinks,
  getArchiveRawFileUrl,
  getArchiveSpeakerResources,
  getExternalMediaLinks,
  getGitHubArchivePhotoImages,
  getGitHubContentsApiUrl,
  isCommunityArchivePath,
  isIngestibleArchiveUrl,
  isSafeArchiveUrl,
  isSafeRawArchiveUrl,
  isSupportedPhotoFile,
  isUnsupportedYamlScalar,
  mergeSpeakerResources,
  parseArchiveDate,
  parseSimpleYamlMapping,
  parseSpeakerFrontmatter,
  speakerResourcesFromFrontmatter,
  groupResourcesBySession,
  getSessionGroupKey,
  isEventLevelResource,
  isSessionCreditOnly,
  resolveSpeakerResourceUrls,
  getResourceChipLabel,
} from '../pastEventArchive';
import { getPastEventGalleryHref } from '../pastEventGallery';

const archiveUrl =
  'https://github.com/HackerspaceMumbai/events/tree/main/events/2026/2026-09-05-github-copilot-dev-days-mumbai';

describe('pastEventArchive', () => {
  beforeEach(() => {
    clearArchiveEnrichmentCache();
  });
  it('allows only canonical HackerspaceMumbai events GitHub URLs', () => {
    expect(isSafeArchiveUrl(archiveUrl)).toBe(true);
    expect(isSafeArchiveUrl('https://github.com/HackerspaceMumbai/events')).toBe(true);
    expect(isSafeArchiveUrl('https://github.com/HackerspaceMumbai/blog')).toBe(false);
    expect(isSafeArchiveUrl('http://github.com/HackerspaceMumbai/events')).toBe(false);
    expect(isSafeArchiveUrl('javascript:alert(1)')).toBe(false);
  });

  it('allows only canonical raw GitHub image URLs', () => {
    expect(
      isSafeRawArchiveUrl(
        'https://raw.githubusercontent.com/HackerspaceMumbai/events/main/events/2026/photo.jpg'
      )
    ).toBe(true);
    expect(
      isSafeRawArchiveUrl(
        'https://raw.githubusercontent.com/HackerspaceMumbai/blog/main/events/2026/photo.jpg'
      )
    ).toBe(false);
  });

  it('returns labeled archive links in display order', () => {
    expect(
      getArchiveLinks({
        archiveUrl,
        photosUrl: `${archiveUrl}/media/photos`,
        recapUrl: `${archiveUrl}/recap.md`,
        communityUrl: `${archiveUrl}/community`,
      })
    ).toEqual([
      { label: 'Canonical Archive', href: archiveUrl },
      { label: 'Photos', href: `${archiveUrl}/media/photos` },
      { label: 'Recap', href: `${archiveUrl}/recap.md` },
      { label: 'Community Contributions', href: `${archiveUrl}/community` },
    ]);
  });

  it('prioritizes direct photos and videos links for external gallery fallback', () => {
    expect(
      getExternalMediaLinks({
        archiveUrl,
        mediaUrl: `${archiveUrl}/media`,
        photosUrl: `${archiveUrl}/media/photos`,
        videosUrl: `${archiveUrl}/media/videos`,
      })
    ).toEqual([
      { label: 'Browse Photos', href: `${archiveUrl}/media/photos` },
      { label: 'Browse Videos', href: `${archiveUrl}/media/videos` },
      { label: 'Open Media Archive', href: `${archiveUrl}/media` },
      { label: 'Open Event Archive', href: archiveUrl },
    ]);
  });

  it('shows gallery links only when the event has local photos or a safe media archive', () => {
    expect(getPastEventGalleryHref('november-2026-github-universe-recap-mumbai')).toBeUndefined();
    expect(getPastEventGalleryHref('april-2026-github-copilot-dev-days')).toBe(
      '/past-events/april-2026-github-copilot-dev-days/gallery/'
    );
    expect(getPastEventGalleryHref('archive-event', { archiveUrl })).toBe(
      '/past-events/archive-event/gallery/'
    );
    expect(getPastEventGalleryHref('archive-event', { archiveUrl: 'https://example.com/events' })).toBeUndefined();
    expect(getPastEventGalleryHref(undefined, { archiveUrl })).toBeUndefined();
  });

  it('converts a canonical GitHub tree URL to a contents API URL', () => {
    expect(getGitHubContentsApiUrl(`${archiveUrl}/media/photos`)).toBe(
      'https://api.github.com/repos/HackerspaceMumbai/events/contents/events/2026/2026-09-05-github-copilot-dev-days-mumbai/media/photos?ref=main'
    );
    expect(getGitHubContentsApiUrl('https://github.com/HackerspaceMumbai/blog/tree/main/events')).toBeNull();
  });

  it('recognizes supported web photo formats', () => {
    expect(isSupportedPhotoFile('photo.JPG')).toBe(true);
    expect(isSupportedPhotoFile('photo.avif')).toBe(true);
    expect(isSupportedPhotoFile('notes.md')).toBe(false);
    expect(isSupportedPhotoFile('photo.heic')).toBe(false);
  });

  it('builds gallery images from canonical GitHub archive contents', async () => {
    const fetchImpl = async () => ({
      ok: true,
      json: async () => [
        {
          name: 'b-photo.jpg',
          type: 'file',
          download_url:
            'https://raw.githubusercontent.com/HackerspaceMumbai/events/main/events/2026/b-photo.jpg',
        },
        {
          name: 'a-photo.png',
          type: 'file',
          download_url:
            'https://raw.githubusercontent.com/HackerspaceMumbai/events/main/events/2026/a-photo.png',
        },
        {
          name: 'notes.md',
          type: 'file',
          download_url:
            'https://raw.githubusercontent.com/HackerspaceMumbai/events/main/events/2026/notes.md',
        },
      ],
    });

    await expect(
      getGitHubArchivePhotoImages(`${archiveUrl}/media/photos`, 'Dev Days', fetchImpl)
    ).resolves.toEqual([
      {
        src: 'https://raw.githubusercontent.com/HackerspaceMumbai/events/main/events/2026/a-photo.png',
        alt: 'Dev Days - a-photo.png',
      },
      {
        src: 'https://raw.githubusercontent.com/HackerspaceMumbai/events/main/events/2026/b-photo.jpg',
        alt: 'Dev Days - b-photo.jpg',
      },
    ]);
  });

  it('falls back to an empty gallery when GitHub archive photo discovery fails', async () => {
    const fetchImpl = async () => {
      throw new Error('Network unavailable');
    };

    await expect(
      getGitHubArchivePhotoImages(`${archiveUrl}/media/photos`, 'Dev Days', fetchImpl)
    ).resolves.toEqual([]);
  });

  it('falls back to an empty gallery when the archive response has invalid JSON', async () => {
    const fetchImpl = async () => ({
      ok: true,
      json: async () => {
        throw new Error('Invalid JSON');
      },
    });

    await expect(
      getGitHubArchivePhotoImages(`${archiveUrl}/media/photos`, 'Dev Days', fetchImpl)
    ).resolves.toEqual([]);
  });

  it('ignores malformed entries in a successful archive response', async () => {
    const fetchImpl = async () => ({
      ok: true,
      json: async () => [
        null,
        { name: 'missing-type.jpg', download_url: 'https://example.com/photo.jpg' },
        { type: 'file', download_url: 'https://example.com/photo.jpg' },
        {
          name: 'valid.jpg',
          type: 'file',
          download_url:
            'https://raw.githubusercontent.com/HackerspaceMumbai/events/main/events/2026/valid.jpg',
        },
      ],
    });

    await expect(
      getGitHubArchivePhotoImages(`${archiveUrl}/media/photos`, 'Dev Days', fetchImpl)
    ).resolves.toEqual([
      {
        src: 'https://raw.githubusercontent.com/HackerspaceMumbai/events/main/events/2026/valid.jpg',
        alt: 'Dev Days - valid.jpg',
      },
    ]);
  });

  it('builds raw archive file URLs for event.yml and speaker.md', () => {
    expect(getArchiveRawFileUrl(archiveUrl, 'event.yml')).toBe(
      'https://raw.githubusercontent.com/HackerspaceMumbai/events/main/events/2026/2026-09-05-github-copilot-dev-days-mumbai/event.yml'
    );
    expect(getArchiveRawFileUrl(`${archiveUrl}/speakers`, 'anxkhn/speaker.md')).toBe(
      'https://raw.githubusercontent.com/HackerspaceMumbai/events/main/events/2026/2026-09-05-github-copilot-dev-days-mumbai/speakers/anxkhn/speaker.md'
    );
    expect(getArchiveRawFileUrl('https://github.com/HackerspaceMumbai/blog/tree/main/x', 'a.yml')).toBeNull();
  });

  it('rejects community paths for ingest while still allowing browse links', () => {
    const communityUrl = `${archiveUrl}/community`;
    expect(isCommunityArchivePath(communityUrl)).toBe(true);
    expect(isIngestibleArchiveUrl(communityUrl)).toBe(false);
    expect(isIngestibleArchiveUrl(`${archiveUrl}/speakers`)).toBe(true);
    expect(getGitHubContentsApiUrl(communityUrl)).toBeNull();
    expect(getArchiveRawFileUrl(communityUrl, 'notes.md')).toBeNull();
    expect(getArchiveRawFileUrl(archiveUrl, 'community/notes.md')).toBeNull();
    expect(
      getArchiveLinks({
        archiveUrl,
        communityUrl,
      })
    ).toEqual([
      { label: 'Canonical Archive', href: archiveUrl },
      { label: 'Community Contributions', href: communityUrl },
    ]);
  });

  it('skips YAML block scalar markers so they cannot override local metadata', () => {
    expect(
      parseSimpleYamlMapping(`title: Keep me
description: |
status: |
`)
    ).toEqual({ title: 'Keep me' });
    expect(
      parseSimpleYamlMapping(`title: Keep me
description: | # folded block
status: > # also folded
`)
    ).toEqual({ title: 'Keep me' });
    expect(isUnsupportedYamlScalar('|')).toBe(true);
    expect(isUnsupportedYamlScalar('>-')).toBe(true);
    expect(isUnsupportedYamlScalar('| # comment')).toBe(true);
    expect(isUnsupportedYamlScalar('> # comment')).toBe(true);
    expect(isUnsupportedYamlScalar('plain text')).toBe(false);
  });

  it('fetches speaker.md files concurrently', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const fetchImpl = async (url) => {
      if (String(url).includes('/contents/') && String(url).includes('/speakers')) {
        return {
          ok: true,
          json: async () => [
            { name: 'anshul2209', type: 'dir' },
            { name: 'zpratikpathak', type: 'dir' },
          ],
        };
      }
      if (String(url).endsWith('/speaker.md')) {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 30));
        inFlight -= 1;
        const name = String(url).includes('anshul') ? 'Anshul' : 'Pratik';
        return {
          ok: true,
          text: async () => `---
name: ${name}
sessionTitle: Talk
slides: https://example.com/${name.toLowerCase()}.pdf
---
`,
        };
      }
      return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
    };

    const resources = await getArchiveSpeakerResources(`${archiveUrl}/speakers`, fetchImpl);
    expect(maxInFlight).toBeGreaterThan(1);
    expect(resources).toHaveLength(2);
  });

  it('does not cache failed archive metadata loads', async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      if (calls === 1) {
        return { ok: false, status: 503, text: async () => '' };
      }
      return {
        ok: true,
        text: async () => 'title: Recovered\ndate: 2026-09-05\n',
      };
    };

    await expect(getArchiveEventMetadata(archiveUrl, fetchImpl)).resolves.toBeNull();
    await expect(getArchiveEventMetadata(archiveUrl, fetchImpl)).resolves.toMatchObject({
      title: 'Recovered',
    });
    expect(calls).toBe(2);
  });

  it('retries speaker.md after a partial fetch failure', async () => {
    let speakerCalls = 0;
    const fetchImpl = async (url) => {
      if (String(url).includes('/contents/') && String(url).includes('/speakers')) {
        return {
          ok: true,
          json: async () => [{ name: 'anshul2209', type: 'dir' }],
        };
      }
      if (String(url).endsWith('/speaker.md')) {
        speakerCalls += 1;
        if (speakerCalls === 1) {
          return { ok: false, status: 503, text: async () => '' };
        }
        return {
          ok: true,
          text: async () => `---
name: Anshul
sessionTitle: Talk
slides: https://example.com/anshul.pdf
---
`,
        };
      }
      return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
    };

    await expect(getArchiveSpeakerResources(`${archiveUrl}/speakers`, fetchImpl)).resolves.toEqual([]);
    await expect(getArchiveSpeakerResources(`${archiveUrl}/speakers`, fetchImpl)).resolves.toEqual([
      {
        speakerName: 'Anshul',
        speakerGithub: 'anshul2209',
        sessionTitle: 'Talk',
        resourceTitle: 'Talk — Slides',
        resourceUrl: 'https://example.com/anshul.pdf',
        resourceType: 'slides',
      },
    ]);
    expect(speakerCalls).toBe(2);
  });

  it('parses speaker frontmatter and maps resource URLs', () => {
    const fields = parseSpeakerFrontmatter(`---
name: Anas Khan
sessionTitle: One Interface, Infinite Agents
github: anxkhn
slides: https://speakerdeck.com/example/deck
repository: https://github.com/example/session
recording: https://youtube.com/watch?v=example
---

# Body
`);

    expect(fields.name).toBe('Anas Khan');
    expect(speakerResourcesFromFrontmatter(fields)).toEqual([
      {
        speakerName: 'Anas Khan',
        speakerGithub: 'anxkhn',
        sessionTitle: 'One Interface, Infinite Agents',
        resourceTitle: 'One Interface, Infinite Agents — Slides',
        resourceUrl: 'https://speakerdeck.com/example/deck',
        resourceType: 'slides',
      },
      {
        speakerName: 'Anas Khan',
        speakerGithub: 'anxkhn',
        sessionTitle: 'One Interface, Infinite Agents',
        resourceTitle: 'One Interface, Infinite Agents — Repository',
        resourceUrl: 'https://github.com/example/session',
        resourceType: 'github',
      },
      {
        speakerName: 'Anas Khan',
        speakerGithub: 'anxkhn',
        sessionTitle: 'One Interface, Infinite Agents',
        resourceTitle: 'One Interface, Infinite Agents — Recording',
        resourceUrl: 'https://youtube.com/watch?v=example',
        resourceType: 'recording',
      },
    ]);
  });

  it('preserves sessionTitle and groups multiple resources under one session', () => {
    const grouped = groupResourcesBySession([
      {
        speakerName: 'Alham Shakeel Ahmed Ansari',
        sessionTitle: 'Copilot in the Classroom',
        resourceTitle: 'Copilot in the Classroom — Slides',
        resourceUrl: 'https://example.com/slides',
        resourceType: 'slides',
      },
      {
        speakerName: 'Alham Shakeel Ahmed Ansari',
        sessionTitle: 'Copilot in the Classroom',
        resourceTitle: 'Copilot in the Classroom — Recording',
        resourceUrl: 'https://example.com/recording',
        resourceType: 'recording',
      },
      {
        speakerName: 'Anas Khan',
        sessionTitle: 'One Interface, Infinite Agents',
        resourceTitle: 'One Interface, Infinite Agents — Repository',
        resourceUrl: 'https://github.com/example/omnigent',
        resourceType: 'github',
      },
      {
        speakerName: 'Event Archive',
        resourceTitle: 'GitHub Copilot Dev Days Mumbai canonical archive',
        resourceUrl: archiveUrl,
        resourceType: 'github',
      },
    ]);

    expect(grouped).toHaveLength(2);
    expect(grouped[0]).toMatchObject({
      title: 'Copilot in the Classroom',
      speakers: ['Alham Shakeel Ahmed Ansari'],
    });
    expect(grouped[0].resources).toHaveLength(2);
    expect(grouped[1].title).toBe('One Interface, Infinite Agents');
    expect(isEventLevelResource({
      speakerName: 'Event Archive',
      resourceTitle: 'canonical archive',
      resourceUrl: archiveUrl,
      resourceType: 'github',
    })).toBe(true);
    expect(getSessionGroupKey({
      speakerName: 'Anshul',
      resourceTitle: 'Caching at the Gateway — Slides',
      resourceUrl: 'https://example.com/x',
      resourceType: 'slides',
    })).toBe('Caching at the Gateway');
    expect(getResourceChipLabel('github')).toBe('Repository');
  });

  it('parses nested sessions, YAML quoting, folded titles and per-session co-presenters', () => {
    const fields = parseSpeakerFrontmatter(`---
name: 'Alice O''Brien'
github: alice
sessionTitle: "First: session" # first talk
coSpeakers: [bob]
slides: https://example.com/shared.pdf
additionalSessions:
  - sessionTitle: >-
      Second
      session
    coSpeakers:
      - carol
    recording: https://example.com/second
  - sessionTitle: Solo
    slides: https://example.com/shared.pdf
---
`);
    const resources = speakerResourcesFromFrontmatter(fields);
    expect(resources.map((resource) => [resource.sessionTitle, resource.coSpeakers])).toEqual([
      ['First: session', ['bob']],
      ['Second session', ['carol']],
      ['Solo', undefined],
    ]);
    expect(resources[0]).toMatchObject({ speakerName: "Alice O'Brien", speakerGithub: 'alice' });
    expect(groupResourcesBySession(mergeSpeakerResources(resources))).toHaveLength(3);
  });

  it('merges normalized sessions and presenter credits before deduplicating shared links', () => {
    const resources = mergeSpeakerResources([
      {
        speakerName: 'Alice', speakerGithub: 'alice', coSpeakers: ['@BOB', 'bob'],
        sessionTitle: 'Building  Agents', resourceTitle: 'Slides',
        resourceType: 'slides', resourceUrl: 'https://example.com/shared',
      },
      {
        speakerName: 'Bob Smith', speakerGithub: 'bob', coSpeakers: ['alice'],
        sessionTitle: ' building agents ', resourceTitle: 'Slides',
        resourceType: 'slides', resourceUrl: 'https://example.com/shared',
      },
    ]);
    expect(resources).toHaveLength(2);
    const groups = groupResourcesBySession(resources);
    expect(groups).toHaveLength(1);
    expect(groups[0].speakers).toEqual(['Alice', 'Bob Smith']);
    expect(groups[0].resources).toHaveLength(1);
    expect(groups[0].title).toBe('Building  Agents');
  });

  it('lets archive rows supersede stale local links and keeps the first real speaker name', () => {
    const archive = [
      {
        speakerName: 'Bob Smith', speakerGithub: 'bob', sessionTitle: 'New title',
        resourceTitle: 'Slides', resourceType: 'slides', resourceUrl: 'https://example.com/deck',
      },
      {
        speakerName: 'Carol', speakerGithub: 'carol', sessionTitle: 'Other talk',
        resourceTitle: 'Slides', resourceType: 'slides', resourceUrl: 'https://example.com/deck',
      },
    ];
    const local = [
      {
        speakerName: 'bob', speakerGithub: 'bob', sessionTitle: 'Old title',
        resourceTitle: 'Slides', resourceType: 'slides', resourceUrl: 'https://example.com/deck',
      },
      {
        speakerName: 'bob', speakerGithub: 'bob', sessionTitle: 'Local only',
        resourceTitle: 'Video', resourceType: 'video', resourceUrl: 'https://example.com/local',
      },
      {
        speakerName: 'Legacy', resourceTitle: 'Slides', resourceType: 'slides',
        resourceUrl: 'https://example.com/deck',
      },
      {
        speakerName: 'Dave', speakerGithub: 'dave', sessionTitle: 'Distinct talk',
        resourceTitle: 'Slides', resourceType: 'slides', resourceUrl: 'https://example.com/deck',
      },
    ];
    const merged = mergeSpeakerResources(archive, local);
    expect(merged.map((resource) => resource.sessionTitle)).toEqual([
      'New title', 'Other talk', 'Local only', 'Distinct talk',
    ]);
    const groups = groupResourcesBySession(merged);
    expect(groups.map((group) => group.speakers)).toEqual([['Bob Smith'], ['Carol'], ['Bob Smith'], ['Dave']]);
  });

  it('resolves names from resource-free speaker files and credits unmerged co-presenters', async () => {
    const speakerFiles = {
      alice: `---
name: Alice
github: alice
sessionTitle: Joint session
coSpeakers: [bob, missing]
slides: https://example.com/shared
additionalSessions:
  - sessionTitle: Solo session
    recording: https://example.com/solo
---
`,
      bob: `---
name: Bob Smith
github: bob
sessionTitle: Joint session
coSpeakers: [alice]
---
`,
    };
    const fetchImpl = async (url) => String(url).includes('/contents/')
      ? { ok: true, json: async () => Object.keys(speakerFiles).map((name) => ({ name, type: 'dir' })) }
      : { ok: true, text: async () => speakerFiles[String(url).includes('/alice/') ? 'alice' : 'bob'] };
    const resources = await getArchiveSpeakerResources(`${archiveUrl}/speakers`, fetchImpl);
    const groups = groupResourcesBySession(mergeSpeakerResources(resources));
    expect(groups).toHaveLength(2);
    expect(groups[0].speakers).toEqual(['Alice', 'Bob Smith', 'missing']);
    expect(groups[0].resources).toHaveLength(1);
    expect(groups[1].speakers).toEqual(['Alice']);
  });

  it('keeps resource-free sessions from the real multi-session archive shape as credits', async () => {
    const workshop = 'From Issue to PR: .NET × GitHub Copilot × Docker Sandboxes Workshop and Mini-Hackathon';
    const speakerFiles = {
      indcoder: `---
name: Augustine Correa
github: indcoder
sessionTitle: "GitHub Universe 2026 Recap: What's Next for Developers?"
additionalSessions:
  - sessionTitle: ".NET Conf 2026 Recap: What's New and Why It Matters"
  - sessionTitle: "${workshop}"
---
`,
      monali45: `---
name: Monali Nayak
github: monali45
sessionTitle: "Safe Agent Sandbox: Securing Autonomous AI Code Execution with Docker"
additionalSessions:
  - sessionTitle: "${workshop}"
    slides: https://example.com/workshop.pdf
---
`,
    };
    const fetchImpl = async (url) => {
      if (String(url).includes('/contents/')) {
        return { ok: true, json: async () => [
          { name: '.gitkeep', type: 'file' },
          ...Object.keys(speakerFiles).map((name) => ({ name, type: 'dir' })),
        ] };
      }
      const handle = Object.keys(speakerFiles).find((name) => String(url).includes(`/${name}/`));
      return { ok: true, text: async () => speakerFiles[handle] };
    };
    const resources = await getArchiveSpeakerResources(`${archiveUrl}/speakers`, fetchImpl);
    expect(resources.filter(isSessionCreditOnly).every((resource) =>
      resource.resourceUrl === '' && resource.resourceType === 'other'
    )).toBe(true);
    const groups = groupResourcesBySession(resolveSpeakerResourceUrls(mergeSpeakerResources(resources), 'event'));
    expect(groups.map((group) => [group.title, group.speakers, group.resources.length])).toEqual([
      ["GitHub Universe 2026 Recap: What's Next for Developers?", ['Augustine Correa'], 0],
      [".NET Conf 2026 Recap: What's New and Why It Matters", ['Augustine Correa'], 0],
      [workshop, ['Augustine Correa', 'Monali Nayak'], 1],
      ['Safe Agent Sandbox: Securing Autonomous AI Code Execution with Docker', ['Monali Nayak'], 0],
    ]);
    expect(groups[2].resources[0].resourceUrl).toBe('https://example.com/workshop.pdf');
    expect(speakerResourcesFromFrontmatter({ name: 'No Title' })).toEqual([]);
  });

  it('keeps Monali’s slides and starter pack on her solo #Nov26MTP card with or without the archive', async () => {
    const { readFile } = await import('node:fs/promises');
    const { resolve } = await import('node:path');
    const { parse } = await import('yaml');
    const markdown = await readFile(
      resolve(process.cwd(), 'src/content/pastEvents/november-2026-github-universe-recap-mumbai/index.md'),
      'utf8'
    );
    const { speakerResources: local, archiveLinks } = parse(markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/)[1]);
    const solo = 'Safe Agent Sandbox: Securing Autonomous AI Code Execution with Docker';
    const workshop = 'From Issue to PR: .NET × GitHub Copilot × Docker Sandboxes Workshop and Mini-Hackathon';
    const slidesUrl = 'https://raw.githubusercontent.com/HackerspaceMumbai/events/main/events/2026/2026-11-28-github-universe-2026-recap-mumbai/speakers/monali45/assets/safe-agent-sandbox.pdf';
    const monali = `---
name: Monali Nayak
github: monali45
sessionTitle: "${solo}"
slides: ${slidesUrl}
additionalSessions:
  - sessionTitle: "${workshop}"
    coSpeakers: [indcoder]
---
`;
    const cards = async (fetchImpl) => {
      clearArchiveEnrichmentCache();
      const { speakerResources } = await enrichPastEventFromArchive(
        { speakersUrl: archiveLinks.speakersUrl },
        { title: 't', date: '2026-11-28', location: 'l', description: 'd', speakerResources: local },
        fetchImpl
      );
      return Object.fromEntries(groupResourcesBySession(
        resolveSpeakerResourceUrls(speakerResources, 'november-2026-github-universe-recap-mumbai')
      ).map((group) => [group.title, group.resources.map((resource) => [resource.resourceType, resource.resourceUrl])]));
    };
    const expected = [
      ['slides', slidesUrl],
      ['documentation', expect.stringContaining('docker-sandboxes-starter-pack.md')],
    ];

    const offline = await cards(async () => ({ ok: false, status: 403 }));
    expect(offline[solo]).toEqual(expected);

    const online = await cards(async (url) => String(url).includes('/contents/')
      ? { ok: true, json: async () => [{ name: 'monali45', type: 'dir' }] }
      : { ok: true, text: async () => monali });
    expect(online[solo]).toEqual(expected);
    expect(online[workshop]).toEqual([]);
  });

  it('resolves renderable URLs while keeping credit rows and dropping unsafe links', () => {
    const credit = {
      speakerName: 'Alice', sessionTitle: 'Talk', resourceTitle: 'Talk',
      resourceUrl: '', resourceType: 'other',
    };
    expect(resolveSpeakerResourceUrls([
      credit,
      { ...credit, resourceTitle: 'Deck', resourceType: 'slides', resourceUrl: './resources/deck.pdf' },
      { ...credit, resourceTitle: 'Bad', resourceType: 'slides', resourceUrl: 'javascript:alert(1)' },
    ], 'nov-2026')).toEqual([
      credit,
      expect.objectContaining({ resourceUrl: '/content/past-events/nov-2026/resources/deck.pdf' }),
    ]);
  });

  it('optionally keeps legacy event-level rows for cards without an archive footer', () => {
    const legacy = [{
      speakerName: 'Event Archive',
      resourceTitle: 'Meetup canonical archive',
      resourceUrl: archiveUrl,
      resourceType: 'github',
    }];
    expect(groupResourcesBySession(legacy)).toEqual([]);
    expect(groupResourcesBySession(legacy, { includeEventLevel: true })).toEqual([
      expect.objectContaining({ speakers: ['Event Archive'], resources: legacy }),
    ]);
  });

  it('rejects malformed speaker structures and retries invalid YAML without losing local resources', async () => {
    expect(() => parseSpeakerFrontmatter('---\ncoSpeakers: bob\n---')).toThrow(/coSpeakers/);
    expect(() => parseSpeakerFrontmatter('---\nadditionalSessions: [false]\n---')).toThrow(/mapping/);
    let attempts = 0;
    const fetchImpl = async (url) => {
      if (String(url).includes('/contents/')) {
        return { ok: true, json: async () => [{ name: 'alice', type: 'dir' }] };
      }
      attempts += 1;
      return { ok: true, text: async () => attempts === 1
        ? '---\nadditionalSessions: [\n---'
        : '---\nname: Alice\nsessionTitle: Recovered\nslides: https://example.com/slides\n---' };
    };
    const local = [{
      speakerName: 'Local', resourceTitle: 'Local', resourceType: 'slides',
      resourceUrl: 'https://example.com/local',
    }];
    expect(mergeSpeakerResources(await getArchiveSpeakerResources(`${archiveUrl}/speakers`, fetchImpl), local))
      .toEqual(local);
    expect(await getArchiveSpeakerResources(`${archiveUrl}/speakers`, fetchImpl))
      .toEqual([expect.objectContaining({ sessionTitle: 'Recovered' })]);
    expect(attempts).toBe(2);
  });

  it('groups local resources that share a talk title without sessionTitle', () => {
    const grouped = groupResourcesBySession([
      {
        speakerName: 'Maninderjit Bindra',
        resourceTitle: 'From Root to Rootless',
        resourceUrl: './resources/root.pdf',
        resourceType: 'slides',
      },
      {
        speakerName: 'Maninderjit Bindra',
        resourceTitle: 'From Root to Rootless',
        resourceUrl: 'https://youtu.be/example',
        resourceType: 'video',
      },
    ]);

    expect(grouped).toEqual([
      {
        title: 'From Root to Rootless',
        speakers: ['Maninderjit Bindra'],
        description: undefined,
        resources: expect.any(Array),
      },
    ]);
    expect(grouped[0].resources).toHaveLength(2);
  });

  it('merges archive speaker resources ahead of local duplicates', () => {
    expect(
      mergeSpeakerResources(
        [
          {
            speakerName: 'A',
            resourceTitle: 'Archive slides',
            resourceUrl: 'https://example.com/slides',
            resourceType: 'slides',
          },
        ],
        [
          {
            speakerName: 'A',
            resourceTitle: 'Local slides',
            resourceUrl: 'https://example.com/slides',
            resourceType: 'slides',
          },
          {
            speakerName: 'Local',
            resourceTitle: 'Archive root',
            resourceUrl: 'https://github.com/HackerspaceMumbai/events',
            resourceType: 'github',
          },
        ]
      )
    ).toEqual([
      {
        speakerName: 'A',
        resourceTitle: 'Archive slides',
        resourceUrl: 'https://example.com/slides',
        resourceType: 'slides',
      },
      {
        speakerName: 'Local',
        resourceTitle: 'Archive root',
        resourceUrl: 'https://github.com/HackerspaceMumbai/events',
        resourceType: 'github',
      },
    ]);
  });

  it('enriches past events from archive event.yml and speaker.md at build time', async () => {
    const fetchImpl = async (url) => {
      if (String(url).includes('/contents/') && String(url).includes('/speakers')) {
        return {
          ok: true,
          json: async () => [{ name: 'anxkhn', type: 'dir' }],
        };
      }
      if (String(url).endsWith('/event.yml')) {
        return {
          ok: true,
          text: async () => `title: Archive Title
date: 2026-09-05
venue: Paytm Office
city: Mumbai
description: From event.yml
`,
        };
      }
      if (String(url).endsWith('/speaker.md')) {
        return {
          ok: true,
          text: async () => `---
name: Anas Khan
sessionTitle: Omnigent
slides: https://speakerdeck.com/example/deck
---
`,
        };
      }
      return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
    };

    await expect(
      enrichPastEventFromArchive(
        {
          archiveUrl,
          speakersUrl: `${archiveUrl}/speakers`,
        },
        {
          title: 'Local Title',
          date: new Date('2026-01-01T00:00:00'),
          location: 'Local Venue',
          description: 'Local description',
          speakerResources: [
            {
              speakerName: 'Local',
              resourceTitle: 'Local only',
              resourceUrl: 'https://example.com/local',
              resourceType: 'other',
            },
          ],
        },
        fetchImpl
      )
    ).resolves.toMatchObject({
      title: 'Archive Title',
      location: 'Paytm Office, Mumbai',
      description: 'From event.yml',
      date: new Date(Date.UTC(2026, 8, 5)),
      speakerResources: [
        {
          speakerName: 'Anas Khan',
          resourceUrl: 'https://speakerdeck.com/example/deck',
          resourceType: 'slides',
        },
        {
          speakerName: 'Local',
          resourceUrl: 'https://example.com/local',
          resourceType: 'other',
        },
      ],
    });
  });

  it('parses archive dates as UTC and rejects invalid calendar dates', () => {
    expect(parseArchiveDate('2026-09-05')).toEqual(new Date(Date.UTC(2026, 8, 5)));
    expect(parseArchiveDate('2026-02-30')).toBeUndefined();
    expect(parseArchiveDate('not-a-date')).toBeUndefined();
  });

  it('falls back to local past-event fields when archive enrichment fails', async () => {    const fetchImpl = async () => {
      throw new Error('offline');
    };

    await expect(
      enrichPastEventFromArchive(
        { archiveUrl, speakersUrl: `${archiveUrl}/speakers` },
        {
          title: 'Local Title',
          date: new Date('2026-01-01T00:00:00'),
          location: 'Local Venue',
          description: 'Local description',
          speakerResources: [],
        },
        fetchImpl
      )
    ).resolves.toMatchObject({
      title: 'Local Title',
      location: 'Local Venue',
      description: 'Local description',
      speakerResources: [],
    });
  });
});

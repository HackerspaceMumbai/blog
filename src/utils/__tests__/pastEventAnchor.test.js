import { describe, expect, it } from 'vitest';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  LEGACY_PAST_EVENT_HEADING_IDS,
  assertUniquePastEventIds,
  getPastEventAnchor,
  getPastEventHeadingId,
} from '../pastEventAnchor';

const months = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];

const contentIds = readdirSync(resolve(process.cwd(), 'src/content/pastEvents'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

const toIds = (id) => {
  const anchor = getPastEventAnchor(id);
  return { id, anchor, headingId: getPastEventHeadingId(id, anchor) };
};

describe('getPastEventAnchor', () => {
  it('strips only a leading <month>-<yyyy>- prefix', () => {
    for (const month of months) {
      expect(getPastEventAnchor(`${month}-2026-community-meetup`)).toBe('community-meetup');
    }
    expect(getPastEventAnchor('june-2026-build-localhost-mumbai/index')).toBe('build-localhost-mumbai');
    expect(getPastEventAnchor('community-june-2026-meetup')).toBe('community-june-2026-meetup');
    expect(getPastEventAnchor('2026-06-20-build-localhost-mumbai')).toBe('2026-06-20-build-localhost-mumbai');
  });

  it('prefers an explicit anchor and rejects unsafe values', () => {
    expect(getPastEventAnchor('june-2027-build-localhost-mumbai', 'build-localhost-mumbai-2027'))
      .toBe('build-localhost-mumbai-2027');
    expect(() => getPastEventAnchor('june-2026-x', 'Bad Anchor')).toThrow(/invalid anchor/);
    expect(() => getPastEventAnchor('june-2026-x', '')).toThrow(/invalid anchor/);
  });
});

describe('getPastEventHeadingId', () => {
  it('keeps the Copilot Dev Days legacy id pinned to September regardless of order', () => {
    const ids = ['april-2026-github-copilot-dev-days', 'september-2026-github-copilot-dev-days-mumbai'];
    const forward = ids.map(toIds);
    const reversed = [...ids].reverse().map(toIds);
    for (const result of [forward, reversed]) {
      const byId = Object.fromEntries(result.map((entry) => [entry.id, entry.headingId]));
      expect(byId['september-2026-github-copilot-dev-days-mumbai']).toBe('event-github-copilot-dev-days-mumbai');
      expect(byId['april-2026-github-copilot-dev-days']).toBe('github-copilot-dev-days-title');
    }
    expect(getPastEventHeadingId('april-2026-github-copilot-dev-days', 'some-override'))
      .toBe('github-copilot-dev-days-title');
  });

  it('preserves the published Build //localhost heading id', () => {
    expect(getPastEventHeadingId('june-2026-build-localhost-mumbai', 'build-localhost-mumbai'))
      .toBe('event-build-localhost-mumbai');
  });
});

describe('assertUniquePastEventIds', () => {
  it('fails when a newer event resolves to an existing anchor', () => {
    expect(() => assertUniquePastEventIds([
      toIds('june-2026-build-localhost-mumbai'),
      toIds('june-2027-build-localhost-mumbai'),
    ])).toThrow(/june-2027-build-localhost-mumbai.*build-localhost-mumbai.*add a unique `anchor`/);
  });

  it('fails on collisions with heading ids and reserved page ids', () => {
    expect(() => assertUniquePastEventIds([
      toIds('june-2026-build-localhost-mumbai'),
      { id: 'other', anchor: 'event-build-localhost-mumbai', headingId: 'other-title' },
    ])).toThrow(/event-build-localhost-mumbai/);
    expect(() => assertUniquePastEventIds([toIds('may-2026-past-events')])).toThrow(/\/past-events\/ page/);
  });
});

describe('past event content', () => {
  it('generates unique ids for every event and keeps legacy ids attached to real entries', () => {
    const generated = contentIds.map(toIds);
    expect(() => assertUniquePastEventIds(generated)).not.toThrow();
    expect(generated.find((entry) => entry.id === 'june-2026-build-localhost-mumbai').anchor)
      .toBe('build-localhost-mumbai');
    for (const id of Object.keys(LEGACY_PAST_EVENT_HEADING_IDS)) {
      expect(contentIds).toContain(id);
    }
  });
});

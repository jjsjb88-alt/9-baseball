import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import manifest from '../../docs/melee/enemy-roster/production/ASH-E02/manifest.json';
import display from '../../docs/melee/enemy-roster/production/projectiles.json';
import { ENEMIES } from '../../src/melee/campaign/route.js';
import { createEncounter } from '../../src/melee/engine/encounter.js';
import { analysePlan, commitTurn, createBattle, emptyPlan } from '../../src/melee/engine/index.js';
import {
  buildExchangeReview, NINE_ZONE_REVIEW_DECK, prepareNineZoneReview,
} from '../../src/melee/campaign/exchange-review.js';
import { compileTurn } from '../../src/melee/stage/timeline.js';
import {
  APPROVED_NINE_FRAME_COUNT, hasEarnedFullNine, withApprovedNineCinematic,
} from '../../src/melee/stage/approved-nine-cinematic.js';

const encounter = buildExchangeReview(
  createEncounter(ENEMIES['ASH-E02'], manifest, display['ASH-E02']), 9);
const create = () => prepareNineZoneReview(createBattle(18, {
  encounter, fighter: 'hero', expeditionDeck: NINE_ZONE_REVIEW_DECK, startDistance: 'close', fatigue: false,
}));
const play = (cards = 3) => {
  const battle = create();
  const covers = battle.hand.slice(0, cards).map((source, i) => ({ source, zone: [1, 4, 7][i] }));
  const plan = { ...emptyPlan(), covers };
  expect(analysePlan(battle, plan).valid).toBe(true);
  return commitTurn(battle, plan);
};
const cues = (timeline, type) => timeline.cues.filter((event) => event.type === type);

describe('approved original nine-zone animation integration', () => {
  it('preserves the 16 approved full-scene frames and stores a 4 by 4 atlas', () => {
    const bytes = readFileSync(new URL('../../assets/melee/final-nine/approved-nine-atlas.webp', import.meta.url));
    expect(bytes.length).toBeGreaterThan(550_000);
    expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
    expect(bytes.toString('ascii', 8, 12)).toBe('WEBP');
    expect(APPROVED_NINE_FRAME_COUNT).toBe(16);
    expect(createHash('sha256').update(bytes).digest('hex'))
      .toBe('2ebdbcfb572c2e493305029e32ddc8a6b7e398c14b14de506c534750d47313fa');
  });

  it('plays all sixteen storyboard poses only after nine ACTUAL catches of distinct real body zones', () => {
    const { events, state } = play(3);
    expect(hasEarnedFullNine(events)).toBe(true);
    expect(events.filter((e) => e.type === 'shot').every((e) => ['guard', 'parry'].includes(e.kind))).toBe(true);
    const original = compileTurn(events);
    const rendered = withApprovedNineCinematic(original, events);
    const frames = cues(rendered, 'approvedNine');
    expect(frames).toHaveLength(17);
    expect(frames.map(({ frame }) => frame)).toEqual([...Array(16).keys(), null]);
    expect(frames.slice(2, 11).map(({ zone }) => zone))
      .toEqual(events.filter((event) => event.type === 'shot').map((event) => event.zone));
    expect(frames.slice(2, 11).map(({ t }) => t)).toEqual(cues(original, 'contact').map(({ t }) => t));
    expect(frames.every((c, i) => !i || c.t >= frames[i - 1].t)).toBe(true);
    expect(rendered.cues.every((c, i) => !i || c.t >= rendered.cues[i - 1].t)).toBe(true);
    expect(rendered.duration).toBeGreaterThanOrEqual(original.duration);
    // A pre-rendered cinematic must never invent/modify a collision, a launch,
    // a save, HP, result or camera state.
    for (const type of ['ordnance', 'contact', 'hp', 'phase', 'pose', 'camera', 'result']) {
      expect(cues(rendered, type)).toEqual(cues(original, type));
    }
    expect(cues(rendered, 'hp').at(-1)).toMatchObject({ player: state.player.hp, enemy: state.enemy.hp });
  });

  it('cannot present the perfect chain on a missed body zone or an interrupted shot', () => {
    const { events, state } = play(2);
    expect(state.player.hp).toBeLessThan(100);
    expect(hasEarnedFullNine(events)).toBe(false);
    const script = compileTurn(events);
    expect(withApprovedNineCinematic(script, events)).toBe(script);
    const altered = play(3).events.map((e) => ({ ...e }));
    altered.find((e) => e.type === 'shot').kind = 'hit';
    expect(hasEarnedFullNine(altered)).toBe(false);
    expect(hasEarnedFullNine([...play(3).events, { type: 'cancel' }])).toBe(false);
  });

  it('does not animate the full-scene montage with reduced motion enabled', () => {
    const { events } = play(3);
    const script = compileTurn(events, { reducedMotion: true });
    expect(withApprovedNineCinematic(script, events, { reducedMotion: true })).toBe(script);
  });
});

import { describe, expect, it } from 'vitest';
import manifest from '../../docs/melee/enemy-roster/production/ASH-E02/manifest.json';
import display from '../../docs/melee/enemy-roster/production/projectiles.json';
import { ENEMIES } from '../../src/melee/campaign/route.js';
import { createEncounter } from '../../src/melee/engine/encounter.js';
import { analysePlan, commitTurn, createBattle, emptyPlan } from '../../src/melee/engine/index.js';
import {
  buildExchangeReview, EXCHANGE_REVIEW_DECK, NINE_ZONE_REVIEW_DECK,
  NINE_ZONE_REVIEW_ENERGY, NINE_ZONE_REVIEW_ORDER, prepareNineZoneReview,
} from '../../src/melee/campaign/exchange-review.js';
import { defenseBeats } from '../../src/melee/stage/defense-flow.js';
import { HERO_NINE_TRANSITIONS } from '../../src/melee/stage/hero-nine-choreography.js';
import { compileTurn } from '../../src/melee/stage/timeline.js';

const enemy = createEncounter(ENEMIES['ASH-E02'], manifest, display['ASH-E02']);
const rehearsal = buildExchangeReview(enemy, 9);
const newBattle = (deck) => createBattle(18, {
  encounter: rehearsal, fighter: 'hero', startDistance: 'close', expeditionDeck: deck, fatigue: false,
});
const shotEvents = (events) => events.filter((event) => event.type === 'shot');
const cues = (script, type) => script.cues.filter((cue) => cue.type === type);
const nineCards = (battle) => ({
  ...emptyPlan(),
  covers: battle.hand.map((source, index) => ({ source, zone: [1, 4, 7][index] })),
});

describe('actual engine nine-zone hero review', () => {
  it('uses the native three-shot releases to target each of the nine real zone IDs exactly once', () => {
    expect(enemy.patterns.some((pattern) => pattern.releases.length === 3)).toBe(true);
    expect(rehearsal.patterns).toHaveLength(3);
    expect(rehearsal.patterns.map(({ releases }) => releases.length)).toEqual([3, 3, 3]);
    expect(rehearsal.patterns.flatMap(({ zones }) => zones)).toEqual(NINE_ZONE_REVIEW_ORDER);
    expect([...NINE_ZONE_REVIEW_ORDER].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(rehearsal.hp).toBe(240);
    expect(enemy.hp).not.toBe(240); // never alters the expedition enemy
    const state = newBattle(NINE_ZONE_REVIEW_DECK);
    expect(state.intent.shots.map(({ zone }) => zone)).toEqual(NINE_ZONE_REVIEW_ORDER);
  });

  it('gets a valid three-row CONNECT plan, nine caught arrows, and an earned final accent', () => {
    const fresh = newBattle(NINE_ZONE_REVIEW_DECK);
    const battle = prepareNineZoneReview(fresh);
    expect(fresh.energy).toBe(3); // campaign tuning remains untouched
    expect(battle.energy).toBe(NINE_ZONE_REVIEW_ENERGY);
    expect(battle.hand).toHaveLength(3);
    expect(battle.hand.every((id) => battle.cards[id].kind === 'wide' && battle.cards[id].plus)).toBe(true);
    expect(new Set([...battle.hand, ...battle.deck])).toEqual(new Set([...fresh.hand, ...fresh.deck]));
    const plan = nineCards(battle);
    const analysis = analysePlan(battle, plan);
    expect(analysis).toMatchObject({ valid: true, cost: 6, covered: expect.any(Array) });
    expect(analysis.links).toEqual([[1, 4], [4, 7]]);
    expect(analysis.covered).toEqual(expect.arrayContaining([0, 1, 2, 3, 4, 5, 6, 7, 8]));
    const { events, state } = commitTurn(battle, plan);
    const shots = shotEvents(events);
    expect(shots.map(({ zone }) => zone)).toEqual(NINE_ZONE_REVIEW_ORDER);
    expect(shots.every((s) => ['guard', 'parry'].includes(s.kind) && s.covered)).toBe(true);
    expect(state.player.hp).toBe(100);
    expect(state.phase).toBe('plan');
    const beats = defenseBeats(events, events[0].defense);
    expect(beats.get(shots.at(-1))).toMatchObject({ count: 9, rhythm: 'close', fullNine: true });
    expect([...beats.values()].filter((b) => b.fullNine)).toHaveLength(1);

    const timeline = compileTurn(events);
    const contacts = cues(timeline, 'contact');
    const launches = cues(timeline, 'ordnance').filter((c) => !c.back);
    expect(contacts).toHaveLength(9);
    expect(launches).toHaveLength(9);
    expect(contacts.map(({ zone }) => zone)).toEqual(NINE_ZONE_REVIEW_ORDER);
    for (const [index, launch] of launches.entries()) {
      expect(contacts[index].t - launch.t).toBeCloseTo(launch.dur, 3);
    }
    expect(cues(timeline, 'label').map((cue) => cue.text)).toContain('9존 완전 방어!');
    expect(cues(timeline, 'hp').at(-1)).toMatchObject({ player: state.player.hp, enemy: state.enemy.hp });
    const reduced = compileTurn(events, { reducedMotion: true });
    for (const type of ['contact', 'ordnance', 'hp']) {
      expect(cues(reduced, type)).toEqual(cues(timeline, type));
    }
  });

  it('uses real authored hero mastery cels between actual shots, without altering contact or damage timing', () => {
    const battle = prepareNineZoneReview(newBattle(NINE_ZONE_REVIEW_DECK));
    const { events } = commitTurn(battle, nineCards(battle));
    const base = compileTurn(events);
    const art = compileTurn(events, { exchangeMoves: HERO_NINE_TRANSITIONS });
    const keyPoses = cues(art, 'pose').filter((c) =>
      c.actor === 'hero' && c.pose.startsWith('hero-mastery-'));
    expect(keyPoses.length).toBeGreaterThanOrEqual(9);
    expect(new Set(keyPoses.map((cue) => cue.pose.split('-').slice(0, 4).join('-'))).size).toBeGreaterThanOrEqual(2);
    for (const type of ['contact', 'ordnance', 'hp', 'phase']) {
      expect(cues(art, type)).toEqual(cues(base, type));
    }
    for (const contact of cues(art, 'contact')) {
      // The final ward is still the actual sprite socket at projectile impact;
      // mastery keyposes may animate anticipation but never steal contact.
      expect(cues(art, 'pose').filter((c) => c.actor === 'hero' && c.t <= contact.t).at(-1)?.pose)
        .toBe(`hero-ward-${contact.zone}`);
    }
    expect(cues(art, 'afterimage').some((c) => c.actor === 'hero')).toBe(true);
  });

  it('does not award the nine-zone crown if the player covers only two rows', () => {
    const battle = prepareNineZoneReview(newBattle(NINE_ZONE_REVIEW_DECK));
    const partial = { ...emptyPlan(), covers: nineCards(battle).covers.slice(0, 2) };
    expect(analysePlan(battle, partial).valid).toBe(true);
    const { events, state } = commitTurn(battle, partial);
    const shots = shotEvents(events);
    expect(shots).toHaveLength(9);
    expect(shots.some(({ kind, zone }) => kind === 'hit' && [6, 7, 8].includes(zone))).toBe(true);
    expect(state.player.hp).toBeLessThan(battle.player.hp);
    expect([...defenseBeats(events, events[0].defense).values()].some((beat) => beat.fullNine)).toBe(false);
    expect(cues(compileTurn(events), 'label').some(({ text }) => text === '9존 완전 방어!')).toBe(false);
  });

  it('retains the real basic-deck rules and offers the same aimed barrage for comparison', () => {
    const baseline = newBattle(EXCHANGE_REVIEW_DECK);
    expect(baseline.energy).toBe(3);
    expect(baseline.intent.shots.map(({ zone }) => zone)).toEqual(NINE_ZONE_REVIEW_ORDER);
    expect(() => prepareNineZoneReview(baseline)).toThrow(/three trained row guards/);
    expect(() => prepareNineZoneReview({ ...newBattle(NINE_ZONE_REVIEW_DECK), player: { fighter: 'ines' } }))
      .toThrow(/hero-only/);
  });
});

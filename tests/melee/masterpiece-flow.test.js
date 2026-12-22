import { describe, expect, it } from 'vitest';
import { FIGHTER_ART } from '../../src/melee/art/fighters.js';
import { battleArt } from '../../src/melee/art/repertoire.js';
import { applyMasterpieceFlow } from '../../src/melee/stage/masterpiece-flow.js';
import { compileTurn } from '../../src/melee/stage/timeline.js';

const flow = { frameCount: 75, blockFrames: [40, 36, 44, 24, 64, 4, 28, 52, 48] };
const contact = (t, zone, shot) => ({ t, type: 'contact', kind: 'guard', zone, shot, contactPose: `hero-ward-${zone}` });

describe('masterpiece flow preview', () => {
  it('advances forward through any zone order and lands on each block frame', () => {
    const zones = [8, 0, 5, 3, 7, 1, 6, 2, 4];
    const cues = zones.map((zone, i) => contact(1 + i, zone, i));
    cues.push(...zones.map((zone, i) => ({ t: 0.9 + i, type: 'pose', actor: 'hero', pose: `hero-ward-${zone}` })));
    applyMasterpieceFlow(cues, flow);
    const poses = cues.filter((c) => c.masterpieceFlow);
    const frames = poses.map((c) => Number(c.pose.slice('hero-flow-'.length)));
    for (let i = 1; i < frames.length; i++) {
      const step = (frames[i] - frames[i - 1] + 75) % 75;
      expect(step).toBeLessThan(38); // forward only, never a reverse jump
    }
    zones.forEach((zone, i) => {
      const at = poses.filter((c) => c.t === 1 + i).at(-1);
      expect(at.pose).toBe(`hero-flow-${flow.blockFrames[zone]}`);
      expect(cues.find((c) => c.type === 'contact' && c.shot === i).contactPose)
        .toBe(`hero-flow-${flow.blockFrames[zone]}`);
    });
  });

  it('registers 192-cell flow frames for hero and liv through battleArt', () => {
    for (const id of ['hero', 'liv']) {
      const art = battleArt(FIGHTER_ART[id]);
      expect(art.flowDefense.frameCount).toBe(75);
      expect(art.flowDefense.blockFrames).toHaveLength(9);
      expect(art.known('hero-flow-74')).toBe(true);
      const frame = art.frames.find((f) => f.key === 'flow:74');
      expect(frame).toMatchObject({ sheet: 'flow', cell: 192, pivot: [96, 160] });
      expect(art.clip('hero-flow-74')).toMatchObject({ row: 'flow' });
      const block = art.flowDefense.blockFrames[4];
      expect(art.contactMarks[`hero-flow-${block}`]).toHaveLength(2);
      expect(art.socketsAt('flow', block)).toHaveLength(9);
    }
    expect(FIGHTER_ART.karna.flowDefense).toBeUndefined();
  });

  it('only changes presentation when the preview spec is supplied', () => {
    const events = [
      { type: 'volley', turn: 1, distance: 'far', shots: 1, retreat: false },
      { type: 'shot', index: 0, zone: 4, red: false, profile: 'rush', kind: 'guard', chance: 0.35,
        precise: false, finisher: false, covered: true, playerDamage: 0, enemyDamage: 0,
        playerHp: 100, enemyHp: 120 },
    ];
    const plain = compileTurn(events, { liveDefense: battleArt(FIGHTER_ART.hero).liveDefense });
    expect(plain.cues.some((c) => c.pose?.startsWith('hero-flow-'))).toBe(false);
    const preview = compileTurn(events, {
      liveDefense: battleArt(FIGHTER_ART.hero).liveDefense,
      masterpieceFlow: FIGHTER_ART.hero.flowDefense,
    });
    const hit = preview.cues.find((c) => c.type === 'contact');
    const pose = preview.cues.filter((c) => c.type === 'pose' && c.actor === 'hero' && c.t <= hit.t).at(-1);
    expect(pose.pose).toBe(`hero-flow-${FIGHTER_ART.hero.flowDefense.blockFrames[4]}`);
    expect(preview.cues.filter((c) => c.type === 'hp')).toEqual(plain.cues.filter((c) => c.type === 'hp'));
  });
});

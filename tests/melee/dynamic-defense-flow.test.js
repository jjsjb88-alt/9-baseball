import { describe, expect, it } from 'vitest';
import { FIGHTER_ART } from '../../src/melee/art/fighters.js';
import { battleArt } from '../../src/melee/art/repertoire.js';
import { applyDynamicDefenseFlow } from '../../src/melee/stage/dynamic-defense-flow.js';
import { compileTurn } from '../../src/melee/stage/timeline.js';

const contact = (t, zone, shot) => ({ t, type: 'contact', kind: 'guard', zone, shot, contactPose: `hero-ward-${zone}` });

describe('dynamic defense flow preview', () => {
  it.each([
    ['hero', 101, [44, 35, 86, 49, 54, 81, 67, 76, 95]],
    ['liv', 100, [17, 38, 13, 41, 54, 65, 68, 73, 84]],
  ])('%s advances forward through any zone order and lands on each block frame', (id, frameCount, blockFrames) => {
    const flow = { frameCount, blockFrames };
    const zones = [8, 0, 5, 3, 7, 1, 6, 2, 4];
    const cues = zones.map((zone, i) => contact(1 + i, zone, i));
    cues.push(...zones.map((zone, i) => ({ t: 0.9 + i, type: 'pose', actor: 'hero', pose: `hero-ward-${zone}` })));
    applyDynamicDefenseFlow(cues, flow);
    const poses = cues.filter((c) => c.dynamicDefenseFlow);
    const frames = poses.map((c) => Number(c.pose.slice('hero-flow-'.length)));
    for (let i = 1; i < frames.length; i++) {
      const step = (frames[i] - frames[i - 1] + frameCount) % frameCount;
      expect(step).toBeLessThan(frameCount / 2); // forward only, never a reverse jump
    }
    zones.forEach((zone, i) => {
      const at = poses.filter((c) => c.t === 1 + i).at(-1);
      expect(at.pose).toBe(`hero-flow-${blockFrames[zone]}`);
      expect(cues.find((c) => c.type === 'contact' && c.shot === i).contactPose)
        .toBe(`hero-flow-${blockFrames[zone]}`);
    });
    expect(FIGHTER_ART[id].flowDefense.blockFrames).toEqual(blockFrames);
  });

  it('registers 192-cell defense frames for hero and liv through battleArt', () => {
    for (const [id, frameCount] of [['hero', 101], ['liv', 100]]) {
      const art = battleArt(FIGHTER_ART[id]);
      expect(art.flowDefense.frameCount).toBe(frameCount);
      expect(art.flowDefense.blockFrames).toHaveLength(9);
      expect(art.flowDefense.contacts).toHaveLength(9);
      const last = frameCount - 1;
      expect(art.known(`hero-flow-${last}`)).toBe(true);
      const frame = art.frames.find((f) => f.key === `flow:${last}`);
      expect(frame).toMatchObject({ sheet: 'flow', cell: 192, pivot: [96, 160] });
      expect(art.clip(`hero-flow-${last}`)).toMatchObject({ row: 'flow' });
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
      dynamicDefenseFlow: FIGHTER_ART.hero.flowDefense,
    });
    const hit = preview.cues.find((c) => c.type === 'contact');
    const pose = preview.cues.filter((c) => c.type === 'pose' && c.actor === 'hero' && c.t <= hit.t).at(-1);
    expect(pose.pose).toBe(`hero-flow-${FIGHTER_ART.hero.flowDefense.blockFrames[4]}`);
    expect(preview.cues.filter((c) => c.type === 'hp')).toEqual(plain.cues.filter((c) => c.type === 'hp'));
  });
});

// Dynamic defense-only continuous-motion flow for hero and liv.
//
// Defense-specific clips (facing the enemy, grounded, no jump/back-turn):
// hero 101 frames, liv 100 frames, 8 fps on a 192 px cell (pivot [96, 160])
// so weapons and hair/scarf/braid are not clipped. Ordinary combat is
// untouched: these poses are only cued when the ?defenseFlow=1 preview flag
// supplies flowDefense to compileTurn. Contacts were verified on the weapon
// (18/18 zones, alpha 255) and are registered in ordinary 160-cell
// coordinates so the stage's existing wardPoint/world math keeps working.
import heroMeta from '../../../assets/melee/defense-flow/hero-defense.json';
import livMeta from '../../../assets/melee/defense-flow/liv-defense.json';
import heroB64 from '../../../assets/melee/defense-flow/hero-defense.webp.b64?raw';
import livB64 from '../../../assets/melee/defense-flow/liv-defense.webp.b64?raw';

const PACKS = {
  hero: { meta: heroMeta, b64: heroB64 },
  liv: { meta: livMeta, b64: livB64 },
};

export const flowPose = (frame) => `hero-flow-${frame}`;

export function withFlowArt(art) {
  const pack = PACKS[art.id];
  if (!pack) return art;
  const { meta } = pack;
  const frames = [
    ...art.frames,
    ...Array.from({ length: meta.frames }, (_, i) => ({
      key: `flow:${i}`,
      x: (i % meta.cols) * meta.cell,
      y: Math.floor(i / meta.cols) * meta.cell,
      sheet: 'flow',
      cell: meta.cell,
      pivot: meta.pivot,
    })),
  ];
  const baseClip = art.clip.bind(art);
  const clip = (name) => {
    const match = /^hero-flow-(\d+)$/.exec(name);
    if (!match) return baseClip(name);
    const i = Number(match[1]) % meta.frames;
    const frame = frames[art.frames.length + i];
    return {
      name, row: 'flow', loop: false, next: null,
      frames: [{ i, x: frame.x, y: frame.y, d: meta.msPerFrame / 1000 }],
      total: meta.msPerFrame / 1000,
    };
  };
  // Flow drawings have no authored body sockets yet; aiming falls back to the
  // ready stance sockets instead of crashing sheet-wide socket audits.
  const readySockets = () => art.socketsStart('hero-ready');
  const socketsAt = (row, i) => row === 'flow' ? readySockets() : art.socketsAt(row, i);
  const socketsStart = (name) => /^hero-flow-\d+$/.test(name) ? readySockets() : art.socketsStart(name);
  const socketsFor = (name) => /^hero-flow-\d+$/.test(name) ? readySockets() : art.socketsFor(name);
  const contactMarks = { ...art.contactMarks };
  for (const zone of meta.zones) contactMarks[flowPose(zone.frame)] = zone.contactCell160;
  return {
    ...art,
    frames,
    clip,
    known: (name) => /^hero-flow-\d+$/.test(name) || art.known(name),
    socketsAt, socketsStart, socketsFor,
    contactMarks,
    flowUrl: `data:image/webp;base64,${pack.b64.replace(/\s+/g, '')}`,
    flowDefense: {
      frameCount: meta.frames,
      blockFrames: meta.zones.map((zone) => zone.frame),
      contacts: meta.zones.map((zone) => zone.contactCell160),
      effects: meta.effects,
    },
  };
}

import bodies from '../../../assets/melee/turns/body.json';
import positions from '../../../assets/melee/portraits/positions.json';
import { HERO, makeHeroArt } from './assets.js';
import { withSwordDefense } from './live-defense.js';
import { withStrikes } from './strikes.js';
import { withTravel } from './travel.js';
import { registerResponses } from './responses.js';
import { livFighter } from './liv.js';
import { withFlowArt } from './flow.js';
import { withDoctrineArt } from './doctrines.js';
import { wardPose } from './wards.js';
import inesExchange from '../../../assets/melee/ines-exchange/ines.json';
import inesAtlas from '../../../assets/melee/ines-exchange/ines.webp';

const bases = import.meta.glob('../../../assets/melee/fighters-v1/*.json', { eager: true, import: 'default' });
const manifests = import.meta.glob('../../../assets/melee/fighters-wards-v1/*.json', { eager: true, import: 'default' });
const textures = import.meta.glob([
  '../../../assets/melee/fighters-wards-v1/*.webp',
  '!../../../assets/melee/fighters-wards-v1/ines.webp',
  '!../../../assets/melee/fighters-wards-v1/liv.webp',
], { eager: true, import: 'default', query: '?url' });

const exchangePose = (index) => `hero-exchange-${index}`;
const INES_MOVES = Object.fromEntries(Object.entries(inesExchange.clips)
  .map(([move, indices]) => [move, indices.map(exchangePose)]));

const SERA_SHIELD_FACES = [[45, 62], [99, 51], [119, 51], [87, 86], [101, 80], [114, 79], [28, 110], [85, 101], [107, 109]];

const SOCKET_RADII = [[9, 11], [8, 10], [9, 11], [10, 11], [10, 13], [10, 12], [11, 15], [10, 11], [11, 15]];
const sockets = (points) => points.map((point, zone) => [...point, ...SOCKET_RADII[zone]]);

function fighter(id) {
  const base = bases[`../../../assets/melee/fighters-v1/${id}.json`];
  const name = `../../../assets/melee/fighters-wards-v1/${id}`;
  const wards = manifests[`${name}.json`];
  if (id === 'liv') return livFighter(base, wards, sockets);
  const { combat } = bodies[id];
  const cels = Object.fromEntries(Object.values(base.cels).map((cel) => [cel.atlas.join(','), cel]));
  const bbox = Object.fromEntries(Object.entries(base.rows).map(([row, clip]) => [row, clip.frames.map((point) => cels[point.join(',')].bbox)]));
  const timings = base.rows.attack.ms;
  // Animation rows can revisit the same physical cell, including the return to idle.
  const allSockets = Object.fromEntries(Object.entries(base.rows)
    .map(([row, clip]) => [row, clip.frames.map(([x, y]) => sockets(combat[(3 * y + x) / 160]))]));
  const wardSockets = combat.slice(9).map(sockets);
  const data = {
    ...base,
    rows: { ...base.rows, wards: wards.row },
    bbox: { ...bbox, wards: wards.bbox },
    sockets: { ...allSockets, wards: wardSockets },
    wardPalette: wards.wardPalette,
    ...(id === 'sera' ? { shieldFaces: SERA_SHIELD_FACES } : {}),
  };
  const attack = (frames, speed = 1) => ({ row: 'attack', frames, speed });
  const clips = {
    'hero-idle-a': { row: 'idle' },
    'hero-idle-b': { row: 'idle' },
    'hero-ready': { row: 'idle' },
    'hero-guard-high': { row: 'wards', frames: [1] },
    'hero-guard-mid': { row: 'wards', frames: [4] },
    'hero-guard-low': { row: 'wards', frames: [7] },
    ...Object.fromEntries(wards.row.frames.map((_, zone) => [wardPose(zone), { row: 'wards', frames: [zone] }])),
    'hero-counter': attack([1, 2, 3, 4], timings[1] / 90),
    'hero-dash': { row: 'advance', frames: [0, 1], speed: (base.rows.advance.ms[0] + base.rows.advance.ms[1]) / 380 },
    'hero-land': { row: 'advance', frames: [2], next: 'hero-ready' },
    'hero-step-back': { row: 'advance', frames: [1, 0], speed: 1.5 },
    'hero-finisher-ready': attack([1]),
    'hero-finisher-cut': attack([2, 3]),
    'hero-finisher-after': attack([3, 4]),
    'hero-victory': { row: 'victory' },
    'hero-down': { row: 'defeat' },
  };
  if (id === 'sera') {
    clips['hero-shield-drive'] = { row: 'advance', frames: [1] };
  }
  if (id === 'ines') {
    data.rows.exchange = inesExchange.row;
    data.bbox.exchange = inesExchange.bbox;
    data.sockets.exchange = inesExchange.sockets;
    for (const index of inesExchange.row.frames.keys()) {
      clips[exchangePose(index)] = { row: 'exchange', frames: [index] };
    }
    clips['hero-cross-load'] = attack([1]);
    clips['hero-cross-edge'] = attack([2]);
    clips['hero-cross-open'] = attack([3]);
    clips['hero-veil-slide'] = { row: 'advance', frames: [1] };
  }
  const response = registerResponses(id, data, clips, sockets, wards.blades);
  if (id === 'ines') {
    response.exchangeMoves = INES_MOVES;
    for (const [i, point] of Object.entries(inesExchange.contacts)) response.contactMarks[exchangePose(i)] = point;
    for (const [i, pair] of inesExchange.blades.entries()) response.bladeTips[exchangePose(i)] = pair.map(b => b.tip);
  }
  const art = makeHeroArt(id, id === 'ines' ? inesAtlas : textures[`${name}.webp`], data, clips, wards.blades);
  const frames = art.frames.map(f => f.key.startsWith('response:') ? { ...f, sheet: 'response' } : f);
  return { ...art, ...response, frames };
}

const readyArt = import.meta.glob('../../../assets/melee/portraits/*-ready.png', { eager: true, import: 'default', query: '?url' });

function withStance(art) {
  const { bbox, points } = positions[art.id];
  const body = sockets(points);
  // A landing or a return from a swing can reference the same idle drawing.
  // Leave separately authored motion sheets (including contact frames) alone.
  const frames = art.frames.map(frame => {
    if (frame.sheet || frame.x !== 0 || frame.y !== 0) return frame;
    const [row, index] = frame.key.split(':');
    art.data.sockets[row][index] = body;
    art.data.bbox[row][index] = bbox;
    return { ...frame, sheet: 'ready' };
  });
  return { ...art, frames, readyUrl: readyArt[`../../../assets/melee/portraits/${art.id}-ready.png`] };
}

export const FIGHTER_ART = {
  hero: withFlowArt(withStrikes(withTravel(withSwordDefense(withDoctrineArt(HERO))))),
  ...Object.fromEntries(['karna', 'sera', 'ines', 'liv'].map((id) => [id, id === 'liv' ? withFlowArt(withStrikes(withTravel(withDoctrineArt(withStance(fighter(id)))))) : withStrikes(withTravel(withDoctrineArt(withStance(fighter(id)))))])),
};

// The clock and the resolver keep their existing pose vocabulary. Every drawing,
// including a return to idle in the middle of a clip, has its own registration.
import { cutDrawings } from '../stage/cut-motion.js';
import { guardPoses } from '../stage/guard-motion.js';
import { wardPose } from './wards.js';
import { doctrinePose, masteryPose } from '../stage/technique-motion.js';

const sheets = import.meta.glob('../../../assets/melee/repertoire/*.png', { eager: true, query: '?url', import: 'default' });
const registers = import.meta.glob('../../../assets/melee/repertoire/*.json', { eager: true, import: 'default' });
const file = id => '../../../assets/melee/repertoire/' + id;

// Local indices in a four-column sheet. Rows 0–2 guard, row 3 stagger,
// rows 4–7 attack and rows 8–11 change facing. Contact order stays in the timeline.
const techniques = {
  scarfBreak: [16, 20, 22, 23], ironPoint: [32, 17, 20, 22],
  hookReap: [16, 20, 22, 23], hookBind: [15, 10, 5, 7],
  emberHew: [0, 24, 26, 27], haftBrace: [4, 8, 5, 6],
  shieldHold: [0, 4, 2, 7], shieldRush: [16, 17, 20, 22],
  crossRiposte: [17, 22, 23, 31], shadowStep: [0, 28, 30, 31],
};
// The seven entry frames already turn the character. Don't wind back through
// their source drawings a second time. Index 3 remains the registered strike.
const techniquesFinal = {
  'scarfBreak-breach': [16, 19, 21, 22, 23, 43],
  'scarfBreak-tempo': [15, 1, 2, 25, 43, 3],
  'ironPoint-rip': [8, 28, 31, 22, 6, 5],
  'ironPoint-crush': [0, 2, 24, 26, 27, 10],
  // Raise the haft to the waist before the straight-arm extension.
  'hookReap-crush': [16, 7, 5, 21, 19, 47],
  'hookReap-rip': [5, 8, 19, 22, 23, 2],
  'hookBind-guard': [32, 0, 2, 1, 5, 15],
  'hookBind-retreat': [10, 9, 8, 5, 29, 31],
  'emberHew-crush': [2, 1, 24, 26, 27, 8],
  'emberHew-rip': [28, 44, 6, 22, 23, 0],
  'haftBrace-guard': [19, 8, 11, 9, 5, 7],
  'haftBrace-tempo': [0, 2, 7, 6, 5, 31],
  'shieldHold-guard': [15, 32, 8, 10, 28, 17, 7, 2],
  'shieldHold-tempo': [24, 25, 3, 2, 1, 5],
  'shieldRush-breach': [7, 15, 28, 20, 21, 5],
  'shieldRush-tempo': [32, 17, 20, 29, 44, 7],
  'crossRiposte-rip': [16, 17, 1, 22, 23, 6, 5],
  'crossRiposte-retreat': [0, 24, 25, 26, 27, 31],
  'shadowStep-breach': [0, 16, 32, 29, 19, 31],
  'shadowStep-guard': [8, 11, 20, 30, 19, 31],
};
// Weapon grips on the painted cells. Body targets stay on the arm, not the grip.
const grips = {
  hero: { 5: [92, 93], 6: [102, 77], 21: [96, 95], 22: [112, 87], 25: [90, 37], 26: [104, 109], 29: [57, 84] },
  liv: { 21: [114, 98], 22: [125, 66] },
  karna: { 22: [117, 80] },
};
const strikes = {
  hero: [20, 22, 23], liv: [20, 22, 19], karna: [24, 26, 27],
  sera: [17, 22, 21], ines: [16, 22, 23],
};
// [drawing, x, y] on the catching edge. A catch on the far end of a
// polearm is different from the tip that drives a sweeping attack.
const catches = {
  hero: [[15,105,77], [7,107,59], [0,115,74], [31,95,102], [5,101,93], [6,114,76], [10,95,106], [47,99,101], [21,120,116]],
  liv: [[0,99,68], [2,97,51], [16,108,69], [4,87,86], [32,98,79], [6,108,75], [8,84,113], [5,92,91], [19,109,109]],
  karna: [[42,47,38], [24,91,22], [3,128,42], [20,36,82], [5,93,90], [6,135,78], [37,23,129], [8,92,138], [11,128,139]],
  sera: [[24,55,50], [1,80,39], [2,104,54], [18,47,75], [5,87,90], [6,133,69], [37,45,110], [9,101,125], [11,125,115]],
  ines: [[1,54,42], [2,99,42], [3,114,26], [0,45,68], [5,78,86], [6,130,63], [8,42,100], [9,89,120], [11,126,119]],
};
const approach = [0, 0, 0, 15, 4, 5, 10, 10, 10];
const release = [0, 3, 7, 4, 6, 4, 4, 10, 8];
const levels = { high: 0, mid: 1, low: 2 };
const knives = [
  4, 8, 9, 9, 10, 5, 4, 16, 22, 23, 0, 8, 20, 21, 23, 4,
  5, 10, 9, 9, 8, 4, 4, 5, 7, 7, 5, 4, 7, 17, 22, 26, 10,
  4, 5, 9, 10, 7, 6, 5, 7, 16, 17, 18, 23, 22, 31,
  20, 21, 22, 23, 6, 0, 0, 24, 25, 26, 27, 10,
];
// The last active drawing is followed by the trailing boot stepping in.
// Same 160px paintings as the live technique, with their own floor and
// blade registrations. A return is only offered to the full battle clock.
const returns = {
  // Come down on the open side of the shoulder. The blade stays visible
  // as the wrist drops from the high point to eye level and then to guard.
  hero: { kind: 'scarfBreak-breach', slots: [3, 7, 6], track: [109, 116, 114] },
  // Reach out only after the low catch. Draw the polearm back through the hands.
  liv: { kind: 'hookReap-crush', slots: [22, 6, 33, 32, 31], track: [35, 111, 104, 41, 40] },
};

const position = i => ({ x: i % 4 * 160, y: Math.floor(i / 4) * 160 });
export function skillPicture(id, kind, mastery = false) {
  const list = mastery ? techniquesFinal[kind] ?? techniques[kind] : techniques[kind];
  if (!list) return null;
  // Show the rising finish of the red oath and the thrust of iron point.
  const impact = (mastery && techniquesFinal[kind]) || (!mastery && ['ironPoint', 'scarfBreak'].includes(kind)) ? 3 : kind === 'crossRiposte' ? 1 : 2;
  return { url: sheets[file(id) + '.png'], columns: 4, rows: 12, ...position(list[impact]) };
}

function pick(id, row, i) {
  const [a, b, c] = strikes[id];
  if (row.startsWith('technique-mastery-')) {
    const kind = row.slice(18);
    return (techniquesFinal[kind] ?? techniques[kind])[i];
  }
  if (row.startsWith('technique-doctrine-')) return techniques[row.slice(19)][i];
  if (row.startsWith('guard_')) return [[4, 15, id === 'hero' ? 2 : 0, 4], [15, 0, 15, 4], [4, 7, id === 'hero' ? 16 : 10, 4]][levels[row.slice(6)]][i];
  if (row.startsWith('hurt_')) return [12, 13, 14][levels[row.slice(5)]];
  if (row.startsWith('parry_')) return [[0, 2, 1, 2, 7, id === 'hero' ? 4 : 0], [4, 5, 6, 7, 5, 15], [10, 8, 9, id === 'hero' ? 9 : 10, 7, 4]][levels[row.slice(6)]][i];
  switch (row) {
    case 'idle': case 'travel': return 4; // travel:6 is a copy of the resting pose
    case 'wards': return catches[id][i][0];
    case 'exchange': return knives[i];
    case 'response': return [...approach, ...release, 12, 13, 14, a, b, c][i];
    case 'motion': return [
      4, 0, 3, 7, 10, 9, 7, 15, ...catches.liv.map(c => c[0]), 12, 13, 14, a, b, c, 15,
      4, 15, 7, 5, 10, 8, 4, 15, 8, 8, 9, 2, 3, 0, 1, 2, 7, 8, 10, 15, 28, 31, 14,
    ][i];
    case 'advance': return [32, 28, 4, 47, 32, 4][i];
    case 'retreat': return [4, 15, 28, 47, 32, 4][i];
    case 'attack': return [4, a, b, c, 4][i];
    case 'counter': return [4, 16, a, b, c, 4][i];
    case 'heavy_counter': return [4, 0, 24, 26, 27, 10][i];
    case 'finisher': return [0, a, b, c, 4, 4][i];
    case 'stop': return 4;
    case 'victory': return 0;
    case 'defeat': return 14;
    case 'technique-turn': return [33, 34, 35, 16][i];
    case 'technique-transfer': return [44, 46, 47][i];
    default: throw new Error('Unregistered battle drawing ' + id + '/' + row);
  }
}

function foremost(id, cell) {
  if (cell.hiddenEdge != null) return cell.edges[1 - cell.hiddenEdge];
  return id === 'sera' ? cell.edges[1] : cell.edges[0];
}

// Keep the timing/branching data immutable. Resolve both the displayed texture
// and all of its attachments here, before the stage creates its white silhouettes.
export function battleArt(art) {
  const { id } = art;
  const url = sheets[file(id) + '.png'];
  const cells = registers[file(id) + '.json'];
  const book = new Map();
  const frames = art.frames.map(f => {
    if (['ready', 'travel', 'strike', 'form', 'flow'].includes(f.sheet)) return f;
    const [row, index] = f.key.split(':');
    const slot = pick(id, row, Number(index));
    const cell = cells[slot];
    if (!cell) throw new Error('Missing drawing ' + id + '/' + f.key);
    book.set(f.key, cell);
    return { ...f, sheet: undefined, slot, ...position(slot) };
  });
  const cellAt = (row, i) => book.get(row + ':' + i);
  const locations = new Map(frames.map(f => [f.key, f]));
  const clips = new Map();
  function clip(name) {
    if (!clips.has(name)) {
      const spec = art.clip(name);
      const placed = spec.frames.map(f => {
        const { x, y } = locations.get(spec.row + ':' + f.i);
        return { ...f, x, y };
      });
      clips.set(name, { ...spec, frames: placed });
    }
    return clips.get(name);
  }
  const exit = returns[id];
  const masteryMotion = { ...art.masteryMotion };
  const returnNames = new Set();
  // A full extension is due at 90 ms. Arrive one drawing tick early
  // instead of freezing Liv on the load at a fractional frame boundary.
  // Both combat sheets have a registered low pass between load and thrust.
  let reply;
  if (id === 'hero' || id === 'liv') {
    const name = 'hero-counter', row = 'riposte';
    const slots = [20, 21, 22, id === 'hero' ? 23 : 19, 4];
    const timing = [.036, .042, .078, .076, .068];
    const sequence = slots.map((slot, i) => {
      const frame = { i, ...position(slot), d: timing[i] };
      frames.push({ ...frame, slot, key: row + ':' + i });
      book.set(row + ':' + i, cells[slot]);
      return frame;
    });
    clips.set(name, { name, row, frames: sequence, loop: false, total: .3 });
    returnNames.add(name);
    reply = slots.map(slot => cells[slot]);
  }
  if (exit) {
    const { kind, slots } = exit;
    const row = 'return-' + kind;
    const settle = slots.map((slot, i) => {
      const name = 'hero-return-' + kind + '-' + i;
      returnNames.add(name);
      const frame = { i, ...position(slot), d: .065 };
      frames.push({ ...frame, slot, key: row + ':' + i });
      book.set(row + ':' + i, cells[slot]);
      clips.set(name, { row, name, loop: false, frames: [frame], total: frame.d });
      return name;
    });
    masteryMotion[kind] = { ...masteryMotion[kind], settle };
  }
  function single(row, i, name, slot) {
    const frame = { i, ...position(slot), d: .06 };
    frames.push({ ...frame, slot, key: row + ':' + i });
    book.set(row + ':' + i, cells[slot]);
    clips.set(name, { row, name, loop: false, frames: [frame], total: frame.d });
    returnNames.add(name);
  }
  const drawings = cutDrawings(id);
  drawings.forEach(({ name, slot }, i) => single('direct-cut', i, name, slot));
  const templates = art.socketsStart('hero-ready');
  const zones = new Map(cells.map(c => [c, c.sockets.map(([x, y], n) => ({ ...templates[n], x, y }))]));
  const socketsAt = (row, i) => zones.get(cellAt(row, i))
    ?? (art.data.sockets[row]?.[i] ? art.socketsAt(row, i) : templates);
  function frame(name, start = false) {
    const clip = returnNames.has(name) ? clips.get(name) : art.clip(name);
    return [clip.row, clip.frames[start || clip.loop ? 0 : clip.frames.length - 1].i];
  }
  const marks = { ...art.posesByName };
  const contactMarks = Object.fromEntries(Object.entries(art.contactMarks ?? {})
    .filter(([name]) => name.startsWith('hero-flow-')));
  const bladeTips = {}, doctrineContacts = {};
  if (exit) {
    masteryMotion[exit.kind].settle.forEach((name, i) => {
      const slot = exit.slots[i], cell = cells[slot];
      marks[name] = { ...cell, slot, grip: grips[id]?.[slot], kind: exit.kind, phase: 'recover', track: exit.track[i], settle: true };
      bladeTips[name] = cell.edges;
      contactMarks[name] = foremost(id, cell);
    });
  }
  for (const { name, slot, phase } of drawings) {
    const cell = cells[slot];
    marks[name] = { ...cell, slot, grip: grips[id]?.[slot], kind: id === 'hero' ? 'scarfBreak' : 'hookReap',
      phase, track: cell.sole[0], settle: phase === 'recover', cut: true };
    bladeTips[name] = cell.edges;
    contactMarks[name] = foremost(id, cell);
  }
  const register = name => {
    const cell = cellAt(...frame(name));
    if (!cell) return;
    contactMarks[name] = foremost(id, cell);
    bladeTips[name] = cell.edges;
    if (name.startsWith('hero-technique-') || name.startsWith('hero-mastery-')) doctrineContacts[name] = contactMarks[name];
    const ordinary = /^hero-technique-(.+)-(\d+)$/.exec(name);
    if (!marks[name] && !ordinary) return;
    const kind = marks[name]?.kind ?? ordinary?.[1];
    const hit = kind === 'ironPoint' ? 3 : kind === 'crossRiposte' ? 1 : 2;
    const phase = marks[name]?.phase ?? (+ordinary[2] < hit ? 'load' : +ordinary[2] === hit ? 'strike' : 'recover');
    // Keep the front boot loaded through Liv's low sweep. Use the
    // actor's own travel for distance and carry weight into the strike.
    const step = kind === 'hookReap-crush' ? [102, 116, 107, 113, 114, 34][Number(name.split('-').at(-1))] : null;
    const slot = locations.get(frame(name).join(':')).slot;
    marks[name] = { ...cell, slot, grip: grips[id]?.[slot], phase, kind, followLunge: !!ordinary, track: step ?? cell.sole[0] };
  };
  for (const name of Object.keys(art.posesByName)) register(name);
  // Multiple pose names may resolve to one drawing (e.g. Liv's tuck
  // and middle guard). Expose that identity to the recovery scheduler.
  const defenseSlots = {};
  const guards = guardPoses(id, (name, slot) => {
    single('guard-set', slot, name, slot);
    defenseSlots[name] = slot;
    bladeTips[name] = cells[slot].edges;
    contactMarks[name] = foremost(id, cells[slot]);
  });
  for (const name of ['hero-guard-mid', ...art.liveDefense.flatMap(m => [m.prepare, m.contact, m.recover])]) {
    // Two multi-frame movements can finish on the same tile after
    // different starts. They are not interchangeable still drawings.
    if (art.clip(name).frames.length === 1) defenseSlots[name] = locations.get(frame(name).join(':'))?.slot;
  }
  const liveDefense = art.liveDefense.map((m, zone) => {
    register(m.prepare); register(m.contact); register(m.recover);
    return { ...m, defenseSlots, ...(guards && { guard: guards[zone] }) };
  });
  for (const group of Object.values(art.exchangeMoves ?? {})) for (const name of group) register(name);
  for (const f of frames) {
    const [row, i] = f.key.split(':');
    if (row.startsWith('technique-mastery-')) register(masteryPose(row.slice(18), +i));
    if (row.startsWith('technique-doctrine-')) register(doctrinePose(row.slice(19), +i));
  }
  const wards = art.wards.map((ward, z) => {
    const cell = cellAt('wards', z);
    const contact = catches[id][z].slice(1);
    contactMarks[wardPose(z)] = contact;
    return { ...ward, contact, tip: contact, grip: cell.sockets[5], rear: contact[0] < cell.sockets[4][0] };
  });
  return {
    ...art, url, frames, cells, clip, masteryMotion, cutFighter: drawings.length ? id : null, known: name => returnNames.has(name) || art.known(name),
    liveDefense, contactMarks, bladeTips, doctrineContacts, wards, posesByName: marks, reply,
    data: { ...art.data, ...(id === 'sera' ? { shieldFaces: wards.map(w => w.contact) } : {}) },
    doctrineUrl: url, masteryUrl: null, responseUrl: null, turnUrl: null, stepUrl: null,
    responseCells: art.responseCells?.map((_, i) => cellAt('response', i)),
    socketsAt, socketsStart: name => socketsAt(...frame(name, true)), socketsFor: name => socketsAt(...frame(name)),
  };
}

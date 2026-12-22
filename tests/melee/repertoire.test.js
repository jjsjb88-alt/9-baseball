import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { FIGHTER_ART } from '../../src/melee/art/fighters.js';
import { battleArt, skillPicture } from '../../src/melee/art/repertoire.js';
import { cardIllustration } from '../../src/melee/art/premiere.js';
import { incomingTargets } from '../../src/melee/stage/body-marks.js';
import { wakingArt } from '../../src/melee/stage/prologue/direction.js';

// Project-packed PNGs are RGBA with unfiltered scanlines and one IDAT.
function opacity(id) {
  const png = readFileSync('assets/melee/repertoire/' + id + '.png');
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([640, 1920]);
  const data = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
  return (i, [x, y]) => {
    const row = (Math.floor(i / 4) * 160 + y) * 2561;
    if (data[row] !== 0 || Math.min(x, y) < 0 || Math.max(x, y) >= 160) return false;
    return data[row + 4 * (160 * (i % 4) + x + 1)] === 255;
  };
}

it.each(Object.keys(FIGHTER_ART))('%s keeps the same art through the gate, defense and execution', id => {
  const a = battleArt(wakingArt(FIGHTER_ART[id]));
  const painted = opacity(id);
  expect(a.url).toContain('/repertoire/');
  expect(a.cells).toHaveLength(48);
  expect(a.clip('hero-rise').frames.map(f => f.i)).toEqual(a.clip('hero-down').frames.map(f => f.i).reverse());
  expect(a.frames.every(f => Number.isInteger(f.slot) || ['travel', 'strike', 'ready', 'form', 'flow'].includes(f.sheet))).toBe(true);
  a.cells.forEach((c, i) => {
    expect(new Set(c.sockets.map(String)).size).toBe(9);
    expect([...c.sockets, ...c.edges, c.sole].every(p => painted(i, p)), id + '/' + i).toBe(true);
  });
  const end = pose => {
    const { row, frames } = a.clip(pose);
    const f = frames.at(-1);
    const cell = a.frames.find(frame => frame.key === row + ':' + f.i);
    expect([cell.x, cell.y]).toEqual([f.x, f.y]);
    return cell;
  };
  const slots = a.liveDefense.map(({ contact, prepare, recover }, i) => {
    const { slot } = end(contact);
    expect(end(prepare).slot).not.toBe(slot);
    const opening = a.clip(recover);
    expect(a.frames.find(f => f.key === opening.row + ':' + opening.frames[0].i).slot).not.toBe(slot);
    expect(end(recover).slot).not.toBe(slot);
    expect(a.socketsFor(contact).map(({ x, y }) => [x, y])).toEqual(a.cells[slot].sockets);
    expect(a.wards[i].contact).toEqual(a.contactMarks[contact]);
    expect(painted(slot, a.contactMarks[contact]), id + '/' + contact).toBe(true);
    return slot;
  });
  expect(new Set(slots).size).toBe(9);
  expect(end('hero-finisher-cut').sheet).toBe('strike');
  for (const [kind, m] of Object.entries(a.masteryMotion)) {
    const { x, y } = end(m.contactPose);
    expect(skillPicture(id, kind, true)).toMatchObject({ x, y, url: a.url });
  }
  for (const kind of ['advance', 'precise', 'evade', 'wide', 'cut', 'heavy', 'assist', 'stance', 'finisher']) {
    expect(cardIllustration(id, kind)).toContain('/repertoire/cards/' + id + '-');
  }
});

it('shows the incoming pair in order, even on the same spot, without revealing a result', () => {
  const hit = { type: 'contact', shot: 0, zone: 4, kind: 'hit', red: false };
  const cues = [hit, { type: 'hp' }, { ...hit, shot: 1, kind: 'parry' }, { ...hit, shot: 2, ground: true }];
  expect(incomingTargets(cues, 0)).toEqual([1, 2].map(order => ({ order, zone: 4, red: false })));
  expect(incomingTargets(cues, 1)).toHaveLength(1);
  expect(incomingTargets(cues, 3)).toEqual([]);
  expect(incomingTargets(cues, 4)).toEqual([]);
  expect(incomingTargets()).toEqual([]);
});

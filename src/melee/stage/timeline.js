import { DOCTRINE_MOTION, doctrinePose, masteryPose } from './technique-motion.js';
import { MASTERY_FX } from './mastery-fx.js';
import { wardPose, wardRoute } from '../art/wards.js';
import { catches, defenseBeats } from './defense-flow.js';

// Turn events → a timed show. Pure and deterministic: the stage only plays the cues, so ×1, ×2 and skip end on
// the same state (the engine already applied it). Times are scene seconds; `freeze` windows are hit-stops in
// which actors and effects hold while the camera still shakes; `slow` windows play at a fraction of speed.

export const ROW = ['high', 'high', 'high', 'mid', 'mid', 'mid', 'low', 'low', 'low'];

/** Cues that change where things end up. The stage applies these even on skip; the rest is show only. */
export const STATE_CUES = new Set(['pose', 'hp', 'phase', 'result', 'camera', 'dash', 'teleport', 'enemyPhase']);

const FLIGHT = { far: 0.42, mid: 0.32, close: 0.22 };
// 강반격's cut lands on heavy_counter's strike frame (3): the clip plays frames 1.. at 1.4x, 71 ms a frame.
const HEAVY_STRIKE = 0.15;
const HITSTOP = { hit: 0.035, hitRed: 0.09, guard: 0.05, guardRed: 0.08, parry: 0.12, precise: 0.15, counter: 0.06, finisher: 0.2 };
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const lerp = (a, b, w) => a + (b - a) * w;

/** How hard a hit on the hero lands, 0..1, from the damage it did: a 6-point graze is not a 30-point arrow. */
export function hitWeight(damage, red = false) {
  const w = clamp01((damage - 6) / 18);
  return red ? Math.max(w, 0.6) : w;
}

/** The pose the hero shows the instant an arrow lands. The stage aims the arrow at this frame's socket. */
export function contactPose(kind, zone) {
  const row = ROW[zone];
  return kind === 'hit' ? `hero-hit-${row}` : wardPose(zone);
}

/**
 * How the body gives where the arrow lands, on top of the art's per-row pose: the head snaps back, the gut
 * folds over, a leg buckles and tips the body its way. Hits on the side facing the archer shove harder than
 * glancing ones on the far side. `rot` is a lean about the feet (radians, + tips toward the archer), `dip` a knee
 * buckle (fraction of height, squashed toward the planted feet).
 */
export function zoneReact(zone, w, kind = 'hit') {
  const row = Math.floor(zone / 3), col = zone % 3; // col 0 = far side of the body, 2 = the side facing the archer
  const push = [0.8, 1, 1.15][col];
  if (kind === 'guard') {
    // the guard takes it: only a nudge of the row it covers
    return { rot: row === 0 ? -(0.01 + 0.012 * w) : 0, dip: row === 2 ? 0.016 + 0.016 * w : 0, push };
  }
  if (row === 0) return { rot: -(zone === 1 ? 0.035 + 0.05 * w : 0.02 + 0.03 * w), dip: 0, push };
  if (row === 1) return { rot: 0.015 + 0.025 * w, dip: 0.008 + 0.016 * w, push };
  return { rot: [-1, 0, 1][col] * (0.015 + 0.02 * w), dip: 0.024 + 0.032 * w, push };
}

/** How hard a counter lands on the archer, 0..1, from the damage dealt. */
export function counterWeight(damage, precise = false) {
  return clamp01((damage - 4) / 18 + (precise ? 0.15 : 0));
}

/**
 * Tempo: the 2nd and later shots of a run with the same plain result (guard, guard …) play faster and stack
 * their label (막기 ×2). Red shots, hits that hurt and parries are big beats and keep full length.
 */
function tempoFor(prev, e) {
  const plain = !e.red && (e.kind === 'guard' || (e.kind === 'hit' && hitWeight(e.playerDamage) < 0.3));
  const run = plain && prev && prev.kind === e.kind && prev.plain ? prev.run + 1 : 1;
  return { kind: e.kind, plain, run, k: run >= 3 ? 0.62 : run === 2 ? 0.76 : 1 };
}

function stageWard(cue, from, to, earliest, contact, beat, exchangeMoves) {
  if (from === to && !beat) return;
  const route = from === to ? [] : wardRoute(from, to);
  const lead = beat
    ? (beat.shape === 'point' ? 0.20 : 0.26) + 0.028 * beat.intensity
    : route.length === 2 ? 0.25 : 0.16;
  const start = Math.max(earliest, contact - lead);
  const window = Math.max(0, contact - start);
  const duration = window / (route.length || 1);
  if (beat && window > 0.025 && (!exchangeMoves?.[`${from}-${to}`] || window < 0.065)) {
    const columns = to % 3 - (from ?? 4) % 3;
    const drop = Math.floor(to / 3) - Math.floor((from ?? 4) / 3);
    cue(start, 'wardWeight', { dur: round(window), dx: columns * (1.4 + 0.7 * beat.intensity),
      rot: 0.022 * columns + 0.016 * drop, dip: (drop >= 0 ? 0.04 : 0.02) + 0.012 * beat.intensity });
  }
  // When the nine real zone contacts are all covered, each change is a distinct
  // authored body gesture. This weight shift ends at the true impact timestamp.
  if (beat?.nineStep && window > 0.03) {
    const turn = ((to % 3) - ((from ?? 4) % 3));
    const height = Math.floor(to / 3);
    cue(start, 'wardWeight', { dur: round(window), dx: turn * 1.8,
      rot: (height === 0 ? -0.035 : height === 2 ? 0.05 : 0.02) + turn * 0.018,
      dip: height === 2 ? 0.055 : height === 1 ? 0.025 : 0.008 });
  }
  if (from == null) cue(start, 'pose', { actor: 'hero', pose: `hero-guard-${ROW[to]}` });
  route.forEach((zone, index) => {
    const previous = index === 0 ? from : route[index - 1];
    const begin = start + index * duration;
    const drawn = beat && exchangeMoves?.[`${previous}-${zone}`];
    if (drawn && duration >= 0.065) {
      const checkpoints = duration < 0.145 ? [[0.36, drawn[1]]] : [[0.16, drawn[0]], [0.40, drawn[1]], [0.67, drawn[2]]];
      for (const [at, pose] of checkpoints) cue(begin + duration * at, 'pose', { actor: 'hero', pose });
      // Land the actual ward before contact. Its original weapon socket still catches the projectile.
      cue(begin + duration * 0.91, 'pose', { actor: 'hero', pose: wardPose(zone) });
      return;
    }
    if (previous != null && duration > 0.015) cue(begin, 'wardSweep', { from: previous, to: zone, dur: round(duration), beat });
    cue(begin + duration * 0.55, 'pose', { actor: 'hero', pose: wardPose(zone) });
  });
}

function sideDeflect(shot, distance) {
  return shot.kind === 'guard' || shot.kind === 'parry' && distance === 'close';
}

function exchangeClash(cue, t, shot, beat) {
  if (!beat?.intensity && !beat?.rhythm) return;
  const intensity = beat.rhythm === 'quick' ? 1 : beat.intensity;
  cue(t, 'wardClash', {
    zone: shot.zone, precise: shot.precise, parry: shot.kind === 'parry', intensity, linked: beat.linked, rhythm: beat.rhythm,
  });
  if (beat.nineStep && [3, 5, 7].includes(beat.nineStep)) {
    // Deliberate three-act punctuation. No independent slash arc is drawn:
    // the renderer continues to anchor its glow to the blade's contact pose.
    cue(t, 'afterimage', { actor: 'hero', count: beat.nineStep === 5 ? 3 : 2 });
    cue(t, 'fx', { fx: 'guardSkid', at: 'heroFeet', heavy: beat.nineStep === 7 });
  }
  if (beat.fullNine) {
    // Earned by nine actual resolved catches at nine distinct zones; misses/cancels cannot trigger this.
    cue(t, 'label', { text: '9존 완전 방어!', tone: 'teal', at: 'hero', zone: shot.zone });
    cue(t, 'flash', { color: 0xc5fff5, alpha: 0.14, dur: 0.09 });
  } else if (beat.rhythm === 'close') {
    cue(t, 'label', { text: `연속 방어 ×${beat.count}`, tone: 'teal', at: 'hero', zone: shot.zone });
  }
}

function groupedBrace(cue, t, zone, beat, next) {
  if (!beat?.rhythm) return;
  const accent = beat.rhythm !== 'quick';
  const dur = Math.min(next - t - 0.01, accent ? 0.18 : 0.09);
  if (dur < 0.025) return;
  const col = zone % 3 - 1;
  cue(t, 'wardWeight', { dur: round(dur), dx: 0, rot: col * (accent ? 0.032 : 0.015),
    dip: accent ? 0.08 : 0.031 });
  if (accent) cue(t, 'fx', { fx: 'guardSkid', at: 'heroFeet', heavy: beat.rhythm === 'close' });
}

export function compileTurn(events, { reducedMotion = false, finisherCutIn = true, defenseFlow = true, exchangeMoves, doctrineArt = false, masteryMotion } = {}) {
  const cues = [];
  const freezes = [];
  const slows = [];
  const cue = (t, type, data = {}) => cues.push({ t: round(t), type, ...data });
  const freeze = (t, d) => { if (d > 0) freezes.push({ t: round(t), d: round(d) }); return d; };
  const shake = (t, amp, dur, dir = 0) => cue(t, 'shake', { amp: reducedMotion ? amp * 0.3 : amp, dur, dir });
  const finisherView = { reducedMotion, cutIn: finisherCutIn && !reducedMotion };

  const volley = events.find((e) => e.type === 'volley');
  const defensePlan = defenseFlow ? volley?.defense : null;
  const drawnExchange = reducedMotion ? null : exchangeMoves;
  const beats = defenseBeats(events, defensePlan);
  const distance = volley?.distance ?? 'far';
  const retreat = !!volley?.retreat; // a 후퇴사격 volley: every shot is loosed from a backstep
  let t = 0;
  cue(t, 'phase', { phase: 'action' });
  cue(t, 'camera', { mode: 'action', dur: 0.35 });
  cue(t, 'pose', { actor: 'hero', pose: 'hero-ready' });
  t += 0.3;
  if (volley?.special) {
    cue(t, 'label', { text: volley.special.name, tone: 'red', at: 'archer' });
    cue(t, 'sfx', { id: 'charge' });
    if (!reducedMotion) cue(t, 'fx', { fx: 'redCharge', dur: 0.35 });
    t += volley.special.tier === 'boss' ? 0.36 : 0.22;
  }

  let heroBusyUntil = t;
  let tempo = null;
  let lastWard = null;
  for (const [index, e] of events.entries()) {
    if (e.type === 'shot') {
      const pattern = e.visual?.pattern;
      if (pattern && (pattern.releases.length > 1 || pattern.secondContactMs)) {
        if (!e.visual.first) continue;
        const group = events.filter((shot) => shot.type === 'shot' && shot.visual?.pattern.index === pattern.index);
        const resolved = volleyBeats(cue, freeze, shake, slows, Math.max(t, heroBusyUntil), group, distance, finisherView, beats, lastWard, drawnExchange);
        t = heroBusyUntil = resolved.end;
        lastWard = resolved.ward;
        continue;
      }
      const row = ROW[e.zone];
      tempo = tempoFor(tempo, e);
      const k = tempo.k;
      // Archer: nock, draw (red: a heavy draw with a charge), loose. Overlaps the hero's last reaction a little.
      t = Math.max(t, heroBusyUntil - 0.12);
      const tellStart = t;
      const authored = e.visual;
      if (authored) {
        const { pattern, socket } = authored;
        authoredTell(cue, t, pattern, e.red);
        if (e.ground) cue(t, 'ground', { pattern, dur: pattern.tellSeconds + socket.at + pattern.flightMs / 1000 });
        t += pattern.tellSeconds;
        cue(t, 'pose', { actor: 'archer', pose: pattern.release, hold: pattern.releaseHold });
        t += socket.at;
      } else {
      cue(t, 'pose', { actor: 'archer', pose: retreat && !e.red ? 'archer-nock-retreat' : 'archer-nock' });
      cue(t, 'sfx', { id: 'nock' });
      t += 0.14 * k;
      if (e.red) {
        cue(t, 'pose', { actor: 'archer', pose: 'archer-draw-heavy' });
        cue(t, 'fx', { fx: 'redCharge', at: 'bow', dur: 0.62 });
        cue(t, 'sfx', { id: 'charge' });
        cue(t, 'label', { text: '강공격', tone: 'red', at: 'archer' });
        cue(t + 0.3, 'flash', { color: 0xd8342c, alpha: 0.18, dur: 0.3 });
        t += 0.62;
      } else {
        // the aim height telegraphs the row before the arrow flies
        cue(t, 'pose', { actor: 'archer', pose: retreat ? 'archer-draw-retreat' : `archer-draw-${row}` });
        cue(t, 'sfx', { id: 'draw' });
        t += 0.22 * k;
      }
      }
      const release = t;
      if (!authored) cue(release, 'pose', { actor: 'archer', pose: e.red ? 'archer-loose-heavy' : retreat ? 'archer-loose-retreat' : 'archer-loose' });
      cue(release, 'sfx', { id: e.red ? 'looseHeavy' : 'loose' });
      if (e.red) shake(release, 3, 0.15, 1);
      const flight = authored
        ? authored.pattern.flightMs / 1000
        : FLIGHT[distance] * (e.red ? 0.8 : 1) * (e.profile === 'drop' ? 1.15 : 1);
      const hit = release + flight;
      const impactKind = e.pierceGuard ? 'guard' : e.kind;
      if (!e.ground || authored.pattern.displayShot?.floorCarrier) cue(release, authored ? 'ordnance' : 'arrow', {
        shot: e.index, zone: e.zone, profile: e.profile, red: e.red, dur: round(flight), kind: impactKind, visual: authored, ground: e.ground,
      });

      const beat = beats.get(e);
      const next = events[index + 1];
      const carry = defensePlan ? !!beat?.more
        : catches(e) && !e.finisher && catches(next) && (e.kind === 'guard' || distance !== 'close');
      const holdWard = carry || beat?.followup;
      if (catches(e) || e.pierceGuard) stageWard(cue, lastWard, e.zone, beat ? Math.max(tellStart, heroBusyUntil) : release, hit, beat, drawnExchange);
      lastWard = holdWard ? e.zone : null;
      if (e.shadow) {
        const duck = Math.max(doctrineArt ? tellStart + 0.12 : release, hit - 0.23);
        const step = Math.max(duck, hit - 0.13);
        cue(duck, 'pose', { actor: 'hero', pose: doctrineArt ? doctrinePose('shadowStep', 0) : wardPose(7) });
        cue(duck, 'lean', { actor: 'hero', rot: -0.08, dip: 0.12, dur: 0.23 });
        cue(step, 'pose', { actor: 'hero', pose: doctrineArt ? doctrinePose('shadowStep', 1) : 'hero-veil-slide' });
        if (doctrineArt) {
          cue(hit, 'pose', { actor: 'hero', pose: doctrinePose('shadowStep', 2) });
          cue(hit + 0.18, 'pose', { actor: 'hero', pose: doctrinePose('shadowStep', 3) });
        }
        cue(step, 'knock', { actor: 'hero', dx: -49, dur: 0.38 });
        if (!reducedMotion) cue(step, 'afterimage', { actor: 'hero', count: 3 });
        cue(step, 'fx', { fx: 'shadowSkid', at: 'heroFeet' });
        cue(step, 'sfx', { id: 'backstep' });
      } else if (e.kind === 'evade') {
        cue(hit - 0.16, 'pose', { actor: 'hero', pose: 'hero-step-back' });
        cue(hit - 0.16, 'knock', { actor: 'hero', dx: -35, dur: flight + 0.38 });
      }
      cue(hit, 'contact', { shot: e.index, zone: e.zone, kind: e.kind, red: e.red, precise: e.precise, finisher: e.finisher, deflect: sideDeflect(e, distance) });
      if (e.ground) cue(hit, 'groundBurst', { dur: 0.22 });

      let after = hit;
      if (e.kind === 'evade') {
        cue(hit, 'label', { text: e.shadow ? '잔영 회피' : '장판 회피', tone: 'teal', at: 'hero' });
        after = hit + 0.27;
        if (e.enemyDamage > 0) {
          cue(after, 'pose', { actor: 'hero', pose: 'hero-counter' });
          cue(after, 'lunge', { actor: 'hero', dx: 26, dur: 0.22 });
          cue(after + 0.09, 'fx', { fx: 'counterSlash', at: 'archer' });
          enemyStruck(cue, shake, after + 0.09, e, 'archer-hit');
          after += 0.44;
        }
        heroBusyUntil = after;
        cue(after, 'pose', { actor: 'hero', pose: 'hero-ready' });
      } else if (e.kind === 'hit') {
        const hardRed = e.red && !e.pierceGuard;
        const w = hitWeight(e.playerDamage, hardRed);
        const big = hardRed || w >= 0.5;
        after += freeze(hit, round(hardRed ? lerp(HITSTOP.hitRed, 0.11, w) : lerp(HITSTOP.hit, 0.08, w)));
        const react = zoneReact(e.zone, w);
        cue(hit, 'pose', { actor: 'hero', pose: contactPose(impactKind, e.zone) });
        if (e.pierceGuard) pierceGuardBeat(cue, hit, e.zone);
        else cue(hit, 'fx', { fx: big ? 'heroHitBig' : 'heroHit', zone: e.zone });
        cue(hit, 'whiteout', { actor: 'hero', color: 0xff5a4a, dur: round(lerp(0.06, 0.12, w)), alpha: round(lerp(0.45, 1, w)) });
        cue(hit, 'flash', { color: 0xc0242a, alpha: round(lerp(0.08, 0.34, w)), dur: round(lerp(0.16, 0.38, w)) });
        cue(hit, 'knock', { actor: 'hero', dx: -Math.round(lerp(4, 12, w) * react.push), dur: round(lerp(0.2, 0.3, w)) });
        cue(hit, 'lean', { actor: 'hero', rot: round(react.rot), dip: round(react.dip), dur: round(lerp(0.24, 0.36, w)) });
        if (w >= 0.5) cue(hit, 'zoom', { k: round(lerp(1.02, 1.05, w)), dur: 0.26 });
        shake(hit, round(lerp(3, 9, w)), round(lerp(0.16, 0.4, w)), -1);
        if (!e.pierceGuard) cue(hit, 'sfx', { id: big ? 'hitBig' : 'hit' });
        cue(hit, 'number', { actor: 'hero', zone: e.zone, value: e.playerDamage, tone: hardRed ? 'crit' : 'hurt' });
        cue(hit, 'hp', { player: e.playerHp, enemy: e.enemyHp });
        cue(hit, 'haptic', { ms: Math.round(lerp(18, 60, w)) });
        heroBusyUntil = after + round(lerp(0.22, 0.34, w) * k);
        cue(heroBusyUntil, 'pose', { actor: 'hero', pose: 'hero-ready' });
      } else if (e.kind === 'guard') {
        // A clean block pays off too: steel glint, the boots skid back, the camera gives a little.
        const heavy = e.red;
        after += freeze(hit, heavy ? HITSTOP.guardRed : HITSTOP.guard);
        const react = zoneReact(e.zone, heavy ? 1 : 0, 'guard');
        cue(hit, 'pose', { actor: 'hero', pose: contactPose('guard', e.zone) });
        cue(hit, 'fx', { fx: heavy ? 'guardHeavy' : 'guard', at: 'blade', zone: e.zone });
        exchangeClash(cue, hit, e, beat);
        cue(hit, 'fx', { fx: 'guardSkid', at: 'heroFeet', heavy });
        cue(hit, 'squash', { actor: 'hero', k: heavy ? 0.1 : 0.06, dur: 0.18 });
        cue(hit, 'knock', { actor: 'hero', dx: heavy ? -11 : -6, dur: heavy ? 0.32 : 0.22 });
        if (react.rot || react.dip) cue(hit, 'lean', { actor: 'hero', rot: round(react.rot), dip: round(react.dip), dur: heavy ? 0.3 : 0.22 });
        if (heavy || !beat || beat.count === 1) cue(hit, 'flash', { color: 0xcdeef4, alpha: heavy ? 0.2 : 0.1, dur: 0.12 });
        if (heavy || (tempo.run === 1 && !beat?.rhythm)) cue(hit, 'zoom', { k: heavy ? 1.04 : 1.02, dur: 0.2 });
        shake(hit, heavy ? 5 : 2.5, heavy ? 0.24 : 0.16, -1);
        cue(hit, 'sfx', { id: heavy ? 'guardHeavy' : 'guard' });
        if (beat?.rhythm !== 'close') cue(hit, 'label', { text: tempo.run > 1 ? `막기 ×${tempo.run}` : heavy ? '강공격 막기!' : '막기', tone: 'steel', at: 'hero', zone: e.zone });
        cue(hit, 'haptic', { ms: heavy ? 35 : 12 });
        heroBusyUntil = after + round((heavy ? 0.3 : 0.24) * k);
        if (!holdWard) cue(heroBusyUntil, 'pose', { actor: 'hero', pose: 'hero-ready' });
      } else {
        // Parry: the sharpest beat. Freeze, white flash, gold ring, then the counter lands.
        const stop = (beat?.more && !e.red) ? (e.precise ? 0.105 : 0.075) : e.precise ? HITSTOP.precise : HITSTOP.parry;
        after += freeze(hit, stop);
        cue(hit, 'pose', { actor: 'hero', pose: contactPose('parry', e.zone) });
        cue(hit, 'fx', { fx: e.precise && (!beat?.more || e.red) ? 'parryPrecise' : 'parry', at: 'blade', zone: e.zone });
        exchangeClash(cue, hit, e, beat);
        if (!beat || e.red || !beat.more) {
          cue(hit, 'flash', { color: 0xffffff, alpha: reducedMotion ? 0.12 : 0.42, dur: 0.12 });
          cue(hit, 'zoom', { k: 1.05, dur: 0.3 });
        }
        shake(hit, e.precise ? 5 : 3, 0.2, 1);
        cue(hit, 'sfx', { id: e.precise ? 'parryPrecise' : 'parry' });
        if (beat?.rhythm !== 'close') cue(hit, 'label', { text: e.precise ? '정밀 패링!' : '패링!', tone: 'gold', at: 'hero', zone: e.zone });
        cue(hit, 'haptic', { ms: 18 });
        const counterStart = after;

        if (e.finisher) {
          after = finisherBeats(cue, freeze, shake, slows, counterStart, e, finisherView);
        } else if (distance === 'close' && beat) {
          after = exchangeCounter(cue, freeze, shake, counterStart, e, beat, holdWard ? e.zone : null, drawnExchange);
        } else if (distance === 'close' && e.heavy) {
          // 강반격 card: the two-handed cut. A longer wind-up, a deeper step, a cleave instead of a flick.
          cue(counterStart, 'pose', { actor: 'hero', pose: 'hero-heavy-counter' });
          cue(counterStart, 'lunge', { actor: 'hero', dx: 30, dur: 0.26 });
          cue(counterStart, 'sfx', { id: 'slash' });
          cue(counterStart, 'label', { text: '강반격!', tone: 'gold', at: 'archer' });
          const strike = counterStart + HEAVY_STRIKE;
          cue(strike, 'fx', { fx: 'heavyCounterSlash', at: 'archer' });
          cue(strike, 'zoom', { k: 1.04, dur: 0.24 });
          after = strike + freeze(strike, round(lerp(0.07, 0.11, counterWeight(e.enemyDamage, e.precise))));
          enemyStruck(cue, shake, strike, e, 'archer-hit', { heavy: true });
          after += 0.4;
        } else if (distance === 'close') {
          // Close: a real sword counter. Lunge, slash, freeze, archer reels.
          cue(counterStart, 'pose', { actor: 'hero', pose: 'hero-counter' });
          cue(counterStart, 'lunge', { actor: 'hero', dx: 26, dur: 0.22 });
          cue(counterStart, 'sfx', { id: 'slash' });
          const strike = counterStart + 0.09;
          cue(strike, 'fx', { fx: 'counterSlash', at: 'archer' });
          after = strike + freeze(strike, round(lerp(0.045, 0.09, counterWeight(e.enemyDamage, e.precise))));
          enemyStruck(cue, shake, strike, e, 'archer-hit');
          after += 0.36;
        } else {
          // Range: the sword bats the arrow back along its own line (강반격: harder, faster, gilded).
          const fly = e.heavy ? 0.16 : 0.2;
          const reflected = authored && !authored.pattern.reattachMs;
          cue(counterStart, reflected ? 'ordnance' : 'arrow', {
            shot: e.index, zone: e.zone, back: true, red: e.red, heavy: e.heavy, dur: fly, kind: 'return', visual: authored,
          });
          cue(counterStart, 'sfx', { id: 'whoosh' });
          if (e.heavy) cue(counterStart, 'label', { text: '강반격!', tone: 'gold', at: 'archer' });
          const strike = counterStart + fly;
          after = strike + freeze(strike, round(lerp(e.heavy ? 0.05 : 0.03, e.heavy ? 0.08 : 0.06, counterWeight(e.enemyDamage, e.precise))));
          enemyStruck(cue, shake, strike, e, distance === 'far' ? 'archer-idle' : 'archer-hit', { heavy: e.heavy });
          after += 0.28;
        }
        heroBusyUntil = after;
        if (!holdWard) cue(after, 'pose', { actor: 'hero', pose: 'hero-ready' });
      }
      if (authored && !e.finisher) {
        const { pattern, socket } = authored;
        const recoverAt = Math.max(after, release + (pattern.reattachMs ?? 0) / 1000,
          release + pattern.releaseSeconds - socket.at + (after - hit > 0.3 ? 0.05 : 0));
        cue(recoverAt, 'pose', { actor: 'archer', pose: pattern.recovery });
        // Leave telegraph, release, flight, and reattachment alone. Only overlap the quiet tail.
        const surged = e.index === 0 && events[index + 1]?.type === 'gimmickSurge';
        const overlap = (surged || (beat?.more && !e.red && !defensePlan?.special)) && !pattern.reattachMs
          && !pattern.displayShot?.fixture ? Math.min(0.11, pattern.recoverSeconds * 0.35) : 0;
        after = recoverAt + pattern.recoverSeconds - overlap;
      }
      t = after;
    } else if (e.type === 'followup') {
      const start = Math.max(t, heroBusyUntil);
      const variant = e.mastery && masteryMotion?.[`${e.kind}-${e.mastery.mode}`];
      t = e.mastery
        ? masteryBeats(cue, freeze, shake, start, e, masteryMotion?.[e.kind], variant, reducedMotion)
        : followupBeats(cue, freeze, shake, start, e, reducedMotion, lastWard, drawnExchange, doctrineArt);
      if (e.heal && !e.mastery) {
        cue(t, 'hp', { player: e.playerHp, enemy: e.enemyHp });
        cue(t, 'label', { text: `회복 +${e.heal}`, tone: 'teal', at: 'hero' });
      }
      heroBusyUntil = t;
      lastWard = null;
    } else if (e.type === 'interrupt') {
      cue(t, 'label', { text: '연계 차단!', tone: 'gold', at: 'archer' });
      cue(t, 'pose', { actor: 'archer', pose: 'archer-hit' });
      cue(t, 'sfx', { id: 'parry' });
      shake(t, 2.4, 0.17);
      t += 0.36;
    } else if (e.type === 'gimmickSurge') {
      cue(t, 'label', { text: '연계 격발', tone: 'red', at: 'archer' });
    } else if (e.type === 'cancel' && !e.special) {
      cue(t, 'label', { text: '사격 중단', tone: 'steel', at: 'archerFeet' });
      t += 0.25;
    } else if (e.type === 'concept') {
      const first = events.findIndex((event) => event.type === 'concept');
      if (index === first) {
        const text = events.filter((event) => event.type === 'concept').map((event) => event.text).join(' · ');
        cue(t, 'label', { text, tone: 'teal', at: 'hero' });
      }
    } else if (e.type === 'draftCombo') {
      const first = events.findIndex((event) => event.type === 'draftCombo');
      if (index === first) {
        const combos = events.filter((event) => event.type === 'draftCombo');
        if (!reducedMotion) {
          for (const { shot } of combos) {
            if (shot == null) continue;
            const contact = cues.find((cue) => cue.type === 'contact' && cue.shot === shot);
            if (!contact) continue;
            const launch = cues.find((cue) => cue.type === 'ordnance' && cue.shot === shot && !cue.back);
            cue(contact.t, 'draftContact', { shot, zone: contact.zone, pose: launch?.contactPose ?? wardPose(contact.zone) });
          }
        }
        const text = combos.length === 1 ? `${e.name} · ${e.text}` : combos.map((event) => event.text).join(' · ');
        cue(t, 'label', { text, tone: 'teal', at: 'hero' });
      }
    } else if (e.type === 'move') {
      t = Math.max(t, heroBusyUntil) + 0.12;
      t = moveBeats(cue, shake, t, e, doctrineArt);
    } else if (e.type === 'enemyPhase') {
      t = Math.max(t, heroBusyUntil) + 0.08;
      cue(t, 'enemyPhase', { value: 2 });
      cue(t, 'pose', { actor: 'archer', pose: 'transition' });
      cue(t, 'label', { text: '두 번째 태세', tone: 'gold', at: 'archer' });
      cue(t, 'sfx', { id: 'charge' });
      t += e.duration;
    } else if (e.type === 'end') {
      t = Math.max(t, heroBusyUntil) + 0.1;
      if (e.result === 'won') {
        slows.push({ t: round(t), d: 0.8, k: 0.35 });
        cue(t, 'pose', { actor: 'archer', pose: 'archer-down' });
        cue(t, 'fx', { fx: 'defeat', at: 'archer' });
        cue(t, 'sfx', { id: 'victory' });
        cue(t + 0.5, 'pose', { actor: 'hero', pose: 'hero-victory' });
      } else {
        slows.push({ t: round(t), d: 0.8, k: 0.35 });
        cue(t, 'pose', { actor: 'hero', pose: 'hero-down' });
        cue(t, 'sfx', { id: 'defeat' });
      }
      cue(t + 0.9, 'result', { result: e.result });
      t += 1.1;
    } else if (e.type === 'fatigue') {
      // 지침: the deck ran out and was reshuffled; the hero pays for it before the next plan
      t = Math.max(t, heroBusyUntil) + 0.12;
      cue(t, 'label', { text: `지침 · 덱을 다시 섞음`, tone: 'red', at: 'hero' });
      cue(t + 0.1, 'number', { actor: 'hero', zone: 4, value: e.damage, tone: 'hurt' });
      cue(t + 0.1, 'hp', { player: e.playerHp, enemy: e.enemyHp });
      cue(t + 0.1, 'sfx', { id: 'hit' });
      shake(t + 0.1, 2.5, 0.14, -1);
      t += 0.55;
    } else if (e.type === 'turn') {
      t = Math.max(t, heroBusyUntil) + 0.15;
      cue(t, 'camera', { mode: 'plan', dur: 0.45 });
      cue(t, 'pose', { actor: 'hero', pose: 'hero-idle-a' });
      cue(t, 'pose', { actor: 'archer', pose: 'archer-idle' });
      cue(t + 0.2, 'phase', { phase: 'plan' });
      t += 0.45;
    }
  }
  const duration = round(Math.max(t, ...cues.map((c) => c.t)) + 0.05);
  cues.sort((a, b) => a.t - b.t);
  return { duration, cues, freezes, slows };
}

function authoredTell(cue, t, pattern, piercing) {
  cue(t, 'pose', { actor: 'archer', pose: pattern.tell });
  cue(t, 'sfx', { id: piercing ? 'charge' : 'draw' });
  if (piercing) cue(t, 'label', { text: '가드 관통', tone: 'red', at: 'archer' });
  if (pattern.displayShot?.guide === 'reflection') {
    cue(t + Math.max(0, pattern.tellSeconds - 0.24), 'aimGuide', { pattern, dur: Math.min(0.24, pattern.tellSeconds) });
  }
  if (pattern.displayShot?.fixture === 'igniter') {
    cue(t, 'fixture', { pattern, dur: pattern.tellSeconds + pattern.recoverSeconds });
  }
}

function pierceGuardBeat(cue, t, zone) {
  cue(t, 'fx', { fx: 'guardHeavy', at: 'blade', zone });
  cue(t, 'sfx', { id: 'guardHeavy' });
  cue(t, 'label', { text: '관통 피해 완화', tone: 'steel', at: 'hero', zone });
}

function volleyBeats(cue, freeze, shake, slows, start, shots, distance, finisherView, beats, previousWard, exchangeMoves) {
  const { pattern, socket } = shots[0].visual;
  authoredTell(cue, start, pattern, shots.some((shot) => shot.red));
  const release = start + pattern.tellSeconds;
  const flight = pattern.flightMs / 1000;
  const missingLaunch = pattern.releases[shots.length]?.at;
  if (!pattern.replayRelease) {
    cue(release, 'pose', { actor: 'archer', pose: pattern.release, hold: missingLaunch == null ? pattern.releaseHold : missingLaunch - 0.003 });
  }
  let lastContact = release;
  let releaseWardAt = release;
  let enemyDamage = 0;
  let finalCounter = null;
  const times = shots.map(({ visual }) => {
    const launch = release + (visual.returning ? socket.at + flight : visual.socket.at);
    const duration = visual.returning ? (pattern.secondContactMs - pattern.flightMs) / 1000 : flight;
    return { launch, duration, contact: launch + duration };
  });
  const reflected = (pattern.choreography || pattern.replayRelease) && distance !== 'close' && !pattern.reattachMs;
  const returnFlight = 0.22;
  const returningDamage = [];
  for (const [index, shot] of shots.entries()) {
    const { visual, zone } = shot;
    const { launch, duration, contact } = times[index];
    lastContact = contact;
    // Each scheduled launch starts on the authored frame that owns its release socket.
    if (pattern.replayRelease) cue(launch, 'pose', { actor: 'archer', pose: pattern.release });
    const next = times[index + 1]?.contact ?? Infinity;
    const distanceCatch = distance === 'close' ? exchangeMoves?.[`catch-close-${zone}`] : null;
    const take = pattern.choreography && catches(shot) && !shot.finisher && next - contact >= 0.105
      ? distanceCatch ?? exchangeMoves?.[`catch-${zone}`] : null;
    const impactKind = shot.pierceGuard ? 'guard' : shot.kind;
    cue(launch, 'ordnance', { shot: shot.index, visual, zone, kind: impactKind, red: shot.red, dur: duration,
      ...(take && { contactPose: take[0] }),
      more: !visual.returning && shots.some((other) => other.visual.returning) });
    cue(launch, 'sfx', { id: shot.red ? 'looseHeavy' : 'loose' });
    const beat = beats.get(shot);
    if (catches(shot) || shot.pierceGuard) stageWard(cue, previousWard, zone, Math.max(launch, releaseWardAt), lastContact, beat, exchangeMoves);
    previousWard = catches(shot) ? zone : null;
    cue(lastContact, 'pose', { actor: 'hero', pose: take?.[0] ?? contactPose(impactKind, zone) });
    cue(lastContact, 'contact', { shot: shot.index, zone, kind: shot.kind, red: shot.red, precise: shot.precise, finisher: shot.finisher, deflect: sideDeflect(shot, distance) });
    if (shot.pierceGuard) pierceGuardBeat(cue, lastContact, zone);
    else if (beat?.rhythm !== 'quick' || shot.precise) cue(lastContact, 'fx', { zone, at: shot.kind === 'hit' ? undefined : 'blade', fx: { parry: shot.precise && (!beat?.more || shot.red) ? 'parryPrecise' : 'parry', guard: 'guard', hit: 'heroHit' }[shot.kind] });
    exchangeClash(cue, lastContact, shot, beat);
    groupedBrace(cue, lastContact, zone, beat, next);
    releaseWardAt = contact + 0.006;
    if (take) {
      cue(contact + 0.033, 'pose', { actor: 'hero', pose: take[1] });
      cue(contact + 0.061, 'pose', { actor: 'hero', pose: wardPose(zone) });
      releaseWardAt = contact + 0.065;
    }
    if (!shot.pierceGuard) cue(lastContact, 'sfx', { id: shot.precise && shot.kind === 'parry' ? 'parryPrecise' : shot.kind });
    if (shot.kind === 'hit') {
      cue(lastContact, 'number', { actor: 'hero', zone, value: shot.playerDamage, tone: 'hurt' });
      shake(lastContact, 3, 0.16, -1);
    }
    if (shot.kind === 'parry') {
      if (distance !== 'close' && !pattern.reattachMs) {
        cue(lastContact, 'ordnance', { shot: shot.index, visual, zone, back: true, dur: returnFlight });
        if (reflected) {
          const arrives = contact + returnFlight;
          const health = shots[times.findLastIndex((flight) => flight.contact <= arrives)].playerHp;
          const accent = shot.precise && (!beat?.more || beat.rhythm === 'plant');
          returningDamage.push({ arrives, damage: (shot.enemyHpBefore ?? shot.enemyHp + shot.enemyDamage) - shot.enemyHp });
          cue(arrives, 'fx', { fx: accent ? 'counterCrit' : 'counterHit', at: 'archer' });
          cue(arrives, 'sfx', { id: shot.heavy ? 'heavyCounter' : accent ? 'counterCrit' : 'counter' });
          cue(arrives, 'number', { actor: 'archer', value: shot.enemyDamage, tone: accent ? 'crit' : 'damage' });
          cue(arrives, 'hp', { player: health, enemy: shot.enemyHp });
        }
      }
      enemyDamage += shot.enemyDamage;
      finalCounter = shot;
    }
    const pending = reflected ? returningDamage.reduce((sum, shot) => sum + (shot.arrives > contact ? shot.damage : 0), 0) : enemyDamage;
    cue(lastContact, 'hp', { player: shot.playerHp, enemy: shot.enemyHp + pending });
  }
  const retractEnd = pattern.reattachMs == null ? release : release + socket.at + pattern.reattachMs / 1000;
  const recover = Math.max(release + pattern.releaseSeconds, lastContact + 0.11, retractEnd);
  cue(recover, 'pose', { actor: 'archer', pose: pattern.recovery });
  if (finalCounter?.finisher) return { end: finisherBeats(cue, freeze, shake, slows, recover + 0.06, finalCounter, finisherView), ward: null };
  let end = recover + pattern.recoverSeconds;
  const last = shots.at(-1);
  const lastBeat = beats.get(last);
  const ward = lastBeat?.more || lastBeat?.followup ? last.zone : null;
  const continued = finalCounter && shots.slice(shots.indexOf(finalCounter) + 1).every(catches);
  const counterBeat = continued && beats.get(finalCounter);
  const counter = finalCounter && { ...finalCounter, playerHp: last.playerHp, enemyDamage };
  if (counter && reflected) {
    cue(end, 'hp', { player: last.playerHp, enemy: last.enemyHp });
  } else if (counter && distance === 'close' && counterBeat) {
    end = exchangeCounter(cue, freeze, shake, end, counter, { ...counterBeat, more: !!lastBeat?.more }, ward, exchangeMoves);
  } else if (counter) {
    const strike = distance === 'close' ? end + 0.09 : end;
    if (distance === 'close') {
      cue(end, 'pose', { actor: 'hero', pose: 'hero-counter' });
      cue(end, 'lunge', { actor: 'hero', dx: 26, dur: 0.22 });
      cue(strike, 'fx', { fx: 'counterSlash', at: 'archer' });
    }
    enemyStruck(cue, shake, strike, counter, 'archer-hit');
    end = ward != null && distance === 'close' ? Math.max(strike + 0.32, end + 0.52) : strike + 0.32;
    if (ward != null) cue(end, 'pose', { actor: 'hero', pose: wardPose(ward) });
  }
  if (ward == null) cue(end, 'pose', { actor: 'hero', pose: 'hero-ready' });
  return { end, ward };
}

function exchangeCounter(cue, freeze, shake, start, shot, beat, ward, exchangeMoves) {
  const strike = start + (shot.heavy ? HEAVY_STRIKE : 0.09);
  const travel = beat.more ? (shot.heavy ? 0.27 : 0.23) : (shot.heavy ? 0.41 : 0.34);
  const closing = beat.rhythm === 'close' && !beat.more;
  const drawnWard = beat.more && ward === shot.zone ? ward : closing ? shot.zone : null;
  const frames = drawnWard != null && exchangeMoves?.[`counter-${drawnWard}`];
  if (frames) {
    cue(start, 'pose', { actor: 'hero', pose: frames[0] });
    cue(start + (strike - start) * 0.54, 'pose', { actor: 'hero', pose: frames[1] });
    cue(strike, 'pose', { actor: 'hero', pose: frames[2] });
  } else {
    cue(start, 'pose', { actor: 'hero', pose: shot.heavy ? 'hero-heavy-counter' : 'hero-counter' });
  }
  cue(start, 'lunge', { actor: 'hero', dx: frames ? (closing ? 15 : 7) : beat.more ? 16 : 25 + beat.intensity * 2, dur: travel, tight: true, ...(frames ? { drawn: true } : {}) });
  cue(start, 'sfx', { id: 'slash' });
  cue(strike, 'exchangeCut', { zone: shot.zone, intensity: beat.intensity, heavy: shot.heavy, last: !beat.more });
  enemyStruck(cue, shake, strike, shot, 'archer-hit', { heavy: shot.heavy, restrained: beat.more });
  const stop = freeze(strike, beat.more ? 0.045 : shot.heavy ? 0.09 : 0.07);
  const end = start + travel + stop;
  if (frames) {
    const recover = strike + stop;
    cue(lerp(recover, end, 0.26), 'pose', { actor: 'hero', pose: frames[3] });
    cue(lerp(recover, end, 0.64), 'pose', { actor: 'hero', pose: frames[4] });
  }
  // Re-seat the weapon on the last contacted ward once the step has returned to its planted foot.
  if (ward != null) cue(end, 'pose', { actor: 'hero', pose: wardPose(ward) });
  return end;
}

function enemyStruck(cue, shake, t, e, pose, { heavy = false, restrained = false } = {}) {
  const w = heavy ? Math.max(0.6, counterWeight(e.enemyDamage, e.precise)) : counterWeight(e.enemyDamage, e.precise);
  cue(t, 'pose', { actor: 'archer', pose });
  cue(t, 'fx', { fx: !restrained && (e.precise || w >= 0.6) ? 'counterCrit' : 'counterHit', at: 'archer' });
  cue(t, 'whiteout', { actor: 'archer', color: 0xffffff, dur: round(lerp(0.06, 0.1, w)),
    alpha: round(lerp(0.55, 1, w) * (restrained ? 0.55 : 1)) });
  cue(t, 'knock', { actor: 'archer', dx: Math.round(lerp(5, 13, w)), dur: round(lerp(0.2, 0.28, w)) });
  shake(t, round(lerp(2.5, 6, w)), round(lerp(0.16, 0.26, w)), 1);
  cue(t, 'sfx', { id: heavy ? 'heavyCounter' : e.precise ? 'counterCrit' : 'counter' });
  cue(t, 'number', { actor: 'archer', value: e.enemyDamage, tone: (e.precise || heavy) && e.enemyDamage >= 12 ? 'crit' : 'deal' });
  cue(t, 'hp', { player: e.playerHp, enemy: e.enemyHp });
  if (!e.visual) cue(t + 0.3, 'pose', { actor: 'archer', pose: 'archer-idle' });
}

/** Zero-range finisher: dim, slow, one cut through, impact frame, the archer is thrown back to mid range. */
function finisherBeats(cue, freeze, shake, slows, t0, e, { reducedMotion, cutIn }) {
  let t = t0;
  cue(t, 'dim', { alpha: 0.55, dur: 1.5 });
  cue(t, 'pose', { actor: 'hero', pose: 'hero-finisher-ready' });
  if (cutIn) cue(t, 'finisherCutIn', { phase: 'focus' });
  else cue(t, 'label', { text: '일섬', tone: 'finisher', at: 'center' });
  cue(t, 'sfx', { id: 'finisherCharge' });
  cue(t, 'zoom', { k: 1.12, dur: 0.6 });
  slows.push({ t: round(t), d: 0.42, k: reducedMotion ? 0.8 : 0.35 });
  t += 0.42;
  if (cutIn) cue(t, 'finisherCutIn', { phase: 'slash' });
  cue(t, 'fx', { fx: 'finisherCut', at: 'archer' });
  cue(t, 'teleport', { actor: 'hero', to: 'pastArcher' });
  cue(t, 'pose', { actor: 'hero', pose: 'hero-finisher-cut' });
  cue(t, 'afterimage', { actor: 'hero', count: 5 });
  cue(t, 'sfx', { id: 'finisher' });
  cue(t, 'impactFrame', { dur: reducedMotion ? 0 : 0.14 });
  t += freeze(t, HITSTOP.finisher);
  if (cutIn) cue(t, 'finisherCutIn', { phase: null });
  cue(t, 'pose', { actor: 'archer', pose: 'archer-knockback' });
  // lifted and crumpled in place: the hero now stands past the archer, so no throw into them
  cue(t, 'knock', { actor: 'archer', dx: 14, dy: -18, dur: 0.7 });
  cue(t, 'whiteout', { actor: 'archer', color: 0xffffff, dur: 0.12 });
  cue(t, 'fx', { fx: 'finisherBurst', at: 'archer' });
  cue(t, 'number', { actor: 'archer', value: e.enemyDamage, tone: 'finisher' });
  cue(t, 'hp', { player: e.playerHp, enemy: e.enemyHp });
  shake(t, 11, 0.55, 1);
  cue(t, 'haptic', { ms: 90 });
  cue(t + 0.35, 'pose', { actor: 'hero', pose: 'hero-finisher-after' });
  return t + 0.9;
}

function doctrineBeats(cue, freeze, shake, t, e, art, motion) {
  const strike = t + motion.strike;
  for (const [index, time] of motion.frames) {
    const pose = art ? doctrinePose(e.kind, index) : e.enemyDamage ? 'hero-counter' : 'hero-ready';
    cue(t + time, 'pose', { actor: 'hero', pose });
  }
  if (motion.lunge) cue(strike - 0.09, 'lunge', { actor: 'hero', dx: motion.lunge, dur: 0.27 });
  if (art) cue(strike, 'fx', { fx: motion.fx ?? 'doctrineEdge', kind: e.kind, at: 'technique' });
  cue(strike, 'fx', { fx: 'landDust', at: 'heroFeet' });
  cue(strike, 'sfx', { id: e.enemyDamage ? 'slash' : 'guardHeavy' });
  freeze(strike, e.enemyDamage ? 0.067 : 0.045);
  if (e.enemyDamage) enemyStruck(cue, shake, strike, e, 'archer-hit', { heavy: e.kind === 'emberHew' });
  else shake(strike, 2.5, 0.13);
  const end = Math.max(t + motion.duration, e.enemyDamage ? strike + 0.32 : 0);
  cue(end, 'pose', { actor: 'hero', pose: 'hero-ready' });
  return end;
}

function masteryBeats(cue, freeze, shake, start, e, base, variant, reducedMotion) {
  const motion = reducedMotion ? base : variant || base;
  // Keep the short four-cel sequence while showing which side of Sera's shield took the impact.
  const heldContact = reducedMotion && e.kind === 'shieldHold' && variant ? variant.contactPose : null;
  const strike = start + (motion?.strike ?? 0.23);
  const poseKind = motion?.poseKind ?? e.kind;
  const mode = e.mastery.mode;
  const impact = mode === 'crush' || mode === 'rip';
  const shield = e.kind === 'shieldHold' || e.kind === 'shieldRush';
  const twin = e.kind === 'crossRiposte' || e.kind === 'shadowStep';
  const fx = shield ? (e.kind === 'shieldHold' ? 'shieldPlant' : 'shieldDrive')
    : twin ? 'crossRiposte' : 'doctrineEdge';
  cue(start, 'label', { text: e.mastery.name, tone: 'amber', at: 'hero' });
  if (motion) {
    for (const [index, time] of motion.beats) {
      const pose = heldContact && time === motion.strike ? heldContact : masteryPose(poseKind, index);
      cue(start + time, 'pose', { actor: 'hero', pose });
    }
  } else cue(start, 'pose', { actor: 'hero', pose: e.enemyDamage ? 'hero-counter' : 'hero-ready' });
  if (impact) cue(strike - 0.1, 'lunge', { actor: 'hero', dx: e.kind === 'hookReap' ? 9 : 20, dur: 0.25 });
  if (!reducedMotion && (mode === 'breach' || mode === 'retreat')) {
    cue(strike, 'afterimage', { actor: 'hero', count: 2 });
  }
  if (motion) {
    const authored = !reducedMotion && MASTERY_FX[`${e.kind}-${mode}`];
    const contact = authored ? motion.beats.find(([, time]) => time === motion.strike)?.[0] : undefined;
    if (contact != null) {
      const pose = masteryPose(poseKind, contact);
      cue(Math.max(start, strike - authored.lead), 'fx', { fx: `${authored.fx}Lead`, pose });
      cue(strike, 'fx', { fx: authored.fx, at: 'technique', pose });
    } else cue(strike, 'fx', { fx, kind: e.kind, at: 'technique', anchored: twin, direction: -1 });
    if (e.kind === 'emberHew') cue(strike, 'fx', { fx: 'forgeContact', mode, at: 'technique' });
  }
  cue(strike, 'fx', { fx: shield ? 'shieldFooting' : 'landDust', at: 'heroFeet' });
  const shieldSound = e.kind === 'shieldHold' && mode === 'tempo' ? 'guard' : 'guardHeavy';
  cue(strike, 'sfx', { id: e.enemyDamage ? 'slash' : shieldSound });
  if (e.enemyDamage) enemyStruck(cue, shake, strike, e, 'archer-hit', { heavy: impact });
  else cue(strike, 'hp', { player: e.playerHp, enemy: e.enemyHp });
  if (e.heal) cue(strike + 0.16, 'label', { text: `회복 +${e.heal}`, tone: 'teal', at: 'hero' });
  if (impact) freeze(strike, 0.08);
  const end = Math.max(start + (motion?.duration ?? 0.48), e.enemyDamage ? strike + 0.32 : 0);
  cue(end, 'pose', { actor: 'hero', pose: 'hero-ready' });
  return end;
}

function followupBeats(cue, freeze, shake, t, e, reducedMotion, lastWard, exchangeMoves, doctrineArt) {
  if (e.kind === 'shadowStep') {
    cue(t, 'fx', { fx: 'shadowOpening', at: 'heroFeet' });
    return t + 0.14;
  }
  cue(t, 'label', { text: e.name, tone: 'teal', at: 'hero' });
  const motion = DOCTRINE_MOTION[e.kind];
  if (motion && (doctrineArt || e.kind !== 'shieldHold')) return doctrineBeats(cue, freeze, shake, t, e, doctrineArt, motion);
  if (e.kind === 'crossRiposte') {
    const rowChange = Math.floor(e.zone / 3) - Math.floor(e.fromZone / 3);
    const move = rowChange > 0 ? 'riposte-drop' : rowChange < 0 ? 'riposte-rise' : 'riposte-cross';
    const frames = exchangeMoves?.[move];
    cue(t, 'pose', { actor: 'hero', pose: frames?.[0] ?? 'hero-cross-load' });
    if (frames) {
      cue(t + 0.08, 'pose', { actor: 'hero', pose: frames[1] });
      cue(t + 0.185, 'pose', { actor: 'hero', pose: frames[3] });
      cue(t + 0.35, 'pose', { actor: 'hero', pose: frames[5] });
      cue(t + 0.14, 'fx', { fx: 'landDust', at: 'heroFeet' });
    } else {
      cue(t, 'lean', { actor: 'hero', rot: 0.04, dip: 0.085, dur: 0.18 });
    }
    cue(t + 0.08, 'lunge', { actor: 'hero', dx: 35, dur: 0.22 });
    if (!reducedMotion) cue(t + 0.08, 'afterimage', { actor: 'hero', count: 2 });
    cue(t + 0.14, 'pose', { actor: 'hero', pose: frames?.[2] ?? 'hero-cross-edge' });
    const direction = (e.fromZone < e.zone ? -1 : 1) * (frames && !rowChange ? 0.35 : 1);
    const lead = frames ? { at: 'dagger', hand: 1 } : { at: 'archer' };
    const finish = frames ? { at: 'dagger', hand: 0 } : { at: 'archer' };
    cue(t + 0.14, 'fx', { fx: 'daggerLead', ...lead, direction });
    cue(t + 0.14, 'sfx', { id: 'slash' });
    const strike = t + 0.23;
    cue(strike, 'pose', { actor: 'hero', pose: frames?.[4] ?? 'hero-cross-open' });
    cue(strike, 'fx', { fx: 'crossRiposte', ...finish, direction: frames && rowChange ? direction : -direction });
    freeze(strike, 0.055);
    enemyStruck(cue, shake, strike, e, 'archer-hit');
    if (!reducedMotion) cue(strike, 'zoom', { k: e.plus ? 1.08 : 1.05, dur: 0.32 });
    cue(strike + 0.32, 'pose', { actor: 'hero', pose: 'hero-ready' });
    return strike + 0.32;
  }
  const drive = e.kind === 'shieldRush';
  const braceZone = drive ? e.zone : Math.floor(e.zone / 3) * 3 + 1;
  const from = lastWard ?? e.zone;
  if (braceZone !== from) stageWard(cue, from, braceZone, t, t + 0.12);
  const plant = t + (braceZone === from ? 0 : 0.12);
  cue(plant, 'pose', { actor: 'hero', pose: wardPose(braceZone) });
  cue(plant, 'fx', { fx: drive ? 'shieldDrive' : 'shieldPlant', at: 'shield', zone: braceZone });
  cue(plant, 'fx', { fx: 'shieldFooting', at: 'heroFeet' });
  cue(plant, 'lean', { actor: 'hero', rot: drive ? 0.095 : -0.02, dip: 0.08, dur: 0.26 });
  cue(plant, 'sfx', { id: 'guardHeavy' });
  freeze(plant, drive ? 0.045 : 0.065);
  shake(plant, drive ? 2.1 : 3.6, 0.14, -1);
  if (!drive) cue(plant + 0.31, 'pose', { actor: 'hero', pose: 'hero-ready' });
  return plant + (drive ? 0.12 : 0.31);
}

function moveBeats(cue, shake, t, e, doctrineArt = false) {
  switch (e.reason) {
    case 'mastery-advance':
    case 'mastery-retreat': {
      cue(t, 'pose', { actor: 'hero', pose: 'hero-dash' });
      cue(t, 'dash', { to: e.to, dur: 0.36, who: 'both' });
      cue(t, 'sfx', { id: 'dash' });
      cue(t + 0.36, 'pose', { actor: 'hero', pose: 'hero-land' });
      cue(t + 0.36, 'fx', { fx: 'landDust', at: 'heroFeet' });
      return t + 0.49;
    }
    case 'scarf-break': {
      cue(t, 'pose', { actor: 'hero', pose: 'hero-dash' });
      cue(t, 'dash', { to: e.to, dur: 0.30 });
      cue(t, 'sfx', { id: 'dash' });
      cue(t + 0.29, 'pose', { actor: 'hero', pose: doctrineArt ? doctrinePose('scarfBreak', 3) : 'hero-land' });
      cue(t + 0.29, 'fx', { fx: 'landDust', at: 'heroFeet' });
      return t + 0.44;
    }
    case 'shield-rush': {
      cue(t, 'pose', { actor: 'hero', pose: doctrineArt ? doctrinePose('shieldRush', 0) : 'hero-shield-drive' });
      cue(t, 'dash', { to: e.to, dur: 0.33 });
      cue(t, 'fx', { fx: 'dashDust', at: 'heroFeet' });
      cue(t, 'sfx', { id: 'dash' });
      if (doctrineArt) cue(t + 0.075, 'pose', { actor: 'hero', pose: doctrinePose('shieldRush', 1) });
      cue(t + 0.14, 'pose', { actor: 'hero', pose: doctrineArt ? doctrinePose('shieldRush', 2) : wardPose(5) });
      cue(t + 0.14, 'fx', { fx: 'shieldDrive', at: doctrineArt ? 'technique' : 'shield', zone: 5 });
      if (doctrineArt) cue(t + 0.31, 'pose', { actor: 'hero', pose: doctrinePose('shieldRush', 3) });
      cue(t + 0.33, 'fx', { fx: 'landDust', at: 'heroFeet' });
      shake(t + 0.33, 4.5, 0.18, 1);
      cue(t + 0.46, 'pose', { actor: 'hero', pose: 'hero-ready' });
      return t + 0.46;
    }
    case 'advance':
    case 'chase': {
      cue(t, 'label', { text: e.reason === 'chase' ? '추격!' : '돌파!', tone: 'teal', at: 'hero' });
      if (e.reason === 'chase') {
        cue(t, 'pose', { actor: 'archer', pose: 'archer-backstep' });
        cue(t, 'sfx', { id: 'backstep' });
      }
      cue(t, 'pose', { actor: 'hero', pose: 'hero-dash' });
      cue(t, 'dash', { to: e.to, dur: 0.38 });
      cue(t, 'afterimage', { actor: 'hero', count: 4 });
      cue(t, 'fx', { fx: 'dashDust', at: 'heroFeet' });
      cue(t, 'sfx', { id: 'dash' });
      cue(t + 0.38, 'fx', { fx: 'landDust', at: 'heroFeet' });
      shake(t + 0.38, 2, 0.14, 1);
      cue(t + 0.38, 'pose', { actor: 'hero', pose: 'hero-land' });
      cue(t + 0.4, 'pose', { actor: 'archer', pose: 'archer-idle' });
      return t + 0.62;
    }
    case 'advance-failed':
    case 'chase-failed': {
      const action = e.reason === 'chase-failed' ? '추격' : '돌파';
      cue(t, 'label', { text: `${action} 실패 · ${e.blockedByHit ? '피격' : '패링 불발'}`, tone: 'steel', at: 'hero' });
      cue(t, 'pose', { actor: 'hero', pose: 'hero-step-back' });
      cue(t, 'knock', { actor: 'hero', dx: 6, dur: 0.3 });
      if (e.to !== e.from) {
        cue(t + 0.1, 'pose', { actor: 'archer', pose: 'archer-backstep' });
        cue(t + 0.1, 'dash', { to: e.to, dur: 0.4, who: 'archer' });
        cue(t + 0.1, 'sfx', { id: 'backstep' });
        cue(t + 0.5, 'fx', { fx: 'landDust', at: 'archerFeet' });
        cue(t + 0.5, 'pose', { actor: 'archer', pose: 'archer-idle' });
      }
      cue(t + 0.3, 'pose', { actor: 'hero', pose: 'hero-ready' });
      return t + (e.to !== e.from ? 0.7 : 0.45);
    }
    case 'retreat': {
      cue(t, 'label', { text: '사수 후퇴', tone: 'red', at: 'archer' });
      cue(t, 'pose', { actor: 'archer', pose: 'archer-backstep' });
      cue(t, 'dash', { to: e.to, dur: 0.4, who: 'archer' });
      cue(t, 'sfx', { id: 'backstep' });
      cue(t + 0.4, 'fx', { fx: 'landDust', at: 'archerFeet' });
      cue(t + 0.4, 'pose', { actor: 'archer', pose: 'archer-idle' });
      return t + 0.6;
    }
    case 'knockback': {
      // The finisher left the hero past the archer: flash back home, then the archer reels back to the new range.
      cue(t, 'teleport', { actor: 'hero', to: 'home', distance: e.to });
      cue(t, 'pose', { actor: 'hero', pose: 'hero-ready' });
      cue(t, 'sfx', { id: 'dash' });
      cue(t, 'fx', { fx: 'landDust', at: 'heroFeet' });
      cue(t + 0.06, 'pose', { actor: 'archer', pose: 'archer-backstep' });
      cue(t + 0.06, 'dash', { to: e.to, dur: 0.36, who: 'archer' });
      cue(t + 0.42, 'fx', { fx: 'landDust', at: 'archerFeet' });
      cue(t + 0.42, 'pose', { actor: 'archer', pose: 'archer-stagger' });
      shake(t + 0.42, 4, 0.2, 1);
      return t + 0.75;
    }
    default:
      return t;
  }
}

const round = (v) => Math.round(v * 1000) / 1000;

/** Is scene time t inside a hit-stop? */
export function frozenAt(script, t) {
  return script.freezes.some((f) => t >= f.t && t < f.t + f.d);
}

/** Hit-stop time already spent before scene time t (overlapping freezes count once). Actors run on t minus this. */
export function frozenBefore(script, t) {
  let total = 0, end = -Infinity;
  for (const f of [...script.freezes].sort((x, y) => x.t - y.t)) {
    const a = Math.max(f.t, end), b = Math.min(f.t + f.d, t);
    if (b > a) total += b - a;
    end = Math.max(end, f.t + f.d);
  }
  return total;
}

/** Scene-time speed factor at t (slow-motion windows). */
export function slowAt(script, t) {
  for (const s of script.slows) if (t >= s.t && t < s.t + s.d) return s.k;
  return 1;
}

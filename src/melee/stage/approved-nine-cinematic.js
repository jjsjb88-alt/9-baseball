import { defenseBeats } from './defense-flow.js';

// Approved by the author: 16 *full-scene* frames. This is a cinematic overlay,
// NOT 16 transparent character sprite cels. Its timestamps follow real engine
// contact cues; it never creates or changes a shot, card, HP, distance or result.
export const APPROVED_NINE_FRAME_COUNT = 16;

export function hasEarnedFullNine(events) {
  const volley = events.find((e) => e.type === 'volley');
  const shots = events.filter((e) => e.type === 'shot');
  if (!volley?.defense || shots.length !== 9) return false;
  if (new Set(shots.map((shot) => shot.zone)).size !== 9) return false;
  if (events.some((e) => e.type === 'cancel' || e.type === 'interrupt' || e.type === 'enemyPhase')) return false;
  const beats = defenseBeats(events, volley.defense);
  return beats.get(shots[8])?.fullNine === true;
}

const at = (t) => Math.max(0, Math.round(t * 1000) / 1000);

/** Adds visual-only cues to the existing deterministic turn timeline.
 * Frame 0: body's zone preview; 1: reacting to release;
 * 2..10: the nine *real* caught shots; 11..15: follow-through and recovery.
 */
export function withApprovedNineCinematic(script, events, { reducedMotion = false } = {}) {
  if (reducedMotion || !hasEarnedFullNine(events)) return script;
  const contacts = script.cues.filter((cue) => cue.type === 'contact');
  const launches = script.cues.filter((cue) =>
    (cue.type === 'arrow' || cue.type === 'ordnance') && !cue.back);
  if (contacts.length !== 9 || launches.length < 9) return script;

  const added = [
    { t: at(launches[0].t - 0.05), type: 'approvedNine', frame: 0, order: 0, zone: null },
    { t: at(contacts[0].t - 0.13), type: 'approvedNine', frame: 1, order: 0, zone: contacts[0].zone },
    ...contacts.map((contact, index) => ({
      t: contact.t, type: 'approvedNine',
      frame: index + 2, order: index + 1, zone: contact.zone,
    })),
  ];

  // Final frames are the approved material's follow-through, not extra engine damage.
  const lastT = contacts[8].t;
  [0.075, 0.155, 0.245, 0.35, 0.48].forEach((delay, index) =>
    added.push({ t: at(lastT + delay), type: 'approvedNine', frame: index + 11, order: 9, zone: null }));
  added.push({ t: at(lastT + 0.62), type: 'approvedNine', frame: null, order: 9, zone: null });

  return {
    ...script,
    cues: [...script.cues, ...added].sort((a, b) => a.t - b.t),
    duration: Math.max(script.duration, at(lastT + 0.68)),
  };
}

// Preview-only dynamic defense presentation (?defenseFlow=1).
//
// Game rules, judgement timing, damage and card flow are untouched. For each
// successful guard/parry contact we only replace the hero pose cues in the
// short window before contact with frames from the defense-only continuous
// flow, always advancing forward (wrapping around the loop) until the zone's
// block frame lands exactly on the existing contact cue. Any zone order
// therefore stays continuous and never plays backwards. Block contacts were
// verified on the weapon for all 18 hero/liv zones.
const round = (t) => Math.round(t * 1000) / 1000;

export function applyDynamicDefenseFlow(cues, flow) {
  if (!flow?.blockFrames?.length || !flow.frameCount) return cues;
  const contacts = cues
    .filter((c) => c.type === 'contact' && ['guard', 'parry'].includes(c.kind)
      && Number.isInteger(c.zone) && c.zone >= 0 && c.zone < flow.blockFrames.length
      && !c.ground && !c.pierceGuard)
    .sort((a, b) => a.t - b.t);
  let current = 0;
  let previousContact = -Infinity;
  for (const contact of contacts) {
    const target = flow.blockFrames[contact.zone] % flow.frameCount;
    const distance = (target - current + flow.frameCount) % flow.frameCount;
    const span = Math.min(0.72, Math.max(0.18, distance / 8));
    const start = Math.max(0, previousContact + 0.02, contact.t - span);
    // Replace only hero poses inside the approach window. Counter, recover,
    // HP, arrow and every other cue keep their existing timing.
    for (let i = cues.length - 1; i >= 0; i--) {
      const cue = cues[i];
      if (cue.type === 'pose' && cue.actor === 'hero' && cue.t >= start && cue.t <= contact.t) cues.splice(i, 1);
    }
    const steps = distance === 0 ? 1
      : Math.min(distance + 1, Math.max(2, Math.floor((contact.t - start) / 0.04) + 1));
    for (let step = 0; step < steps; step++) {
      const u = steps === 1 ? 1 : step / (steps - 1);
      const frame = (current + Math.round(distance * u)) % flow.frameCount;
      const t = step === steps - 1 ? contact.t : round(start + (contact.t - start) * u);
      cues.push({ t, type: 'pose', actor: 'hero', pose: `hero-flow-${frame}`, dynamicDefenseFlow: true });
    }
    const contactPose = `hero-flow-${target}`;
    for (const cue of cues) {
      if (cue.shot === contact.shot && cue.contactPose) cue.contactPose = contactPose;
    }
    current = target;
    previousContact = contact.t;
  }
  cues.sort((a, b) => a.t - b.t);
  return cues;
}

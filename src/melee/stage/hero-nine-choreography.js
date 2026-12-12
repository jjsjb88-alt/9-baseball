// Key poses are existing authored hero mastery cels, not interpolated arm-only rigs.
// This layer is used only by the hero nine-zone review. Every impact still lands
// on wardPose(zone), whose blade socket owns the projectile contact.
const POSE = Object.freeze({
  high: ['hero-mastery-ironPoint-crush-0', 'hero-mastery-ironPoint-crush-1', 'hero-mastery-ironPoint-crush-2'],
  mid: ['hero-mastery-scarfBreak-breach-0', 'hero-mastery-scarfBreak-breach-1', 'hero-mastery-scarfBreak-breach-2'],
  low: ['hero-mastery-scarfBreak-tempo-0', 'hero-mastery-scarfBreak-tempo-1', 'hero-mastery-scarfBreak-tempo-2'],
  rising: ['hero-mastery-ironPoint-rip-0', 'hero-mastery-ironPoint-rip-1', 'hero-mastery-ironPoint-rip-2'],
});

// A real card-catch chooses the target zone; a matching authored motion shows
// how the fighter recovers from the previous contact before the next one.
// No pose in this table changes engine decisions, contact sockets, or HP.
export function heroNineChoreography() {
  const transitions = {};
  for (let from = 0; from < 9; from++) {
    for (let to = 0; to < 9; to++) {
      if (from === to) continue;
      const delta = Math.floor(to / 3) - Math.floor(from / 3);
      const group = to < 3 ? (delta < 0 ? POSE.rising : POSE.high)
        : to < 6 ? POSE.mid : POSE.low;
      transitions[`${from}-${to}`] = group;
    }
  }
  for (let to = 0; to < 9; to++) {
    const group = to < 3 ? POSE.high : to < 6 ? POSE.mid : POSE.low;
    transitions[`catch-${to}`] = group;
  }
  return transitions;
}

export const HERO_NINE_TRANSITIONS = Object.freeze(heroNineChoreography());

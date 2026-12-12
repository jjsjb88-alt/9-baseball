// Read the resolved contacts, not the projected intent. A missed catch, dodge, or cancelled
// shot ends the exchange. The card centres can differ from the zones the weapons actually catch.
export const catches = (shot) => shot?.type === 'shot' && (shot.kind === 'guard' || shot.kind === 'parry');

export function defenseBeats(events, defense) {
  const beats = new Map();
  if (!defense) return beats;
  let streak = [];
  const flush = (followup = false) => {
    if (streak.length > 1) {
      const allNine = streak.length === 9 && new Set(streak.map(({ shot }) => shot.zone)).size === 9;
      let intensity = 0;
      streak.forEach(({ shot, cards }, index) => {
        const previous = streak[index - 1];
        const linked = !!previous && previous.shot.zone !== shot.zone && defense.links.some(([a, b]) => (
          (previous.cards.some((card) => card.center === a) && cards.some((card) => card.center === b))
          || (previous.cards.some((card) => card.center === b) && cards.some((card) => card.center === a))
        ));
        const shared = previous && cards.find((card) => previous.cards.includes(card) && card.shape !== 'point');
        const trained = cards.find((card) => card.trained);
        const count = index + 1;
        intensity = Math.max(intensity, Math.min(3, index + Number(!!trained) + Number(linked)));
        const more = count < streak.length;
        // A long exchange has two clear accents. Count actual contacts past any hit or cancelled shot.
        const rhythm = streak.length < 5 ? null
          : !more ? 'close' : count === Math.ceil(streak.length / 2) ? 'plant' : 'quick';
        beats.set(shot, {
          count, more, rhythm, nineStep: allNine ? count : null, fullNine: !more && allNine, followup: !more && followup, linked, intensity,
          shape: (shared || trained || cards[0])?.shape ?? 'point',
        });
      });
    }
    streak = [];
  };
  for (const event of events) {
    if (event.type === 'gimmickSurge') continue;
    if (!catches(event) || event.finisher) {
      flush(event.type === 'followup');
      continue;
    }
    const cards = defense.cards.filter((card) => card.cells.includes(event.zone) && card.precise === !!event.precise);
    streak.push({ shot: event, cards });
  }
  flush();
  return beats;
}

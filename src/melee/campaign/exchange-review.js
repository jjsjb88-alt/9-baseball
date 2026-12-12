// Authoring encounters composed from the shield soldier's real three release sockets.
// Only the review route constructs these. The expedition keeps its authored move packets.
export const EXCHANGE_LENGTHS = [5, 6, 8];

// Hero's final-deck review uses the real combat resolver, not a canned animation.
// It does not change the ordinary expedition's hand size, energy, or volley lengths.
export const NINE_ZONE_REVIEW_LENGTH = 9;
export const NINE_ZONE_REVIEW_ENERGY = 6; // review fixture only; not an earned campaign upgrade
export const NINE_ZONE_REVIEW_DECK = Object.freeze(['wide+', 'wide+', 'wide+', 'assist', 'precise', 'cut']);
export const NINE_ZONE_REVIEW_ORDER = Object.freeze([1, 0, 2, 4, 3, 5, 7, 6, 8]);

export const EXCHANGE_REVIEW_DECK = ['cut+', 'cut+', 'cut', 'assist', 'wide', 'precise', 'heavy'];
export const RIPOSTE_REVIEW_DECK = ['threadGuard', 'assist', 'assist', 'threadGuard', 'precise', 'precise', 'crossRiposte+'];
export const RIPOSTE_REVIEWS = [
  { id: 'cross', name: '옆베기', thread: 5, assist: 7 },
  { id: 'rise', name: '올려베기', thread: 7, assist: 5, lowFirst: true },
  { id: 'drop', name: '내려베기', thread: 7, assist: 5 },
];

const PHRASES = {
  5: [[4, 7, 5], [7, 4]],
  6: [[4, 7, 5], [7, 4, 5]],
  8: [[4, 7, 5], [7, 4, 7], [5, 4]],
  9: [[1, 0, 2], [4, 3, 5], [7, 6, 8]],
};

export function buildExchangeReview(encounter, length, { lowFirst = false } = {}) {
  const phrases = PHRASES[length];
  if (!phrases) throw new RangeError('Unknown defense review length');
  const native = encounter.patterns.find((pattern) => !pattern.ground && !pattern.secondContactMs && pattern.releases.length === 3);
  if (!native) throw new Error('Defense review needs the original triple release');

  const patterns = phrases.map((sequence, index) => {
    const zones = lowFirst && index === 0 ? [sequence[1], sequence[0], sequence[2]] : sequence;
    const nextRelease = native.releases[zones.length]?.at;
    return {
      ...native, index, zones, phase: 1, releases: native.releases.slice(0, zones.length),
      releaseHold: nextRelease == null ? undefined : nextRelease - 0.003,
      releaseSeconds: nextRelease ?? native.releaseSeconds,
    };
  });
  const beats = patterns.map(({ index: source }) => ({ kind: 'native', source }));
  return {
    ...encounter, name: length === NINE_ZONE_REVIEW_LENGTH ? '연발 방패병 · 9존 검무 검수' : `연발 방패병 · ${length}타`, hp: 240, patterns,
    retreat: false, pressure: false, specials: [], signature: undefined,
    moves: [{ name: `${length}타 연사`, beats }],
  };
}

// Three upgraded row guards form a legal reviewed hand. This helper only adjusts
// a fresh practice battle. The real engine still prices 2+2+2 energy, determines
// each guard/parry/hit and computes damage from the actual card placement.
export function prepareNineZoneReview(battle) {
  if (battle.player.fighter !== 'hero') throw new Error('Nine-zone review is hero-only');
  const all = [...battle.hand, ...battle.deck];
  const rows = all.filter((uid) => battle.cards[uid]?.kind === 'wide' && battle.cards[uid]?.plus).slice(0, 3);
  if (rows.length !== 3) throw new Error('Nine-zone review needs three trained row guards');
  const picked = new Set(rows);
  return {
    ...battle,
    energy: NINE_ZONE_REVIEW_ENERGY,
    hand: rows,
    deck: all.filter((uid) => !picked.has(uid)),
  };
}

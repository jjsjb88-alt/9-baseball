# Hero / Liv dynamic defense flow — impact analysis

Date: 2026-12-23. Branch-only preview; not merged, not deployed to main.
Supersedes the attack-flow assets of Draft PR #117 (kept unmerged): these
are defense-only clips, so block contacts land on the weapon (18/18 zones
verified, alpha 255) and no frame clips at the 192-cell edge (0/144 each).

## Summary

Adds hero (101 frames) and liv (100 frames) dynamic defense-flow atlases
(8 fps, 192 px cells, pivot [96, 160], shared 48-color palette) behind the
`?defenseFlow=1` preview flag. Playback always advances forward through the
loop and lands on the zone block frame at the existing contact cue, so any
zone order stays continuous. Ordinary play is unchanged.

## Nine-axis impact

1. UI / layout — 영향 있음 (preview only): flow frames use a larger cell;
   Actor reads per-frame cell/pivot so feet position and scale are kept.
   No DOM layout changes.
2. Input / gesture — 영향 없음: no input handling changes.
3. Game logic / balance — 영향 없음: judgement, damage, cards, HP and
   contact timing untouched; only hero pose cues before a successful
   guard/parry contact are replaced when the flag is on. Masterpiece trigger
   and deck-building tier boundaries are still undecided and not implemented.
4. Save / load — 영향 없음: no save schema changes.
5. Mobile viewport — 확인 필요: check portrait and landscape in preview;
   the 192-cell frame can paint wider than ordinary cels.
6. Scroll / overflow — 영향 없음: no CSS or overflow changes.
7. Existing user flow — 영향 없음 without the flag; with the flag only the
   approach poses before successful catches change.
8. Tests / regression — 영향 있음: adds
   tests/melee/dynamic-defense-flow.test.js (forward-only playback for an
   extreme zone order for both characters, hero/liv registration through
   battleArt, flag-off equivalence for HP cues).
9. Build / deploy — 영향 있음: atlases (hero 192,502 B, liv 214,646 B
   decoded; 407,148 B total) ship as base64 text (~550 KB) because the
   connector snapshot path is UTF-8 only, and are bundled even when the flag
   is off. Replace with binary WebP via a normal Git push before merge.

## Risks / open decisions

- Hero source frames 35-37 (2.92-3.08 s lunge) touch the source video's
  right edge; the 192-cell conversion itself has zero edge contact.
- Liv skirt reads dark brown in the source clip (no olive skirt).
- v1-polished effect parameters are recorded in the atlas JSON `effects`;
  in-game trail/spark FX wiring is a follow-up, not in this PR.
- Trigger condition and tier boundaries need a user rule decision.
- Visual check required: flag on/off, hero and liv, mobile portrait/
  landscape, extreme zone orders, counter/recover handoff after contact.

# Hero / Liv masterpiece flow — impact analysis

Date: 2026-12-22. Branch-only preview; not merged, not deployed to main.

## Summary

Adds the approved 75-frame continuous-motion flow atlases for hero and liv
(192 px cells, pivot [96, 160]) and connects them behind the
`?masterpieceFlow=1` preview flag. Playback always advances forward through
the loop and lands on the zone block frame at the existing contact cue, so
any zone order stays continuous. Ordinary play is unchanged.

## Nine-axis impact

1. UI / layout — 영향 있음 (preview only): flow frames use a larger cell;
   Actor now reads per-frame cell/pivot so the character keeps the same
   feet position and scale. No DOM layout changes.
2. Input / gesture — 영향 없음: no input handling changes.
3. Game logic / balance — 영향 없음: judgement, damage, cards, HP and
   contact timing are untouched; only hero pose cues before a successful
   guard/parry contact are replaced when the flag is on. Masterpiece trigger
   and deck-building tier boundaries are still undecided and intentionally
   not implemented here.
4. Save / load — 영향 없음: no save schema changes.
5. Mobile viewport — 확인 필요: preview must be checked in portrait and
   landscape; the 192-cell frame can paint wider than ordinary cels.
6. Scroll / overflow — 영향 없음: no CSS or overflow changes.
7. Existing user flow — 영향 없음 without the flag; with the flag only the
   approach poses before successful catches change.
8. Tests / regression — 영향 있음: adds tests/melee/masterpiece-flow.test.js
   covering forward-only playback for an extreme zone order, hero/liv
   registration through battleArt, and flag-off equivalence for HP cues.
9. Build / deploy — 영향 있음: two atlases (hero 144,140 B, liv 183,224 B
   decoded) ship as base64 text because the connector snapshot path is
   UTF-8 only. Replace with binary WebP via a normal Git push before merge.

## Risks / open decisions

- Contact points are carried from existing ward data (hero pilot metadata;
  liv existing ward cells) and need visual fine-tuning on the flow drawings.
- Jump frames are already clipped at the top in the source video; the
  192-cell conversion removes cell-edge clipping only.
- Trigger condition and tier boundaries need a user rule decision.
- Visual check required: flag on/off, hero and liv, mobile portrait/landscape,
  extreme zone orders, counter/recover handoff after contact.

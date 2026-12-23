# Hero / Liv dynamic defense-flow atlases

Defense-only continuous-motion atlases (facing the enemy, grounded, no jump
or back-turn; lunge / side-step / torso twist / low sweep). Hero 101 frames,
liv 100 frames, 8 fps, 192x192 cells with pivot [96, 160] so weapons, hair,
scarf and braid are not clipped; ordinary combat keeps the existing 160-cell
art. Zone block contacts were verified on the weapon for all 18 zones
(alpha 255) with 0/144 cell-edge touches per character. v1-polished effect
parameters (hero red trail, liv gold trail) live in each JSON `effects`.

The `.webp.b64` files are the WebP atlases encoded as text because the
GitHub connector snapshot path used for this branch accepts UTF-8 files
only. Before merge, replace them with the binary `.webp` files through a
normal Git push and update `src/melee/art/flow.js` to import the binary
atlases directly. Decoded sizes:

- hero: 192,502 bytes, 1536x2496
- liv: 214,646 bytes, 1536x2496

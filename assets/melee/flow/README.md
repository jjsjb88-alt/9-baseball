# Hero / Liv masterpiece flow atlases

75-frame, 8 fps continuous-motion atlases for the masterpiece segment only.
Cells are 192x192 with pivot [96, 160] so weapons, hair and scarf/coat tails
are not clipped; ordinary combat keeps the existing 160-cell art.

The `.webp.b64` files are the approved pilot WebP atlases encoded as text
because the GitHub connector snapshot path used for this branch accepts
UTF-8 files only. Before merge, replace them with the binary `.webp` files
through a normal Git push and update `src/melee/art/flow.js` to import the
binary atlases directly. The decoded bytes are exactly the pilot atlases:

- hero: 144,140 bytes, 1536x1920
- liv: 183,224 bytes, 1536x1920

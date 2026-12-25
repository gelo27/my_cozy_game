# Farm & House Builder

3rd-person farming and house-building sandbox built with Three.js, Rapier physics and React.

## Run Locally

**Prerequisites:** Node.js

1. Install dependencies: `npm install`
2. Run the dev server: `npm run dev` (http://localhost:3000)
3. Type-check: `npm run lint`

## Refresh Building Previews

With the dev server running, open [the building preview baker](http://localhost:3000/tools/building-previews.html) in a WebGL browser. Download the PNG into `art/src/building/` and the manifest into `src/building/`, replacing the existing files, then run `python tools/pack-images.py building-previews`. The baker uses the in-game building meshes, applies FXAA, and downsamples each preview to a 128×128 atlas tile.

## Images

The originals live in `art/`, which mirrors the project folders and is not shipped. The game loads WebP files made from them: after changing an original, run `python tools/pack-images.py` (needs Pillow). Inventory icons are drawn at 128×128 and packed at 64×64.

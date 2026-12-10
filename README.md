# Farm & House Builder

3rd-person farming and house-building sandbox built with Three.js, Rapier physics and React.

## Run Locally

**Prerequisites:** Node.js

1. Install dependencies: `npm install`
2. Run the dev server: `npm run dev` (http://localhost:3000)
3. Type-check: `npm run lint`

## Refresh Building Previews

With the dev server running, open [the building preview baker](http://localhost:3000/tools/building-previews.html) in a WebGL browser. Download the PNG and manifest into `src/building/`, replacing both existing files. The baker uses the in-game building meshes, applies FXAA, and downsamples each preview to a 64×64 atlas tile.

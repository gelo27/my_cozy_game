import * as THREE from 'three';

export const FIREPLACE_ARCH = { radius: 0.435, spring: 0.59 };
export const FIREPLACE_FACE = { width: 1.54, bottom: 0.13, top: 1.53 };

// Tiles with a gutter so the mipmaps don't sample the neighbouring material.
export const FIREPLACE_TILES = {
  front: [6, 6, 244, 244],
  side: [262, 6, 116, 244],
  brick: [390, 6, 116, 244],
  wood: [6, 262, 244, 52],
  hearth: [6, 326, 244, 116],
  log: [262, 262, 116, 116],
} as const;

const SIZE = 512;
type Tile = keyof typeof FIREPLACE_TILES;
export function fireplaceUV(tile: Tile, u: number, v: number): [number, number] {
  const [x, y, w, h] = FIREPLACE_TILES[tile];
  return [(x + u * w) / SIZE, 1 - (y + (1 - v) * h) / SIZE];
}

export function createFireplaceTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d')!;
  const stone = ['#a39785', '#aaa08f', '#b2a692', '#a69b8b', '#b7aa96', '#9e9384'];
  const brick = ['#584239', '#61483e', '#654b3e', '#5c443b'];
  const wood = ['#74523c', '#6c4b35', '#7c5840', '#624431'];
  let grainSeed = 863;
  function grainRandom(): number {
    grainSeed = (Math.imul(grainSeed, 1664525) + 1013904223) >>> 0;
    return grainSeed / 4294967296;
  }

  function drawTile(tile: Tile, base: string, paint: (w: number, h: number) => void): void {
    const [x, y, w, h] = FIREPLACE_TILES[tile];
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.rect(-6, -6, w + 12, h + 12);
    ctx.clip();
    ctx.fillStyle = base;
    ctx.fillRect(-6, -6, w + 12, h + 12);
    paint(w, h);
    // A little grain breaks up the broad colour fields without competing with the joints.
    for (let i = 0; i < w * h / 12; i++) {
      const px = grainRandom() * w;
      const py = grainRandom() * h;
      ctx.fillStyle = i % 2 ? 'rgba(255,238,211,0.06)' : 'rgba(38,27,19,0.08)';
      ctx.fillRect(px, py, 1 + grainRandom() * 2, 1 + grainRandom());
    }
    ctx.restore();
  }

  function courses(w: number, h: number, rows: number, columns: number, palette: string[]): void {
    const rowHeight = h / rows;
    const columnWidth = w / columns;
    for (let row = 0; row < rows; row++) {
      for (let col = -1; col < columns; col++) {
        const x = (col + (row % 2) * 0.5) * columnWidth;
        const y = row * rowHeight;
        ctx.fillStyle = palette[((row * 7 + col * 11) % palette.length + palette.length) % palette.length];
        ctx.fillRect(x + 1.5, y + 1.5, columnWidth - 3, rowHeight - 3);
        ctx.fillStyle = 'rgba(255,241,214,0.16)';
        ctx.fillRect(x + 2, y + 2, columnWidth - 4, 1);
      }
    }
  }

  drawTile('front', '#807568', (w, h) => {
    courses(w, h, 7, 4, stone);
    ctx.save();
    // Match the outline of the mesh in the same units as the arch.
    const { width, top, bottom } = FIREPLACE_FACE;
    ctx.translate(w / 2, h * (top - FIREPLACE_ARCH.spring) / (top - bottom));
    ctx.scale(w / width, h / (top - bottom));
    const r = FIREPLACE_ARCH.radius;
    const band = 0.124;
    ctx.strokeStyle = '#756a5d';
    ctx.lineWidth = band + 0.022;
    ctx.beginPath();
    ctx.arc(0, 0, r + band / 2, Math.PI, 2 * Math.PI);
    ctx.stroke();
    for (let i = 0; i < 9; i++) {
      const start = Math.PI + i * Math.PI / 9 + 0.012;
      const end = start + Math.PI / 9 - 0.024;
      ctx.beginPath();
      ctx.arc(0, 0, r + band / 2, start, end);
      ctx.strokeStyle = stone[(i * 5 + 3) % stone.length];
      ctx.lineWidth = band;
      ctx.stroke();
    }
    ctx.restore();
  });
  drawTile('side', '#807568', (w, h) => courses(w, h, 7, 2, stone));
  drawTile('brick', '#41332d', (w, h) => courses(w, h, 7, 4, brick));
  drawTile('hearth', '#a2998d', () => {});
  for (const tile of ['wood', 'log'] as const) {
    drawTile(tile, tile === 'wood' ? '#74513a' : '#65432e', (w, h) => {
      for (let i = 0; i < 23; i++) {
        ctx.fillStyle = wood[i % wood.length];
        const start = (i * 47) % w;
        ctx.fillRect(start - w / 2, (i * 19) % h, w * 0.65, 1 + i % 2);
      }
    });
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

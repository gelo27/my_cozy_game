import * as THREE from 'three';
import { fineSurfaceGrain, periodicNoise, stoneSurfaceTone } from '../../world/SurfacePatterns';

const SIZE = 512;
const courseEdges = [0, 36, 69, 111, 141, 184, 220, 249, 288, 325, 355, 397, 430, 467, SIZE];
const courseCount = courseEdges.length - 1;
const stoneTones = [
  [218, 212, 197], [204, 199, 187], [212, 202, 182], [189, 187, 179],
  [224, 217, 202], [200, 192, 175], [209, 205, 193], [196, 194, 187],
];

function courseJoints(row: number): number[] {
  const count = 7 + row % 4;
  const weights = Array.from({ length: count }, (_, i) =>
    0.5 + 1.25 * periodicNoise(i / count, row / courseCount, count, 103, courseCount));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  // Start each course inside a different stone, so the tile edge is never a straight vertical seam.
  let joint = -(0.25 + 0.5 * periodicNoise(0, row / courseCount, 1, 57, courseCount)) * SIZE * weights[0] / total;
  return weights.map((weight) => {
    const left = joint;
    joint += SIZE * weight / total;
    return left;
  });
}

type Point = [number, number];

function stoneOutline(points: Point[]): Path2D {
  const path = new Path2D();
  const last = points[points.length - 1];
  path.moveTo((last[0] + points[0][0]) / 2, (last[1] + points[0][1]) / 2);
  points.forEach(([x, y], index) => {
    const [nextX, nextY] = points[(index + 1) % points.length];
    path.quadraticCurveTo(x, y, (x + nextX) / 2, (y + nextY) / 2);
  });
  path.closePath();
  return path;
}

/** Cut limestone laid in uneven courses, with baked edge relief for the batched facade material. */
export function createLimestoneTexture(): { texture: THREE.CanvasTexture; thumbnailUrl: string } {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#a29a8b';
  ctx.fillRect(0, 0, SIZE, SIZE);

  function drawStone(left: number, right: number, row: number, stone: number): void {
    const top = courseEdges[row];
    const bottom = courseEdges[row + 1];
    const bed = (x: number, y: number) => y + (periodicNoise(x / SIZE, y / SIZE, 21, 23, 14) - 0.5) * 8;
    const jointLean = (x: number) => (periodicNoise(x / SIZE, top / SIZE, 19, 81, 14) - 0.5) * 9;
    const leftLean = jointLean(left);
    const rightLean = jointLean(right);
    const x1 = left + 1.1;
    const x2 = right - 1.1;
    const middle = (x1 + x2) / 2;
    const path = stoneOutline([
      [x1 + 2, bed(x1, top) + 1.2],
      [middle, bed(middle, top) + 1],
      [x2 - 2, bed(x2, top) + 1.2],
      [x2, bed(x2, top) + 4],
      [x2 + rightLean * 0.4, (top + bottom) / 2],
      [x2 + rightLean, bed(x2 + rightLean, bottom) - 3],
      [x2 + rightLean - 3, bed(x2 + rightLean, bottom) - 1.2],
      [middle, bed(middle, bottom) - 1],
      [x1 + leftLean + 2, bed(x1 + leftLean, bottom) - 1.2],
      [x1 + leftLean, bed(x1 + leftLean, bottom) - 4],
      [x1 + leftLean * 0.4, (top + bottom) / 2],
      [x1, bed(x1, top) + 4],
    ]);

    const sample = periodicNoise(stone / 10, row / courseCount, 10, 29, courseCount);
    const [r, g, b] = stoneTones[Math.floor(sample * stoneTones.length) % stoneTones.length];
    const color = (light: number) => `rgb(${r + light}, ${g + light}, ${b + light})`;
    const face = ctx.createLinearGradient(middle - 15, top, middle + 12, bottom);
    face.addColorStop(0, color(11));
    face.addColorStop(0.42, color(2));
    face.addColorStop(0.8, color(0));
    face.addColorStop(1, color(-15));
    ctx.fillStyle = face;
    ctx.fill(path);

    ctx.save();
    ctx.clip(path);
    const bevel = ctx.createLinearGradient(middle, top, middle, bottom);
    bevel.addColorStop(0, 'rgba(255, 247, 225, 0.35)');
    bevel.addColorStop(0.45, 'rgba(255, 247, 225, 0.06)');
    bevel.addColorStop(1, 'rgba(72, 50, 32, 0.35)');
    ctx.lineWidth = 3;
    ctx.strokeStyle = bevel;
    ctx.stroke(path);
    ctx.restore();
  }

  for (let row = 0; row < courseCount; row++) {
    const y = courseEdges[row];
    const bottom = courseEdges[row + 1];
    const joints = courseJoints(row);
    joints.forEach((left, stone) => {
      const right = joints[stone + 1] ?? joints[0] + SIZE;
      // Paint the same outline and shading on both sides of each tile edge.
      for (const dx of [-SIZE, 0, SIZE]) {
        if (right + dx < -8 || left + dx > SIZE + 8) continue;
        for (const dy of [-SIZE, 0, SIZE]) {
          if (bottom + dy < -8 || y + dy > SIZE + 8) continue;
          ctx.save();
          ctx.translate(dx, dy);
          drawStone(left, right, row, stone);
          ctx.restore();
        }
      }
    });
  }

  const image = ctx.getImageData(0, 0, SIZE, SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE;
      const v = y / SIZE;
      const grain = fineSurfaceGrain(u, v);
      const mottling = stoneSurfaceTone(u, v, grain);
      const speckle = periodicNoise(u, v, 192, 43);
      const grit = (mottling - 0.5) * 30 + (grain - 0.5) * 18 + (speckle - 0.5) * 12;
      const pixel = (y * SIZE + x) * 4;
      image.data[pixel] += grit;
      image.data[pixel + 1] += grit;
      image.data[pixel + 2] += grit;
    }
  }
  ctx.putImageData(image, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  return { texture, thumbnailUrl: canvas.toDataURL('image/png') };
}

"""Bakes the flower species' far sprites and inventory icons from public/models/flower_species.glb.

    python tools/bake-flower-impostors.py

Writes flower-species-impostors.png / .json and the flower tiles of inventory-icons.png (rows 9 and
10). The tulips keep their own flower-impostors.png. The PNG originals live in art/;
tools/pack-images.py packs them into the game's WebP at the end.
Needs numpy and Pillow.
"""
import importlib.util, json, os, subprocess, sys
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("crops", os.path.join(HERE, "bake-crop-impostors.py"))
crops = importlib.util.module_from_spec(spec)
spec.loader.exec_module(crops)
crops.PACK = "public/models/flower_species.glb"
ATLAS, FRAMES = "art/src/world/assets/flower-species-impostors.png", "src/world/assets/flower-species-impostors.json"
ICONS = "art/src/inventory/inventory-icons.png"
# Same order as FLOWER_SPECIES in src/world/FlowerSpecies.ts and the tiles in ItemIcon.tsx
SPECIES = ["dandelion_leaf", "dandelion", "calla", "daisy", "pansy", "morning_glory", "carnation", "lily", "rose", "hyacinth", "cranesbill"]
TILE, PAD, COLUMNS = 128, 6, 4
# Icon view per flower: azimuth and elevation (degrees) that show the blooms best
ICON_VIEW = {"dandelion_leaf": (76, 48), "dandelion": (76, 35), "hyacinth": (76, 18), "morning_glory": (76, 18), "lily": (76, 18), "rose": (76, 25)}

# Tall flowers: the icon shows this share from the top
ICON_TOP = {"lily": .55, "morning_glory": .7, "rose": .7, "carnation": .75}


def axes_of(azimuth, elevation):
    a, e = np.radians(azimuth), np.radians(elevation)
    facing = np.array([np.cos(e) * np.cos(a), np.sin(e), np.cos(e) * np.sin(a)])
    right = np.array([facing[2], 0, -facing[0]]) / np.hypot(facing[0], facing[2])
    return facing, right, np.cross(facing, right)


def render(mesh, axes, size, pad, top=1):
    """Square supersampled view filling `size` minus `pad`: coverage, albedo, normals and its bounds (m)."""
    u, v = mesh[0] @ axes[1], mesh[0] @ axes[2]
    keep = mesh[0][:, 1] >= mesh[0][:, 1].max() * (1 - top)
    if top < 1:
        u, v = u[keep], v[keep]
    half = max(u.max() - u.min(), v.max() - v.min()) / 2 * size / (size - 2 * pad)
    cu, cv = (u.max() + u.min()) / 2, (v.max() + v.min()) / 2
    xy = [cu - half, cv - half, cu + half, cv + half]
    # The rasteriser hides what is below the ground; the cards show leaves that dip under it
    lifted = (mesh[0] + [0, 10, 0], *mesh[1:])
    off = axes[2][1] * 10
    cov, alb, nor = crops.rasterise(lifted, axes, [xy[0], xy[1] + off, xy[2], xy[3] + off], size, size)
    return cov, alb, nor, xy


def bleed(rgb, known, steps):
    """Grows colour into the empty texels, so mipmaps don't darken the edges."""
    full, mask = np.where(known[..., None], rgb, 0), known.copy()
    for _ in range(steps):
        acc, cnt = np.zeros_like(full), np.zeros(mask.shape)
        for shift in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            m = np.roll(mask, shift, (0, 1))
            acc += np.roll(full, shift, (0, 1)) * m[..., None]
            cnt += m
        grow = ~mask & (cnt > 0)
        full[grow] = acc[grow] / cnt[grow][:, None]
        mask |= grow
    return full


def main():
    meshes = crops.load()
    rows = -(-len(SPECIES) // COLUMNS)
    atlas = np.zeros((rows * TILE, COLUMNS * TILE, 4), np.uint8)
    frames = {}
    icons = Image.open(ICONS).convert("RGBA")
    cell = icons.width // 8
    sheet = Image.new("RGBA", (icons.width, cell * 10))
    sheet.paste(icons.crop((0, 0, icons.width, cell * 8)), (0, 0))
    for i, name in enumerate(SPECIES):
        mesh = meshes[name]
        cov, alb, nor, xy = render(mesh, axes_of(76, 34.2), TILE, PAD)
        light = (crops.AMBIENT + np.maximum(0, nor @ crops.SUN))[..., None]
        a = crops.shrink(cov[..., None].astype(float))
        rgb = crops.shrink(alb * light * cov[..., None]) / np.maximum(a, 1e-6)
        tile = np.dstack([crops.to_srgb(bleed(rgb, a[..., 0] > 0, 16)), a])
        x, y = i % COLUMNS * TILE, i // COLUMNS * TILE
        atlas[y:y + TILE, x:x + TILE] = np.round(tile * 255)
        W, H = COLUMNS * TILE, rows * TILE
        frames[name] = {"xy": [round(float(k), 5) for k in xy], "uv": [x / W, 1 - (y + TILE) / H, (x + TILE) / W, 1 - y / H]}

        # Icon: brighter, lit from the upper left like the painted ones
        axes = axes_of(*ICON_VIEW.get(name, (76, 30)))
        cov, alb, nor, _ = render(mesh, axes, cell, 8, ICON_TOP.get(name, 1))
        sun = axes[0] * .6 - axes[1] * .45 + axes[2] * .75
        light = (.62 + .62 * np.maximum(0, nor @ (sun / np.linalg.norm(sun))))[..., None]
        a = crops.shrink(cov[..., None].astype(float))
        rgb = crops.to_srgb(crops.shrink(alb * light * cov[..., None]) / np.maximum(a, 1e-6))
        a[-6:] = 0  # a cut stem ends inside the tile
        icon = Image.fromarray(np.round(np.dstack([rgb, a]) * 255).astype(np.uint8))
        slot = 64 + i
        sheet.paste(icon, (slot % 8 * cell, slot // 8 * cell))
    Image.fromarray(atlas).save(ATLAS, optimize=True)
    with open(FRAMES, "w", newline="\n") as f:
        json.dump(frames, f, indent=2)
        f.write("\n")
    sheet.save(ICONS, optimize=True)
    subprocess.run([sys.executable, "tools/pack-images.py", "flower-species-impostors", "inventory-icons"], check=True)


main()

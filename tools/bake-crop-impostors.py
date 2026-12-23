"""Bakes art/src/farming/assets/crop-impostors.png and its .json frames from public/models/crop_stages.glb.

    python tools/bake-crop-impostors.py [crop:stage ...]      (default: every frame)

Every plant is seen from the same raised angle (the sunflower from its face), with whatever is
below the ground hidden, and lit like the original frames. Run
scripts/bake-impostor-cutouts.mjs afterwards to add the cutout hulls. The game's
WebP is packed by tools/pack-images.py at the end. Needs numpy and Pillow.
"""
import json, struct, subprocess, sys
import numpy as np
from PIL import Image

ATLAS, FRAMES, PACK = "art/src/farming/assets/crop-impostors.png", "src/farming/assets/crop-impostors.json", "public/models/crop_stages.glb"
CROPS = ["wheat", "carrot", "tomato", "strawberry", "cabbage", "corn", "sunflower", "eggplant", "pumpkin"]
CELL_W, CELL_H, PAD, MAX_W, MAX_H, SS = 112, 84, 8, 96, 64, 6
ELEVATION, AZIMUTH = 34.2, {"sunflower": 10}  # degrees; azimuth 76 for the rest


def view(crop):
    """Unit vectors towards the camera, to its right and up."""
    a, e = np.radians(AZIMUTH.get(crop, 76)), np.radians(ELEVATION)
    facing = np.array([np.cos(e) * np.cos(a), np.sin(e), np.cos(e) * np.sin(a)])
    right = np.array([facing[2], 0, -facing[0]]) / np.hypot(facing[0], facing[2])
    return facing, right, np.cross(facing, right)


# Fitted to the original frames: light = AMBIENT + max(0, n . SUN)
AMBIENT, SUN = 0.67, np.array([-0.123, 0.287, 0.059])


def load():
    raw = open(PACK, "rb").read()
    n = struct.unpack_from("<I", raw, 12)[0]
    j, binary = json.loads(raw[20:20 + n]), raw[28 + n:]
    types = {5123: ("<u2", 65535), 5125: ("<u4", 1), 5126: ("<f4", 1), 5121: ("u1", 255)}
    comps = {"SCALAR": 1, "VEC3": 3, "VEC4": 4}

    def get(i, scale=True):
        a = j["accessors"][i]
        t, d = types[a["componentType"]]
        c = comps[a["type"]]
        v = np.frombuffer(binary, t, a["count"] * c, j["bufferViews"][a["bufferView"]]["byteOffset"]).reshape(-1, c)
        return v / d if scale else v

    out = {}
    for node in j["nodes"]:
        p = j["meshes"][node["mesh"]]["primitives"][0]
        pos = get(p["attributes"]["POSITION"]).astype(float)
        pos[:, 1] -= max(0, pos[:, 1].min())
        out[node["name"]] = pos, get(p["attributes"]["NORMAL"]), get(p["attributes"]["COLOR_0"])[:, :3], get(p["indices"], False).reshape(-1, 3)
    return out


def rasterise(mesh, axes, xy, w, h):
    """Supersampled coverage, linear albedo and camera-facing normals."""
    pos, nrm, col, tri = mesh
    facing, right, up = axes
    W, H = w * SS, h * SS
    sx = (pos @ right - xy[0]) / (xy[2] - xy[0]) * W
    sy = (xy[3] - pos @ up) / (xy[3] - xy[1]) * H
    sz = pos @ facing
    depth, alb, nor = np.full((H, W), -1e9), np.zeros((H, W, 3)), np.zeros((H, W, 3))
    for t in tri:
        x, y = sx[t], sy[t]
        area = (x[1] - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (y[1] - y[0])
        if abs(area) < 1e-9:
            continue
        x0, x1 = max(0, int(x.min())), min(W, int(x.max()) + 2)
        y0, y1 = max(0, int(y.min())), min(H, int(y.max()) + 2)
        if x0 >= x1 or y0 >= y1:
            continue
        gx, gy = np.meshgrid(np.arange(x0, x1) + .5, np.arange(y0, y1) + .5)
        b1 = ((gx - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (gy - y[0])) / area
        b2 = ((x[1] - x[0]) * (gy - y[0]) - (gx - x[0]) * (y[1] - y[0])) / area
        b = np.stack([1 - b1 - b2, b1, b2], -1)
        z = b @ sz[t]
        hit = (b.min(-1) >= -1e-9) & (z > depth[y0:y1, x0:x1]) & (b @ pos[t][:, 1] >= 0)
        face = np.cross(pos[t[1]] - pos[t[0]], pos[t[2]] - pos[t[0]])
        depth[y0:y1, x0:x1][hit] = z[hit]
        alb[y0:y1, x0:x1][hit] = (b @ col[t])[hit]
        n = (b @ nrm[t])[hit]
        n /= np.linalg.norm(n, axis=-1, keepdims=True) + 1e-9
        nor[y0:y1, x0:x1][hit] = n if face @ facing > 0 else -n
    return depth > -1e8, alb, nor


def shrink(a):
    h, w = a.shape[0] // SS, a.shape[1] // SS
    return a.reshape(h, SS, w, SS, -1).mean((1, 3))


def to_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= .0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - .055)


def main():
    args = sys.argv[1:]
    meshes = load()
    atlas = np.array(Image.open(ATLAS).convert("RGBA"))
    frames = json.load(open(FRAMES))
    for name in args or [f"{c}:{s}" for c in CROPS for s in (1, 2, 3)]:
        crop, stage = name.split(":")
        i, s = CROPS.index(crop), int(stage) - 1
        pos = meshes[f"{crop}_stage{stage}"][0]
        _, right, up = axes = view(crop)
        pos = np.maximum(pos, [-9, 0, -9])
        u, v = pos @ right, pos @ up
        size = np.array([u.max() - u.min(), v.max() - v.min()])
        px = min((MAX_H - 2) / size[1], (MAX_W - 2) / size[0])
        w, h = (int(np.ceil(size[k] * px - 1e-6)) + 2 for k in (0, 1))
        cu, cv = (u.max() + u.min()) / 2, (v.max() + v.min()) / 2
        xy = [cu - w / px / 2, cv - h / px / 2, cu + w / px / 2, cv + h / px / 2]
        cov, alb, nor = rasterise(meshes[f"{crop}_stage{stage}"], axes, xy, w, h)
        light = (AMBIENT + np.maximum(0, nor @ SUN))[..., None]
        a = shrink(cov[..., None].astype(float))
        rgb = shrink(alb * light * cov[..., None]) / np.maximum(a, 1e-6)
        known = a[..., 0] > 0
        cx, cy = PAD + i * CELL_W, PAD + s * CELL_H
        full = np.zeros((CELL_H, CELL_W, 3)); mask = np.zeros((CELL_H, CELL_W), bool); alpha = np.zeros((CELL_H, CELL_W))
        o = PAD
        full[o:o + h, o:o + w][known] = rgb[known]; mask[o:o + h, o:o + w] = known; alpha[o:o + h, o:o + w] = a[..., 0] >= .4
        # Bleed colour into the empty texels, so mipmaps don't darken the edges
        for _ in range(12):
            acc, cnt = np.zeros_like(full), np.zeros(mask.shape)
            for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
                m = np.roll(mask, (dy, dx), (0, 1))
                acc += np.roll(full, (dy, dx), (0, 1)) * m[..., None]; cnt += m
            grow = ~mask & (cnt > 0)
            full[grow] = acc[grow] / cnt[grow][:, None]; mask |= grow
        cell = np.dstack([to_srgb(full) * mask[..., None], alpha])
        y0, x0 = cy - o, cx - o
        H, W = min(CELL_H, atlas.shape[0] - y0), min(CELL_W, atlas.shape[1] - x0)
        atlas[y0:y0 + H, x0:x0 + W] = np.round(cell[:H, :W] * 255).astype(np.uint8)
        frames[crop][s] = {"xy": [round(float(k), 6) for k in xy], "px": [cx, cy, cx + w, cy + h]}
        print(name, w, h)
    Image.fromarray(atlas).save(ATLAS, optimize=True)
    with open(FRAMES, "w", newline="\n") as f:
        json.dump(frames, f, indent=2)
        f.write("\n")
    subprocess.run([sys.executable, "tools/pack-images.py", "crop-impostors"], check=True)


if __name__ == "__main__":
    main()

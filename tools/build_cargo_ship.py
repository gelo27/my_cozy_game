"""Builds the harbour cargo ship in Blender 3.6 and exports exports/cargo-ship/cargo_ship.glb.
Run inside Blender (Text editor or the MCP add-on). Works in its own scene, "Cargo ship"; nothing else is touched.

Colour lives only in the vertex colours ("Col"): one material, no textures, everything smooth shaded.
Axes: modelled with the bow along +Y, turned at the end so forward = -Y (glTF +Z), like the scooter.
Origin: waterline, midships. Metres; the player is 1.5 m tall.
Objects: hull (static) | boom (pivot = gooseneck) | propeller (pivot = hub, spins on Y) | cargo (hide when empty)
"""
import math
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

ROOT = Path('D:/farm game')
OUT = ROOT / 'exports' / 'cargo-ship'
LIMIT = 5000
SCENE = 'Cargo ship'
V = Vector

NAVY, NAVY_DARK, BLUE = '#2b5670', '#1d3d52', '#41748f'
TEAL, TEAL_DARK, TEAL_LIGHT = '#3a9890', '#2a706d', '#469f96'
WHITE, CREAM, CREAM_DARK = '#f6efe0', '#f0e5cf', '#d9c9a8'
GOLD, GOLD_DARK, COPPER, COPPER_DARK = '#cd9a42', '#94652c', '#c98a43', '#8f5526'
RED = '#a23c34'
WOOD, WOOD_B, WOOD_C, WOOD_DARK = '#b17c4d', '#a57144', '#bb8755', '#734a2d'
IRON, IRON_DARK, RUBBER = '#69717c', '#3d434e', '#35363d'
ROPE, SACK, SACK_B = '#c49a5c', '#d8bd8c', '#bf9f69'
GLASS_TOP, GLASS_LOW = '#9cc7d8', '#4a7d9a'
PUMPKIN, LEAF, LAMP = '#e0803a', '#5f9142', '#ffe9a0'


def lin(h):
    out = []
    for i in (1, 3, 5):
        c = int(h[i:i + 2], 16) / 255
        out.append(c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4)
    return V(out)


def fade(low, high, z0, z1):
    a, b = lin(low), lin(high)
    return lambda p: a.lerp(b, min(1, max(0, (p.z - z0) / (z1 - z0))))


class Part:
    """Collects primitives; each one keeps its own vertices, so colours never bleed between them."""

    def __init__(self, name, pivot=(0, 0, 0)):
        self.name, self.pivot = name, V(pivot)
        self.verts, self.faces, self.cols, self.sharp, self.ao = [], [], [], set(), []

    def add(self, verts, faces, cols, sharp=50, face_dir=None, ao=1.0, flip=False):
        bm = bmesh.new()
        vs = [bm.verts.new(v) for v in verts]
        made = []
        for f, c in zip(faces, cols):
            loop = []
            for i in f:
                if vs[i] not in loop:
                    loop.append(vs[i])
            if len(loop) > 2:
                face = bm.faces.new(loop)
                face.material_index = len(made)
                made.append(c)
        self.take(bm, made, sharp, face_dir, ao, flip)

    def take(self, bm, cols, sharp, face_dir=None, ao=1.0, flip=False):
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.normal_update()
        for f in bm.faces:
            if flip or (face_dir is not None and f.normal.dot(V(face_dir)) < 0):
                f.normal_flip()
        bm.normal_update()
        base = len(self.verts)
        bm.verts.index_update()
        self.verts += [v.co.copy() for v in bm.verts]
        for f in bm.faces:
            self.faces.append([base + v.index for v in f.verts])
            c = cols[f.material_index]
            c = lin(c) if isinstance(c, str) else c
            self.cols.append([c(v.co) if callable(c) else c for v in f.verts])
            self.ao.append(ao)
        for e in bm.edges:
            if len(e.link_faces) == 2 and e.calc_face_angle(0) > math.radians(sharp):
                self.sharp.add(tuple(sorted(base + v.index for v in e.verts)))
        bm.free()

    # --- primitives -------------------------------------------------------------------------
    def loft(self, rings, cols, cap0=None, cap1=None, closed=True, **kw):
        n = len(rings[0])
        verts = [p for r in rings for p in r]
        faces, fc = [], []
        for k in range(len(rings) - 1):
            for i in range(n if closed else n - 1):
                j = (i + 1) % n
                faces.append((k * n + i, k * n + j, (k + 1) * n + j, (k + 1) * n + i))
                fc.append(cols[k] if isinstance(cols, (list, tuple)) else cols)
        if cap0:
            faces.append(tuple(range(n))[::-1]); fc.append(cap0)
        if cap1:
            faces.append(tuple((len(rings) - 1) * n + i for i in range(n))); fc.append(cap1)
        self.add(verts, faces, fc, **kw)

    def tube(self, pts, radii, n, cols, cap0=True, cap1=True, sharp=65, turn=0.0, **kw):
        pts = [V(p) for p in pts]
        radii = radii if isinstance(radii, (list, tuple)) else [radii] * len(pts)
        first = next(b - a for a, b in zip(pts, pts[1:]) if (b - a).length > 1e-6).normalized()
        side = first.cross(V((0, 0, 1)) if abs(first.z) < .9 else V((0, 1, 0))).normalized()
        prev, rings = first, []
        for i, p in enumerate(pts):
            d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)])
            d = d.normalized() if d.length > 1e-6 else prev
            side = prev.rotation_difference(d) @ side
            prev = d
            up = d.cross(side)
            rings.append([p + (side * math.cos(a) + up * math.sin(a)) * radii[i]
                          for a in (2 * math.pi * (k + turn) / n for k in range(n))])
        c = cols if isinstance(cols, (list, tuple)) else [cols] * (len(pts) - 1)
        self.loft(rings, c, c[0] if cap0 else None, c[-1] if cap1 else None, sharp=sharp, **kw)

    def box(self, center, size, col, bevel=.04, rot=0.0, tilt=0.0, ao=1.0, taper=1.0):
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1)
        for v in bm.verts:
            k = taper if v.co.z > 0 else 1
            v.co = V((v.co.x * size[0] * k, v.co.y * size[1] * k, v.co.z * size[2]))
        if bevel:
            bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=1, affect='EDGES', profile=.5)
        for f in bm.faces:
            f.material_index = 0
        bmesh.ops.transform(bm, verts=bm.verts, matrix=Matrix.Translation(V(center)) @ Matrix.Rotation(rot, 4, 'Z') @ Matrix.Rotation(tilt, 4, 'X'))
        self.take(bm, [col], 80 if bevel else 50, ao=ao)

    def torus(self, center, axis, R, r, n, m, col, squash=1.0):
        q = V((0, 0, 1)).rotation_difference(V(axis).normalized())
        rings = []
        for i in range(n):
            a = 2 * math.pi * i / n
            rings.append([V(center) + q @ V(((R + r * math.cos(b)) * math.cos(a), (R + r * math.cos(b)) * math.sin(a), r * squash * math.sin(b)))
                          for b in (2 * math.pi * k / m for k in range(m))])
        self.loft(rings + [rings[0]], col, sharp=180)

    def panel(self, center, normal, outline, frame, glass, depth=.07, border=.09, recess=.045):
        """Framed window/porthole/door: `outline` maps an inset to 2D points."""
        nrm = V(normal).normalized()
        right = V((0, 0, 1)).cross(nrm).normalized()
        up = nrm.cross(right)
        put = lambda pts, d: [V(center) + right * a + up * b + nrm * d for a, b in pts]
        rings = [put(outline(0), -.03), put(outline(.02), depth), put(outline(border), depth), put(outline(border + .01), depth - recess)]
        self.loft(rings, [frame] * 3, cap1=glass, sharp=60)


def rrect(w, h, r, seg=1):
    def outline(inset=0.0):
        a, b, q = w / 2 - inset, h / 2 - inset, max(r - inset, .015)
        return [(sx * (a - q) + q * math.cos(t), sy * (b - q) + q * math.sin(t))
                for sx, sy, t0 in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270))
                for t in (math.radians(t0 + 90 * k / seg) for k in range(seg + 1))]
    return outline


def circle(r, n=9):
    return lambda inset=0.0: [((r - inset) * math.cos(2 * math.pi * k / n), (r - inset) * math.sin(2 * math.pi * k / n)) for k in range(n)]


def slab(w, l, r, z, cy, seg=2, inset=0.0):
    return [V((a, b + cy, z)) for a, b in rrect(w, l, r, seg)(inset)]


# --- hull lines -----------------------------------------------------------------------------
STATIONS = [-6.6, -6.5, -6.2, -5.65, -4.6, -2.5, -1.95, 1.2, 3.3, 3.95, 4.9, 5.75, 6.4, 6.82, 7.0]
Y0, Y1, BEAM = STATIONS[0], STATIONS[-1], 2.35
WELL, POOP, FORE = .6, 1.1, 1.5  # deck heights
POOP_Y, FORE_Y = -2.5, 3.95


def half(y):
    if y < -4.2:
        return BEAM * max(0, 1 - ((-4.2 - y) / 2.4) ** 2.6) ** (1 / 2.6)
    if y > .8:
        return BEAM * max(0, 1 - ((y - .8) / 6.2) ** 2.4) ** .82
    return BEAM


def sheer(y):
    if y <= -2.5:
        return 1.72 + .13 * ((-2.5 - y) / 4.1) ** 2
    if y <= -1.95:
        return 1.22
    if y <= 3.3:
        return 1.22 + .05 * max(0, y / 3.3) ** 2
    return 2.0 + .6 * ((y - 3.95) / 3.05) ** 1.5


def rub(y):
    return .7 + (.27 * (y / -6.6) ** 2 if y < 0 else .95 * (y / 7) ** 2)


def run(y):
    return max(0, (-3 - y) / 3.6) ** 2  # the bottom lifts towards the stern to clear the propeller


ROWS = [  # height, stern end, bow end, width factor, how much the bow narrows
    (lambda y: -1.0 + .35 * run(y), -4.6, 4.7, 0, 0), (lambda y: -.97 + .45 * run(y), -4.7, 4.8, .55, .45), (lambda y: -.7 + .5 * run(y), -5.2, 5.15, .84, .4),
    (lambda y: .02, -6.05, 5.75, .95, .25), (lambda y: .16, -6.1, 5.86, .96, .22),
    (rub, -6.4, 6.55, .985, .06), (sheer, Y0, Y1, 1, 0)]


def hull_point(y, row):
    z, a, b, f, v = ROWS[row]
    t = max(0, (y - .8) / 6.2)
    return V((half(y) * f * (1 - v * t * t), a + (y - Y0) / (Y1 - Y0) * (b - a), z(y)))


def hull_at(y, z):
    """Point of the starboard skin at height z."""
    lo, hi = hull_point(y, 5), hull_point(y, 6)
    if z < lo.z:
        lo, hi = hull_point(y, 4), lo
    p = lo.lerp(hi, (z - lo.z) / (hi.z - lo.z))
    return p


def width_at(y, z):
    """Half width of the skin exactly at (y, z); hull_at's points drift along the hull as z drops."""
    line = [hull_at(s, z) for s in STATIONS]
    a, b = next((a, b) for a, b in zip(line, line[1:]) if a.y <= y <= b.y)
    return a.lerp(b, (y - a.y) / (b.y - a.y)).x


def ring_path(points):
    """Closed loop from starboard points stern -> bow, plus outward normals."""
    loop = points + [V((-p.x, p.y, p.z)) for p in points[-2:0:-1]]
    normals = []
    for i, p in enumerate(loop):
        d = loop[(i + 1) % len(loop)] - loop[i - 1]
        normals.append(V((d.y, -d.x, 0)).normalized())
    return loop, normals


def inboard(points, inset):
    loop, normals = ring_path(points)
    out = [p - n * inset for p, n in zip(loop, normals)][:len(points)]
    for p in out:
        p.x = max(0, p.x)
    out[0].x = out[-1].x = 0
    return out


hull = Part('hull')


def build_hull():
    colours = [RED, RED, RED, CREAM, fade(NAVY_DARK, NAVY, .1, .9), TEAL]
    for side in (1, -1):
        rows = [[V((p.x * side, p.y, p.z)) for p in (hull_point(y, r) for y in STATIONS)] for r in range(7)]
        # one call per colour band keeps the band edges crisp but the normals continuous
        verts = [p for r in rows for p in r]
        n = len(STATIONS)
        faces = [(r * n + i, r * n + i + 1, (r + 1) * n + i + 1, (r + 1) * n + i) for r in range(6) for i in range(n - 1)]
        hull_faces.append((verts, faces, [CREAM if r == 5 and STATIONS[i] >= 3.3 else colours[r] for r in range(6) for i in range(n - 1)]))
    verts = hull_faces[0][0] + hull_faces[1][0]
    k = len(hull_faces[0][0])
    faces = hull_faces[0][1] + [tuple(k + i for i in f) for f in hull_faces[1][1]]
    hull.add(verts, faces, hull_faces[0][2] + hull_faces[1][2], sharp=60, ao=.4)

    # rubbing strake and wooden cap rail, swept around the whole hull
    def sweep(row, profile, col, closed):
        loop, normals = ring_path([hull_point(y, row) for y in STATIONS])
        rings = [[p + nn * o + V((0, 0, h)) for o, h in profile] for p, nn in zip(loop, normals)]
        hull.loft(rings + [rings[0]], col, closed=closed, sharp=70, ao=.5)
    sweep(5, [(-.02, -.13), (.09, -.08), (.09, .08), (-.02, .13)], GOLD, False)
    sweep(6, [(-.01, -.07), (.09, .02), (.05, .13), (-.2, .13), (-.24, -.05)], BLUE, False)

    # inner bulwark
    top = inboard([hull_point(y, 6) for y in STATIONS], .16)
    floor = [POOP if y < POOP_Y else FORE if y > FORE_Y else WELL for y in STATIONS]
    low = inboard([hull_at(y, z - .05) for y, z in zip(STATIONS, floor)], .12)
    loops = [ring_path(top)[0], ring_path(low)[0]]
    hull.loft([r + [r[0]] for r in loops], CREAM_DARK, closed=False, sharp=60, flip=True, ao=.6)

    # planked decks
    for z, y0, y1 in ((POOP, -9, POOP_Y), (WELL, POOP_Y - .05, FORE_Y + .05), (FORE, FORE_Y, 9)):
        edge = inboard([hull_at(y, z) for y in STATIONS], .06)
        bm = bmesh.new()
        bm.faces.new([bm.verts.new((p.x, p.y, z)) for p in ring_path(edge)[0]])
        for y, keep in ((y0, 1), (y1, -1)):
            geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
            bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, y, 0), plane_no=(0, keep, 0), clear_inner=True)
        width = .44
        for i in range(-5, 6):
            geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
            bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(i * width, 0, 0), plane_no=(1, 0, 0))
        for f in bm.faces:
            f.material_index = [0, 1, 2, 1, 0, 2, 0][math.floor(f.calc_center_median().x / width) % 7]
        hull.take(bm, [WOOD, WOOD_B, WOOD_C], 50, face_dir=(0, 0, 1), ao=0)

    # deck breaks: painted bulkheads with a rounded wooden nosing, and a step to climb each one
    for y, z, face in ((POOP_Y, POOP, 1), (FORE_Y, FORE, -1)):
        w, v = width_at(y, z) - .1, width_at(y, WELL) - .1
        hull.add([(-v, y, WELL - .05), (v, y, WELL - .05), (w, y, z), (-w, y, z)], [(0, 1, 2, 3)], [CREAM_DARK], face_dir=(0, face, 0), ao=.5)
        hull.box((0, y + face * .02, z - .02), (2 * w - .04, .16, .12), WOOD_DARK, 0)
    hull.box((1.72, POOP_Y + .2, WELL + .13), (.62, .42, .26), WOOD_DARK, 0)
    hull.box((1.1, FORE_Y - .42, WELL + .15), (.62, .8, .3), WOOD_DARK, 0)
    hull.box((1.1, FORE_Y - .2, WELL + .45), (.62, .4, .3), WOOD_DARK, 0)


hull_faces = []


def build_hold():
    """Low hatch coaming around the cargo floor."""
    w, l, cy = 2.75, 4.0, .55
    o, z = rrect(w, l, .3, 1), WELL
    ring = lambda inset, h: [V((a, b + cy, h)) for a, b in o(inset)]
    hull.loft([ring(0, z - .02), ring(0, z + .3), ring(.06, z + .36), ring(.17, z + .33), ring(.17, z + .08)],
              [TEAL, GOLD, GOLD, TEAL_DARK], cap1=WOOD_DARK, sharp=70, ao=.7)


def build_house():
    # lower deckhouse, a little narrower at the top
    cy, z = -4.15, POOP
    W, L = 2.75, 2.75
    hull.loft([slab(W, L, .5, z - .03, cy), slab(W, L, .5, z + .32, cy), slab(W - .03, L - .03, .5, z + .36, cy), slab(W - .1, L - .1, .5, z + 2.08, cy)],
              [TEAL, TEAL, fade(CREAM, WHITE, z + .3, z + 1.1)])
    top = z + 2.05
    hull.loft([slab(W + .22, L + .22, .58, top, cy), slab(W + .34, L + .34, .62, top + .06, cy), slab(W + .34, L + .34, .62, top + .16, cy),
               slab(W + .2, L + .2, .56, top + .23, cy)], [TEAL_DARK, TEAL, TEAL], cap0=TEAL_DARK, cap1=TEAL_LIGHT, sharp=80)
    up = top + .23

    # bridge: panelled in warm wood, the windscreen leaning forward
    by, bw, bl, bh = -3.62, 2.2, 1.65, 1.5
    lean = .24
    def bridge(h, grow=0.0):
        t = h / bh
        pts = slab(bw + grow, bl + grow, .3, up + h, by)
        return [V((p.x, p.y + (lean * t if p.y > by else 0), p.z)) for p in pts]
    hull.loft([bridge(-.02), bridge(.34), bridge(.56), bridge(.6, .07), bridge(.68), bridge(bh)],
              [TEAL, WHITE, GOLD, GOLD, WHITE], sharp=80)
    rt = up + bh
    rl, ry = bl + lean + .3, by + lean / 2 + .05
    hull.loft([slab(bw + .3, rl, .42, rt - .04, ry), slab(bw + .48, rl + .18, .48, rt + .03, ry), slab(bw + .48, rl + .18, .48, rt + .13, ry),
               slab(bw + .2, rl - .1, .4, rt + .24, ry), slab(bw - .7, rl - .9, .25, rt + .3, ry)],
              [TEAL_DARK, TEAL, TEAL, TEAL_LIGHT], cap0=TEAL_DARK, cap1=TEAL_LIGHT, sharp=80)
    glass = lambda zc, h: fade(GLASS_LOW, GLASS_TOP, zc - h / 2, zc + h / 2)
    zc = up + 1.08
    front = by + bl / 2 + lean * 1.08 / bh
    slope = V((0, 1, -lean / bh))
    for x, w in ((0, .66), (-.68, .5), (.68, .5)):
        hull.panel((x, front, zc), slope, rrect(w, .6, .12), GOLD, glass(zc, .6), border=.06)
    wall = lambda t: W / 2 - .015 - .035 * (t - .36) / 1.72  # half width of the tapering house at height t
    for s in (1, -1):
        hull.panel((s * bw / 2, by + .12, zc), (s, 0, 0), rrect(.95, .58, .12), GOLD, glass(zc, .58), border=.06)
        # navigation lights: green to starboard, red to port
        hull.box((s * (bw / 2 + .1), by + .72, up + .45), (.2, .26, .24), IRON_DARK, 0)
        hull.box((s * (bw / 2 + .17), by + .76, up + .45), (.13, .15, .16), '#3fc46a' if s > 0 else '#e8402f', 0, ao=0)
        # deckhouse portholes, and a door on either side
        hull.panel((s * wall(1.3), cy - .72, z + 1.3), (s, 0, .03), circle(.27), GOLD, glass(z + 1.3, .5), border=.075)
        hull.panel((s * wall(1.03), cy + .3, z + 1.03), (s, 0, .03), rrect(.86, 1.7, .22), GOLD_DARK, fade(GOLD_DARK, GOLD, z - .6, z + 1.2), border=.09, recess=.03)
        hull.panel((s * (wall(1.36) + .03), cy + .3, z + 1.36), (s, 0, .03), circle(.17, 8), GOLD, glass(z + 1.36, .3), border=.045)
        hull.box((s * (wall(.92) + .05), cy + .56, z + .92), (.08, .06, .2), IRON_DARK, 0)
    for x in (-.72, .72):
        hull.panel((x, cy + wall(1.3), z + 1.3), (0, 1, .03), circle(.27), GOLD, glass(z + 1.3, .5), border=.075)
    hull.panel((0, cy - wall(1.3), z + 1.3), (0, -1, .03), rrect(1.0, .5, .12), GOLD, glass(z + 1.3, .5), border=.07)
    hull.panel((-.55, by - bl / 2, up + .72), (0, -1, 0), rrect(.66, 1.25, .14), GOLD_DARK, GOLD, border=.07, recess=.03)

    # funnel, raked aft
    fy, d = -5.0, V((0, -.13, 1))
    at = lambda h: V((.28, fy, up)) + d * h
    hull.tube([at(-.05), at(.1), at(1.06), at(1.06), at(1.4), at(1.4), at(1.15)], [.44, .35, .32, .37, .36, .28, .27], 10,
              [COPPER_DARK, fade(COPPER_DARK, COPPER, up - .3, up + .7), IRON_DARK, IRON_DARK, IRON_DARK, IRON_DARK], cap0=False)
    # ladder from the poop to the bridge deck, at the back of the house
    lx, ly = -.98, cy - L / 2 - .12
    for x in (lx - .19, lx + .19):
        hull.tube([(x, ly - .06, z), (x, ly, top + .55), (x, ly + .24, top + .68), (x, ly + .3, top + .2)], .035, 4, IRON, cap0=False, cap1=False, sharp=100)
    for i in range(6):
        hull.tube([(lx - .19, ly - .05, z + .32 + i * .34), (lx + .19, ly - .05, z + .32 + i * .34)], .025, 3, IRON, cap0=False, cap1=False, sharp=130)
    # radio aerial with a pennant
    ax, ay = .8, by - .4
    hull.tube([(ax, ay, rt + .15), (ax, ay, rt + 1.35)], [.035, .02], 4, GOLD_DARK, sharp=80)
    hull.add([(ax, ay, rt + 1.32), (ax, ay, rt + .98), (ax + .03, ay - .32, rt + 1.18), (ax + .03, ay - .3, rt + .96), (ax, ay - .72, rt + 1.02)],
             [(0, 1, 3, 2), (2, 3, 4)], [RED, RED], ao=0)
    hull.add([(ax - .012, ay, rt + 1.32), (ax - .012, ay, rt + .98), (ax + .018, ay - .32, rt + 1.18), (ax + .018, ay - .3, rt + .96), (ax - .012, ay - .72, rt + 1.02)],
             [(0, 1, 3, 2), (2, 3, 4)], [RED, RED], face_dir=(-1, 0, 0), ao=0)


MAST_Y = 4.35
GOOSE = (0, MAST_Y - .27, FORE + .95)
HEAD = V((0, MAST_Y, FORE + 4.0))
TIP = V((0, .75, 4.75))


def build_foredeck():
    hull.tube([(0, MAST_Y, FORE - .02), (0, MAST_Y, FORE + .24), (0, MAST_Y, FORE + .3), (0, MAST_Y, FORE + 3.1), HEAD],
              [.3, .28, .17, .13, .1], 8, [TEAL, TEAL, fade(GOLD_DARK, GOLD, FORE - .4, FORE + 2), WHITE], cap0=False)
    hull.tube([(-.62, MAST_Y, FORE + 3.35), (.62, MAST_Y, FORE + 3.35)], .06, 5, GOLD_DARK, sharp=80)
    hull.box((0, MAST_Y - .2, GOOSE[2]), (.22, .2, .26), IRON, 0)
    for s in (1, -1):  # shrouds
        hull.tube([(s * .56, MAST_Y, FORE + 3.35), (s * 1.42, MAST_Y + .25, FORE + .52)], .022, 3, ROPE, cap0=False, cap1=False, sharp=130, ao=0)
    # masthead lantern
    lz = HEAD.z - .02
    hull.tube([(0, MAST_Y, lz), (0, MAST_Y, lz + .08), (0, MAST_Y, lz + .32), (0, MAST_Y, lz + .32), (0, MAST_Y, lz + .46)],
              [.15, .11, .11, .17, .03], 7, [TEAL_DARK, LAMP, TEAL_DARK, TEAL], ao=0)
    # windlass with the chain running to the stem
    wy, wz = 5.2, FORE + .3
    hull.tube([(-.52, wy, wz), (-.42, wy, wz), (-.4, wy, wz), (.4, wy, wz), (.42, wy, wz), (.52, wy, wz)], [.2, .23, .14, .14, .23, .2], 8, [IRON, IRON, ROPE, IRON, IRON], sharp=75)
    for x in (-.28, .28):
        hull.box((x, wy, FORE + .16), (.12, .34, .34), IRON_DARK, 0)
    hull.tube([(0, wy + .1, wz + .1), (0, 5.8, FORE + .1), (0, 6.35, FORE + .06)], .05, 4, IRON_DARK, cap0=False, cap1=False, sharp=100)
    # paired mooring bitts, bow and stern quarters
    for x, y, z in ((1.0, 4.75, FORE), (-1.0, 4.75, FORE), (1.05, -5.72, POOP), (-1.05, -5.72, POOP)):
        hull.box((x, y, z + .04), (.24, .62, .1), IRON_DARK, 0)
        for dy in (-.17, .17):
            hull.tube([(x, y + dy, z + .06), (x, y + dy, z + .3), (x, y + dy, z + .4)], [.07, .08, .115], 6, IRON, cap0=False)
    # cowl ventilator
    x, y = -.75, 4.2
    hull.tube([(x, y, FORE), (x, y, FORE + .5), (x, y - .1, FORE + .68), (x, y - .3, FORE + .7), (x, y - .2, FORE + .7)],
              [.11, .11, .16, .22, .15], 7, [WHITE, WHITE, WHITE, RED], cap0=False, sharp=100)


def build_sides():
    # old tyres as fenders, hung over the rail amidships where she lies against the quay
    for s in (1, -1):
        for y in (-3.7, -.9, 1.75):
            p = hull_point(y, 5)
            top = hull_point(y, 6)
            c = V((s * (p.x + .2), p.y, .5))
            hull.torus(c, (s, 0, 0), .28, .125, 9, 4, RUBBER, squash=1.05)
            hull.tube([(s * (top.x - .24), top.y, top.z + .1), (s * (top.x + .02), top.y, top.z + .17), (s * (top.x + .13), top.y, top.z + .06), c + V((0, 0, .27))],
                      .035, 3, ROPE, cap0=False, cap1=False, sharp=130, ao=.3)
        # stocked anchor housed against the bow
        y = 5.4
        a, b = hull_point(y, 5), hull_point(y, 6)
        q = a.lerp(b, .5)
        n = (hull_point(y - .3, 5) - hull_point(y + .3, 5)).cross(b - a).normalized()
        n = n if n.x > 0 else -n
        u = (b - a).normalized()
        r = u.cross(n)
        m = lambda i, j, k=.12: V(((q + r * i + u * j + n * k).x * s, (q + r * i + u * j + n * k).y, (q + r * i + u * j + n * k).z))
        hull.tube([m(0, .25, -.02), m(0, .25, .07)], [.17, .14], 7, IRON_DARK, cap0=False)
        hull.tube([m(0, .25), m(0, -.5)], [.045, .06], 5, IRON, sharp=80)
        hull.tube([m(-.3, -.25), m(-.19, -.44), m(0, -.53), m(.19, -.44), m(.3, -.25)], [.02, .07, .075, .07, .02], 5, IRON, sharp=100)
    # rudder
    hull.box((0, -5.74, -.47), (.12, .5, 1.0), RED, .04)
    hull.tube([(0, -3.6, -.74), (0, -5.15, -.62)], [.16, .09], 7, RED)


propeller = Part('propeller', (0, -5.2, -.62))


def build_propeller():
    c = propeller.pivot
    propeller.tube([c + V((0, .06, 0)), c + V((0, -.06, 0)), c + V((0, -.14, 0))], [.1, .1, .03], 7, GOLD, sharp=80)
    for i in range(4):
        q = Matrix.Rotation(i * math.pi / 2, 3, 'Y') @ Matrix.Rotation(.6, 3, 'Z')
        shape = [(-.05, .06), (.05, .06), (.14, .3), (0, .39), (-.14, .3)]
        rings = [[c + q @ V((a, t, b)) for a, b in shape] for t in (-.018, .018)]
        propeller.loft(rings, GOLD_DARK, GOLD, GOLD, sharp=50, ao=.3)


boom = Part('boom', GOOSE)


def build_boom():
    root, d = V(GOOSE), (TIP - V(GOOSE)).normalized()
    boom.tube([root, root + d * .24, root.lerp(TIP, .5), TIP - d * .3, TIP - d * .28, TIP],
              [.09, .115, .125, .085, .105, .09], 6, [IRON, GOLD, GOLD, IRON, IRON])
    boom.tube([TIP + V((0, 0, .05)), HEAD - V((0, .08, .25))], .022, 3, ROPE, cap0=False, cap1=False, sharp=100, ao=0)
    hook = TIP - V((0, .06, 1.0))
    boom.tube([TIP - V((0, .06, 0)), hook], .02, 3, ROPE, cap0=False, cap1=False, sharp=100, ao=0)
    boom.box(hook - V((0, 0, .1)), (.17, .24, .28), RED, .04)
    boom.tube([hook + V((0, 0, -.22)), hook + V((0, 0, -.33)), hook + V((0, .11, -.42)), hook + V((0, .06, -.54)), hook + V((0, -.08, -.52)), hook + V((0, -.12, -.42))],
              [.03, .035, .04, .04, .035, .012], 4, IRON, sharp=100)


cargo = Part('cargo')


def crate(x, y, z, sx, sy, sz, rot=0.0, col=WOOD_C):
    """Box with four corner posts and a lid batten; the darker body reads as boards."""
    cargo.box((x, y, z + sz / 2), (sx - .07, sy - .07, sz - .05), fade(WOOD_DARK, col, z - .25, z + sz * .8), 0, rot, ao=.4)
    turn = Matrix.Rotation(rot, 3, 'Z')
    for zz in (z + .07, z + sz - .07) if z > WELL + .5 else (z + sz - .07,):  # the hold hides the lower one
        cargo.loft([[V((x, y, zz + h)) + turn @ V((a, b, 0)) for a, b in ((sx / 2 - i, sy / 2 - i), (-sx / 2 + i, sy / 2 - i), (-sx / 2 + i, -sy / 2 + i), (sx / 2 - i, -sy / 2 + i))]
                    for h, i in ((-.07, .015), (-.05, 0), (.05, 0), (.07, .015))], WOOD, cap1=col, sharp=80, ao=.4)


def sack(x, y, z, rot, k=1.0, col=SACK):
    pts = []
    for h, a, b in ((0, .27, .19), (.12, .34, .25), (.38, .29, .21), (.5, .1, .09), (.6, .15, .13)):
        pts.append([V((x + k * (a * math.cos(t) * math.cos(rot) - b * math.sin(t) * math.sin(rot)),
                       y + k * (a * math.cos(t) * math.sin(rot) + b * math.sin(t) * math.cos(rot)), z + h * k)) for t in (2 * math.pi * i / 7 for i in range(7))])
    cargo.loft(pts, [col, col, col, SACK_B], cap1=SACK_B, sharp=90)


def barrel(x, y, z):
    cargo.tube([(x, y, z + h) for h in (0, .18, .27, .53, .62, .8)], [.25, .298, .312, .312, .298, .25], 8,
               [WOOD_B, IRON, WOOD_B, IRON, WOOD_B], cap0=False, sharp=60)


def build_cargo():
    z = WELL + .08
    crate(-.58, 1.55, z, 1.1, 1.1, .95)
    crate(-.5, 1.52, z + .95, .75, .75, .62, .22, WOOD)
    crate(.68, 1.72, z, .85, .85, .7, -.06, WOOD)
    # open box of pumpkins
    x, y = .55, .35
    cargo.loft([[V((x + a, y + b, z + h)) for a, b in rrect(1.15, .95, .05, 1)(i)] for h, i in ((0, .03), (.44, 0), (.44, .06), (.3, .08))],
               [fade(WOOD_DARK, WOOD_C, z - .2, z + .4), WOOD_C, WOOD_DARK], cap1=WOOD_DARK, sharp=60)
    for px, py, r in ((-.28, .16, .24), (.27, .18, .22), (-.2, -.21, .21), (.24, -.2, .24)):
        c = V((x + px, y + py, z + .34 + r * .35))
        cargo.tube([c + V((0, 0, r * h)) for h in (-.7, 0, .6, .72)], [r * .55, r, r * .72, r * .2], 7, PUMPKIN, cap0=False, sharp=100, ao=.6)
        cargo.tube([c + V((0, 0, r * .55)), c + V((.03, 0, r * 1.05))], [.04, .025], 3, LEAF, cap0=False, ao=0)
    barrel(-.82, .42, z)
    barrel(-.2, .2, z)
    sack(-.8, -.32, z, .5, .95)
    sack(.6, -.8, z, .2)
    sack(-.3, -.85, z, 1.2, 1.05, SACK_B)


# --- turn the parts into objects ------------------------------------------------------------
def sphere_dirs(n=48):
    g = math.pi * (3 - math.sqrt(5))
    return [V((math.cos(i * g) * math.sqrt(1 - (1 - 2 * (i + .5) / n) ** 2), math.sin(i * g) * math.sqrt(1 - (1 - 2 * (i + .5) / n) ** 2), 1 - 2 * (i + .5) / n)) for i in range(n)]


def material():
    mat = bpy.data.materials.get('CargoShip vertex colour') or bpy.data.materials.new('CargoShip vertex colour')
    mat.use_nodes = True
    mat.use_backface_culling = True
    nodes = mat.node_tree.nodes
    nodes.clear()
    out, bsdf, col = nodes.new('ShaderNodeOutputMaterial'), nodes.new('ShaderNodeBsdfPrincipled'), nodes.new('ShaderNodeVertexColor')
    col.layer_name = 'Col'
    bsdf.inputs['Roughness'].default_value = .75
    bsdf.inputs['Specular'].default_value = .25
    mat.node_tree.links.new(col.outputs['Color'], bsdf.inputs['Base Color'])
    mat.node_tree.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return mat


def make(part, collection, mat, tree, dirs):
    turn = Matrix.Rotation(math.pi, 4, 'Z')
    name = f'CargoShip_{part.name}'
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([turn @ (v - part.pivot) for v in part.verts], [], part.faces)
    mesh.update()
    colour = mesh.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
    shade = [1.0] * len(mesh.loops)
    for poly in mesh.polygons:
        poly.use_smooth = True
        nrm = turn.inverted().to_3x3() @ poly.normal
        k = part.ao[poly.index]
        if not k:
            continue
        middle = sum((part.verts[i] for i in part.faces[poly.index]), V()) / poly.loop_total
        for li, vi in zip(poly.loop_indices, part.faces[poly.index]):  # soft contact shade
            start = part.verts[vi].lerp(middle, .06) + nrm * .015
            hits = total = 0.0
            for d in dirs:
                w = d.dot(nrm)
                if w > .05:
                    total += w
                    hit = tree.ray_cast(start, d, 1.0)
                    if hit[0]:
                        hits += w * (1 - hit[3])
            shade[li] = 1 - .5 * k * hits / total
    # corners that meet across a smooth edge share one shade, so nothing looks faceted
    group = list(range(len(mesh.loops)))

    def find(i):
        while group[i] != i:
            i = group[i]
        return i
    edges = {}
    for poly in mesh.polygons:
        at = dict(zip(poly.vertices, poly.loop_indices))
        for key in poly.edge_keys:
            edges.setdefault(tuple(sorted(key)), []).append(at)
    for key, sides in edges.items():
        if key not in part.sharp and len(sides) == 2:
            for v in key:
                group[find(sides[0][v])] = find(sides[1][v])
    sums = {}
    for li, k in enumerate(shade):
        t = sums.setdefault(find(li), [0, 0])
        t[0] += k
        t[1] += 1
    for poly in mesh.polygons:
        for li, c in zip(poly.loop_indices, part.cols[poly.index]):
            t = sums[find(li)]
            colour.data[li].color = (*(c * (t[0] / t[1])), 1)
    for e in mesh.edges:
        e.use_edge_sharp = tuple(sorted(e.vertices)) in part.sharp
    mesh.use_auto_smooth = True
    mesh.auto_smooth_angle = math.pi
    mesh.materials.append(mat)
    ob = bpy.data.objects.new(name, mesh)
    collection.objects.link(ob)
    ob.location = turn @ part.pivot
    mod = ob.modifiers.new('Weighted normals', 'WEIGHTED_NORMAL')
    mod.keep_sharp = True
    mod.weight = 60
    return ob


def main():
    for build in (build_hull, build_hold, build_house, build_foredeck, build_sides, build_propeller, build_boom, build_cargo):
        before = {p.name: sum(len(f) - 2 for f in p.faces) for p in (hull, boom, propeller, cargo)}
        build()
        print(build.__name__, sum(len(f) - 2 for p in (hull, boom, propeller, cargo) for f in p.faces) - sum(before.values()))
    parts = [hull, boom, propeller, cargo]
    scene = bpy.data.scenes.get(SCENE) or bpy.data.scenes.new(SCENE)
    for ob in [o for o in scene.objects if o.name.startswith('CargoShip_')]:
        mesh = ob.data
        bpy.data.objects.remove(ob)
        if mesh.users == 0:
            bpy.data.meshes.remove(mesh)
    coll = bpy.data.collections.get('CargoShip') or bpy.data.collections.new('CargoShip')
    if coll.name not in scene.collection.children:
        scene.collection.children.link(coll)
    verts, faces = [], []
    for p in parts:
        faces += [[len(verts) + i for i in f] for f in p.faces]
        verts += p.verts
    tree = BVHTree.FromPolygons(verts, faces)
    mat, dirs = material(), sphere_dirs()
    objects = [make(p, coll, mat, tree, dirs) for p in parts]
    counts = {p.name: sum(len(f) - 2 for f in p.faces) for p in parts}
    total = sum(counts.values())
    print(counts, 'total', total)
    size = [max(v[i] for v in verts) - min(v[i] for v in verts) for i in range(3)]
    print('size', [round(s, 2) for s in size])
    if total > LIMIT:
        print('OVER LIMIT')
        return

    window = bpy.context.window_manager.windows[0]
    window.scene = scene
    with bpy.context.temp_override(window=window, scene=scene, view_layer=scene.view_layers[0]):
        for ob in scene.objects:
            ob.select_set(ob in objects, view_layer=scene.view_layers[0])
        scene.view_layers[0].objects.active = objects[0]
        OUT.mkdir(parents=True, exist_ok=True)
        bpy.ops.export_scene.gltf(filepath=str(OUT / 'cargo_ship.glb'), export_format='GLB', use_selection=True, use_active_scene=True,
                                  export_apply=True, export_colors=True, export_normals=True, export_texcoords=False, export_animations=False, export_yup=True)


main()

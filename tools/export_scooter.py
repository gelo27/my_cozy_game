"""Exports the hand-finished scooter from Blender 3.6 (scooter.blend open) to build/scooter.raw.glb.
Only reads the scene. Then `node tools/pack-scooter.mjs` writes src/vehicle/assets/scooter.glb.

Objects of the "Scooter" collection, Blender axes (forward = -Y, origin on the ground between the wheels):
  body      = Scooter body + steering.002 (the rear swing arm stays with the frame)
  steering  = Scooter steering + steering.001 (front fender), stored relative to the raked steering axis
  wheel     = Scooter wheel front (the rear one shares its mesh)
  brake_lens = the red faces of the body, split off because they light up
The white headlamp glass gets colour alpha 0: MopedModel's shader makes it glow.
"""
import json
import struct
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

ROOT = Path(globals().get('__file__', 'D:/farm game/tools/export_scooter.py')).resolve().parents[1]
PIVOT, RAKE = Vector((0, .5, .52)), .34  # steering axis, game axes
LIMIT = 1500
GAME = Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))  # Blender -> game axes
MOUNT = Matrix.Translation(PIVOT) @ Matrix.Rotation(-RAKE, 4, 'X')
obj = bpy.data.objects

for name, place in (('Scooter wheel front', (0, -.66, .25)), ('Scooter wheel rear', (0, .62, .25))):
    assert (obj[name].location - Vector(place)).length < 1e-3, f'{name} moved: update the axles in MopedModel.ts'


def corners(names, space):
    """(is red glass, 3 corners) per triangle; a corner is (position, normal, colour)."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    for name in names:
        ob = obj[name].evaluated_get(depsgraph)
        mesh = ob.to_mesh()
        mesh.calc_loop_triangles()
        mesh.calc_normals_split()
        m = space @ ob.matrix_world
        turn = m.to_3x3().inverted().transposed()
        colour = mesh.color_attributes['Col'].data
        for tri in mesh.loop_triangles:
            cols = [tuple(colour[i].color)[:3] for i in tri.loops]
            red = all(c[0] > .3 and c[0] > 5 * c[1] for c in cols)
            glass = name == 'Scooter steering' and tri.center.y < -.44 and all(min(c) > .99 for c in cols)
            yield red, [(tuple(m @ mesh.vertices[mesh.loops[i].vertex_index].co), tuple((turn @ Vector(n)).normalized()),
                         (*c, 0.0 if glass else 1.0)) for i, n, c in zip(tri.loops, tri.split_normals, cols)]
        ob.to_mesh_clear()


body = list(corners(['Scooter body', 'Scooter steering.002'], GAME))
wheel_space = GAME @ obj['Scooter wheel front'].matrix_world.inverted()
parts = {
    'body': [t for red, t in body if not red],
    'steering': [t for _, t in corners(['Scooter steering', 'Scooter steering.001'], MOUNT.inverted() @ GAME)],
    'brake_lens': [t for red, t in body if red],
    'wheel': [t for _, t in corners(['Scooter wheel front'], wheel_space)],
}
total = sum(len(t) * (2 if n == 'wheel' else 1) for n, t in parts.items())
assert total <= LIMIT, f'{total} triangles is over the {LIMIT} budget'
assert parts['brake_lens'], 'no red tail lamp faces found'
assert any(c[2][3] == 0 for t in parts['steering'] for c in t), 'no white headlamp glass found'

blob = bytearray()
doc = dict(asset={'version': '2.0'}, scene=0, scenes=[{'nodes': [0, 1, 2, 3]}], nodes=[], meshes=[], accessors=[], bufferViews=[], materials=[])


def accessor(data, count, kind, ctype):
    blob.extend(bytes(-len(blob) % 4))
    doc['bufferViews'].append(dict(buffer=0, byteOffset=len(blob), byteLength=len(data)))
    blob.extend(data)
    doc['accessors'].append(dict(bufferView=len(doc['bufferViews']) - 1, componentType=ctype, count=count, type=kind))
    return len(doc['accessors']) - 1


for name, tris in parts.items():
    seen, verts, index = {}, [], []
    for tri in tris:
        for p, n, c in tri:
            key = tuple(round(v, 4) for v in p) + tuple(round(v, 2) for v in n) + tuple(round(v, 3) for v in c)
            if key not in seen:
                seen[key] = len(verts)
                verts.append((p, n, c))
            index.append(seen[key])
    attributes = {a: accessor(b''.join(struct.pack(f'<{w}f', *v[k]) for v in verts), len(verts), f'VEC{w}', 5126)
                  for k, (a, w) in enumerate((('POSITION', 3), ('NORMAL', 3), ('COLOR_0', 4)))}
    if name == 'steering':
        q = MOUNT.to_quaternion()
        doc['nodes'].append(dict(name=name, mesh=len(doc['meshes']), translation=list(PIVOT), rotation=[q.x, q.y, q.z, q.w]))
    else:
        doc['nodes'].append(dict(name=name, mesh=len(doc['meshes'])))
    doc['meshes'].append(dict(name=name, primitives=[dict(attributes=attributes, material=len(doc['materials']),
                                                          indices=accessor(struct.pack(f'<{len(index)}H', *index), len(index), 'SCALAR', 5123))]))
    doc['materials'].append(dict(name=name))

blob.extend(bytes(-len(blob) % 4))
doc['buffers'] = [dict(byteLength=len(blob))]
text = json.dumps(doc, separators=(',', ':')).encode()
text += b' ' * (-len(text) % 4)
out = ROOT / 'build' / 'scooter.raw.glb'
out.parent.mkdir(exist_ok=True)
out.write_bytes(struct.pack('<4sII', b'glTF', 2, 28 + len(text) + len(blob)) + struct.pack('<I4s', len(text), b'JSON') + text
                + struct.pack('<I4s', len(blob), b'BIN\0') + blob)
print({n: len(t) for n, t in parts.items()}, 'total', total)

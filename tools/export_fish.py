"""Run in Blender 3.6 with CozyFish_Inventory.blend open. Writes a single
instancing-ready GLB to public/models. Save the blend to retain AnimMask.
"""
import bpy
import json
import struct
from pathlib import Path

collection = bpy.data.collections['Inventory • Vertex Skin']
output = Path(bpy.data.filepath).parents[2] / 'public' / 'models' / 'fish.glb'
assert output.parent.is_dir()
bodies = sorted((o for o in collection.objects if not o.parent), key=lambda o: o.name)
assert len(bodies) == 11


def components(mesh):
    links = [set() for _ in mesh.vertices]
    for edge in mesh.edges:
        a, b = edge.vertices
        links[a].add(b)
        links[b].add(a)
    unseen = set(range(len(links)))
    while unseen:
        stack = [unseen.pop()]
        group = set(stack)
        while stack:
            adjacent = links[stack.pop()] & unseen
            unseen.difference_update(adjacent)
            group.update(adjacent)
            stack.extend(adjacent)
        yield group


def bake(obj, length):
    mesh = obj.data
    colors = mesh.color_attributes
    mask = colors.get('AnimMask') or colors.new(name='AnimMask', type='BYTE_COLOR', domain='POINT')
    assert mask.domain == 'POINT'
    # Blender +Y is the tail. Weight is zero on the head and shared by all
    # components at a given station, so fins follow the bending spine.
    xyz = [v.co / length for v in mesh.vertices]
    weights = [[max(0, min(1, (p.y + .19) / .69)) ** 2, 0, 0, 1] for p in xyz]
    if not obj.parent:
        # Fins are closed triangle fans. Exclude the tail lobes, which
        # already follow the spine, and the tubes of lips and barbels.
        other = {i for f in mesh.polygons if len(f.vertices) != 3 for i in f.vertices}
        side_count = 0
        for group in components(mesh):
            if group & other:
                continue
            side = all(xyz[i].x > 0 for i in group) or all(xyz[i].x < 0 for i in group)
            if not side and min(xyz[i].y for i in group) > 0 and min(abs(xyz[i].z) for i in group) < .055 and obj.name != 'fish_moonfish':
                continue
            side_count += int(side)
            values = {i: (xyz[i].y if side else abs(xyz[i].z)) for i in group}
            low, high = min(values.values()), max(values.values())
            for i, v in values.items():
                t = (v - low) / max(high - low, 1e-6)
                weights[i][1 if side else 2] = max(0, (t - .18) / .82)
        assert side_count == 2, (obj.name, side_count)
    for point, weight in zip(mask.data, weights):
        point.color_srgb = weight  # raw UNORM weights, no gamma correction
    colors.active_color = colors['Col']
    colors.render_color_index = colors.find('Col')
    mesh.update()


# GLB permits custom attributes. Pack the mask explicitly so Blender's
# material exporter cannot drop it or treat it as a display color.
blob = bytearray()
doc = dict(asset={'version': '2.0'}, scene=0, scenes=[{'nodes': list(range(len(bodies)))}],
           nodes=[], meshes=[], accessors=[], bufferViews=[])


def attribute(items, fmt, kind, component_type, **meta):
    blob.extend(bytes(-len(blob) % 4))
    start = len(blob)
    for item in items:
        blob.extend(struct.pack('<' + fmt, *item))
    view = len(doc['bufferViews'])
    doc['bufferViews'].append(dict(buffer=0, byteOffset=start, byteLength=len(blob) - start))
    doc['accessors'].append(dict(bufferView=view, count=len(items), componentType=component_type, type=kind, **meta))
    return len(doc['accessors']) - 1


def gltf(v):
    return v.x, v.z, -v.y


def unorm(c):
    return tuple(round(min(1, max(0, x)) * 255) for x in c)


for body in bodies:
    length = body['length_m']
    vertices, indices = {}, []
    for obj in (body, *body.children):
        bake(obj, length)
        mesh = obj.data
        mesh.calc_loop_triangles()
        mesh.calc_normals_split()
        color = mesh.color_attributes['Col']
        mask = mesh.color_attributes['AnimMask']
        transform = body.matrix_world.inverted() @ obj.matrix_world
        normal = transform.to_3x3().inverted().transposed()
        for tri in mesh.loop_triangles:
            for loop_index in tri.loops:
                loop = mesh.loops[loop_index]
                i = loop.vertex_index
                p = gltf((transform @ mesh.vertices[i].co) / length)
                n = gltf((normal @ loop.normal).normalized())
                key = (p, n, unorm(color.data[loop_index].color), unorm(mask.data[i].color_srgb))
                indices.append((vertices.setdefault(key, len(vertices)),))
    pos, normals, colors, masks = zip(*vertices)
    bounds = list(zip(*pos))
    attrs = dict(POSITION=attribute(pos, '3f', 'VEC3', 5126, min=list(map(min, bounds)), max=list(map(max, bounds))),
                 NORMAL=attribute(normals, '3f', 'VEC3', 5126),
                 COLOR_0=attribute(colors, '4B', 'VEC4', 5121, normalized=True),
                 _ANIMMASK=attribute(masks, '4B', 'VEC4', 5121, normalized=True))
    # The catfish barbels extend beyond the lips. Anchor the line to the
    # front of the mouth, which has its central seam on the symmetry plane.
    lip = max(p[2] for p in pos if abs(p[0]) < 1e-5 and abs(p[1]) < .03)
    doc['nodes'].append(dict(name=body.name, mesh=len(doc['meshes']), extras={'lip': lip}))
    doc['meshes'].append(dict(name=body.name, primitives=[dict(attributes=attrs, indices=attribute(indices, 'H', 'SCALAR', 5123))]))
    print(body.name, len(indices) // 3, len(vertices))

doc['buffers'] = [dict(byteLength=len(blob))]
header = json.dumps(doc, separators=(',', ':')).encode()
header += b' ' * (-len(header) % 4)
blob.extend(bytes(-len(blob) % 4))
output.write_bytes(struct.pack('<4sIIII', b'glTF', 2, 28 + len(header) + len(blob), len(header), 0x4E4F534A)
                   + header + struct.pack('<II', len(blob), 0x004E4942) + blob)
print(output, output.stat().st_size)

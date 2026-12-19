"""Re-exports public/models/character.glb without its baked texture.

Skin, clothing and hair are layered at runtime (CharacterAppearance), so the model only keeps
geometry, UVs, the COLOR_0 shading, the rig and the clips the game plays.

    blender --background --factory-startup --python tools/optimize_character.py -- <in.glb> <out.glb>
"""
import bpy, sys

src, out = sys.argv[sys.argv.index('--') + 1:][:2]
# Clips CharacterModel plays (LOOPING_CLIPS, ONE_SHOT_CLIPS and their fallbacks).
KEEP_ACTIONS = {
    'IDLE', 'WALK', 'RUN', 'JUMP_AIR', 'FALL', 'SWIM_IDLE', 'SWIM_SURFACE', 'SWIM_UNDERWATER',
    'CHOP', 'MINE', 'WATER', 'JUMP_START', 'LAND', 'PICKUP_ONE_HAND',
}

bpy.ops.wm.read_factory_settings(use_empty=True)
# The clips were authored at 30 fps and start on frame 1: keep both, so the keys land where they were.
bpy.context.scene.render.fps = 30
bpy.context.scene.render.fps_base = 1
bpy.ops.import_scene.gltf(filepath=src, bone_heuristic='BLENDER')

# 1. Plain materials: no image, no specular / IOR extensions; the game builds its own Lambert ones.
for mat in bpy.data.materials:
    mat.use_nodes = True
    tree = mat.node_tree
    for node in list(tree.nodes):
        if node.type == 'TEX_IMAGE':
            tree.nodes.remove(node)
    bsdf = next((n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if bsdf:
        # Base color must export as plain white: the game multiplies it into the vertex colors.
        for link in list(tree.links):
            if link.to_node == bsdf and link.to_socket.name in ('Base Color', 'Alpha'):
                tree.links.remove(link)
        # Input names differ between Blender 3.x and 4.x: set whichever exist.
        defaults = {
            'Base Color': (1, 1, 1, 1), 'Metallic': 0.0, 'Roughness': 1.0, 'IOR': 1.5,
            'Specular': 0.5, 'Specular IOR Level': 0.5,
        }
        for name, value in defaults.items():
            if name in bsdf.inputs:
                bsdf.inputs[name].default_value = value
        tint = bsdf.inputs.get('Specular Tint')
        if tint is not None:
            tint.default_value = (1, 1, 1, 1) if tint.type == 'RGBA' else 0.0
    mat.use_backface_culling = True
for img in list(bpy.data.images):
    bpy.data.images.remove(img)

# 2. Only the clips the game plays.
arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
suffix = '_' + arm.name  # The importer names actions <clip>_<object>.
for act in list(bpy.data.actions):
    clip = act.name[:-len(suffix)] if act.name.endswith(suffix) else act.name
    if clip not in KEEP_ACTIONS:
        bpy.data.actions.remove(act)
    else:
        act.name = clip
        act.use_fake_user = True
if arm.animation_data:
    for track in list(arm.animation_data.nla_tracks):
        arm.animation_data.nla_tracks.remove(track)
    arm.animation_data.action = bpy.data.actions['IDLE']
print('KEEP ACTIONS', sorted(a.name for a in bpy.data.actions))

# 3. Drop the importer's bone-shape helper and anything else outside the character.
for obj in list(bpy.data.objects):
    if obj.users_collection and obj != arm and obj.parent is None:
        bpy.data.objects.remove(obj, do_unlink=True)

bpy.ops.export_scene.gltf(
    filepath=out,
    export_format='GLB',
    export_yup=True,
    export_apply=True,
    export_texcoords=True,
    export_normals=True,
    export_animations=True,
    export_animation_mode='ACTIONS',
    export_anim_slide_to_zero=False,
    export_force_sampling=True,
    export_optimize_animation_size=True,
    export_cameras=False,
    export_lights=False,
    export_materials='EXPORT',
)
print('EXPORTED', out)

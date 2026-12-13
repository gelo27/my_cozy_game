"""Run in Blender 3.6 after importing character.glb (BLENDER bone heuristic)."""
import bpy, math, json
from mathutils import Quaternion, Vector
from math import sin, cos, pi, radians
root = 'D:/cozy game/'
scene = bpy.context.scene
arm = bpy.data.objects['Armature.003']
scene.render.fps = 24
bones = arm.pose.bones
names = ['body','head_1','arm_1_left','arm_1_right','leg_1_left','leg_1_right']
arm.animation_data.action = bpy.data.actions['IDLE_Armature.003']
scene.frame_set(1)
base = {b.name:b.matrix.to_quaternion() for b in bones}
def rot(axis, angle):
    return Quaternion((axis=='X',0,axis=='Z'), radians(angle))
# Frame, torso pitch, twist, casting arm elevation, supporting arm, gaze, pole elevation, flex
wait = (4, 3, -22, -30, -9, 28, .09)
load = (-10, 15, 48, -4, 6, 112, .17)
pull = (-9, 6, 12, 0, -5, 58, .8)
clips = {
 'Aim': [(0,*wait),(8,8,-5,-29,-37,-12,18,.19),(21,-4,10,23,-10,0,84,.3),(32,*load)],
 'Cast': [(0,*load),(2,-5,10,42,-1,4,104,.02),(5,10,-9,-9,-23,-5,38,.57),(7,14,-12,-31,-42,-10,10,.16),(10,8,-5,-24,-35,-6,26,.01),(14,3,1,-18,-28,-6,32,.14),(20,*wait)],
 'Wait': [(0,*wait),(19,2,4,-19,-28,-7,31,.06),(42,5,2,-23,-31,-12,26,.12),(58,4,2,-22,-29,-11,27,.1),(80,*wait)],
 'Strike': [(0,*wait),(3,10,-4,-32,-36,-16,15,.65),(7,-14,9,24,10,1,76,1),(11,-7,4,8,-3,-8,51,.75),(16,*pull)],
 'Reel': [(0,1,3,-16,-24,-10,34,.28),(4,-2,6,-10,-12,-7,42,.4),(8,0,2,-12,-18,-8,39,.33),(12,3,-1,-18,-30,-12,31,.24),(16,1,3,-16,-24,-10,34,.28)],
 'Fight': [(0,*pull),(6,-14,10,21,9,-1,70,1),(12,-10,5,16,2,-4,62,.88),(19,4,-5,-15,-24,-14,28,.64),(23,6,-4,-18,-29,-16,24,.75),(30,*pull)],
 'Catch': [(0,*pull),(5,-15,14,34,-15,9,82,.64),(10,-4,7,18,-42,11,66,.04),(16,-6,3,20,-30,8,71,.14),(30,-3,-2,14,-17,5,63,.06)]
}
# Export sparse local rotations only. Retain the game's root motion and limb translations.
out = {}
for name, keys in clips.items():
    act = bpy.data.actions.new('Fish_'+name)
    act.use_fake_user = True
    arm.animation_data.action = act
    frames = []
    prev = {}
    for f,p,y,l,r,h,angle,flex in keys:
        torso = rot('Z',y) @ rot('X',p) @ base['body']
        world = [torso, rot('Z',y*.25) @ rot('X',h) @ base['head_1']]
        for side,elev in [(-1,l),(1,r)]:
            n = names[len(world)]
            # Rotate down-facing mitts toward -Y. Keep the casting arm clear of the head.
            inward = (5 if elev<20 else -8) if side<0 else 31+7*sin(f*pi/8)*(name=='Reel')
            q = rot('Z',-side*inward) @ rot('X',-90-elev)
            world.append(q @ (base[n] @ Vector((0,1,0))).rotation_difference(Vector((0,0,-1))) @ base[n])
        world.extend([base[n] for n in names[4:]])
        row = [f, radians(90-angle),flex]
        for n,q in zip(names,world):
            b = bones[n]
            local = torso.inverted() @ q if b.parent else rot('X',-90) @ q
            rest = b.bone.matrix_local.to_quaternion()
            basis = rest.inverted() @ q if not b.parent else rest.inverted() @ b.parent.bone.matrix_local.to_quaternion() @ local
            if n in prev and basis.dot(prev[n])<0: basis.negate()
            prev[n] = basis
            b.rotation_mode='QUATERNION'
            b.rotation_quaternion=basis
            b.keyframe_insert('rotation_quaternion',frame=f)
            row.extend([local.x,local.y,local.z,local.w])
        frames.append([round(v,6) for v in row])
    out[name]=frames
with open(root+'src/gameplay/fishing/poses.json','w') as file:
    json.dump(dict(bones=names,fps=24,clips=out),file,separators=(',',':'))
arm.animation_data.action=bpy.data.actions['Fish_Wait']
scene.frame_set(0)

# Each profile is a stack of flat-shaded rings. Colors are sRGB on face corners.
ink='203343'; teal='247779'; sea='4bb2a1'; gold='ffc465'; cream='fff1ce'; red='f34930'; cork='c17b46'
def profile(rows, n=10, origin=(0,0,0), axis='Z'):
    start=len(verts)
    for j,(z,r,color) in enumerate(rows):
        for i in range(n):
            x,y=r*cos(2*pi*i/n),r*sin(2*pi*i/n)
            v=(x,y,z) if axis=='Z' else (z,y,-x)
            verts.append(Vector(v)+Vector(origin))
            if j:
                a=start+(j-1)*n+i
                b=start+(j-1)*n+(i+1)%n
                faces.append((a,b,b+n,a+n))
                colors.append(color)
    for offset,order,c in [(0,reversed(range(n)),rows[1][2]),((len(rows)-1)*n,range(n),rows[-1][2])]:
        faces.append(tuple(start+offset+i for i in order))
        colors.append(c)
def band(z,h,r,c):
    profile([(z,r,c),(z+h,r,c)])
def finish(name):
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata(verts,[],faces)
    mesh.update()
    attr=mesh.color_attributes.new(name='Color',type='BYTE_COLOR',domain='CORNER')
    for poly,c in zip(mesh.polygons,colors):
        poly.use_smooth = len(poly.vertices)==4
        for i in poly.loop_indices:
            attr.data[i].color_srgb=(*[v/255 for v in bytes.fromhex(c)],1)
    obj=bpy.data.objects.new(name,mesh)
    scene.collection.objects.link(obj)
    verts.clear();faces.clear();colors.clear()
    return obj
verts,faces,colors=[],[],[]
profile([(-.31,.031,ink),(-.29,.043,ink),(-.262,.043,teal),(-.25,.041,gold),(-.12,.034,cork),(-.10,.036,gold),(.11,.033,ink),(.13,.036,gold),(.23,.032,cork),(.25,.025,teal),(.27,.023,gold),(.5,.020,teal),(.74,.017,teal),(.9,.015,ink),(1.06,.0135,ink),(1.21,.012,ink),
         (1.34,.010,sea),(1.46,.009,sea),(1.56,.0075,sea),(1.66,.006,sea)])
for i in range(5):band(-.24+.022*i,.006,.041-.001*i,'97512e')
for z,r in [(.3,.023),(.72,.018),(1.19,.013),(1.63,.008)]:
    band(z,.028,r+.002,ink)
    band(z+.01,.009,r+.003,gold)
    # Line guides
    R=.016 if z<1 else .011
    for i in range(10):
        for j in range(4):
            u,t=i*pi/5,j*pi/2
            d=R+.0035*cos(t)
            verts.append((d*cos(u),-r-R+d*sin(u),z+.014+.0035*sin(t)))
    for i in range(10):
        for j in range(4):
            faces.append(tuple(len(verts)-40+4*(a%10)+b%4 for a,b in [(i,j),(i+1,j),(i+1,j+1),(i,j+1)]))
            colors.append(gold)
profile([(-.06,.047,ink),(-.052,.075,gold),(-.04,.075,teal),(-.034,.056,ink),(.032,.056,cream),(.04,.075,ink),(.052,.075,teal),(.061,.063,gold),(.067,.05,ink),(.072,.024,sea),(.079,.018,gold)],14,(0,-.088,.146),'X')
profile([(.146,.009,ink),(.209,.009,gold)],7,(.083,-.088,0))
profile([(.075,.013,ink),(.12,.013,cork),(.126,.009,gold)],8,(0,-.088,.209),'X')
rod=finish('Rod')
rod.shape_key_add(name='Basis')
bend=rod.shape_key_add(name='Bend')
for v in bend.data:
    t=max(0,(v.co.z-.26)/1.4)
    v.co.y-=.38*t**2.5
    v.co.z-=.08*t**4
profile([(-.11,.005,ink),(-.077,.006,ink),(-.07,.015,gold),(-.046,.041,teal),(-.018,.053,cream),(-.009,.055,ink),(.002,.055,gold),(.028,.049,red),(.05,.033,red),(.061,.013,'ff783a'),(.069,.009,ink),(.098,.007,cream),(.112,.007,ink),(.117,.012,gold),(.154,.012,red),(.161,.006,'ff9437')],14)
bob=finish('Float')
bpy.ops.object.select_all(action='DESELECT')
for o in [rod,bob]:o.select_set(True)
bpy.ops.export_scene.gltf(filepath=root+'public/models/tackle.glb',use_selection=True,export_animations=False,export_morph_normal=False,export_materials='NONE',export_colors=True)

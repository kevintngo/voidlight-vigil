# Foes. Mixamo FBX downloads go in; one game-ready GLB per enemy comes out:
#   - one skinned mesh on one skeleton, in metres, standing on the ground, facing the game's forward
#   - every clip re-recorded onto that one skeleton from where the bones actually are in the source,
#     so the slightly different rest poses Mixamo gives its skinned and animation-only files cannot leak in
#   - six clips: idle, walk, run, attack, hit, death, each from time zero at 30 frames a second
#   - one plain opaque material: colour and normal maps, shrunk to fit
#
#   Blender -b --factory-startup --python tools/blender/foes.py -- <downloads> <out dir>
#       [--work dir] [--only husk] [--tex 1024] [--tris 20000] [--quality 90] [--normals png|jpeg] [--pin walk,run]
#
#   <downloads>/<prefix>-<clip>/<prefix>-<clip>.fbx; the idle carries the skin, the rest are animation only.
#   --normals: Blender's JPEGs halve the colour resolution, which bends a normal map by several degrees
#              (tens, on fine detail), so normal maps are kept lossless unless told otherwise.
#   --pin holds the hips over the origin for those clips (off by default: the sway is part of the acting).
import bpy, math, os, sys, tempfile
import numpy as np
from mathutils import Matrix

argv = sys.argv[sys.argv.index('--') + 1:]
DL, OUT = os.path.abspath(argv[0]), os.path.abspath(argv[1])
opt = lambda name, d: (argv[argv.index(name) + 1] if name in argv else d)
WORK = opt('--work', None) or tempfile.mkdtemp(prefix='foes-')
ONLY = opt('--only', None); TEX = int(opt('--tex', 1024)); TRIS = int(opt('--tris', 20000)); QUALITY = int(opt('--quality', 90))
NORMALS = opt('--normals', 'png').lower(); PIN = [c for c in opt('--pin', '').split(',') if c]
assert NORMALS in ('png', 'jpeg'), NORMALS

FOES = {
    # The husk's loincloth is a second material: the same texture sheet, but with the tatters cut out by
    # transparency. Its colours run right to the edge of the sheet's rectangles (the body's copy has the
    # tatters matted onto white), so it is the one copy that can dress the whole mesh without transparency.
    'husk': {'prefix': 'z', 'colour': 'skeletonZombie_diffuse'},
    'brute': {'prefix': 'm', 'colour': None},
}
CLIPS = ('idle', 'walk', 'run', 'attack', 'hit', 'death')
TREADMILL = ('walk', 'run')     # played while the game moves the body, so they must end where they began
FPS = 30
RIG_PREFIX = 'mixamorig:'       # dropped: a colon in a joint name does not survive three.js

A = lambda m: np.array(m, dtype=np.float64)


def bring(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.fbx(filepath=path)
    sc = bpy.context.scene
    assert abs(sc.render.fps / sc.render.fps_base - FPS) < 1e-6, (path, 'is not at', FPS, 'frames a second')
    return [o for o in bpy.data.objects if o not in before]


def record(rig):
    """Where every bone is in the world on every frame of the rig's clip: [frame, bone, 4, 4], rigid, in metres."""
    sc = bpy.context.scene
    first, last = (int(round(f)) for f in rig.animation_data.action.frame_range)
    names = [b.name for b in rig.data.bones]
    W = np.empty((last - first + 1, len(names), 4, 4))
    for i, f in enumerate(range(first, last + 1)):
        sc.frame_set(f)
        world = A(rig.matrix_world)
        for j, n in enumerate(names): W[i, j] = world @ A(rig.pose.bones[n].matrix)
    size = np.linalg.norm(W[..., :3, :3], axis=-2)
    assert np.ptp(size) < 1e-4 * size.mean(), 'a bone is scaled; this only carries position and rotation'
    W[..., :3, :3] /= size[..., None, :]
    return [n.removeprefix(RIG_PREFIX) for n in names], W


def discard(objects):
    for o in objects:
        data = o.data; act = o.animation_data.action if o.animation_data else None
        bpy.data.objects.remove(o, do_unlink=True)
        if act: bpy.data.actions.remove(act)
        if data and data.users == 0: (bpy.data.armatures if isinstance(data, bpy.types.Armature) else bpy.data.meshes).remove(data)


def quaternions(R):
    """Rotation matrices [n, 3, 3] to quaternions [n, 4] (w first), kept on one side so they blend the short way."""
    q = np.array([Matrix(r.tolist()).to_quaternion()[:] for r in R])
    for i in range(1, len(q)):
        if q[i] @ q[i - 1] < 0: q[i] = -q[i]
    return q


def curve(bag, path, index, values, group):
    fc = bag.fcurves.new(path, index=index, group_name=group)
    fc.keyframe_points.add(len(values))
    co = np.empty((len(values), 2)); co[:, 0] = np.arange(len(values)); co[:, 1] = values
    fc.keyframe_points.foreach_set('co', co.ravel())
    for kp in fc.keyframe_points: kp.interpolation = 'LINEAR'
    fc.update()


def shrink(img, normal):
    """The image's colour as [h, w, 3], box-filtered down until the long side fits."""
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32); img.pixels.foreach_get(px); px = px.reshape(h, w, 4)[..., :3]
    k = math.ceil(max(w, h) / TEX)
    if k > 1: px = px[:h - h % k, :w - w % k].reshape(h // k, k, w // k, k, 3).mean((1, 3))
    if normal:
        v = px * 2 - 1; v /= np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-6); px = v * 0.5 + 0.5
    return px


def picture(name, px, normal):
    """Write it to a file and hand back an image that points at the file, so the export embeds those very bytes."""
    h, w, _ = px.shape
    rgba = np.ones((h, w, 4), dtype=np.float32); rgba[..., :3] = np.clip(px, 0, 1)
    tmp = bpy.data.images.new(name + '-tmp', w, h, alpha=False); tmp.pixels.foreach_set(rgba.ravel())
    lossless = normal and NORMALS == 'png'
    path = os.path.join(WORK, name + ('.png' if lossless else '.jpg'))
    tmp.filepath_raw = path; tmp.file_format = 'PNG' if lossless else 'JPEG'; tmp.save(quality=QUALITY); bpy.data.images.remove(tmp)
    img = bpy.data.images.load(path); img.name = name
    if normal: img.colorspace_settings.name = 'Non-Color'
    return img


def source_images(body):
    """Per material on the mesh: how many faces wear it, and the images feeding its colour and its normal."""
    faces = np.zeros(len(body.data.polygons), dtype=np.int32); body.data.polygons.foreach_get('material_index', faces)
    found = []
    for i, slot in enumerate(body.material_slots):
        colour = normal = None; cut_out = False
        tree = slot.material.node_tree if slot.material else None
        bsdf = next((n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED'), None) if tree else None
        if bsdf:
            def feeding(socket):
                link = next(iter(bsdf.inputs[socket].links), None); node = link.from_node if link else None
                if node and node.type == 'NORMAL_MAP':
                    link = next(iter(node.inputs['Color'].links), None); node = link.from_node if link else None
                return node.image if node and node.type == 'TEX_IMAGE' else None
            colour, normal = feeding('Base Color'), feeding('Normal'); cut_out = bsdf.inputs['Alpha'].is_linked
        found.append({'faces': int((faces == i).sum()), 'colour': colour, 'normal': normal, 'cut_out': cut_out, 'index': i})
    return found


def build(foe, spec):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene; sc.render.fps = FPS; sc.render.fps_base = 1
    src = lambda clip: os.path.join(DL, f"{spec['prefix']}-{clip}", f"{spec['prefix']}-{clip}.fbx")

    # ---- the skin, and the idle that comes with it
    got = bring(src('idle'))
    rig = next(o for o in got if o.type == 'ARMATURE'); meshes = [o for o in got if o.type == 'MESH']
    if len(meshes) > 1:
        bpy.ops.object.select_all(action='DESELECT')
        for o in meshes: o.select_set(True)
        bpy.context.view_layer.objects.active = meshes[0]; bpy.ops.object.join()
    body = next(o for o in bpy.data.objects if o.type == 'MESH'); me = body.data
    discard([o for o in bpy.data.objects if o not in (rig, body)])
    takes = {'idle': record(rig)}

    # ---- the other clips: each arrives on a skeleton of its own, which is read and thrown away
    for clip in CLIPS[1:]:
        got = bring(src(clip))
        takes[clip] = record(next(o for o in got if o.type == 'ARMATURE'))
        discard(got)
    order = takes['idle'][0]
    for clip, (names, W) in takes.items(): assert names == order, (clip, 'is on a different skeleton')

    # ---- metres, upright, nothing left on the objects: Mixamo's centimetres and its turn go into the data
    old = rig.animation_data.action; rig.animation_data_clear(); bpy.data.actions.remove(old)
    world = rig.matrix_world.copy()
    assert np.allclose(A(body.matrix_world), A(world), atol=1e-6), 'the mesh does not sit on its skeleton'
    rig.data.transform(world); me.transform(world)
    for o in (rig, body): o.matrix_basis = Matrix.Identity(4)
    body.matrix_parent_inverse = Matrix.Identity(4)
    for b in rig.data.bones:
        if b.name.startswith(RIG_PREFIX): b.name = b.name.removeprefix(RIG_PREFIX)
    for g in body.vertex_groups:
        if g.name.startswith(RIG_PREFIX): g.name = g.name.removeprefix(RIG_PREFIX)
    rig.name = 'rig'; rig.data.name = 'rig'; body.name = foe; me.name = foe
    bpy.context.view_layer.update()
    bones = rig.data.bones
    assert [b.name for b in bones] == order
    parent = [order.index(b.parent.name) if b.parent else -1 for b in bones]
    rest = np.stack([A(b.matrix_local) for b in bones])
    assert np.allclose(np.linalg.norm(rest[:, :3, :3], axis=-2), 1, atol=1e-5)
    local = np.stack([rest[i] if p < 0 else np.linalg.inv(rest[p]) @ rest[i] for i, p in enumerate(parent)])
    roots = [i for i, p in enumerate(parent) if p < 0]
    assert len(roots) == 1 and order[roots[0]] == 'Hips', 'expected the hips to carry the skeleton'
    hips = roots[0]
    foot, toe = bones['LeftFoot'].head_local, bones['LeftToeBase'].head_local
    assert toe.y < foot.y and abs(bones['LeftFoot'].head_local.x + bones['RightFoot'].head_local.x) < 0.05, 'not facing -Y over the origin'

    # ---- treadmill clips must come back to where they started
    for clip, (names, W) in takes.items():
        p = W[:, hips, :2, 3]; net = p[-1] - p[0]; reach = np.abs(p - p[0]).max(0)
        note = ''
        if clip in PIN:
            W[:, :, :2, 3] -= (p - p[0])[:, None, :]; note = ' -> pinned over its start'
        elif clip in TREADMILL and np.linalg.norm(net) > 0.002:
            W[:, :, :2, 3] -= (np.linspace(0, 1, len(W))[:, None] * net)[:, None, :]; note = ' -> drift taken out evenly'
        print(f'{foe} {clip}: {len(W)} frames, {(len(W) - 1) / FPS:.4f} s; hips end {net[0] * 100:+.2f} cm across, {-net[1] * 100:+.2f} cm forward of their start; '
              f'stray at most {reach[0] * 100:.1f} cm across, {reach[1] * 100:.1f} cm fore and aft{note}')

    # ---- re-record each clip against this skeleton's rest pose
    basis = {}
    for clip, (names, W) in takes.items():
        up = np.stack([np.eye(4)[None].repeat(len(W), 0) if p < 0 else W[:, p] for p in parent], axis=1)
        basis[clip] = np.linalg.inv(local)[None] @ np.linalg.inv(up) @ W
    slide = np.stack([np.abs(b[..., :3, 3]).max((0, 2)) for b in basis.values()]).max(0)
    turn = np.stack([np.abs(b[..., :3, :3] - np.eye(3)).max((0, 2, 3)) for b in basis.values()]).max(0)
    moving = [i for i in range(len(order)) if i == hips or slide[i] > 5e-4]    # bones that travel, not just turn
    turning = [i for i in range(len(order)) if turn[i] > 1e-4]                 # bones that ever leave their rest
    print(foe, 'bones:', len(order), '| travelling:', [order[i] for i in moving], '| never leaving rest:', [order[i] for i in range(len(order)) if i not in turning])
    if rig.animation_data is None: rig.animation_data_create()
    for pb in rig.pose.bones: pb.rotation_mode = 'QUATERNION'
    worst = 0.0; made = []
    for clip in CLIPS:
        B = basis[clip]; W = takes[clip][1]
        act = bpy.data.actions.new(clip); act.use_fake_user = True
        slot = act.slots.new(id_type='OBJECT', name=rig.name)
        bag = act.layers.new('Layer').strips.new(type='KEYFRAME').channelbag(slot, ensure=True)
        for i in turning:
            q = quaternions(B[:, i, :3, :3])
            for k in range(4): curve(bag, f'pose.bones["{order[i]}"].rotation_quaternion', k, q[:, k], order[i])
        for i in moving:
            for k in range(3): curve(bag, f'pose.bones["{order[i]}"].location', k, B[:, i, k, 3], order[i])
        # play it back and make sure the bones land where the source had them
        rig.animation_data.action = act; rig.animation_data.action_slot = slot
        for f in sorted({0, len(W) // 3, len(W) // 2, 2 * len(W) // 3, len(W) - 1}):
            sc.frame_set(f)
            now = np.stack([A(rig.pose.bones[n].matrix) for n in order])
            worst = max(worst, float(np.abs(now - W[f]).max()))
        made.append((clip, act, slot))
    assert worst < 1e-3, f'{foe}: the re-recorded clips are off by {worst}'
    print(foe, 'clips re-recorded; worst mismatch against the source', f'{worst:.2e}')
    rig.animation_data.action = None
    for clip, act, slot in made:      # one track each, so the export takes every clip and names it after its action
        track = rig.animation_data.nla_tracks.new(); track.name = clip
        strip = track.strips.new(clip, 0, act); strip.action_slot = slot
    for pb in rig.pose.bones: pb.matrix_basis = Matrix.Identity(4)
    sc.frame_start = 0; sc.frame_end = max(len(W) for _, W in takes.values()) - 1; sc.frame_set(0)

    # ---- one material: opaque, single-sided, colour and normal maps
    found = source_images(body); main = max(found, key=lambda f: f['faces'])
    named = [f['colour'] for f in found if f['colour'] and spec['colour'] and os.path.basename(f['colour'].filepath).startswith(spec['colour'] + '.')]
    colour = named[0] if named else main['colour']; normal = main['normal']
    assert colour, 'no colour map on the source material'
    # cut-out cards were drawn two-sided; with back faces culled they need a back of their own
    cards = [f['index'] for f in found if f['cut_out']]
    if cards:
        import bmesh
        bm = bmesh.new(); bm.from_mesh(me)
        front = [f for f in bm.faces if f.material_index in cards]
        back = bmesh.ops.duplicate(bm, geom=front)['geom']
        bmesh.ops.reverse_faces(bm, faces=[g for g in back if isinstance(g, bmesh.types.BMFace)])
        bm.to_mesh(me); bm.free()
        print(foe, 'gave', len(front), 'two-sided faces a back')
    mat = bpy.data.materials.new(foe)
    if mat.node_tree is None: mat.use_nodes = True
    nt = mat.node_tree; nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial'); bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    bsdf.inputs['Metallic'].default_value = 0.0; bsdf.inputs['Roughness'].default_value = 0.75
    tex = nt.nodes.new('ShaderNodeTexImage'); tex.image = picture(foe + '-colour', shrink(colour, False), False)
    nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    if normal:
        ntex = nt.nodes.new('ShaderNodeTexImage'); ntex.image = picture(foe + '-normal', shrink(normal, True), True)
        nmap = nt.nodes.new('ShaderNodeNormalMap')
        nt.links.new(ntex.outputs['Color'], nmap.inputs['Color']); nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])
    mat.use_backface_culling = True
    olds = [s.material for s in body.material_slots if s.material]
    me.materials.clear(); me.materials.append(mat)
    me.polygons.foreach_set('material_index', np.zeros(len(me.polygons), dtype=np.int32)); me.update()
    for m in olds:
        if m.users == 0: bpy.data.materials.remove(m)
    for img in list(bpy.data.images):
        if img.users == 0: bpy.data.images.remove(img)
    keep = next((uv for uv in me.uv_layers if uv.active_render), me.uv_layers[0]).name
    for name in [uv.name for uv in me.uv_layers if uv.name != keep]: me.uv_layers.remove(me.uv_layers[name])
    me.uv_layers[0].name = 'UVMap'
    for name in [a.name for a in me.color_attributes]: me.color_attributes.remove(me.color_attributes[name])

    # ---- triangle budget
    count = lambda: sum(len(p.vertices) - 2 for p in me.polygons)
    before = count()
    if before > TRIS:
        bpy.ops.object.select_all(action='DESELECT'); body.select_set(True); bpy.context.view_layer.objects.active = body
        mod = body.modifiers.new('reduce', 'DECIMATE'); mod.ratio = TRIS / before; mod.use_collapse_triangulate = True
        bpy.ops.object.modifier_move_to_index(modifier=mod.name, index=0)     # ahead of the skeleton, so it works on the rest shape
        bpy.ops.object.modifier_apply(modifier=mod.name)
        print(foe, 'reduced from', before, 'to', count(), 'triangles')
    assert [m.type for m in body.modifiers] == ['ARMATURE'] and body.modifiers[0].object == rig and body.parent == rig
    bare = sum(1 for v in me.vertices if not v.groups)
    assert bare == 0, f'{bare} vertices have no bone'

    # ---- nothing but the two of them
    assert sorted(o.name for o in bpy.data.objects) == sorted([rig.name, body.name]), [o.name for o in bpy.data.objects]
    assert sorted(a.name for a in bpy.data.actions) == sorted(CLIPS), [a.name for a in bpy.data.actions]
    co = np.empty(len(me.vertices) * 3); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    print(f'{foe}: {count()} triangles, {len(me.vertices)} vertices, rest pose {co[:, 2].max() - co[:, 2].min():.3f} m tall, lowest point {co[:, 2].min():+.3f} m')

    os.makedirs(OUT, exist_ok=True)
    dst = os.path.join(OUT, foe + '.glb')
    bpy.ops.export_scene.gltf(
        filepath=dst, export_format='GLB', use_selection=False, export_yup=True, export_apply=False,
        export_texcoords=True, export_normals=True, export_tangents=False, export_materials='EXPORT', export_image_format='AUTO',
        export_vertex_color='NONE', export_attributes=False, export_morph=False, export_extras=False, export_cameras=False, export_lights=False,
        export_skins=True, export_def_bones=False, export_leaf_bone=False, export_armature_object_remove=False, export_rest_position_armature=True,
        export_all_influences=False, export_influence_nb=4,
        # every clip in full, sampled each frame; channels that only ever repeat the rest pose are left out
        export_animations=True, export_animation_mode='ACTIONS', export_merge_animation='ACTION', export_anim_single_armature=True,
        export_force_sampling=True, export_frame_step=1, export_frame_range=False, export_anim_slide_to_zero=True, export_bake_animation=False,
        export_sampling_interpolation_fallback='LINEAR', export_optimize_animation_size=True, export_optimize_animation_keep_anim_armature=False,
        export_reset_pose_bones=True)
    print('wrote', dst, f'{os.path.getsize(dst) / 1e6:.2f} MB')


os.makedirs(WORK, exist_ok=True)
for foe, spec in FOES.items():
    if ONLY in (None, foe): build(foe, spec)

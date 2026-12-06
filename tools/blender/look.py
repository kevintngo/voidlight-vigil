# Look at a model squarely: front, side and top views with no perspective, each ruled with a grid in the game's own
# metres (a line every 0.1 m, numbered every 0.2 m), and one three-quarter view, each a PNG.
# For finding where on a generated body its limbs are to be hung.
#
#   Blender -b --factory-startup --python tools/blender/look.py -- in.glb out_dir name [--px 1100]
#
# The game's axes are used throughout: x to the thing's left, y up, z the way it faces. (A GLB keeps those; Blender
# turns them on the way in to x, -z, y.)
import bpy, json, math, os, sys
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT, NAME = argv[0], argv[1], argv[2]
PX = int(argv[argv.index('--px') + 1]) if '--px' in argv else 1100

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
lo, hi = Vector((1e9,) * 3), Vector((-1e9,) * 3)
for o in meshes:
    for c in o.bound_box:
        w = o.matrix_world @ Vector(c)
        for i in range(3): lo[i] = min(lo[i], w[i]); hi[i] = max(hi[i], w[i])
mid, size = (lo + hi) / 2, hi - lo

sc = bpy.context.scene
sc.render.engine = 'CYCLES'; sc.cycles.samples = 24; sc.cycles.use_denoising = False; sc.cycles.device = 'CPU'
sc.render.film_transparent = False; sc.view_settings.view_transform = 'Standard'
world = bpy.data.worlds.new('w'); sc.world = world; world.use_nodes = True
world.node_tree.nodes['Background'].inputs[0].default_value = (0.5, 0.5, 0.52, 1); world.node_tree.nodes['Background'].inputs[1].default_value = 0.9
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN')); sun.data.energy = 1.6; sun.rotation_euler = (math.radians(50), 0, math.radians(-35)); sc.collection.objects.link(sun)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam

# each view: where the eye stands (a Blender direction from the middle), which of the game's axes run right and up in the picture
VIEWS = {
    'front': ((0, -1, 0), 'x-', 'y'),    # the eye before it, looking at its face: its left hand (game +x) is on the picture's left
    'left': ((1, 0, 0), 'z-', 'y'),      # the eye at its left hand: its face (game +z) is on the picture's left
    'top': ((0, 0, 1), 'x-', 'z'),       # the eye over it, its face toward the top of the picture
}
GAME = {'x': 0, 'y': 2, 'z': 1}          # which Blender axis each of the game's is (z: Blender -y)
SIGN = {'x': 1, 'y': 1, 'z': -1}
meta = {'size': [round(size.x, 3), round(size.z, 3), round(size.y, 3)], 'views': {}}
os.makedirs(OUT, exist_ok=True)

def glow(name, rgb, k):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; nt.nodes.clear()
    e = nt.nodes.new('ShaderNodeEmission'); e.inputs[0].default_value = (*rgb, 1); e.inputs[1].default_value = k
    o = nt.nodes.new('ShaderNodeOutputMaterial'); nt.links.new(e.outputs[0], o.inputs[0]); return m
INK, INK2 = glow('ink', (0.0, 0.9, 1.0), 2.0), glow('ink2', (1.0, 0.25, 0.1), 2.5)
ruled = []
def rule(cam, w, h, ox, oy, sx, sy, px):
    # lines in the camera's own frame (x right, y up), a little before the lens: one every 0.1 m of the game's, the zero lines in red
    import bmesh
    for o in ruled: bpy.data.objects.remove(o, do_unlink=True)
    ruled.clear()
    for red in (False, True):
        bm = bmesh.new()
        def bar(x0, y0, x1, y1):
            vs = [bm.verts.new((x, y, -2)) for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]; bm.faces.new(vs)
        for axis, o0, sg, half, other in ((0, ox, sx, w / 2, h / 2), (1, oy, sy, h / 2, w / 2)):
            n = int(half * 2 / 0.1) + 14
            for i in range(-n, n + 1):
                v = i * 0.1; p = o0 + sg * v
                if abs(p) > half or (i == 0) != red: continue
                t = px * (1.6 if i == 0 else 1.1 if i % 5 == 0 else 0.45)
                if axis == 0: bar(p - t, -other, p + t, other)
                else: bar(-other, p - t, other, p + t)
        me = bpy.data.meshes.new('rule'); bm.to_mesh(me); bm.free()
        ob = bpy.data.objects.new('rule', me); ob.parent = cam; me.materials.append(INK2 if red else INK); sc.collection.objects.link(ob); ruled.append(ob)
    for axis, o0, sg, half, other in ((0, ox, sx, w / 2, h / 2), (1, oy, sy, h / 2, w / 2)):
        n = int(half * 2 / 0.1) + 14
        for i in range(-n, n + 1):
            if i % 2: continue
            p = o0 + sg * i * 0.1
            if abs(p) > half - px * 8: continue
            cu = bpy.data.curves.new('n', 'FONT'); cu.body = ('%.1f' % (i * 0.1)).replace('-0.0', '0.0'); cu.size = px * 15; cu.align_x = 'CENTER' if axis == 0 else 'LEFT'
            ob = bpy.data.objects.new('n', cu); ob.parent = cam; cu.materials.append(INK2)
            ob.location = (p, -other + px * 5, -2) if axis == 0 else (-other + px * 4, p + px * 3, -2)
            sc.collection.objects.link(ob); ruled.append(ob)
for name, (eye, right, up) in VIEWS.items():
    d = Vector(eye)
    cam.data.type = 'ORTHO'
    ra, ua = right[0], up[0]
    w = size[GAME[ra]] * 1.16 + 0.1; h = size[GAME[ua]] * 1.16 + 0.1
    W = PX; H = max(64, int(round(PX * h / w)))
    if H > PX * 1.6: H = int(PX * 1.6); W = max(64, int(round(H * w / h)))
    sc.render.resolution_x = W; sc.render.resolution_y = H; sc.render.resolution_percentage = 100
    cam.data.ortho_scale = max(w, h * W / H) if W >= H else max(h, w * H / W)
    cam.location = mid + d * 20
    cam.rotation_euler = (-d).to_track_quat('-Z', 'Z' if name == 'top' else 'Y').to_euler() if name != 'top' else (0, 0, 0)
    if name != 'top': cam.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.view_layer.update()
    ppm = max(W, H) / cam.data.ortho_scale
    # the picture's right and up, as Blender directions, from the camera itself
    R = cam.matrix_world.to_3x3() @ Vector((1, 0, 0)); U = cam.matrix_world.to_3x3() @ Vector((0, 1, 0))
    def axis(v):
        for g, i in GAME.items():
            if abs(v[i]) > 0.9: return g, (1 if v[i] * SIGN[g] > 0 else -1)
    (ga, gs), (ha, hs) = axis(R), axis(U)
    # where the game's origin falls in the picture (pixels from its left and its top)
    o = Vector((0, 0, 0)) - mid
    rule(cam, W / ppm, H / ppm, o.dot(R), o.dot(U), gs, hs, 1 / ppm)
    sc.render.filepath = os.path.join(OUT, f'{NAME}-{name}.png'); bpy.ops.render.render(write_still=True)
    meta['views'][name] = {'w': W, 'h': H, 'ppm': ppm, 'ox': W / 2 + o.dot(R) * ppm, 'oy': H / 2 - o.dot(U) * ppm, 'right': [ga, gs], 'up': [ha, hs]}

for o in ruled: bpy.data.objects.remove(o, do_unlink=True)
cam.data.type = 'PERSP'; cam.data.lens = 60
d = Vector((-0.8, -1.25, 0.55)).normalized()
cam.location = mid + d * max(size) * 2.6; cam.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
sc.render.resolution_x = PX; sc.render.resolution_y = PX
sc.render.filepath = os.path.join(OUT, f'{NAME}-view.png'); bpy.ops.render.render(write_still=True)
json.dump(meta, open(os.path.join(OUT, f'{NAME}.json'), 'w'), indent=1)
print('LOOK', NAME, meta['size'])

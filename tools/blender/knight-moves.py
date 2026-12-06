# Carry motion capture onto the knight. Mixamo clips (FBX, any Mixamo character, no skin needed) go in; a small table of
# the knight's own joint rotations comes out, frame by frame, for the game to play back.
#
# The two skeletons do not match: Mixamo's rests in a T-pose with its own bone axes, the knight's rests arms-down with
# every joint axis-aligned. So nothing is copied bone to bone. Each Mixamo bone's turn is measured in the world, from
# a reference pose in which that bone lies along the knight's matching limb; that same world turn is what the knight's
# joint then has to make, and its local rotation follows from its parent's.
#
#   Blender -b --factory-startup --python tools/blender/knight-moves.py -- public/assets/hero/knight.json out.json name=file.fbx[:loop] ...
import bpy, json, math, sys
from mathutils import Quaternion, Vector

argv = sys.argv[sys.argv.index('--') + 1:]
META, OUT, CLIPS = argv[0], argv[1], [a.split('=') for a in argv[2:]]
KNIGHT = json.load(open(META))['joints']

# the knight's joints, parents first, and the Mixamo bone each one follows
JOINTS = [
    ('hips', None, 'Hips'), ('torso', 'hips', 'Spine2'), ('head', 'torso', 'Head'),
    ('armL', 'torso', 'LeftArm'), ('foreL', 'armL', 'LeftForeArm'), ('handL', 'foreL', 'LeftHand'),
    ('armR', 'torso', 'RightArm'), ('foreR', 'armR', 'RightForeArm'), ('handR', 'foreR', 'RightHand'),
    ('legL', 'hips', 'LeftUpLeg'), ('shinL', 'legL', 'LeftLeg'), ('footL', 'shinL', 'LeftFoot'),
    ('legR', 'hips', 'RightUpLeg'), ('shinR', 'legR', 'RightLeg'), ('footR', 'shinR', 'RightFoot'),
]
# limbs with a length: (joint, the joint at its far end, the Mixamo bone at its far end). The rest take their parent's fit.
LIMBS = {'armL': ('foreL', 'LeftForeArm'), 'foreL': ('handL', 'LeftHand'), 'armR': ('foreR', 'RightForeArm'), 'foreR': ('handR', 'RightHand'),
         'legL': ('shinL', 'LeftLeg'), 'shinL': ('footL', 'LeftFoot'), 'legR': ('shinR', 'RightLeg'), 'shinR': ('footR', 'RightFoot')}
FIT_FROM = {'handL': 'foreL', 'handR': 'foreR'}

def gl(v): return Vector((v[0], v[2], -v[1]))                         # Blender's world (z up) -> the game's (y up, +z forward)
def glq(q): return Quaternion((q.w, q.x, q.z, -q.y))

def load(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    try: bpy.ops.wm.fbx_import(filepath=path)
    except Exception: bpy.ops.import_scene.fbx(filepath=path)
    arm = next(o for o in bpy.context.scene.objects if o.type == 'ARMATURE')
    names = {b.name.split(':')[-1]: b.name for b in arm.pose.bones}
    return arm, names

def convert(path, loop):
    arm, names = load(path)
    sc = bpy.context.scene
    act = arm.animation_data.action
    f0, f1 = int(round(act.frame_range[0])), int(round(act.frame_range[1]))
    fps = sc.render.fps / sc.render.fps_base
    W = arm.matrix_world
    pb = lambda n: arm.pose.bones[names[n]]
    rest_q = {n: glq((W @ pb(n).bone.matrix_local).to_3x3().normalized().to_quaternion()) for _, _, n in JOINTS}
    rest_p = {n: gl(W @ pb(n).bone.head_local) for n in list(names)}
    # the fit: the turn that lays a Mixamo limb, at rest, along the knight's
    fit = {}
    for j, _, mb in JOINTS:
        if j in LIMBS:
            kj, mj = LIMBS[j]
            dk = (Vector(KNIGHT[kj]) - Vector(KNIGHT[j])).normalized(); dm = (rest_p[mj] - rest_p[mb]).normalized()
            fit[j] = dm.rotation_difference(dk)
        else: fit[j] = None
    for j in fit:
        if fit[j] is None: fit[j] = fit[FIT_FROM[j]].copy() if j in FIT_FROM else Quaternion()
    leg = lambda P, a, b, c: (P[b] - P[a]).length + (P[c] - P[b]).length
    KP = {k: Vector(v) for k, v in KNIGHT.items()}
    scale = leg(KP, 'legL', 'shinL', 'footL') / leg(rest_p, 'LeftUpLeg', 'LeftLeg', 'LeftFoot')
    frames = list(range(f0, f1 + 1))
    if loop: frames = frames[:-1]                                     # a cycle's last frame is its first again
    Q, H, FL, FR = [], [], [], []
    for f in frames:
        sc.frame_set(f)
        world = {}
        for j, parent, mb in JOINTS:
            q = glq((W @ pb(mb).matrix).to_3x3().normalized().to_quaternion())
            world[j] = q @ rest_q[mb].inverted() @ fit[j].inverted()
        row = []
        for j, parent, mb in JOINTS:
            q = world[j] if parent is None else world[parent].inverted() @ world[j]
            row.append(q.normalized())
        Q.append(row)
        H.append((gl(W @ pb('Hips').head) - rest_p['Hips']) * scale)
        FL.append(gl(W @ pb('LeftFoot').head)); FR.append(gl(W @ pb('RightFoot').head))
    n = len(frames); speed = 0.0; start = 0
    if loop:
        # a cycle that was exported travelling is made to run on the spot: what the hips cover from its first frame to
        # its last is taken out of them, and out of the feet, evenly
        sc.frame_set(f1); trav = gl(W @ pb('Hips').head) - rest_p['Hips'] - H[0] / scale
        if math.hypot(trav.x, trav.z) > 0.3:
            for i in range(n):
                d = Vector((trav.x * i / n, 0.0, trav.z * i / n))
                H[i] = H[i] - d * scale; FL[i] = FL[i] - d; FR[i] = FR[i] - d
        # the ground's speed under a planted foot is the pace the cycle was walked at (forward, and to the left: a
        # strafe goes sideways)
        lo = min(min(p.y for p in FL), min(p.y for p in FR)); v = []; vs = []
        for F in (FL, FR):
            for i in range(n):
                a, b = F[i], F[(i + 1) % n]
                if a.y < lo + 0.03 and b.y < lo + 0.03: v.append((a.z - b.z) * fps); vs.append((a.x - b.x) * fps)
        if len(v) < 4:
            # a sprint is run on the balls of the feet, and an ankle is never that near the ground for two frames
            # together: the lowest third of each foot's own cycle is its stance
            v = []; vs = []
            for F in (FL, FR):
                cut = sorted(p.y for p in F)[max(1, n // 3)]
                for i in range(n):
                    a, b = F[i], F[(i + 1) % n]
                    if a.y <= cut and b.y <= cut: v.append((a.z - b.z) * fps); vs.append((a.x - b.x) * fps)
        v.sort(); vs.sort(); speed = (v[len(v) // 2] if v else 0.0) * scale; side = (vs[len(vs) // 2] if vs else 0.0) * scale
        # every cycle starts where the left foot strikes: when it is farthest ahead of the right the way the cycle
        # travels (ahead of the hips, walking forward)
        tx, tz = (side, speed) if math.hypot(side, speed) > 0.5 else (0.0, 1.0)
        start = max(range(n), key=lambda i: (FL[i].x - FR[i].x) * tx + (FL[i].z - FR[i].z) * tz)
        if abs(side) > 0.5 and abs(side) > abs(speed): speed = math.hypot(side, speed)
        Q = Q[start:] + Q[:start]; H = H[start:] + H[:start]
        hz = sum(h.z for h in H) / n; hx = sum(h.x for h in H) / n
        H = [Vector((h.x - hx, h.y, h.z - hz)) for h in H]
    # neighbours on the same side of the sphere, so they can be blended straight
    for i in range(1, n):
        for k in range(len(JOINTS)):
            if Q[i][k].dot(Q[i - 1][k]) < 0: Q[i][k].negate()
    r = lambda x: round(x, 4)
    return {'n': n, 'dur': n / fps if loop else (n - 1) / fps, 'loop': loop, 'speed': r(speed),
            'q': [r(c) for row in Q for q in row for c in (q.x, q.y, q.z, q.w)], 'hip': [r(c) for h in H for c in h]}, scale, start

out = {'joints': [j for j, _, _ in JOINTS], 'clips': {}}
for name, spec in CLIPS:
    path, _, flag = spec.partition(':')
    c, scale, start = convert(path, flag == 'loop')
    out['clips'][name] = c
    print(f'[moves] {name}: {c["n"]} frames, {c["dur"]:.3f} s, speed {c["speed"]} m/s, scale {scale:.3f}, starts at frame {start}')
json.dump(out, open(OUT, 'w'), separators=(',', ':'))
print('[moves] wrote', OUT)

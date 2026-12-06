# The Wardens (the Vigil's machines) are two things put together. Their bodies are sculpture: one ornate casting each,
# drawn and then built by Tripo (art/manifest.json, warden_*), finished to size by tools/assets.mjs into art/foes/.
# Everything of them that moves is made here: legs, arms, blades, the spear, the mace, the bow, each a plain piece of
# forged iron and brass on its own pivot, with its iron and brass worked out by rule and baked to pictures.
#
#   Blender -b --factory-startup --python tools/blender/wardens.py -- <kind> [--px 1024] [--fast]
#
# For one kind it writes, into art/foes/build/:
#   <kind>.glb         the body, cut along planes into a few pieces (so that it can come apart), and every moving part
#                      once, each at its own pivot; and the places on the body where they hang, as empty nodes
#   <kind>_col.png, _orm.png, _nrm.png   the moving parts' own pictures (colour; occlusion, roughness, metal; relief)
#   <kind>_eye_<body>.png   what of the body's own picture is its eye, to be lit
#   <kind>.json        the measures the game needs (how long each limb is, where each socket is)
# tools/wardens.mjs then puts the pictures on, packs the file and lays it in public/assets/foes/.
#
# The game's axes are used throughout: x to the thing's left, y up, z the way it faces; metres. A limb lies along its
# own -y from its pivot, and +z is the side its joint bends to (as src/foes/mech.ts lays them).
import bpy, bmesh, json, math, os, sys
import numpy as np
from mathutils import Vector, Matrix, Euler
from mathutils.bvhtree import BVHTree

argv = sys.argv[sys.argv.index('--') + 1:]
KIND = argv[0]
def opt(k, d): return argv[argv.index(k) + 1] if k in argv else d
PX = int(opt('--px', 1024)); FAST = '--fast' in argv
REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(REPO, 'art', 'foes'); OUT = os.path.join(SRC, 'build'); os.makedirs(OUT, exist_ok=True)
PI, HPI, TAU = math.pi, math.pi / 2, math.pi * 2

Q = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))   # the game's axes -> Blender's
def G(p): return Vector((p[0], -p[2], p[1]))
def unG(v): return (v.x, v.z, -v.y)
def lerp(a, b, t): return a + (b - a) * t

# ------------------------------------------------------------------ shapes (all in the game's axes)
def lathe(profile, seg=16, closed=False):
    """Turned on a lathe about y. profile: (radius, y) from one end to the other; a radius of 0 at an end closes it."""
    bm = bmesh.new(); rings = []
    for r, y in profile:
        rings.append([bm.verts.new((0, y, 0))] if r < 1e-6 else [bm.verts.new((r * math.sin(TAU * i / seg), y, r * math.cos(TAU * i / seg))) for i in range(seg)])
    for A, B in list(zip(rings, rings[1:])) + ([(rings[-1], rings[0])] if closed else []):
        if len(A) == 1 and len(B) == 1: continue
        for i in range(seg):
            j = (i + 1) % seg
            bm.faces.new((A[0], B[j], B[i]) if len(A) == 1 else (A[i], A[j], B[0]) if len(B) == 1 else (A[i], A[j], B[j], B[i]))
    if not closed:
        if len(rings[0]) > 1: bm.faces.new(rings[0])
        if len(rings[-1]) > 1: bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    return bm
def loft(sections, cap=True, split=0.3):
    """
    Skinned over sections: (y, [(x, z), ...]) each with the same number of points; a section of one point is a tip.
    Anything longer than `split` is made in lengths of that, end to end and not joined: each is then its own patch of
    the picture, and a two-metre shaft does not set the scale every other piece is drawn at.
    """
    S = [sections[0]]
    for a, b in zip(sections, sections[1:]):
        n = max(1, math.ceil(abs(b[0] - a[0]) / split)) if split and len(a[1]) == len(b[1]) else 1
        for i in range(1, n): t = i / n; S.append((lerp(a[0], b[0], t), [(lerp(p[0], q[0], t), lerp(p[1], q[1], t)) for p, q in zip(a[1], b[1])]))
        S.append(b)
    bm = bmesh.new(); first = last = None
    for (ya, pa), (yb, pb) in zip(S, S[1:]):
        A = [bm.verts.new((x, ya, z)) for x, z in pa]; B = [bm.verts.new((x, yb, z)) for x, z in pb]; n = max(len(A), len(B))
        if first is None: first = A
        last = B
        if n < 2: continue
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((A[0], B[i], B[j]) if len(A) == 1 else (A[i], A[j], B[0]) if len(B) == 1 else (A[i], A[j], B[j], B[i]))
    if cap:
        if len(first) > 2: bm.faces.new(first)
        if len(last) > 2: bm.faces.new(last)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    return bm
def rect(w, d, ch=0.0):
    """A rectangle w across (x) and d deep (z), its corners cut off by the share `ch` of its lesser side."""
    a, b = w / 2, d / 2; c = min(a, b) * ch
    if c < 1e-6: return [(-a, -b), (a, -b), (a, b), (-a, b)]
    return [(-a + c, -b), (a - c, -b), (a, -b + c), (a, b - c), (a - c, b), (-a + c, b), (-a, b - c), (-a, -b + c)]
def ngon(r, n, turn=0.0, sx=1.0, sz=1.0): return [(r * sx * math.sin(turn + TAU * i / n), r * sz * math.cos(turn + TAU * i / n)) for i in range(n)]
def cog(r, depth, teeth):
    """A wheel's rim with square teeth (a knurl, when they are many and small)."""
    out = []
    for i in range(teeth):
        a = TAU * i / teeth; s = TAU / teeth
        for da, rr in ((0.0, r - depth), (0.12, r), (0.5, r), (0.62, r - depth)): out.append((rr * math.sin(a + da * s), rr * math.cos(a + da * s)))
    return out
def soften(bm, w, ang=0.6):
    """Take the knife edge off every corner sharper than `ang`: nothing forged has one, and it is the rounded corner that catches the light."""
    es = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > ang]
    if es and w > 0: bmesh.ops.bevel(bm, geom=es, offset=w, offset_type='OFFSET', segments=2, profile=0.5, affect='EDGES', clamp_overlap=True)

MATS = ('iron', 'brass', 'steel', 'lamp')
class Part:
    """One rigid piece, built up of shapes. `at` and `rot` (x, y, z turns, applied y first) place each shape in the piece."""
    def __init__(self): self.bm = bmesh.new(); self.m = 0
    def paint(self, name): self.m = MATS.index(name); return self
    def put(self, bm, at=(0, 0, 0), rot=(0, 0, 0), bevel=0.0, scale=None, M=None):
        soften(bm, bevel)
        if M is None: M = Matrix.Translation(at) @ Euler(rot, 'YXZ').to_matrix().to_4x4()
        if scale: M = M @ Matrix.Diagonal((*scale, 1))
        bm.transform(M)
        if scale and scale[0] * scale[1] * scale[2] < 0: bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
        for f in bm.faces: f.material_index = self.m; f.smooth = True
        me = bpy.data.meshes.new('t'); bm.to_mesh(me); bm.free(); self.bm.from_mesh(me); bpy.data.meshes.remove(me)
        return self
    # ---- plain shapes
    def cyl(self, r0, r1, y0, y1, seg=16, bevel=0.003, **k): return self.put(lathe([(r0, y0), (r1, y1)], seg), bevel=bevel, **k)
    def turned(self, profile, seg=20, bevel=0.0, **k): return self.put(lathe(profile, seg), bevel=bevel, **k)
    def ball(self, r, seg=20, n=10, **k): return self.put(lathe([(r * math.sin(PI * i / n), -r * math.cos(PI * i / n)) for i in range(n + 1)], seg), **k)
    def ring(self, R, r, seg=24, tube=8, **k): return self.put(lathe([(R + r * math.cos(TAU * i / tube), r * math.sin(TAU * i / tube)) for i in range(tube)], seg, closed=True), **k)
    def box(self, w, h, d, ch=0.0, bevel=0.004, **k): return self.put(loft([(-h / 2, rect(w, d, ch)), (h / 2, rect(w, d, ch))]), bevel=bevel, **k)
    def bar(self, y0, y1, a, b, ch=0.3, bevel=0.003, **k):
        """A bar from y0 to y1, of section a = (across, deep) at y0 and b at y1, its corners cut off."""
        return self.put(loft([(y0, rect(a[0], a[1], ch)), (y1, rect(b[0], b[1], ch))]), bevel=bevel, **k)
    def knurl(self, r, h, teeth=28, depth=None, bevel=0.0, **k):
        d = depth if depth is not None else r * 0.07
        return self.put(loft([(-h / 2, cog(r, d, teeth)), (h / 2, cog(r, d, teeth))]), bevel=bevel, **k)
    def spike(self, stations, sides=8, turn=0.0, bevel=0.0, flat=1.0, **k):
        """A tapering shaft: (y, radius) stations; a radius of 0 is a point. `flat` squeezes it front to back."""
        return self.put(loft([(y, ngon(r, sides, turn, 1.0, flat) if r > 1e-6 else [(0, 0)]) for y, r in stations]), bevel=bevel, **k)
    def blade(self, stations, bevel=0.0, **k):
        """A blade with a ridge down each face: (y, width across x, thickness) stations; a width of 0 is its point."""
        secs = []
        for y, w, t in stations:
            secs.append((y, [(0, 0)]) if w < 1e-6 else (y, [(-w / 2, 0), (-w * 0.12, -t / 2), (w * 0.12, -t / 2), (w / 2, 0), (w * 0.12, t / 2), (-w * 0.12, t / 2)]))
        return self.put(loft(secs), bevel=bevel, **k)
    def rod(self, a, b, r0, r1=None, seg=10, bevel=0.0):
        """A round bar from point a to point b."""
        a, b = Vector(a), Vector(b); d = b - a
        M = Matrix.Translation(a) @ Vector((0, 1, 0)).rotation_difference(d.normalized()).to_matrix().to_4x4()
        return self.put(lathe([(r0, 0), (r0 if r1 is None else r1, d.length)], seg), bevel=bevel, M=M)
    # ---- what the limbs are made of
    def ball_joint(self, r):
        """Where a limb hangs: a brass ball, a knurled brass collar under it, an iron neck to take the limb."""
        self.paint('brass').ball(r)
        self.paint('iron').turned([(r * 0.62, -r * 0.5), (r * 0.74, -r * 1.05), (r * 0.6, -r * 1.75)], 16, 0.002)
        self.paint('brass').knurl(r * 0.98, r * 0.42, 26, r * 0.07, at=(0, -r * 1.08, 0))
        self.paint('brass').ring(r * 0.78, r * 0.09, at=(0, -r * 1.42, 0))
        return self
    def hinge(self, r, w, pin=True):
        """A joint that bends one way: a brass drum lying across the limb, knurled at its rims, on an iron pin."""
        T = dict(rot=(0, 0, -HPI))
        self.paint('brass').cyl(r, r, -w / 2, w / 2, 20, 0.003, **T)
        for s in (-1, 1): self.paint('brass').knurl(r * 1.13, w * 0.16, 24, r * 0.08, at=(s * w * 0.4, 0, 0), **T)
        if pin:
            self.paint('iron').cyl(r * 0.4, r * 0.4, -w * 0.72, w * 0.72, 10, 0.002, **T)
            for s in (-1, 1): self.paint('iron').turned([(r * 0.62, 0), (r * 0.62, 0.008), (r * 0.3, 0.02)], 6, 0.0015, at=(s * w * 0.72, 0, 0), rot=(0, 0, -s * HPI))
        return self
    def fork(self, y0, y1, gap, t, d0, d1, rivets=3, rod=0.011):
        """Two flat cheeks side by side with a gap between, pinned through: the leg of a pair of dividers."""
        for s in (-1, 1): self.paint('iron').bar(y1, y0, (t, d1), (t, d0), 0.42, 0.0025, at=(s * (gap + t) / 2, 0, 0))
        for i in range(rivets):
            y = lerp(y0, y1, (i + 0.5) / rivets); d = lerp(d0, d1, (i + 0.5) / rivets)
            self.paint('brass').cyl(0.009, 0.009, -(gap / 2 + t + 0.005), gap / 2 + t + 0.005, 8, 0.0015, at=(0, y, d * 0.18), rot=(0, 0, -HPI))
        if rod: self.paint('iron').cyl(rod, rod, y1, y0, 8, 0.0, at=(0, 0, -min(d0, d1) * 0.12))
        return self
    def needle(self, L, r, knee=0.05, w=0.07, spur=True):
        """A stilt: from its knee, a shaft that swells a little and then draws out to a point of bright steel."""
        if knee: self.hinge(knee, w)
        self.paint('iron').spike([(0.0, r * 1.0), (-L * 0.1, r * 1.22), (-L * 0.55, r * 0.8), (-L * 0.8, r * 0.52)], 8, PI / 8, 0.0025)
        self.paint('steel').spike([(-L * 0.8, r * 0.5), (-L * 0.93, r * 0.26), (-L, 0)], 8, PI / 8)
        self.paint('brass').turned([(r * 1.5, -L * 0.07), (r * 1.62, -L * 0.085), (r * 1.62, -L * 0.115), (r * 1.45, -L * 0.13)], 16, 0.002)
        self.paint('brass').turned([(r * 0.78, -L * 0.775), (r * 0.9, -L * 0.785), (r * 0.9, -L * 0.805), (r * 0.72, -L * 0.815)], 12, 0.0015)
        # (a spur at the back of it, as a compass leg has a set screw)
        if spur: self.paint('steel').spike([(0, r * 0.5), (r * 4.5, 0)], 6, 0, 0, 0.6, at=(0, -L * 0.16, -r * 0.9), rot=(-HPI - 0.5, 0, 0))
        return self

# ------------------------------------------------------------------ iron, brass and steel, worked out by rule
def socket(n, k): return n.inputs[int(k)] if isinstance(k, int) else n.inputs[k]
class NT:
    def __init__(self, nt): self.nt = nt
    def set(self, s, v):
        if isinstance(v, bpy.types.NodeSocket): self.nt.links.new(v, s)
        elif isinstance(v, (tuple, list)) and len(v) == 3 and s.type == 'RGBA': s.default_value = (*v, 1)
        else: s.default_value = v
    def node(self, t, props=None, ins=None):
        n = self.nt.nodes.new(t)
        for k, v in (props or {}).items(): setattr(n, k, v)
        for k, v in (ins or {}).items(): self.set(socket(n, k), v)
        return n
    def math(self, op, a, b=None, clamp=False): return self.node('ShaderNodeMath', {'operation': op, 'use_clamp': clamp}, {0: a} if b is None else {0: a, 1: b}).outputs[0]
    def mix(self, f, a, b): return self.node('ShaderNodeMix', {'data_type': 'RGBA'}, {0: f, 6: a, 7: b}).outputs[2]
    def lerp(self, f, a, b): return self.node('ShaderNodeMix', {'data_type': 'FLOAT'}, {0: f, 2: a, 3: b}).outputs[0]
    def ramp(self, v, lo, hi): return self.node('ShaderNodeMapRange', {'clamp': True}, {0: v, 1: lo, 2: hi, 3: 0.0, 4: 1.0}).outputs[0]
    def noise(self, p, scale, detail=3.0, rough=0.55): return self.node('ShaderNodeTexNoise', None, {'Vector': p, 'Scale': scale, 'Detail': detail, 'Roughness': rough}).outputs[0]

IMG = {}
def image(name, colour):
    im = bpy.data.images.new(name, PX, PX, alpha=False, float_buffer=False); im.colorspace_settings.name = 'sRGB' if colour else 'Non-Color'; IMG[name] = im; return im
def metal(name, base, bare, dirt, rough, met, frost, hammer):
    """
    A forged metal. Its faces carry the hammer; its edges are rubbed bright; dirt sits where two things meet; hoarfrost
    has taken to its edges and lies on it in patches. Three ways out of it: its colour, its occlusion / roughness /
    metal packed as one colour, and itself as a surface (for its relief).
    """
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; nt.nodes.clear(); T = NT(nt)
    tc = T.node('ShaderNodeTexCoord'); oi = T.node('ShaderNodeObjectInfo'); geo = T.node('ShaderNodeNewGeometry')
    seed = T.math('MULTIPLY', oi.outputs['Random'], 41.0)
    p = T.node('ShaderNodeVectorMath', {'operation': 'ADD'}, {0: tc.outputs['Object'], 1: T.node('ShaderNodeCombineXYZ', None, {0: seed, 1: T.math('MULTIPLY', seed, 0.7), 2: T.math('MULTIPLY', seed, 1.3)}).outputs[0]}).outputs[0]
    bev = T.node('ShaderNodeBevel', {'samples': 4 if FAST else 8}, {'Radius': 0.007})
    dot = T.node('ShaderNodeVectorMath', {'operation': 'DOT_PRODUCT'}, {0: bev.outputs[0], 1: geo.outputs['Normal']}).outputs[1]
    edge = T.ramp(dot, 0.992, 0.9)
    ao = T.node('ShaderNodeAmbientOcclusion', {'samples': 6 if FAST else 16, 'only_local': True}, {'Distance': 0.045}).outputs['AO']
    wide = T.node('ShaderNodeAmbientOcclusion', {'samples': 6 if FAST else 16, 'only_local': True}, {'Distance': 0.16}).outputs['AO']
    cav = T.ramp(ao, 0.9, 0.45)
    n1, n2, n3, n4 = T.noise(p, 7.0, 4.0), T.noise(p, 55.0, 3.0), T.noise(p, 240.0, 2.0), T.noise(p, 17.0, 3.0)
    wear = T.math('MULTIPLY', edge, T.ramp(n2, 0.3, 0.62), True)
    col = T.mix(T.ramp(n1, 0.3, 0.7), tuple(c * 0.62 for c in base), tuple(c * 1.3 for c in base))
    col = T.mix(T.math('MULTIPLY', T.ramp(n3, 0.5, 0.8), 0.35), col, tuple(c * 1.9 + 0.01 for c in base))
    col = T.mix(wear, col, bare)
    col = T.mix(T.math('MULTIPLY', cav, 0.85), col, dirt)
    fr = T.math('ADD', T.math('MULTIPLY', T.math('MULTIPLY', edge, T.ramp(n4, 0.38, 0.6)), frost[0]), T.math('MULTIPLY', T.math('MULTIPLY', T.ramp(n1, 0.56, 0.68), T.ramp(n2, 0.3, 0.7)), frost[1]), True)
    fr = T.math('MULTIPLY', fr, T.math('SUBTRACT', 1.0, T.math('MULTIPLY', cav, 0.6)), True)
    col = T.mix(fr, col, T.mix(n3, (0.62, 0.69, 0.78), (0.86, 0.9, 0.95)))
    rg = T.lerp(T.ramp(n2, 0.25, 0.75), rough - 0.1, rough + 0.12)
    rg = T.lerp(wear, rg, 0.3); rg = T.lerp(cav, rg, 0.9); rg = T.lerp(fr, rg, 0.88)
    mt = T.math('MULTIPLY', T.math('MULTIPLY', met, T.math('SUBTRACT', 1.0, T.math('MULTIPLY', fr, 0.92))), T.math('SUBTRACT', 1.0, T.math('MULTIPLY', cav, 0.35)))
    vor = T.node('ShaderNodeTexVoronoi', {'feature': 'SMOOTH_F1'}, {'Vector': p, 'Scale': 46.0, 'Smoothness': 0.6}).outputs['Distance']
    hgt = T.math('ADD', T.math('ADD', T.math('MULTIPLY', vor, hammer), T.math('MULTIPLY', n3, 0.22)), T.math('MULTIPLY', fr, 0.5))
    hgt = T.math('SUBTRACT', hgt, T.math('MULTIPLY', wear, 0.25))
    bump = T.node('ShaderNodeBump', None, {'Strength': 1.0, 'Distance': 0.003, 'Height': hgt, 'Normal': bev.outputs[0]}).outputs[0]
    e_glo = T.node('ShaderNodeEmission', None, {0: (0.0, 0.0, 0.0), 1: 1.0})
    e_col = T.node('ShaderNodeEmission', None, {0: col, 1: 1.0}); e_orm = T.node('ShaderNodeEmission', None, {0: T.node('ShaderNodeCombineColor', None, {0: T.ramp(wide, 0.15, 0.95), 1: rg, 2: mt}).outputs[0], 1: 1.0})
    bsdf = T.node('ShaderNodeBsdfPrincipled', None, {'Base Color': col, 'Metallic': mt, 'Roughness': rg, 'Normal': bump})
    out = T.node('ShaderNodeOutputMaterial'); tex = T.node('ShaderNodeTexImage'); nt.nodes.active = tex
    m['ways'] = 1
    def way(w, img):
        for l in list(out.inputs[0].links): nt.links.remove(l)
        nt.links.new({'col': e_col, 'orm': e_orm, 'nrm': bsdf, 'glo': e_glo}[w].outputs[0], out.inputs[0]); tex.image = img; nt.nodes.active = tex; tex.select = True
    return m, way
def lamp():
    """What is lit from within (an eye, where the body's own picture has none to light): pale glass, and in its fourth picture, light."""
    m = bpy.data.materials.new('lamp'); m.use_nodes = True; nt = m.node_tree; nt.nodes.clear(); T = NT(nt)
    e = {'col': T.node('ShaderNodeEmission', None, {0: (0.5, 0.56, 0.62), 1: 1.0}), 'orm': T.node('ShaderNodeEmission', None, {0: (1.0, 0.25, 0.0), 1: 1.0}), 'glo': T.node('ShaderNodeEmission', None, {0: (1.0, 1.0, 1.0), 1: 1.0}),
         'nrm': T.node('ShaderNodeBsdfPrincipled', None, {'Base Color': (0.5, 0.5, 0.5), 'Roughness': 0.3})}
    out = T.node('ShaderNodeOutputMaterial'); tex = T.node('ShaderNodeTexImage'); nt.nodes.active = tex
    def way(w, img):
        for l in list(out.inputs[0].links): nt.links.remove(l)
        nt.links.new(e[w].outputs[0], out.inputs[0]); tex.image = img; nt.nodes.active = tex; tex.select = True
    return m, way
def metals():
    return [metal('iron', (0.04, 0.041, 0.046), (0.4, 0.41, 0.44), (0.016, 0.014, 0.012), 0.62, 0.9, (0.55, 0.42), 1.0),
            metal('brass', (0.34, 0.225, 0.085), (0.8, 0.6, 0.28), (0.05, 0.04, 0.025), 0.44, 1.0, (0.35, 0.22), 0.3),
            metal('steel', (0.26, 0.27, 0.3), (0.66, 0.68, 0.72), (0.03, 0.03, 0.03), 0.36, 1.0, (0.45, 0.3), 0.15), lamp()]

# ------------------------------------------------------------------ the body
def body_in(name, M=None):
    """A finished body, as one welded mesh in the scene (put through M, a change in Blender's own axes, if given). Returns (object, its colour picture)."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(SRC, f'warden_{name}.glb'), merge_vertices=True)
    obs = [o for o in bpy.data.objects if o not in before and o.type == 'MESH']
    for o in bpy.data.objects:
        if o not in before and o.type != 'MESH': bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs: o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    if len(obs) > 1: bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if M is not None: ob.data.transform(M); ob.data.update()
    pic = None
    for n in ob.data.materials[0].node_tree.nodes:
        if n.type == 'BSDF_PRINCIPLED' and n.inputs['Base Color'].links: pic = n.inputs['Base Color'].links[0].from_node.image
    return ob, pic
def eye_bake(ob, pic, boxes, level, out):
    """Light the eye: whatever of the body's own picture is bright, inside the boxes given (each (x0, x1, y0, y1, z0, z1))."""
    uvmat = ob.data.materials[0]
    m = bpy.data.materials.new('eye'); m.use_nodes = True; nt = m.node_tree; nt.nodes.clear(); T = NT(nt)
    src = T.node('ShaderNodeTexImage'); src.image = pic
    geo = T.node('ShaderNodeNewGeometry'); xyz = T.node('ShaderNodeSeparateXYZ', None, {0: geo.outputs['Position']})
    gx, gy, gz = xyz.outputs[0], xyz.outputs[2], T.math('MULTIPLY', xyz.outputs[1], -1.0)
    inside = None
    for b in boxes:
        k = None
        for v, lo, hi in ((gx, b[0], b[1]), (gy, b[2], b[3]), (gz, b[4], b[5])):
            for t in (T.math('GREATER_THAN', v, lo), T.math('LESS_THAN', v, hi)): k = t if k is None else T.math('MULTIPLY', k, t)
        inside = k if inside is None else T.math('MAXIMUM', inside, k)
    hsv = T.node('ShaderNodeSeparateColor', {'mode': 'HSV'}, {0: src.outputs[0]})
    lit = T.math('MULTIPLY', T.ramp(hsv.outputs[2], level, min(1.0, level + 0.16)), inside)
    em = T.node('ShaderNodeEmission', None, {0: T.node('ShaderNodeCombineColor', None, {0: lit, 1: lit, 2: lit}).outputs[0], 1: 1.0})
    o = T.node('ShaderNodeOutputMaterial'); nt.links.new(em.outputs[0], o.inputs[0])
    img = bpy.data.images.new('eye', 1024, 1024, alpha=False); img.colorspace_settings.name = 'sRGB'
    tex = T.node('ShaderNodeTexImage'); tex.image = img; nt.nodes.active = tex
    ob.data.materials[0] = m
    bpy.ops.object.select_all(action='DESELECT'); ob.select_set(True); bpy.context.view_layer.objects.active = ob
    bpy.context.scene.cycles.samples = 1
    bpy.ops.object.bake(type='EMIT', margin=3, use_clear=True)
    img.filepath_raw = out; img.file_format = 'PNG'; img.save()
    px = np.array(img.pixels[:]).reshape(-1, 4)[:, 0]
    ob.data.materials[0] = uvmat
    return float((px > 0.5).mean())
def cut(bm, co, no, keep_front):
    """Cut a mesh at a plane, keep one side of it and close the wound (the new faces are marked as `cap`)."""
    r = bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=1e-5, plane_co=co, plane_no=no, clear_inner=keep_front, clear_outer=not keep_front)
    edges = [e for e in r['geom_cut'] if isinstance(e, bmesh.types.BMEdge) and e.is_valid and len(e.link_faces) == 1]
    if edges:
        capl = bm.faces.layers.int['cap']
        try:
            f = bmesh.ops.triangle_fill(bm, use_beauty=True, use_dissolve=False, edges=edges, normal=(-no if keep_front else no))
            for g in f['geom']:
                if isinstance(g, bmesh.types.BMFace): g[capl] = 1; g.smooth = False
        except Exception as e: print('  (a cut could not be closed:', e, ')')
def carve(rest, planes):
    """Take from `rest` what lies in front of every plane given. Returns (the piece, what is left)."""
    piece = rest.copy(); left = bmesh.new(); left.faces.layers.int.new('cap')
    for co, no in planes:
        a = piece.copy(); cut(a, co, no, False)
        me = bpy.data.meshes.new('t'); a.to_mesh(me); a.free(); left.from_mesh(me); bpy.data.meshes.remove(me)
        cut(piece, co, no, True)
    rest.free()
    return piece, left
def chunk_out(name, bm, mat):
    col = bm.loops.layers.float_color.new('Col'); capl = bm.faces.layers.int['cap']
    for f in bm.faces:
        c = (0.02, 0.02, 0.024, 1.0) if f[capl] else (1.0, 1.0, 1.0, 1.0)
        for l in f.loops: l[col] = c
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    me.materials.append(mat)
    ob = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(ob)
    me.color_attributes.active_color = me.color_attributes['Col']; me.color_attributes.render_color_index = 0
    return ob

# ------------------------------------------------------------------ the kinds
# Each says: which body, where it is cut (a piece is what lies in front of every plane listed for it, a plane being a
# point and the way its front faces; what no piece claims is the `core`), where its eye is, where its limbs hang (found
# by looking along a line till the body is met: (from, toward, how far back out of the hole)), and its moving parts.
def plane(axis, at, sign=1): return (G([at if i == axis else 0 for i in range(3)]), G([sign if i == axis else 0 for i in range(3)]))
X, Y, Z = 0, 1, 2

def lancer():
    P = {}
    # legs: a forked thigh from the hip, a needle from the knee
    P['thigh'] = Part().ball_joint(0.05).fork(-0.08, -0.52, 0.036, 0.016, 0.105, 0.074)
    P['shin'] = Part().needle(0.84, 0.025, 0.046, 0.036)
    # arms: thinner, the same make
    P['upper'] = Part().ball_joint(0.04).fork(-0.065, -0.40, 0.026, 0.011, 0.066, 0.048, 2, 0.009)
    fore = Part().hinge(0.033, 0.026).paint('iron').spike([(0, 0.019), (-0.06, 0.023), (-0.36, 0.016)], 8, PI / 8, 0.002)
    # the right hand is a clamp: two brass jaws about the spear's shaft, drawn up by a thumbscrew
    fore.paint('brass').turned([(0.022, -0.34), (0.03, -0.36), (0.03, -0.40), (0.02, -0.42)], 12, 0.002)
    for s in (-1, 1): fore.paint('brass').bar(-0.40, -0.47, (0.014, 0.05), (0.014, 0.058), 0.4, 0.002, at=(s * 0.024, 0, 0.012))
    fore.paint('iron').cyl(0.006, 0.006, -0.05, 0.05, 8, 0.001, at=(0, -0.45, 0.034), rot=(0, 0, -HPI))
    fore.paint('brass').knurl(0.016, 0.012, 14, 0.002, at=(0.052, -0.45, 0.034), rot=(0, 0, -HPI))
    P['fore_r'] = fore
    # the left has no hand: the forearm is drawn out into a blade
    blade = Part().hinge(0.033, 0.026).paint('iron').spike([(0, 0.019), (-0.05, 0.023), (-0.16, 0.02)], 8, PI / 8, 0.002)
    blade.paint('brass').turned([(0.026, -0.15), (0.034, -0.165), (0.034, -0.19), (0.022, -0.205)], 12, 0.002)
    blade.paint('brass').bar(-0.19, -0.215, (0.016, 0.11), (0.016, 0.12), 0.45, 0.002)
    blade.paint('steel').blade([(-0.21, 0.075, 0.014), (-0.5, 0.062, 0.011), (-0.8, 0.04, 0.008), (-0.93, 0, 0)], rot=(0, HPI, 0))
    P['fore_l'] = blade
    # the spear: held a third of the way up, +y toward its point
    sp = Part().paint('iron').spike([(-0.78, 0.012), (-0.2, 0.0145), (0.6, 0.0135), (1.14, 0.011)], 8, PI / 8)
    sp.paint('brass').turned([(0.0, -0.9), (0.017, -0.84), (0.019, -0.78), (0.014, -0.76)], 10, 0.0015)
    for y in (-0.3, 0.28, 0.75): sp.paint('brass').turned([(0.016, y - 0.02), (0.02, y - 0.012), (0.02, y + 0.012), (0.016, y + 0.02)], 10, 0.0015)
    sp.paint('brass').turned([(0.014, 1.1), (0.024, 1.13), (0.024, 1.16), (0.03, 1.175), (0.016, 1.2)], 12, 0.0015)
    sp.paint('steel').blade([(1.19, 0.03, 0.02), (1.27, 0.078, 0.016), (1.48, 0.052, 0.011), (1.72, 0, 0)])
    for s in (-1, 1): sp.paint('steel').blade([(0, 0.026, 0.008), (0.11, 0, 0)], at=(s * 0.022, 1.17, 0), rot=(0, 0, -s * 1.9))
    P['spear'] = sp
    return dict(
        body='lancer', eye=[(-0.08, 0.02, 0.83, 0.96, 0.04, 0.2)], eye_level=0.5,
        cuts=[('helm', [plane(Y, 0.805)]), ('shoulder_l', [plane(X, 0.118), plane(Y, 0.5)]), ('shoulder_r', [plane(X, -0.118, -1), plane(Y, 0.5)]), ('skirt', [plane(Y, 0.3, -1)])],
        sockets={'arm_l': ((0.228, 0.42, -0.02), (0, 1, 0), 0.05), 'arm_r': ((-0.228, 0.42, -0.02), (0, 1, 0), 0.05),
                 'leg_l': ((0.165, -0.3, -0.02), (0, 1, 0), 0.05), 'leg_r': ((-0.172, -0.3, 0.0), (0, 1, 0), 0.05)},
        parts=P, lens={'thigh': 0.52, 'shin': 0.84, 'upper': 0.40, 'fore': 0.45, 'blade': 0.93, 'spear_tip': 1.72, 'spear_butt': -0.9})

def hound():
    P = {}
    P['thigh_f'] = Part().ball_joint(0.042).fork(-0.07, -0.44, 0.028, 0.012, 0.078, 0.054)
    P['shin_f'] = Part().needle(0.62, 0.019, 0.036, 0.028)
    P['thigh_h'] = Part().ball_joint(0.046).fork(-0.075, -0.5, 0.03, 0.013, 0.088, 0.058)
    P['shin_h'] = Part().needle(0.68, 0.02, 0.038, 0.03)
    # the jaw: two cheeks drawn together to a point, toothed along their upper edge (the limb's +z, when it lies forward)
    jaw = Part().hinge(0.028, 0.13)
    for sx in (-1, 1):
        jaw.paint('iron').bar(-0.015, -0.335, (0.013, 0.046), (0.01, 0.02), 0.4, 0.002, at=(sx * 0.052, 0, 0), rot=(0, 0, -sx * 0.155))
        for i in range(6):
            t = (i + 0.6) / 6.4; y = -0.03 - 0.29 * t
            jaw.paint('steel').spike([(0, 0.0085 - 0.003 * t), (0.05 - 0.018 * t, 0)], 5, 0, 0, 0.7, at=(sx * 0.052 * (1 - t * 0.97), y, 0.016 - 0.012 * t), rot=(HPI - 0.25, 0, 0))
    jaw.paint('brass').turned([(0.013, -0.32), (0.017, -0.33), (0.012, -0.345)], 10, 0.001)
    jaw.paint('steel').spike([(-0.34, 0.011), (-0.4, 0)], 6)
    jaw.paint('iron').cyl(0.008, 0.008, -0.05, 0.05, 8, 0.001, at=(0, -0.13, -0.004), rot=(0, 0, -HPI))
    P['jaw'] = jaw
    return dict(
        body='hound', eye=[(-0.15, 0.15, 0.625, 0.705, 0.42, 0.68)], eye_level=0.55,
        cuts=[('head', [plane(Z, 0.37)]), ('rump', [plane(Z, -0.28, -1)]), ('back', [plane(Y, 0.6)])],
        sockets={'fore_l': ((0.5, 0.37, 0.29), (-1, 0, 0), 0.035), 'fore_r': ((-0.5, 0.37, 0.29), (1, 0, 0), 0.035),
                 'hind_l': ((0.5, 0.405, -0.41), (-1, 0, 0), 0.035), 'hind_r': ((-0.5, 0.405, -0.41), (1, 0, 0), 0.035),
                 'jaw': ((0, 0.455, 0.43),)},
        parts=P, lens={'thigh_f': 0.44, 'shin_f': 0.62, 'thigh_h': 0.5, 'shin_h': 0.68, 'jaw': 0.4})

def bulwark():
    P = {}
    # legs: a piston. The sleeve hangs from the hip; the rod runs out of it to a round foot
    th = Part().ball_joint(0.07)
    th.paint('iron').turned([(0.05, -0.1), (0.072, -0.13), (0.072, -0.4), (0.06, -0.43)], 20, 0.004)
    for y in (-0.16, -0.27, -0.38): th.paint('brass').turned([(0.074, y - 0.016), (0.08, y - 0.008), (0.08, y + 0.008), (0.074, y + 0.016)], 20, 0.002)
    for i in range(8): th.paint('brass').cyl(0.008, 0.008, 0, 0.012, 6, 0.001, at=(0.079 * math.sin(TAU * i / 8), -0.215, 0.079 * math.cos(TAU * i / 8)), rot=(HPI if i % 4 in (0, 2) else 0, 0, 0 if i % 4 in (0, 2) else -HPI))
    P['thigh'] = th
    sh = Part().hinge(0.058, 0.13)
    sh.paint('steel').cyl(0.036, 0.034, -0.03, -0.36, 16, 0.002)
    sh.paint('brass').turned([(0.04, -0.33), (0.052, -0.345), (0.052, -0.375), (0.044, -0.39)], 16, 0.002)
    sh.paint('iron').ball(0.046, at=(0, -0.42, 0))
    P['shin'] = sh
    ft = Part().paint('iron').turned([(0.06, 0.02), (0.085, 0.0), (0.135, -0.04), (0.145, -0.07), (0.13, -0.075)], 24, 0.004)
    ft.paint('brass').turned([(0.137, -0.03), (0.15, -0.042), (0.15, -0.058), (0.143, -0.066)], 24, 0.002)
    for i in range(6): ft.paint('steel').spike([(0, 0.016), (0.07, 0)], 5, 0, 0, 0.6, at=(0.118 * math.sin(TAU * i / 6), -0.05, 0.118 * math.cos(TAU * i / 6)), rot=(HPI + 0.9, TAU * i / 6, 0))
    P['foot'] = ft
    # arms: heavy forks
    P['upper'] = Part().ball_joint(0.066).fork(-0.1, -0.38, 0.042, 0.02, 0.12, 0.095, 3, 0.014)
    # the right ends in a mace: a haft, and a head of eight flanges about a brass core
    mace = Part().hinge(0.052, 0.042).paint('iron').spike([(0, 0.03), (-0.06, 0.036), (-0.3, 0.027)], 8, PI / 8, 0.003)
    mace.paint('brass').turned([(0.032, -0.28), (0.046, -0.3), (0.046, -0.34), (0.032, -0.36)], 14, 0.002)
    mace.paint('iron').spike([(-0.34, 0.022), (-0.72, 0.019)], 8, PI / 8, 0.002)
    mace.paint('brass').turned([(0.022, -0.68), (0.05, -0.72), (0.058, -0.8), (0.05, -0.88), (0.02, -0.92)], 16, 0.003)
    for i in range(8):
        a = TAU * i / 8
        mace.paint('steel').blade([(-0.69, 0.02, 0.012), (-0.74, 0.13, 0.014), (-0.8, 0.165, 0.016), (-0.86, 0.13, 0.014), (-0.91, 0.02, 0.012)], at=(0.058 * math.cos(a), 0, -0.058 * math.sin(a)), rot=(0, a, 0))
    mace.paint('steel').spike([(-0.91, 0.02), (-1.02, 0)], 6)
    P['fore_r'] = mace
    # the left carries the shield on a bracket
    sarm = Part().hinge(0.052, 0.042).paint('iron').spike([(0, 0.03), (-0.06, 0.036), (-0.3, 0.028)], 8, PI / 8, 0.003)
    sarm.paint('brass').turned([(0.034, -0.27), (0.05, -0.29), (0.05, -0.33), (0.03, -0.35)], 14, 0.002)
    sarm.paint('iron').box(0.2, 0.05, 0.03, 0.2, 0.004, at=(0, -0.31, 0.0))
    for sx in (-1, 1): sarm.paint('brass').cyl(0.012, 0.012, -0.03, 0.03, 8, 0.002, at=(sx * 0.08, -0.31, 0), rot=(HPI, 0, 0))
    P['fore_l'] = sarm
    return dict(
        body='bulwark', eye=[(-0.25, 0.25, 1.025, 1.115, 0.18, 0.36)], eye_level=0.55,
        cuts=[('helm', [plane(Y, 0.87), plane(X, 0.285, -1), plane(X, -0.285, 1)]), ('shoulder_l', [plane(X, 0.285), plane(Y, 0.64)]), ('shoulder_r', [plane(X, -0.285, -1), plane(Y, 0.64)]), ('skirt', [plane(Y, 0.3, -1)])],
        sockets={'arm_l': ((0.49, 0.655, 0.02),), 'arm_r': ((-0.49, 0.655, 0.02),), 'leg_l': ((0.245, 0.03, 0.27),), 'leg_r': ((-0.255, 0.03, 0.27),)},
        # the shield: Tripo's own, four fifths its size, held by the middle of its back; laid so that it stands upright and faces ahead when the forearm that carries it lies level and forward
        extra=[dict(name='shield', body='shield', scale=0.8, grip=(0, 0.8, -0.085), rot=(HPI, 0, 0))],
        parts=P, lens={'thigh': 0.43, 'shin': 0.42, 'foot': 0.075, 'upper': 0.38, 'fore': 0.31, 'mace': 0.8, 'mace_tip': 1.02})

def arbalest():
    P = {}
    P['thigh'] = Part().ball_joint(0.046).fork(-0.075, -0.5, 0.03, 0.013, 0.085, 0.06)
    P['shin'] = Part().needle(0.98, 0.022, 0.04, 0.03)
    # the engine it carries, as one fixed piece: a rail down its deck for the bolt, a yoke across its bows for the bow,
    # stays from the hull's own collars up to the yoke, and the nut that holds the cord
    rk = Part().paint('iron').bar(0.27, 0.95, (0.052, 0.024), (0.04, 0.02), 0.3, 0.003, at=(0, 0.5, 0), rot=(HPI, 0, 0))
    for sx in (-1, 1): rk.paint('brass').bar(0.3, 0.93, (0.008, 0.016), (0.008, 0.014), 0.2, 0.002, at=(sx * 0.02, 0.515, 0), rot=(HPI, 0, 0))
    for z, y0 in ((0.45, 0.44), (0.66, 0.37), (0.84, 0.31)):
        rk.paint('iron').cyl(0.013, 0.011, y0, 0.492, 10, 0.001, at=(0, 0, z))
        rk.paint('brass').turned([(0.02, 0.47), (0.024, 0.478), (0.02, 0.49)], 12, 0.001, at=(0, 0, z))
    rk.paint('brass').box(0.34, 0.055, 0.07, 0.3, 0.005, at=(0, 0.49, 0.93))
    for sx in (-1, 1):
        rk.paint('iron').rod((sx * 0.14, 0.275, 0.855), (sx * 0.15, 0.47, 0.925), 0.012, 0.01)
        rk.paint('brass').ball(0.02, at=(sx * 0.14, 0.275, 0.855))
        rk.paint('brass').knurl(0.034, 0.06, 20, 0.003, at=(sx * 0.17, 0.49, 0.93))
    rk.paint('brass').box(0.06, 0.05, 0.07, 0.3, 0.004, at=(0, 0.525, 0.31))
    for sx in (-1, 1): rk.paint('steel').blade([(0, 0.022, 0.008), (0.05, 0.016, 0.007), (0.075, 0, 0)], at=(sx * 0.018, 0.54, 0.335), rot=(0.5, 0, 0))
    P['rack'] = rk
    # a limb of the bow: a leaf of steel from its hinge, tipped with a brass nock
    bow = Part().hinge(0.03, 0.05)
    bow.paint('steel').blade([(-0.01, 0.072, 0.02), (-0.2, 0.064, 0.017), (-0.48, 0.044, 0.012), (-0.66, 0.024, 0.008)])
    bow.paint('steel').blade([(-0.02, 0.05, 0.014), (-0.3, 0.04, 0.01)], at=(0, 0, 0.016))
    for y in (-0.06, -0.16, -0.27): bow.paint('brass').box(0.082, 0.014, 0.05, 0.3, 0.002, at=(0, y, 0.006))
    bow.paint('brass').turned([(0.012, -0.64), (0.017, -0.655), (0.017, -0.675), (0.008, -0.7)], 10, 0.001)
    P['bow'] = bow
    # the cord: one metre of it, drawn out to whatever length it is asked to span
    P['cord'] = Part().paint('steel').cyl(0.0045, 0.0045, 0, -1, 6, 0)
    # the bolt, lying along +z from its nock
    bt = Part().paint('iron').spike([(0, 0.011), (0.3, 0.0135), (0.64, 0.011)], 8, PI / 8, 0, rot=(HPI, 0, 0))
    bt.paint('brass').turned([(0.013, 0.6), (0.018, 0.62), (0.018, 0.65), (0.012, 0.67)], 10, 0.001, rot=(HPI, 0, 0))
    bt.paint('steel').blade([(0.66, 0.02, 0.016), (0.72, 0.06, 0.014), (0.9, 0, 0)], rot=(HPI, 0, 0))
    bt.paint('steel').blade([(0.66, 0.02, 0.016), (0.72, 0.06, 0.014), (0.9, 0, 0)], rot=(HPI, 0, HPI))
    for i in range(3): bt.paint('brass').blade([(0.02, 0.0, 0.0), (0.06, 0.05, 0.004), (0.2, 0.045, 0.004), (0.24, 0, 0)], at=(0.025 * math.cos(TAU * i / 3 + HPI), 0.025 * math.sin(TAU * i / 3 + HPI), 0), rot=(HPI, 0, TAU * i / 3 + HPI))
    P['bolt'] = bt
    return dict(
        body='arbalest', fix=dict(yaw=-0.098, dx=-0.05), eye=[(-0.13, 0.17, 0.54, 0.69, 0.16, 0.36)], eye_level=0.5,
        cuts=[('prow', [plane(Z, 0.45)]), ('helm', [plane(Y, 0.505), plane(Z, 0.34, -1), plane(Z, -0.32, 1)]), ('drum', [plane(Z, -0.52, -1)])],
        sockets={'fore_l': ((0.6, 0.18, 0.48), (-1, 0, 0), 0.035), 'fore_r': ((-0.6, 0.18, 0.48), (1, 0, 0), 0.035),
                 'hind_l': ((0.6, 0.27, -0.365), (-1, 0, 0), 0.035), 'hind_r': ((-0.6, 0.27, -0.365), (1, 0, 0), 0.035),
                 'bow_l': ((0.17, 0.49, 0.93),), 'bow_r': ((-0.17, 0.49, 0.93),), 'nock': ((0, 0.53, 0.34),), 'bolt': ((0, 0.53, 0.33),)},
        parts=P, lens={'thigh': 0.5, 'shin': 0.98, 'bow': 0.68, 'bolt': 0.9})

def skitter():
    P = {}
    P['thigh'] = Part().ball_joint(0.03).fork(-0.046, -0.34, 0.02, 0.009, 0.052, 0.036, 2, 0.007)
    P['shin'] = Part().needle(0.52, 0.0155, 0.028, 0.022)
    P['arm'] = Part().ball_joint(0.028).paint('iron').spike([(-0.04, 0.016), (-0.08, 0.019), (-0.22, 0.014)], 8, PI / 8, 0.002)
    # a pincer: two hooked blades from one knuckle
    claw = Part().hinge(0.024, 0.03)
    for sx in (-1, 1):
        claw.paint('steel').blade([(-0.01, 0.03, 0.012), (-0.12, 0.034, 0.01), (-0.24, 0.02, 0.007), (-0.31, 0, 0)], at=(sx * 0.03, 0, 0), rot=(0, HPI, sx * 0.22))
        claw.paint('steel').blade([(0, 0.018, 0.006), (0.07, 0, 0)], at=(sx * 0.018, -0.29, 0), rot=(0, HPI, sx * (HPI + 0.5)))
    claw.paint('brass').turned([(0.02, -0.005), (0.026, -0.02), (0.02, -0.04)], 10, 0.001)
    P['claw'] = claw
    S = 0.7; hips = {}
    for i, a in enumerate((0.62, HPI, 2.5)):
        # (its legs hang from under the lip of its brim, so that each can go up and out before it comes down)
        for sx, sd in ((1, 'l'), (-1, 'r')): hips[f'leg{i}{sd}'] = ((sx * 0.425 * math.sin(a), 0.03, 0.425 * math.cos(a)),)
    hips['arm_l'] = ((0.14, 0.0, 0.33),); hips['arm_r'] = ((-0.14, 0.0, 0.33),)
    # its eye is a slot under the front of its brim, and the body's own picture has nothing in it to light: a strip of
    # lit glass is set in the mouth of the slot (whose back is found by looking into it, either side of the rib that comes down its middle)
    hips['eye_a'] = ((0.07, 0.062, 1.0), (0, 0, -1), 0.0); hips['eye_b'] = ((-0.07, 0.062, 1.0), (0, 0, -1), 0.0)
    def late(socks):
        a, b = socks['eye_a'], socks['eye_b']; R = (math.hypot(a[0], a[2]) + math.hypot(b[0], b[2])) / 2 + 0.07; y = (a[1] + b[1]) / 2; n = 7
        strip = Part().paint('lamp')
        for i in range(n):
            ang = ((i + 0.5) / n * 2 - 1) * 0.31
            strip.box(2 * R * 0.31 / n * 1.05, 0.028, 0.008, 0.0, 0.0, at=(R * math.sin(ang), y, R * math.cos(ang)), rot=(0, ang, 0))
        return {'lamp': strip}
    return dict(
        body='skitter', scale=S, eye=[(-0.15, 0.15, 0.012, 0.1, 0.34, 0.47)], eye_level=0.5, late=late,
        cuts=[('crown', [plane(Y, 0.215)]), ('rim_l', [plane(X, 0.0)])],
        sockets=hips, parts=P, lens={'thigh': 0.34, 'shin': 0.52, 'arm': 0.22, 'claw': 0.31})

KINDS = {'lancer': lancer, 'hound': hound, 'bulwark': bulwark, 'arbalest': arbalest, 'skitter': skitter}


# ------------------------------------------------------------------ the making
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.use_denoising = False
D = KINDS[KIND]()

# the body: its eye lit, its sockets found, itself cut up
# (a body may be asked for smaller than it was made, or turned and shifted to lie true along its own length)
fix = D.get('fix', {}); S0 = D.get('scale', 1.0)
body, pic = body_in(D['body'], Matrix.Translation((fix.get('dx', 0.0), 0, 0)) @ Matrix.Rotation(fix.get('yaw', 0.0), 4, 'Z') @ Matrix.Scale(S0, 4))
lit = eye_bake(body, pic, D['eye'], D['eye_level'], os.path.join(OUT, f"{KIND}_eye_{D['body']}.png"))
print(f'EYE {KIND}: {lit * 100:.2f}% of its picture is lit')
whole = bmesh.new(); whole.from_mesh(body.data)
for f in whole.faces: f.smooth = True
whole.faces.layers.int.new('cap')
bvh = BVHTree.FromBMesh(whole)
socks = {}
for name, spec in D['sockets'].items():
    if len(spec) == 1: socks[name] = [round(v, 4) for v in spec[0]]; continue
    # looked for: lines are cast at the body about the one given, and the one that goes deepest before it meets
    # anything has found the bottom of the collar's hollow (those that miss the collar altogether go much deeper, and
    # are left out); the joint sits a little back out of that
    frm, to, back = spec
    d = G(to).normalized(); side = d.orthogonal().normalized(); up = d.cross(side); hits = []
    for i in range(-4, 5):
        for j in range(-4, 5):
            h = bvh.ray_cast(G(frm) + side * i * 0.012 + up * j * 0.012, d)
            if h[0] is not None: hits.append((h[3], h[0]))
    if not hits: print('SOCKET', name, 'missed'); socks[name] = list(frm); continue
    near = min(h[0] for h in hits); deep = max((h for h in hits if h[0] < near + 0.13), key=lambda h: h[0])
    ring = [h[1] for h in hits if abs(h[0] - deep[0]) < 0.012]; mid = sum(ring, Vector()) / len(ring)
    socks[name] = [round(v, 4) for v in unG(mid - d * back)]
    print('SOCKET', name, socks[name], 'met after', round(deep[0], 3), 'nearest', round(near, 3))
if 'late' in D: D['parts'].update(D['late'](socks))
body_mat = bpy.data.materials.new('src_' + D['body']); limb_mat = bpy.data.materials.new('limb')
bpy.data.objects.remove(body, do_unlink=True)
rest = whole; chunks = []
for name, planes in D['cuts']:
    piece, rest = carve(rest, planes)
    if len(piece.faces): chunks.append(chunk_out(name, piece, body_mat))
chunks.append(chunk_out('core', rest, body_mat))
for o in chunks: print('PIECE', o.name, len(o.data.polygons), 'faces')
# anything else of Tripo's it carries (a shield): a piece on its own pivot, in its own pictures
for E in D.get('extra', []):
    g = E['grip']; M = Q @ Euler(E['rot'], 'YXZ').to_matrix().to_4x4() @ Matrix.Translation((-g[0], -g[1], -g[2])) @ Matrix.Scale(E['scale'], 4) @ Q.inverted()
    ob, _ = body_in(E['body'], M)
    ob.name = ob.data.name = E['name']
    mat = bpy.data.materials.new('src_' + E['body']); ob.data.materials.clear(); ob.data.materials.append(mat)
    for a in list(ob.data.color_attributes): ob.data.color_attributes.remove(a)
    ca = ob.data.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER'); ca.data.foreach_set('color', [1.0] * (len(ca.data) * 4))
    ob.data.color_attributes.active_color = ca; ob.data.color_attributes.render_color_index = 0
    chunks.append(ob); print('PIECE', ob.name, len(ob.data.polygons), 'faces')

# the moving parts: built, unwrapped together, and their metal baked
ways = metals()
parts = []
for i, (name, part) in enumerate(D['parts'].items()):
    bm = part.bm
    for e in bm.edges:
        if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > 0.7: e.smooth = False
    bm.transform(Q)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    for m, _ in ways: me.materials.append(m)
    ob = bpy.data.objects.new(name, me); sc.collection.objects.link(ob); ob.location = (i * 4.0 + 10, 0, 0)
    parts.append(ob)
    print('PART', name, len(me.polygons), 'faces')
bpy.ops.object.select_all(action='DESELECT')
for o in parts: o.select_set(True)
bpy.context.view_layer.objects.active = parts[0]
bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.uv.smart_project(angle_limit=math.radians(62), island_margin=0.004, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
bpy.ops.uv.select_all(action='SELECT')
bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method='FRACTION', margin=0.0035)
bpy.ops.object.mode_set(mode='OBJECT')
sc.render.bake.margin = 6
LIT = 'lamp' in D['parts']
for w, colour, samples in (('col', True, 6 if FAST else 24), ('orm', False, 8 if FAST else 48), ('nrm', False, 4 if FAST else 12)) + ((('glo', True, 1),) if LIT else ()):
    img = image(w, colour)
    for _, way in ways: way(w, img)
    sc.cycles.samples = samples
    bpy.ops.object.bake(type='NORMAL' if w == 'nrm' else 'EMIT', margin=6, use_clear=True)
    img.filepath_raw = os.path.join(OUT, f'{KIND}_{w}.png'); img.file_format = 'PNG'; img.save()
    px = np.array(img.pixels[:]).reshape(-1, 4)
    print('BAKED', w, f'{float((px[:, :3].sum(1) > 0.02).mean()) * 100:.0f}% of the picture used' if w == 'col' else '')
for o in parts:
    o.location = (0, 0, 0)
    o.data.materials.clear(); o.data.materials.append(limb_mat)
    for p in o.data.polygons: p.material_index = 0

# where the limbs hang
for name, at in socks.items():
    e = bpy.data.objects.new('@' + name, None); e.location = G(at); sc.collection.objects.link(e)
json.dump({'kind': KIND, 'lit': LIT, 'sockets': socks, 'lens': D['lens'], 'pieces': [o.name for o in chunks], 'parts': [o.name for o in parts]}, open(os.path.join(OUT, f'{KIND}.json'), 'w'), indent=1)
bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, f'{KIND}.glb'), export_format='GLB', use_selection=False, export_apply=True, export_yup=True,
                          export_materials='EXPORT', export_image_format='NONE', export_normals=True, export_tangents=False,
                          export_vertex_color='ACTIVE', export_all_vertex_colors=False, export_active_vertex_color_when_no_material=True, export_extras=False)
print('DONE', KIND)

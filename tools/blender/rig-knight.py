# Rig a hero. A generated A-pose mesh goes in; a skinned, game-ready character comes out:
#   - turned to face forward, scaled to height, reduced to the triangle budget
#   - a skeleton fitted to its limbs by measuring the mesh
#   - skin weights (Blender's bone heat; a distance-based solve stands in when the mesh defeats it)
#   - arms lowered and baked into a relaxed rest pose
#   - every joint left axis-aligned at rest, so the game can drive them with plain rotations
# and, where asked for:
#   --hands part.glb   the mesh's own hands are cut off at the cuff and a hand made on its own is fitted to each wrist
#                      (mirrored for the other side), its fingers found by measuring it and given three joints each
#   --cloth            the strips of cloth that hang free of the legs from the belt are found and given joints of their
#                      own, in two columns, for the game to swing (src/hero/cloth.ts)
#   --plates           whatever stands over the shoulders (tall pauldrons) is kept rigid to the trunk
#
#   Blender -b --factory-startup --python tools/blender/rig-knight.py -- in.glb out.glb out.json [--review dir] [--height 1.92] [--tris 16000]
#           [--hands hand.glb] [--hand-tris 4500] [--cloth] [--plates]
import bpy, bmesh, json, math, os, sys
import numpy as np
from mathutils import Matrix, Quaternion, Vector

argv = sys.argv[sys.argv.index('--') + 1:]
SRC, DST, META = argv[0], argv[1], argv[2]
opt = lambda name, d: (argv[argv.index(name) + 1] if name in argv else d)
REVIEW = opt('--review', None); HEIGHT = float(opt('--height', 1.92)); TRIS = int(opt('--tris', 16000))
HANDS = opt('--hands', None); HAND_TRIS = int(opt('--hand-tris', 4500)); CLOTH = '--cloth' in argv; PLATES = '--plates' in argv
REST_ARM = math.radians(13)     # how far the arms hang out from the body at rest
HAND_LEN = 0.1                  # a fitted hand, wrist to the tip of the middle finger, as a share of the height
FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky']

def take(path, name):
    """Import a GLB as one mesh object, its transform applied."""
    had = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.context.scene.objects if o not in had]; meshes = [o for o in new if o.type == 'MESH']
    bpy.ops.object.select_all(action='DESELECT')
    for o in meshes: o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1: bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM'); bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for o in new:
        if o != ob: bpy.data.objects.remove(o, do_unlink=True)
    ob.name = name; return ob
def pts(mesh): return np.array([v.co[:] for v in mesh.vertices], dtype=np.float64)
def tri_faces(mesh): return np.array([[mesh.loops[i].vertex_index for i in p.loop_indices][:3] for p in mesh.polygons])
def welded(P):
    """Vertices that share a place share a number (a generated mesh is split along its texture's seams)."""
    _, w = np.unique(np.round(P, 5), axis=0, return_inverse=True); return w.ravel()
def sstep(a, b, x): t = np.clip((np.asarray(x, dtype=np.float64) - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def reduce_to(ob, tris, spare=None):
    """Collapse a mesh to about `tris` triangles; vertices in `spare` (0..1 each) are let off most of it."""
    n = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    if n <= tris * 1.1: return
    bpy.ops.object.select_all(action='DESELECT'); ob.select_set(True); bpy.context.view_layer.objects.active = ob
    mod = ob.modifiers.new('reduce', 'DECIMATE'); mod.ratio = tris / n
    if spare is not None and spare.any():
        # (the modifier collapses what is IN its group first: so the group holds everything but what is spared)
        g = ob.vertex_groups.new(name='reduce')
        for i in range(len(ob.data.vertices)): g.add([i], float(1 - spare[i]), 'REPLACE')
        mod.vertex_group = 'reduce'; mod.vertex_group_factor = 4
    bpy.ops.object.modifier_apply(modifier=mod.name)
    if 'reduce' in ob.vertex_groups: ob.vertex_groups.remove(ob.vertex_groups['reduce'])

def tracks_along(P, F, W, tv, steps, step, near, minor):
    """
    Cut a mesh with planes of constant `tv`, from its highest value down, and follow each closed cut from plane to plane:
    a finger is a cut that appears on its own (its tip) and runs until it joins another (the web). Returns the tracks:
    {t, c (centres), r (mean radius), of (tracks it was made of), into}. A cut that has run less than `minor` when it
    meets a longer one is a rivet or a hinge on that finger's plate, and is taken up by it without ending it.
    """
    T = tv[F]; Wf = W[F]; tmax = tv[np.unique(F)].max(); tracks = []; alive = []
    for k in range(steps):
        t = tmax - step * 0.35 - k * step
        above = T > t; cross = above.any(1) & ~above.all(1)
        par = {}; at = {}
        def find(a):
            while par[a] != a: par[a] = par[par[a]]; a = par[a]
            return a
        for f, tt, ww in zip(F[cross], T[cross], Wf[cross]):
            keys = []
            for i, j in ((0, 1), (1, 2), (2, 0)):
                if (tt[i] > t) != (tt[j] > t):
                    key = (min(ww[i], ww[j]), max(ww[i], ww[j])); keys.append(key)
                    if key not in par: par[key] = key; at[key] = P[f[i]] + (P[f[j]] - P[f[i]]) * ((t - tt[i]) / (tt[j] - tt[i]))
            if len(keys) == 2: par[find(keys[0])] = find(keys[1])
        groups = {}
        for key in par: groups.setdefault(find(key), []).append(at[key])
        loops = []
        for g in groups.values():
            Q = np.array(g)
            if len(Q) < 5: continue
            c = Q.mean(0); loops.append((c, float(np.linalg.norm(Q - c, axis=1).mean()), Q))
        claim = {}
        for ti in alive:
            last = tracks[ti]['c'][-1]; best = None; bd = near
            for li, (c, r, Q) in enumerate(loops):
                d = 0 if np.linalg.norm(c - last) < r else np.linalg.norm(Q - last, axis=1).min()
                if d < bd: bd = d; best = li
            if best is not None: claim.setdefault(best, []).append(ti)
        nxt = []
        for li, (c, r, Q) in enumerate(loops):
            who = claim.get(li, []); run = lambda ti: tracks[ti]['t'][0] - tracks[ti]['t'][-1]
            major = [ti for ti in who if run(ti) >= minor or tracks[ti]['of']]      # (what fingers have joined into is never minor)
            if len(who) > 1 and len(major) <= 1:
                keep = major[0] if major else max(who, key=run)
                for ti in who:
                    if ti != keep: tracks[ti]['into'] = keep
                who = [keep]
            if len(who) == 1: tr = tracks[who[0]]; tr['t'].append(t); tr['c'].append(c); tr['r'].append(r); nxt.append(who[0])
            else:
                for ti in who: tracks[ti]['into'] = len(tracks)
                tracks.append({'t': [t], 'c': [c], 'r': [r], 'of': list(who), 'into': None}); nxt.append(len(tracks) - 1)
        alive = nxt
    return tracks

def read_hand(path):
    """
    A hand made on its own (open, fingers apart, cuff at the wrist), measured in its own frame: x through the palm,
    y across it, z along the fingers. Returns the object and what was found: every finger's joints, the wrist, which
    side the thumb and the palm are on, and so which hand it is.
    """
    ob = take(path, 'hand'); me = ob.data; P = pts(me)
    ext = P.max(0) - P.min(0); order = np.argsort(ext)                     # thin, wide, long
    long_, wide = np.eye(3)[order[2]], np.eye(3)[order[1]]
    ends = P @ long_; lo, hi = ends.min(), ends.max(); h = hi - lo
    # the fingers' end is the one that comes to a point
    if np.ptp((P @ wide)[ends > hi - 0.04 * h]) > np.ptp((P @ wide)[ends < lo + 0.04 * h]): long_ = -long_
    R = np.array([np.cross(wide, long_), wide, long_])                      # rows: the new x, y, z (a turn, never a mirror)
    me.transform(Matrix(R).to_4x4()); me.update(); P = pts(me)
    z0, z1 = P[:, 2].min(), P[:, 2].max(); h = z1 - z0
    F = tri_faces(me); W = welded(P)
    tr = tracks_along(P, F, W, P[:, 2], 150, h / 150, 0.06 * h, 0.05 * h)
    digits = [t for t in tr if not t['of'] and t['t'][0] - t['t'][-1] > 0.05 * h and np.median(t['r']) < 0.06 * h]
    if len(digits) != 5: raise SystemExit('the hand has %d fingers by my count, not 5' % len(digits))
    thumb = min(digits, key=lambda t: t['t'][0]); fingers = [t for t in digits if t is not thumb]
    side = 1.0 if thumb['c'][0][1] > np.mean([t['c'][0][1] for t in fingers]) else -1.0     # the thumb's side of y
    fingers.sort(key=lambda t: -side * t['c'][0][1])                        # index, middle, ring, little
    # the wrist: just above where the glove is narrowest, between the cuff and the palm
    zs = np.arange(z0 + 0.14 * h, thumb['t'][-1] - 0.1 * h, h / 150)
    wid = np.array([np.ptp(P[np.abs(P[:, 2] - z) < h / 100][:, 1]) for z in zs]); i0 = int(np.argmin(wid))
    iw = next((i for i in range(i0, len(zs)) if wid[i] > wid[i0] * 1.1), len(zs) - 1); zw = float(zs[iw])
    slab = P[np.abs(P[:, 2] - zw) < h / 60]; wrist = np.array([(slab[:, 0].min() + slab[:, 0].max()) / 2, (slab[:, 1].min() + slab[:, 1].max()) / 2, zw])
    cuff = P[P[:, 2] < z0 + 0.09 * h]; cuff_c = np.array([(cuff[:, 0].min() + cuff[:, 0].max()) / 2, (cuff[:, 1].min() + cuff[:, 1].max()) / 2, z0])
    def axis(t, skip):
        C = np.array(t['c'][skip:]); c = C.mean(0); d = np.linalg.svd(C - c, full_matrices=False)[2][0]
        if d @ (C[0] - C[-1]) < 0: d = -d
        r = float(np.median(t['r'])); near = np.linalg.norm(np.cross(P - c, d), axis=1) < 1.7 * r
        near &= (P - c) @ d > (C[-1] - c) @ d
        return c, d, r, c + d * ((P[near] - c) @ d).max()
    J = {}; rad = {}
    for name, t in zip(FINGERS[1:], fingers):
        c, d, r, tip = axis(t, 2); web = c + d * ((np.array(t['c'][-1]) - c) @ d); L = np.linalg.norm(tip - web)
        # the knuckle is inside the palm, a little short of the web; the two joints beyond it sit where a finger's do
        J[name] = [tip - d * L * 1.22, tip - d * L * 0.64, tip - d * L * 0.3, tip]; rad[name] = r
    c, d, r, tip = axis(thumb, 2)
    hl = z1 - zw; base = c + d * ((zw + 0.1 * hl - c[2]) / d[2])              # where the thumb's line meets the heel of the hand
    J['thumb'] = [base + (np.array([wrist[0], wrist[1], base[2]]) - base) * 0.3, base + (tip - base) * 0.43, base + (tip - base) * 0.74, tip]; rad['thumb'] = r
    # the palm's side is the one the thumb is set toward
    palm_c = P[(P[:, 2] > zw) & (P[:, 2] < fingers[1]['t'][-1])][:, 0]; palm = 1.0 if np.mean([q[0] for q in thumb['c']]) > (palm_c.min() + palm_c.max()) / 2 else -1.0
    left = np.cross([0, 0, 1], [0, side, 0]) @ np.array([palm, 0, 0]) > 0
    cuff_half = np.array([np.ptp(cuff[:, 0]), np.ptp(cuff[:, 1])]) / 2
    print('hand: %d verts, %s hand, thumb toward %+d y, palm toward %+d x, wrist at %.3f of its length, fingers %s' % (len(P), 'left' if left else 'right', side, palm, (zw - z0) / h, ' '.join('%.3f' % np.linalg.norm(J[n][3] - J[n][0]) for n in FINGERS)))
    return ob, {'J': J, 'rad': rad, 'wrist': wrist, 'zw': zw, 'z0': z0, 'z1': z1, 'side': side, 'palm': palm, 'cuff_c': cuff_c, 'cuff_half': cuff_half}

def ease(M, mesh, P, times):
    """Weights eased along the surface (vertices that share a place are eased as one, and keep the same weights)."""
    w = welded(P); n = w.max() + 1; E = np.unique(np.sort(w[np.array([e.vertices[:] for e in mesh.edges])], axis=1), axis=0); E = E[E[:, 0] != E[:, 1]]
    A = np.zeros((n, M.shape[1])); c = np.zeros(n); np.add.at(A, w, M); np.add.at(c, w, 1); A /= c[:, None]
    for _ in range(times):
        acc = A.copy(); cnt = np.ones(n)
        np.add.at(acc, E[:, 0], A[E[:, 1]]); np.add.at(acc, E[:, 1], A[E[:, 0]]); np.add.at(cnt, E[:, 0], 1); np.add.at(cnt, E[:, 1], 1)
        A = acc / cnt[:, None]
    return A[w]

def hand_weights(P, mesh, info):
    """
    Skin a hand in its own frame: the cuff rides the forearm, the glove bends at the wrist, and every finger is its own
    chain. Returns {joint name (no side yet): weights}.
    """
    J, rad, zw, hl = info['J'], info['rad'], info['zw'], info['z1'] - info['zw']
    n = len(P); out = {}; best = np.full(n, 1e9); owner = np.full(n, -1); Q = np.zeros(n); D = np.zeros(n)
    for fi, name in enumerate(FINGERS):
        A = J[name]; dmin = np.full(n, 1e9); q = np.zeros(n)
        for i in range(3):
            a, b = A[i], A[i + 1]; ab = b - a; t = np.clip(((P - a) @ ab) / (ab @ ab), 0, 1); d = np.linalg.norm(P - (a + t[:, None] * ab), axis=1)
            m = d < dmin; dmin[m] = d[m]; q[m] = i + t[m]
        # (a finger owns what is nearest its line, in units of its own thickness)
        rel = dmin / rad[name]; m = rel < best; best[m] = rel[m]; owner[m] = fi; Q[m] = q[m]; D[m] = rel[m]
    share = np.zeros(n); W3 = np.zeros((n, 3))
    for fi, name in enumerate(FINGERS):
        m = owner == fi; q = Q[m]; rel = D[m]
        if name == 'thumb': s = sstep(0.12, 0.8, q) * (1 - sstep(1.5, 2.6, rel) * (q < 1.15))
        else: s = sstep(0.0, 0.4, q) * (1 - sstep(1.6, 2.4, rel))
        share[m] = s
        b1 = sstep(0.82, 1.18, q); b2 = sstep(1.82, 2.18, q)
        W3[m] = np.stack([1 - b1, b1 * (1 - b2), b2], axis=1) * s[:, None]
    fore = 1 - sstep(zw - 0.16 * hl, zw + 0.05 * hl, P[:, 2])
    cols = {'fore': fore, 'hand': (1 - fore) * (1 - share)}
    for fi, name in enumerate(FINGERS):
        for i in range(3): cols[name + str(i + 1)] = np.where(owner == fi, W3[:, i], 0) * (1 - fore)
    names = list(cols); M = ease(np.stack([cols[k] for k in names], axis=1), mesh, P, 2)   # so a joint creases over a few edges
    return {k: M[:, i] for i, k in enumerate(names)}

bpy.ops.wm.read_factory_settings(use_empty=True)
body = take(SRC, 'knight'); me = body.data
def verts(): return pts(me)
def transform(m):
    me.transform(m); me.update()
def group_of(name):
    """A vertex group's weights, one per vertex."""
    out = np.zeros(len(me.vertices)); gi = body.vertex_groups[name].index
    for v in me.vertices:
        for g in v.groups:
            if g.group == gi: out[v.index] = g.weight
    return out

# ---- stand it up: x across the shoulders, -y forward, z up, feet on the ground
V = verts(); ext = V.max(0) - V.min(0)
if ext[1] > ext[0]: transform(Matrix.Rotation(math.pi / 2, 4, 'Z'))
V = verts(); s = HEIGHT / (V[:, 2].max() - V[:, 2].min()); transform(Matrix.Scale(s, 4))
V = verts(); H = HEIGHT
transform(Matrix.Translation((-(V[:, 0].max() + V[:, 0].min()) / 2, 0, -V[:, 2].min())))
V = verts()
toes = V[V[:, 2] < 0.035 * H][:, 1].mean(); shins = V[(V[:, 2] > 0.12 * H) & (V[:, 2] < 0.22 * H)][:, 1].mean()
if toes > shins: transform(Matrix.Rotation(math.pi, 4, 'Z'))
V = verts(); trunk = V[(V[:, 2] > 0.5 * H) & (V[:, 2] < 0.75 * H) & (np.abs(V[:, 0]) < 0.08 * H)]
transform(Matrix.Translation((0, -trunk[:, 1].mean(), 0)))
V = verts()

def arm_line(V, sg):
    """The line an arm lies along: a point on it, its direction (shoulder to hand), and how far along it the fingertips are."""
    arm = V[(V[:, 0] * sg > 0.17 * H) & (V[:, 2] > 0.42 * H)]
    c = arm.mean(0); d = np.linalg.svd(arm - c, full_matrices=False)[2][0]
    if d[0] * sg < 0: d = -d
    return c, d, float(((arm - c) @ d).max())

# ---- the hands it came with are cut off inside the cuff, and a made hand is fitted to each wrist
ARMS = {}; FIT = {}
if HANDS:
    src, info = read_hand(HANDS)
    reduce_to(src, HAND_TRIS)
    hm0 = src.data; HP = pts(hm0); HWT = hand_weights(HP, hm0, info)
    if 'custom_normal' in hm0.attributes: hm0.attributes.remove(hm0.attributes['custom_normal'])
    hl = info['z1'] - info['zw']; hh = info['z1'] - info['z0']; k = HAND_LEN * H / hl
    kill = np.zeros(len(V), dtype=bool)
    for sd, sg in (('L', 1), ('R', -1)):
        c, d, reach = ARMS[sd] = arm_line(V, sg)
        tv = (V - c) @ d; region = (V[:, 0] * sg > 0.17 * H) & (V[:, 2] > 0.3 * H)
        # the hand's frame on this arm: fingers on down the arm, thumb forward, palm to the thigh
        fwd = np.array([0, -1.0, 0]); fwd -= d * (fwd @ d); fwd /= np.linalg.norm(fwd); n = np.cross(d, fwd) * sg
        M = np.column_stack([n, fwd, d]) @ np.diag([info['palm'], info['side'], 1.0])       # the hand's x, y, z -> this arm's
        wrist_t = reach - HAND_LEN * H; cuff_t = wrist_t - (info['zw'] - info['z0']) * k
        # the forearm where the cuff will sit: its middle, and how big round it is
        q = V[region & (np.abs(tv - cuff_t) < 0.012)] - (c + d * cuff_t); pf = np.percentile(q @ fwd, [4, 96]); pn = np.percentile(q @ n, [4, 96])
        at = c + d * cuff_t + fwd * pf.mean() + n * pn.mean()
        fx = float(np.clip(np.ptp(pn) / 2 * 1.08 / (info['cuff_half'][0] * k), 0.9, 2.0)); fy = float(np.clip(np.ptp(pf) / 2 * 1.08 / (info['cuff_half'][1] * k), 0.9, 2.0))
        # the cuff is drawn out to the forearm's girth, easing back to the glove's own shape at the wrist
        Q = HP.copy(); g = 1 - sstep(info['z0'] + 0.1 * hh, info['zw'], Q[:, 2]); cx, cy = info['cuff_c'][:2]
        Q[:, 0] = cx + (Q[:, 0] - cx) * (1 + (fx - 1) * g); Q[:, 1] = cy + (Q[:, 1] - cy) * (1 + (fy - 1) * g)
        place = lambda X, at=at, M=M: at + ((np.asarray(X) - info['cuff_c']) * k) @ M.T
        hm = hm0.copy(); hm.vertices.foreach_set('co', place(Q).ravel()); hm.update()
        if np.linalg.det(M) < 0: hm.flip_normals()
        ho = bpy.data.objects.new('hand' + sd, hm); bpy.context.scene.collection.objects.link(ho)
        for name, w in HWT.items():
            vg = ho.vertex_groups.new(name=name + sd)
            for vi in np.nonzero(w > 0.004)[0]: vg.add([int(vi)], float(w[vi]), 'REPLACE')
        FIT[sd] = {'ob': ho, 'J': {f: [place(x) for x in info['J'][f]] for f in FINGERS}, 'wrist': place(info['wrist'])}
        # the forearm ends inside the cuff, drawn in a little so that it cannot show through it
        cut_t = cuff_t + 0.055 * hh * k
        kill |= region & (tv > cut_t)
        zone = region & (tv > cut_t - 0.022) & ~kill; ax = c + d * tv[zone][:, None] + fwd * pf.mean() + n * pn.mean()
        V[zone] = ax + (V[zone] - ax) * (1 - 0.3 * sstep(cut_t - 0.022, cut_t, tv[zone]))[:, None]
        print('hand %s: scale %.3f, cuff widened x%.2f through the palm and x%.2f across it, forearm cut %.3f m short of the fingertips' % (sd, k, fx, fy, reach - cut_t))
    me.vertices.foreach_set('co', V.ravel()); me.update()
    bm = bmesh.new(); bm.from_mesh(me); bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.verts[i] for i in np.nonzero(kill)[0]], context='VERTS'); bm.to_mesh(me); bm.free(); me.update()
    bpy.data.objects.remove(src, do_unlink=True)
    V = verts()

# ---- cloth that hangs free of the legs: cut the mesh off at a height, and a strip is a piece of its own below the cut
PANELS = {}
if CLOTH:
    F = tri_faces(me); Wd = welded(V); Fw = Wd[F]; zf = V[:, 2][F] / H; xf = np.abs(V[:, 0][F]); NW = Wd.max() + 1
    Vw = np.zeros((NW, 3)); Vw[Wd] = V
    for cut in np.arange(0.64, 0.42, -0.01):
        fm = (zf.max(1) < cut) & (zf.min(1) > 0.2) & (xf.max(1) < 0.165 * H)
        par = np.arange(NW)
        def find(a):
            while par[a] != a: par[a] = par[par[a]]; a = par[a]
            return a
        for a, b, c_ in Fw[fm]: ra = find(a); par[find(b)] = ra; par[find(c_)] = ra
        used = np.unique(Fw[fm]); root = np.array([find(i) for i in used])
        for r in np.unique(root):
            ids = used[root == r]; Q = Vw[ids]
            if len(ids) < 120 or Q[:, 2].max() < (cut - 0.03) * H or np.ptp(Q[:, 2]) < 0.12 * H or abs(Q[:, 0].mean()) > 0.05 * H or np.ptp(Q[:, 1]) > 0.09 * H or abs(Q[:, 1].mean()) < 0.045 * H: continue
            where = 'F' if Q[:, 1].mean() < 0 else 'B'
            if where not in PANELS: PANELS[where] = {'top': float(Q[:, 2].max()), 'ids': ids}
        if len(PANELS) == 2: break
    spare = np.zeros(len(V))
    for where, pn_ in PANELS.items():
        m = np.isin(Wd, pn_['ids']); spare[m] = 0.75; vg = body.vertex_groups.new(name='strip' + where)
        for vi in np.nonzero(m)[0]: vg.add([int(vi)], 1.0, 'REPLACE')
        print('cloth: a strip hangs free at the %s from %.2f of the height down to %.2f (%d vertices)' % ('front' if where == 'F' else 'back', pn_['top'] / H, Vw[pn_['ids']][:, 2].min() / H, int(m.sum())))
    if not PANELS: print('cloth: no strip hangs free of the legs')
else: spare = None

# ---- triangle budget
reduce_to(body, TRIS, spare)
V = verts()
for where in PANELS: PANELS[where]['m'] = group_of('strip' + where) > 0.5; body.vertex_groups.remove(body.vertex_groups['strip' + where])
print('mesh', len(V), 'verts', sum(len(p.vertices) - 2 for p in me.polygons), 'tris')

# ---- measure the limbs
def centre(mask, fallback):
    return V[mask].mean(0) if mask.sum() > 8 else np.array(fallback, dtype=np.float64)
J = {}
z = V[:, 2] / H
for side, sg in (('L', 1), ('R', -1)):
    lat = V[:, 0] * sg
    ankle = centre((lat > 0.005) & (z > 0.07) & (z < 0.11), (sg * 0.055 * H, 0, 0.09 * H)); knee = centre((lat > 0.005) & (z > 0.27) & (z < 0.32) & (lat < 0.14 * H), (sg * 0.06 * H, 0, 0.3 * H))
    J['ankle' + side] = (ankle[0], ankle[1], 0.075 * H); J['knee' + side] = (knee[0], knee[1], 0.295 * H)
    J['hip' + side] = (knee[0] * 0.95, knee[1] * 0.4, 0.515 * H); J['toe' + side] = (ankle[0], ankle[1] - 0.085 * H, 0.012 * H)
    # the arm: everything well outside the trunk and above the hips, fitted with a line
    c, d, reach = ARMS[side] if side in ARMS else arm_line(V, sg)
    tip = c + d * reach
    sh = c + d * ((sg * 0.108 * H - c[0]) / d[0]); L = np.linalg.norm(tip - sh)
    J['shoulder' + side] = tuple(sh); J['elbow' + side] = tuple(sh + d * L * 0.43); J['wrist' + side] = tuple(sh + d * L * 0.79); J['tip' + side] = tuple(tip)
    J['armAngle' + side] = math.atan2(abs(d[0]), -d[2])
    if side in FIT:
        J['wrist' + side] = tuple(FIT[side]['wrist']); J['tip' + side] = tuple(FIT[side]['J']['middle'][3])
        for f in FINGERS:
            for i in range(4): J['%s%s%s' % (f, 'T' if i == 3 else i + 1, side)] = tuple(FIT[side]['J'][f][i])
shz = (J['shoulderL'][2] + J['shoulderR'][2]) / 2
J['hips'] = (0, 0, 0.53 * H); J['waist'] = (0, 0, 0.6 * H); J['neck'] = (0, 0, min(0.83 * H, shz + 0.05 * H)); J['crown'] = (0, 0, 0.985 * H)
print('shoulder height', round(shz / H, 3), 'arm angle', round(math.degrees(J['armAngleL']), 1), round(math.degrees(J['armAngleR']), 1))

# ---- skeleton (limb-aligned for weighting; straightened afterwards)
BONES = [('hips', None, 'hips', 'waist'), ('torso', 'hips', 'waist', 'neck'), ('head', 'torso', 'neck', 'crown')]
for sd in 'LR':
    BONES += [('arm' + sd, 'torso', 'shoulder' + sd, 'elbow' + sd), ('fore' + sd, 'arm' + sd, 'elbow' + sd, 'wrist' + sd), ('hand' + sd, 'fore' + sd, 'wrist' + sd, 'tip' + sd),
              ('leg' + sd, 'hips', 'hip' + sd, 'knee' + sd), ('shin' + sd, 'leg' + sd, 'knee' + sd, 'ankle' + sd), ('foot' + sd, 'shin' + sd, 'ankle' + sd, 'toe' + sd)]
ad = bpy.data.armatures.new('rig'); rig = bpy.data.objects.new('rig', ad); bpy.context.scene.collection.objects.link(rig)
def add_bones(bones):
    bpy.ops.object.select_all(action='DESELECT'); rig.select_set(True); bpy.context.view_layer.objects.active = rig; bpy.ops.object.mode_set(mode='EDIT')
    for name, parent, a, b in bones:
        eb = ad.edit_bones.new(name); eb.head = Vector(J[a]); eb.tail = Vector(J[b])
        if parent: eb.parent = ad.edit_bones[parent]
    bpy.ops.object.mode_set(mode='OBJECT')
add_bones(BONES)

# ---- skin
bpy.ops.object.select_all(action='DESELECT'); body.select_set(True); rig.select_set(True); bpy.context.view_layer.objects.active = rig
try: bpy.ops.object.parent_set(type='ARMATURE_AUTO')
except Exception as e: print('bone heat raised', e)
names = [b[0] for b in BONES]
def weight_table():
    W = np.zeros((len(me.vertices), len(names)))
    idx = {body.vertex_groups[n].index: i for i, n in enumerate(names) if n in body.vertex_groups}
    for v in me.vertices:
        for g in v.groups:
            if g.group in idx: W[v.index, idx[g.group]] = g.weight
    return W
W = weight_table(); bare = int((W.sum(1) < 1e-4).sum())
method = 'bone heat'
if bare > len(V) * 0.01 or any(n not in body.vertex_groups for n in names):
    # distance to each bone, with the limbs kept to their own side of the body
    method = 'distance'
    D = np.zeros((len(V), len(names)))
    for i, (name, parent, a, b) in enumerate(BONES):
        pa, pb = np.array(J[a]), np.array(J[b]); ab = pb - pa
        t = np.clip(((V - pa) @ ab) / (ab @ ab), 0, 1); D[:, i] = np.linalg.norm(V - (pa + t[:, None] * ab), axis=1)
        if name[-1] in 'LR' and name[:-1] in ('leg', 'shin', 'foot'):
            sg = 1 if name[-1] == 'L' else -1; D[:, i] += np.clip(-V[:, 0] * sg + 0.004 * H, 0, None) * 6
    W = 1.0 / (D ** 4 + 1e-9)
    order = np.argsort(-W, axis=1); keep = np.zeros_like(W, dtype=bool); np.put_along_axis(keep, order[:, :3], True, axis=1)
    W = np.where(keep, W, 0); W /= W.sum(1, keepdims=True)
    # relax along the mesh so plates bend rather than tear
    E = np.array([e.vertices[:] for e in me.edges])
    for _ in range(6):
        acc = W.copy(); cnt = np.ones(len(V))
        np.add.at(acc, E[:, 0], W[E[:, 1]]); np.add.at(acc, E[:, 1], W[E[:, 0]]); np.add.at(cnt, E[:, 0], 1); np.add.at(cnt, E[:, 1], 1)
        W = acc / cnt[:, None]
    if not any(m.type == 'ARMATURE' for m in body.modifiers):
        body.parent = rig; mod = body.modifiers.new('Armature', 'ARMATURE'); mod.object = rig
col = {n: i for i, n in enumerate(names)}; W /= np.maximum(W.sum(1, keepdims=True), 1e-9)
if PLATES:
    # shoulder plates are the trunk's: what stands over a shoulder joint, out from the neck, goes where the trunk goes and
    # the arm turns under it. (Shared with the arm, a tall plate is dragged out of shape whenever the arm is raised.)
    for sd, sg in (('L', 1), ('R', -1)):
        s = np.array(J['shoulder' + sd]); out = sstep(0.35 * abs(s[0]), 0.6 * abs(s[0]), V[:, 0] * sg); k = sstep(-0.05 * H, -0.012 * H, V[:, 2] - s[2]) * out
        W *= (1 - k)[:, None]; W[:, col['torso']] += k
    print('shoulder plates kept to the trunk')
MORE = []                               # joints added to the fifteen: fingers, cloth
def more(cols):
    """Add columns to the weight table for new joints."""
    global W, names
    for n in cols: col[n] = len(names); names.append(n)
    W = np.concatenate([W, np.zeros((len(W), len(cols)))], axis=1)
if FIT:
    # what is left of the forearm keeps to the forearm: the hand's own skin came with it
    for sd in 'LR': W[:, col['fore' + sd]] += W[:, col['hand' + sd]]; W[:, col['hand' + sd]] = 0
    for sd in 'LR':
        for f in FINGERS: MORE += [('%s%d%s' % (f, i + 1, sd), 'hand' + sd if i == 0 else '%s%d%s' % (f, i, sd), '%s%d%s' % (f, i + 1, sd), '%s%s%s' % (f, 'T' if i == 2 else i + 2, sd)) for i in range(3)]

# ---- the strips of cloth: two columns of three joints each, hung from the hips (the game swings them: src/hero/cloth.ts)
ROWS = 3; CLOTH_META = {'panels': [], 'caps': []}
for where, pn_ in sorted(PANELS.items(), reverse=True):
    m = pn_['m']; Q = V[m]; top = pn_['top']; bot = Q[:, 2].min(); Lp = top - bot
    xc = (Q[:, 0].min() + Q[:, 0].max()) / 2; hw = np.ptp(Q[:, 0]) / 2; base = 'tab' + where
    for cn, sx in (('L', 1), ('R', -1)):
        y = Q[:, 1].mean()
        for i in range(ROWS + 1):
            zc = top - Lp * i / ROWS; band = Q[(np.abs(Q[:, 2] - zc) < Lp / ROWS * 0.3) & ((Q[:, 0] - xc) * sx > 0)]
            if len(band) > 3: y = (band[:, 1].min() + band[:, 1].max()) / 2
            J['%s%s%s' % (base, 'T' if i == ROWS else i + 1, cn)] = (xc + sx * hw * 0.5, y, zc)
        MORE += [('%s%d%s' % (base, i + 1, cn), 'hips', '%s%d%s' % (base, i + 1, cn), '%s%s%s' % (base, 'T' if i == ROWS - 1 else i + 2, cn)) for i in range(ROWS)]
    more(['%s%d%s' % (base, i + 1, cn) for cn in 'LR' for i in range(ROWS)])
    # down the strip, each joint takes over from the one above; across it, the two columns share it. Its top edge stays
    # with the hips (and with nothing of the legs, which would drag it about)
    sdepth = (top - Q[:, 2]) / Lp * ROWS; left = sstep(xc - 0.45 * hw, xc + 0.45 * hw, Q[:, 0]); own = sstep(0.0, 0.3, sdepth)
    old = W[m].copy()
    for sd in 'LR':
        for n in ('leg', 'shin', 'foot'): old[:, col['hips']] += old[:, col[n + sd]]; old[:, col[n + sd]] = 0
    new = old * (1 - own)[:, None]
    for i in range(ROWS):
        w = (sstep(i - 0.2, i + 0.2, sdepth) if i else 1.0) * (1 - sstep(i + 0.8, i + 1.2, sdepth) if i < ROWS - 1 else 1.0) * own
        new[:, col['%s%dL' % (base, i + 1)]] = w * left; new[:, col['%s%dR' % (base, i + 1)]] = w * (1 - left)
    W[m] = new
    CLOTH_META['panels'].append({'name': base, 'cols': [['%s%d%s' % (base, i + 1, cn) for i in range(ROWS)] for cn in 'LR'], 'half': round(float(hw), 4)})
if PANELS:
    # what the cloth must not pass through: each leg, as thick as the mesh is there
    for sd in 'LR':
        for bone, a, b in (('leg', 'hip', 'knee'), ('shin', 'knee', 'ankle')):
            pa, pb = np.array(J[a + sd]), np.array(J[b + sd]); ab = pb - pa; mm = (W[:, col[bone + sd]] > 0.6) & ~np.any([p_['m'] for p_ in PANELS.values()], axis=0)
            t = np.clip(((V[mm] - pa) @ ab) / (ab @ ab), 0, 1); dist = np.linalg.norm(V[mm] - (pa + t[:, None] * ab), axis=1)
            CLOTH_META['caps'].append([bone + sd, ('shin' if bone == 'leg' else 'foot') + sd, round(float(np.percentile(dist, 70)), 4)])
    print('cloth:', ', '.join('%s %.3f' % (c_[0], c_[2]) for c_ in CLOTH_META['caps']))

# ---- the weights go onto the mesh, the made hands are joined to it, and the new joints into the skeleton
for g in list(body.vertex_groups): body.vertex_groups.remove(g)
for i, n in enumerate(names):
    g = body.vertex_groups.new(name=n)
    for vi in np.nonzero(W[:, i] > 0.01)[0]: g.add([int(vi)], float(W[vi, i]), 'REPLACE')
if FIT:
    bpy.ops.object.select_all(action='DESELECT'); body.select_set(True)
    for sd in 'LR': FIT[sd]['ob'].select_set(True)
    bpy.context.view_layer.objects.active = body; bpy.ops.object.join(); me = body.data
if MORE: add_bones(MORE)
bpy.ops.object.select_all(action='DESELECT'); body.select_set(True); bpy.context.view_layer.objects.active = body
bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4); bpy.ops.object.vertex_group_normalize_all(group_select_mode='ALL', lock_active=False)
print('skinned by', method, '(', bare, 'vertices bone heat left bare )')

# ---- lower the arms and make that the rest pose
bpy.context.view_layer.objects.active = rig; bpy.ops.object.mode_set(mode='POSE')
for sd, sg in (('L', 1), ('R', -1)):
    pb = rig.pose.bones['arm' + sd]; sh = Vector(J['shoulder' + sd]); phi = (J['armAngle' + sd] - REST_ARM) * sg
    pb.matrix = Matrix.Translation(sh) @ Matrix.Rotation(phi, 4, 'Y') @ Matrix.Translation(-sh) @ pb.matrix
    bpy.context.view_layer.update()
bpy.ops.object.mode_set(mode='OBJECT')
bpy.context.view_layer.objects.active = body
for m in [m for m in body.modifiers if m.type == 'ARMATURE']: bpy.ops.object.modifier_apply(modifier=m.name)
bpy.context.view_layer.objects.active = rig; bpy.ops.object.mode_set(mode='POSE'); bpy.ops.pose.armature_apply(selected=False); bpy.ops.object.mode_set(mode='OBJECT')
mod = body.modifiers.new('Armature', 'ARMATURE'); mod.object = rig

# ---- straighten: every bone upright with no roll, so each joint's own axes are the model's
game = lambda v: (round(v.x, 4), round(v.z, 4), round(-v.y, 4))                                                  # y up, z forward
bpy.ops.object.mode_set(mode='EDIT')
ends = {eb.name: game(eb.tail) for eb in ad.edit_bones if eb.name[:-1].endswith('3')}                             # where each chain of three ends
for eb in ad.edit_bones:
    eb.use_connect = False; n = max(0.02 if eb.name[-2] in '123' else 0.05, eb.length * 0.5); eb.tail = eb.head + Vector((0, 0, n)); eb.align_roll(Vector((0, -1, 0)))
joints = {eb.name: game(eb.head) for eb in ad.edit_bones}
bpy.ops.object.mode_set(mode='OBJECT')
out = {'height': HEIGHT, 'joints': joints, 'skin': method, 'tris': sum(len(p.vertices) - 2 for p in me.polygons)}
if FIT: out['fingers'] = FINGERS; out['tips'] = {n[:-2] + n[-1]: ends[n] for n in ends if not n.startswith('tab')}
if PANELS:
    for pn_ in CLOTH_META['panels']: pn_['tips'] = [ends[c_[-1]] for c_ in pn_['cols']]
    out['cloth'] = CLOTH_META
with open(META, 'w') as f: json.dump(out, f, indent=1)

bpy.ops.object.select_all(action='SELECT')
bpy.ops.export_scene.gltf(filepath=DST, export_format='GLB', export_skins=True, export_animations=False, export_yup=True, export_apply=False)
print('wrote', DST)

# ---- look at it: at rest, and bent the way the game will bend it
if REVIEW:
    os.makedirs(REVIEW, exist_ok=True)
    sc = bpy.context.scene; sc.render.engine = 'BLENDER_WORKBENCH'; sc.display.shading.light = 'STUDIO'; sc.display.shading.color_type = 'TEXTURE'
    sc.render.resolution_x = 900; sc.render.resolution_y = 1100; sc.render.film_transparent = False
    sc.world = bpy.data.worlds.new('w'); sc.world.color = (0.18, 0.18, 0.2)
    cd = bpy.data.cameras.new('cam'); cd.type = 'ORTHO'; cd.ortho_scale = 2.6; cam = bpy.data.objects.new('cam', cd); sc.collection.objects.link(cam); sc.camera = cam
    def shot(name, yaw, at=None, scale=2.6, slab=0):
        # (`slab`: only what lies within that far of `at`, toward the eye and away from it, is drawn)
        at = at or Vector((0, 0, 1.0)); cd.ortho_scale = scale; cd.clip_start, cd.clip_end = (6 - slab, 6 + slab) if slab else (0.1, 100)
        cam.location = at + Vector((math.sin(yaw) * 6, -math.cos(yaw) * 6, 0)); cam.rotation_euler = (math.pi / 2, 0, yaw)
        sc.render.filepath = os.path.join(REVIEW, name + '.png'); bpy.ops.render.render(write_still=True)
    shot('rest_front', 0); shot('rest_side', math.pi / 2); shot('rest_back', math.pi)
    def bend(name, rx=0, ry=0, rz=0):   # model axes: x across, y up, z forward (the game's)
        pb = rig.pose.bones[name]; pb.rotation_mode = 'XYZ'; pb.rotation_euler = (rx, ry, rz)
    def turn(name, axis, angle):        # about an axis given in Blender's world, as the mesh rests
        pb = rig.pose.bones[name]; pb.rotation_mode = 'QUATERNION'; pb.rotation_quaternion = Quaternion(Vector((axis[0], axis[2], -axis[1])), angle)
    head_of = lambda n: Vector(ad.bones[n].head_local)
    def fist(sd, sg, amt):
        a = (head_of('middle1' + sd) - head_of('hand' + sd)).normalized(); s_ = head_of('index1' + sd) - head_of('pinky1' + sd); s_ = (s_ - a * s_.dot(a)).normalized(); n = a.cross(s_) * sg
        for f in FINGERS[1:]:
            d = (head_of(f + '2' + sd) - head_of(f + '1' + sd)).normalized(); hinge = d.cross(n).normalized()
            for i, deg in enumerate((80, 95, 60)): turn('%s%d%s' % (f, i + 1, sd), hinge, math.radians(deg) * amt)
        d = (head_of('thumb2' + sd) - head_of('thumb1' + sd)).normalized(); to = (n * 0.8 - s_ * 0.6).normalized(); hinge = d.cross(to).normalized()
        for i, deg in enumerate((35, 30, 45)): turn('thumb%d%s' % (i + 1, sd), hinge, math.radians(deg) * amt)
    if FIT:
        for sd, sg in (('L', 1), ('R', -1)):
            at = (head_of('hand' + sd) + head_of('middle3' + sd)) / 2
            for nm, amt in (('open', 0.0), ('half', 0.5), ('fist', 1.0)):
                fist(sd, sg, amt); bpy.context.view_layer.update()
                for vn, yaw in (('front', 0), ('out', math.pi / 2 * sg), ('back', math.pi), ('in', -math.pi / 2 * sg)): shot('hand%s_%s_%s' % (sd, nm, vn), yaw, at, 0.36, 0.22)
            fist(sd, sg, 0.3)
    bend('legL', -0.6); bend('shinL', 0.3); bend('legR', 0.55); bend('shinR', 0.9); bend('torso', 0.15); bend('armR', -1.3, 0, 0.1); bend('foreR', -0.5); bend('armL', 0.5); bend('foreL', -0.6); bend('head', 0, 0, 0)
    for pn_ in CLOTH_META['panels']:    # (the strips as a stride would throw them: forward at the front, back at the back)
        for c_ in pn_['cols']:
            for i, b in enumerate(c_): bend(b, (-0.5 if pn_['name'].endswith('F') else 0.45) * (i + 1) / 3, 0, 0.12 if c_[0].endswith('L') else -0.12)
    bpy.context.view_layer.update()
    shot('pose_front', 0.5); shot('pose_side', math.pi / 2); shot('pose_back', math.pi - 0.6)

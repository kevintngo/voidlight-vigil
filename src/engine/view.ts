// The eye. Voidlight looked down on its world from a fixed height; here the camera goes with the knight, a few paces
// behind and over the right shoulder, and turns as the player turns it. Everything that once asked "where on the
// screen is this" or "where under the pointer is the ground" still asks here: the answers are now a perspective's.
import { Matrix4, PerspectiveCamera, Vector3 } from 'three';

export const VIEW = {
  /** widens the view on portrait screens */
  fit: 1,
  /** how far above the middle of the screen the focus is held, as a share of its height (on glass the thumbs own the foot of it) */
  rise: 0,
  /** world units of view height at the hero, when the camera stands at its ordinary distance (spells that pull the view back reckon by this) */
  h: 9,
  near: 0.12,
  far: 1400,
  /** size the scene is rendered at, in pixels (the final pass scales it to the canvas) */
  iw: 1280,
  ih: 720,
  aspect: 16 / 9,
  /** vertical field of view at rest, degrees */
  fov: 56,
};

export const CAM = {
  /** what the camera is held on: a point at the knight's shoulders, smoothed */
  x: 0, y: 0, z: 0,
  /** world units of view height at the focus (derived every frame: old code sizes things by it) */
  h: VIEW.h,
  /** the way it looks: yaw about the world's up (0 looks along +z), pitch below the level (positive looks down) */
  yaw: Math.PI, pitch: 0.2,
  /** how far behind the focus it stands (as asked, and as the ground lets it) */
  dist: 5.2, arm: 5.2,
  fov: VIEW.fov,
  /** tan of half the field of view: across, and up */
  tx: 1, ty: 0.5,
  fwd: new Vector3(0, 0, -1),
  right: new Vector3(1, 0, 0),
  up: new Vector3(0, 1, 0),
  pos: new Vector3(),
  /** the forward and right of the view laid flat on the ground (unit): the frame the player steers in */
  fx: 0, fz: -1, rx: 1, rz: 0,
};

/**
 * A blow the camera takes: a short sprung displacement of the view along the ground, set off by a spell's impact. It
 * is one push in one direction that rings down in a few frames, never a random shake.
 */
export const PUNCH = {
  x: 0, z: 0, vx: 0, vz: 0,
  /** Push the view toward (dx, dz) (need not be unit) with `v` world units a second. */
  hit(dx: number, dz: number, v: number): void { const l = Math.hypot(dx, dz) || 1; this.vx += (dx / l) * v * 0.55; this.vz += (dz / l) * v * 0.55; SHAKE.add(v * 0.035); },
  update(dt: number): void {
    // an under-damped spring, stepped implicitly so a long frame cannot blow it up
    const w = 34, z = 0.5, f = 1 + 2 * dt * z * w, hww = dt * w * w, det = 1 / (f + dt * hww);
    const nx = (f * this.x + dt * this.vx) * det, nz = (f * this.z + dt * this.vz) * det;
    this.vx = (this.vx - hww * this.x) * det; this.vz = (this.vz - hww * this.z) * det; this.x = nx; this.z = nz;
  },
};

/**
 * What the ground does to the camera when something heavy comes down on it, or the sky breaks: a tremor, as noise in
 * where it stands and how it is turned, that dies away. `add` gives it more (0..1).
 */
export const SHAKE = {
  t: 0, amt: 0,
  /** this frame's offsets: sideways, up (m), and pitch, yaw, roll (rad) */
  ox: 0, oy: 0, rp: 0, ry: 0, rr: 0,
  add(n: number): void { this.amt = Math.min(1.4, this.amt + n); },
  update(dt: number): void {
    this.t += dt; this.amt = Math.max(0, this.amt - dt * (1.1 + this.amt * 2.4));
    const a = this.amt * this.amt, t = this.t;
    const n = (f: number, p: number): number => Math.sin(t * f + p) * 0.6 + Math.sin(t * f * 2.31 + p * 1.7) * 0.4;
    this.ox = n(31, 0) * a * 0.09; this.oy = n(37, 2) * a * 0.11;
    this.rp = n(29, 4) * a * 0.022; this.ry = n(33, 6) * a * 0.018; this.rr = n(27, 8) * a * 0.03;
  },
};

export const camera = new PerspectiveCamera(VIEW.fov, VIEW.aspect, VIEW.near, VIEW.far);
/**
 * What carries a light itself (the knight's blade) is drawn on this layer and not the first: the eye and the key see
 * both, the shadow-casting point light only the first, so the blade throws no shadow in its own light.
 */
export const SELF_LAYER = 1;
/** What the rain cannot fall through: the ground, rock, bodies. The map of where rain lands is drawn from these alone. */
export const RAIN_LAYER = 3;
/**
 * What only throws a shadow: the plain copy of a model that stands in for it in every light's eyes (and in the rain's).
 * The lights see this layer as well as the first two; the eye does not, until the model is far enough off to be drawn
 * from its plain copy outright.
 */
export const SHADOW_LAYER = 4;
camera.layers.enable(SELF_LAYER);
camera.matrixAutoUpdate = false;

/** world -> clip, kept for the passes that carry points to the picture themselves */
export const VIEW_PROJ = new Matrix4();
const _m = new Matrix4(), _v = new Vector3();

/**
 * Place the camera: at `CAM.pos`, looking along the yaw and pitch held in CAM (with this frame's tremor and `roll`
 * laid over them).
 */
export function applyCamera(roll = 0): void {
  const yaw = CAM.yaw + SHAKE.ry, pitch = CAM.pitch + SHAKE.rp;
  const cp = Math.cos(pitch), sp = Math.sin(pitch), sy = Math.sin(yaw), cy = Math.cos(yaw);
  CAM.fwd.set(sy * cp, -sp, cy * cp);
  CAM.right.set(-cy, 0, sy);
  // (right-handed: right = fwd x up for a camera looking down -z in its own frame)
  CAM.right.crossVectors(CAM.fwd, _v.set(0, 1, 0)).normalize();
  CAM.up.crossVectors(CAM.right, CAM.fwd).normalize();
  const r = roll + SHAKE.rr;
  if (r !== 0) {
    const c = Math.cos(r), s = Math.sin(r), rx = CAM.right.x, ry = CAM.right.y, rz = CAM.right.z, ux = CAM.up.x, uy = CAM.up.y, uz = CAM.up.z;
    CAM.right.set(rx * c + ux * s, ry * c + uy * s, rz * c + uz * s); CAM.up.set(ux * c - rx * s, uy * c - ry * s, uz * c - rz * s);
  }
  const fl = Math.hypot(CAM.fwd.x, CAM.fwd.z) || 1;
  CAM.fx = Math.sin(CAM.yaw); CAM.fz = Math.cos(CAM.yaw); CAM.rx = -CAM.fz; CAM.rz = CAM.fx;
  void fl;
  CAM.ty = Math.tan((CAM.fov * Math.PI) / 360); CAM.tx = CAM.ty * VIEW.aspect;
  CAM.h = 2 * CAM.arm * CAM.ty;
  camera.fov = CAM.fov; camera.aspect = VIEW.aspect; camera.near = VIEW.near; camera.far = VIEW.far;
  camera.position.copy(CAM.pos);
  // the camera's own -z is the way it looks
  _m.makeBasis(CAM.right, CAM.up, _v.copy(CAM.fwd).negate());
  camera.quaternion.setFromRotationMatrix(_m);
  camera.updateMatrix();
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  VIEW_PROJ.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
}

/** World point -> (x, y) in 0..1 screen space (y up) and z = distance along the view direction (negative: behind the eye). */
export function worldToScreen(x: number, y: number, z: number, out: Vector3): Vector3 {
  const dx = x - CAM.pos.x, dy = y - CAM.pos.y, dz = z - CAM.pos.z;
  const zz = dx * CAM.fwd.x + dy * CAM.fwd.y + dz * CAM.fwd.z, k = 1 / Math.max(Math.abs(zz), 1e-3);
  out.x = ((dx * CAM.right.x + dy * CAM.right.y + dz * CAM.right.z) * k) / CAM.tx * 0.5 + 0.5;
  out.y = ((dx * CAM.up.x + dy * CAM.up.y + dz * CAM.up.z) * k) / CAM.ty * 0.5 + 0.5;
  out.z = zz;
  return out;
}

/** The view ray through a screen point (0..1, y up): unit, into `out`. */
export function screenRay(u: number, v: number, out: Vector3): Vector3 {
  const a = (u * 2 - 1) * CAM.tx, b = (v * 2 - 1) * CAM.ty;
  return out.set(CAM.fwd.x + CAM.right.x * a + CAM.up.x * b, CAM.fwd.y + CAM.right.y * a + CAM.up.y * b, CAM.fwd.z + CAM.right.z * a + CAM.up.z * b).normalize();
}

/**
 * Screen point (0..1, y up) -> where its view ray meets the horizontal plane at height `planeY`. A ray that never comes
 * down to it (the player is looking at the sky) is taken to land `far` metres out along the way it points.
 */
export function screenToPlane(u: number, v: number, planeY: number, out: Vector3, far = 26): Vector3 {
  screenRay(u, v, out);
  const dy = out.y, t = dy < -1e-3 ? (planeY - CAM.pos.y) / dy : Infinity;
  const hl = Math.hypot(out.x, out.z) || 1;
  if (t * hl > far || t <= 0) return out.set(CAM.pos.x + (out.x / hl) * far, planeY, CAM.pos.z + (out.z / hl) * far);
  return out.set(CAM.pos.x + out.x * t, planeY, CAM.pos.z + out.z * t);
}

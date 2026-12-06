// Fingers, for a hero whose hands have them (the rig says so: tools/blender/rig-knight.py --hands). Every finger is
// three joints; like the rest of the rig they rest axis-aligned, so a finger is curled by turning each joint about
// one axis found once from where the joints rest: square to the finger, in the plane of the palm.
import { Matrix4, Quaternion, Vector3, type Object3D } from 'three';
import { clamp } from '../core/math';

type V3 = [number, number, number];
export interface HandsMeta { joints: Record<string, V3>; fingers?: string[] }

/** How far each joint of a finger turns in a closed fist (radians): knuckle, middle joint, last joint. */
const FIST = [1.45, 1.75, 1.1];
/** A thumb closed over the fingers: how far its two outer joints fold. */
const THUMB = [0.55, 0.85];
const _q = new Quaternion(), _u = new Quaternion(), _v = new Vector3(), _m = new Matrix4();

interface Finger { b: Object3D[]; hinge: Vector3; splay: number }
interface Hand {
  /** the hand's own directions as it rests: along the fingers, toward the thumb, out of the palm */
  a: Vector3; s: Vector3; n: Vector3;
  wrist: Vector3; knuckles: Vector3; width: number;
  fingers: Finger[];
  thumb: Object3D[]; thumbIn: Quaternion; thumbHinge: Vector3;
}

export class Hands {
  private h: Hand[] = [];
  constructor(b: Record<string, Object3D>, meta: HandsMeta) {
    const J = (n: string): Vector3 => new Vector3(...meta.joints[n]);
    for (const [sd, sg] of [['L', 1], ['R', -1]] as const) {
      const wrist = J('hand' + sd), a = J('middle1' + sd).sub(wrist).normalize();
      const across = J('index1' + sd).sub(J('pinky1' + sd)), width = across.length();
      const s = across.addScaledVector(a, -across.dot(a)).normalize();
      // (a left hand's palm faces a x s, a right hand's the other way)
      const n = new Vector3().crossVectors(a, s).multiplyScalar(sg);
      const fingers: Finger[] = [];
      const knuckles = new Vector3();
      for (const f of ['index', 'middle', 'ring', 'pinky']) {
        const k = J(f + '1' + sd), d = J(f + '2' + sd).sub(k).normalize();
        knuckles.addScaledVector(k, 0.25);
        fingers.push({ b: [1, 2, 3].map((i) => b[f + i + sd]), hinge: new Vector3().crossVectors(d, n).normalize(), splay: Math.atan2(_v.crossVectors(a, d).dot(n), a.dot(d)) });
      }
      // the thumb: brought in across the palm at its root, then folded over the fingers
      const d = J('thumb2' + sd).sub(J('thumb1' + sd)).normalize();
      const to = new Vector3().addScaledVector(a, 0.62).addScaledVector(n, 0.7).addScaledVector(s, 0.12).normalize();
      const thumbIn = new Quaternion().setFromUnitVectors(d, to);
      const fold = new Vector3().addScaledVector(s, -0.85).addScaledVector(n, 0.25).addScaledVector(a, 0.3).normalize();
      const thumbHinge = new Vector3().crossVectors(to, fold).normalize().applyQuaternion(_q.copy(thumbIn).invert());
      this.h.push({ a, s, n, wrist, knuckles, width, fingers, thumb: [1, 2, 3].map((i) => b['thumb' + i + sd]), thumbIn, thumbHinge });
    }
  }
  /**
   * Pose one hand (0: left, 1: right). `curl`: 0 open as it was modelled, 1 a closed fist. `fan`: 1 the fingers spread
   * as modelled, 0 drawn together, more than 1 spread wider. `thumb`: 0 out, 1 closed over the fingers. `ease`: how
   * much more the little finger curls than the first (a hand at rest closes from that side).
   */
  set(side: number, curl: number, fan: number, thumb: number, ease = 0): void {
    const h = this.h[side];
    for (let i = 0; i < 4; i++) {
      const f = h.fingers[i], c = clamp(curl * (1 + ease * (i - 1.5) * 0.4), 0, 1.15), back = f.splay * (fan - 1);
      // drawn in beside the others first, then folded at the knuckle
      _u.setFromAxisAngle(h.n, back);
      f.b[0].quaternion.setFromAxisAngle(_v.copy(f.hinge).applyQuaternion(_u), c * FIST[0]).multiply(_u);
      f.b[1].quaternion.setFromAxisAngle(f.hinge, c * FIST[1]);
      f.b[2].quaternion.setFromAxisAngle(f.hinge, c * FIST[2]);
    }
    const t = clamp(thumb, 0, 1.2);
    h.thumb[0].quaternion.identity().slerp(h.thumbIn, Math.min(1, t));
    h.thumb[1].quaternion.setFromAxisAngle(h.thumbHinge, t * THUMB[0]);
    h.thumb[2].quaternion.setFromAxisAngle(h.thumbHinge, t * THUMB[1]);
  }
  /**
   * Where a hilt of radius `r` lies in a hand closed on it, in the hand joint's own frame: `at` its middle, and `q`
   * the turn that lays a blade's frame (z along it, its width along the forearm) into the fist, blade out past the thumb.
   */
  grip(side: number, r: number): { at: Vector3; q: Quaternion } {
    const h = this.h[side];
    const at = h.knuckles.clone().sub(h.wrist).addScaledVector(h.a, -0.55 * r).addScaledVector(h.n, r + 0.26 * h.width);
    const y = h.a.clone().negate(), x = new Vector3().crossVectors(y, h.s);
    return { at, q: new Quaternion().setFromRotationMatrix(_m.makeBasis(x, y, h.s)) };
  }
}

// Three.js geometry for parts, in document (scad) coordinates. Boolean cuts via three-bvh-csg.
import * as THREE from 'three';
import { Brush, Evaluator, SUBTRACTION } from 'three-bvh-csg';
import { bbox, isBoard } from '../model/doc.js';

const evaluator = new Evaluator();
evaluator.attributes = ['position', 'normal'];
evaluator.useGroups = false;

export function baseGeometry(p) {
  const b = bbox(p);
  const s = [0, 1, 2].map(i => b.max[i] - b.min[i]);
  const c = [0, 1, 2].map(i => (b.min[i] + b.max[i]) / 2);
  let g;
  if (p.kind === 'cyl') {
    const a = p.axis ?? 2;
    const cross = [0, 1, 2].filter(i => i !== a);
    const r = Math.min(s[cross[0]], s[cross[1]]) / 2;
    g = new THREE.CylinderGeometry(r, r, s[a], 40);
    if (a === 2) g.rotateX(Math.PI / 2);
    else if (a === 0) g.rotateZ(-Math.PI / 2);
    g.translate(c[0], c[1], c[2]);
  } else if (p.kind === 'profile') {
    g = profileGeometry(p, b, s);
  } else if (p.kind === 'path') {
    const pts = p.pts.map(q => new THREE.Vector3(q[0], q[1], q[2]));
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.05);
    g = new THREE.TubeGeometry(curve, Math.max(8, pts.length * 14), p.radius || 3, 8, false);
  } else {
    g = new THREE.BoxGeometry(s[0], s[1], s[2]);
    g.translate(c[0], c[1], c[2]);
  }
  return g;
}

function profileGeometry(p, b, s) {
  const { pts, run, out, mitre } = p.profile;
  const o = run === 0 ? 1 : 0;
  const um = s[o], vm = s[2];
  const pos = [];
  const pt = (u, v, end) => {
    const q = [0, 0, 0];
    q[o] = out < 0 ? b.max[o] - u : b.min[o] + u;
    q[2] = b.min[2] + v;
    q[run] = end ? b.max[run] - (mitre[1] ? um - u : 0) : b.min[run] + (mitre[0] ? um - u : 0);
    return q;
  };
  const P = pts.map(([un, vn]) => [un * um, vn * vm]);
  const n = P.length;
  const A = P.map(([u, v]) => pt(u, v, false)), B = P.map(([u, v]) => pt(u, v, true));
  const tri = (x, y, z) => pos.push(...x, ...y, ...z);
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; tri(A[i], A[j], B[j]); tri(A[i], B[j], B[i]); }
  // end caps: ear-clipping via THREE.ShapeUtils on the 2D profile
  const faces = THREE.ShapeUtils.triangulateShape(P.map(([u, v]) => new THREE.Vector2(u, v)), []);
  for (const [i, j, k] of faces) { tri(A[i], A[k], A[j]); tri(B[i], B[j], B[k]); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

const cache = new Map();
/** Geometry with any cut parts subtracted (boards only). Cached by shape. */
export function partGeometry(p, doc) {
  const cutters = isBoard(p) && p.kind !== 'profile' ? doc.parts.filter(c => c.op === 'cut' && !c.hidden && overlaps(bbox(c), bbox(p))) : [];
  const key = JSON.stringify([p.kind, p.pos, p.size, p.axis, p.profile, p.pts, p.radius, cutters.map(c => [c.kind, c.pos, c.size, c.axis])]);
  let g = cache.get(key);
  if (g) return g;
  g = baseGeometry(p);
  if (cutters.length) {
    try {
      let brush = new Brush(g.index ? g.toNonIndexed() : g);
      brush.updateMatrixWorld();
      for (const c of cutters) {
        const cb = new Brush(nonIndexed(baseGeometry(c)));
        cb.updateMatrixWorld();
        brush = evaluator.evaluate(brush, cb, SUBTRACTION);
      }
      g = brush.geometry;
      g.userData.outline = baseGeometry(p);
    } catch (e) {
      console.warn('CSG failed for', p.name, e);
    }
  }
  if (cache.size > 600) cache.clear();
  cache.set(key, g);
  return g;
}
function nonIndexed(g) { return g.index ? g.toNonIndexed() : g; }
function overlaps(a, b) { return [0, 1, 2].every(i => a.min[i] < b.max[i] && a.max[i] > b.min[i]); }

const edgeCache = new WeakMap();
export function edgesFor(g) {
  let e = edgeCache.get(g);
  if (!e) { e = new THREE.EdgesGeometry(g.userData.outline || g, 25); edgeCache.set(g, e); }
  return e;
}

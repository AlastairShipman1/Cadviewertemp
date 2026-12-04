// Scene, camera, part meshes, overlays (loads, supports, dimensions) and FE result display.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { bbox, partColor, isBoard } from '../model/doc.js';
import { partGeometry, edgesFor, baseGeometry } from './geom.js';

export class Viewport {
  constructor(canvas, overlay) {
    this.canvas = canvas;
    this.overlay = overlay;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: false });
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.localClippingEnabled = false;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, 1, 50, 60000);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.15;
    this.controls.screenSpacePanning = true;
    // document space (x right, y depth, z up) -> three space (x, z, -y)
    this.root = new THREE.Group();
    this.root.rotation.x = -Math.PI / 2;
    this.scene.add(this.root);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f94, 0.9));
    const sun = this.sun = new THREE.DirectionalLight(0xffffff, 0.8);
    sun.position.set(2600, 4200, 3800);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -3500, right: 3500, top: 3500, bottom: -1500, near: 500, far: 14000 });
    sun.shadow.bias = -0.0004;
    this.scene.add(sun, sun.target);
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(12000, 8000), new THREE.MeshStandardMaterial({ color: 0xdddddd, roughness: 1 }));
    this.floor.receiveShadow = true;
    this.floor.position.z = -0.5;
    this.wall = new THREE.Mesh(new THREE.PlaneGeometry(12000, 3000), new THREE.MeshStandardMaterial({ color: 0xdddddd, roughness: 1, side: THREE.DoubleSide }));
    this.wall.rotation.x = Math.PI / 2;
    this.wall.receiveShadow = true;
    this.room = new THREE.Group();
    this.room.add(this.floor, this.wall);
    this.root.add(this.room);
    this.grid = new THREE.GridHelper(6000, 60, 0x9aa0a6, 0xc4c9cc);
    this.grid.rotation.x = Math.PI / 2;
    this.grid.material.transparent = true;
    this.grid.material.opacity = 0.35;
    this.root.add(this.grid);

    this.parts = new THREE.Group(); this.root.add(this.parts);
    this.ghost = new THREE.Group(); this.root.add(this.ghost);
    this.marks = new THREE.Group(); this.root.add(this.marks);
    this.feGroup = new THREE.Group(); this.root.add(this.feGroup);
    this.helpers = new THREE.Group(); this.root.add(this.helpers); // handles, previews; drawn on top
    this.meshById = new Map();
    this.cut = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 1e7);
    this.mats = new Map();
    this.edgeMat = new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, clippingPlanes: [this.cut] });
    this.xray = false;
    this.labels = [];
    this.ray = new THREE.Raycaster();
    this.ray.params.Line.threshold = 6;
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
    this.onFrame = [];
    const tick = () => {
      this.controls.update();
      for (const f of this.onFrame) f();
      this.renderer.render(this.scene, this.camera);
      this.placeLabels();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.renderer.setSize(r.width, r.height, false);
    this.camera.aspect = r.width / r.height;
    this.camera.updateProjectionMatrix();
  }

  setTheme(bg, panel) {
    this.scene.background = new THREE.Color(bg);
    this.floor.material.color.set(panel);
    this.wall.material.color.set(panel);
  }

  material(color, { selected, hover, faded } = {}) {
    const key = `${color}|${selected ? 1 : 0}|${hover ? 1 : 0}|${faded ? 1 : 0}|${this.xray ? 1 : 0}`;
    let m = this.mats.get(key);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness: 0.72, metalness: 0, side: THREE.DoubleSide, clippingPlanes: [this.cut], polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
      if (selected) m.emissive = new THREE.Color(0x1f5fa8), m.emissiveIntensity = 0.55;
      else if (hover) m.emissive = new THREE.Color(0x1f5fa8), m.emissiveIntensity = 0.22;
      if (this.xray || faded) { m.transparent = true; m.opacity = faded ? 0.12 : 0.25; m.depthWrite = false; }
      this.mats.set(key, m);
    }
    return m;
  }

  /** Rebuild meshes from the document. */
  sync(doc, state) {
    const keep = new Set();
    const hiddenGroups = new Set(doc.hiddenGroups || []);
    const sel = new Set(state.selection);
    for (const p of doc.parts) {
      keep.add(p.id);
      let entry = this.meshById.get(p.id);
      const geom = partGeometry(p, doc);
      const visible = !p.hidden && !hiddenGroups.has(p.group) && !(p.op === 'cut' && !state.showCuts && !sel.has(p.id));
      const faded = state.feView;
      const color = partColor(p);
      const mat = p.op === 'cut' ? this.cutMaterial(sel.has(p.id)) : p.group === 'load' ? this.loadMaterial(sel.has(p.id), state.hover === p.id) :
        this.material(color, { selected: sel.has(p.id), hover: state.hover === p.id, faded });
      if (!entry) {
        const mesh = new THREE.Mesh(geom, mat);
        mesh.castShadow = true; mesh.receiveShadow = true;
        mesh.userData.id = p.id;
        const edges = new THREE.LineSegments(edgesFor(geom), this.edgeMat);
        edges.raycast = () => {};
        mesh.add(edges);
        this.parts.add(mesh);
        entry = { mesh, edges };
        this.meshById.set(p.id, entry);
      }
      if (entry.mesh.geometry !== geom) { entry.mesh.geometry = geom; entry.edges.geometry = p.kind === 'path' ? new THREE.BufferGeometry() : edgesFor(geom); }
      entry.mesh.material = mat;
      entry.mesh.visible = visible && !(state.feView && isBoard(p));
      entry.mesh.castShadow = !(p.op === 'cut' || p.group === 'load' || this.xray);
      entry.edges.visible = p.kind !== 'path' && !faded;
    }
    for (const [id, e] of this.meshById) if (!keep.has(id)) { this.parts.remove(e.mesh); this.meshById.delete(id); }
    this.syncMarks(doc, state);
  }
  cutMaterial(sel) {
    const k = `cut${sel}`;
    if (!this.mats.has(k)) this.mats.set(k, new THREE.MeshBasicMaterial({ color: sel ? 0x1f5fa8 : 0xb4472d, transparent: true, opacity: 0.35, depthWrite: false, clippingPlanes: [this.cut] }));
    return this.mats.get(k);
  }
  loadMaterial(sel, hov) {
    const k = `load${sel}${hov}`;
    if (!this.mats.has(k)) this.mats.set(k, new THREE.MeshStandardMaterial({ color: 0xe07a5f, transparent: true, opacity: sel ? 0.6 : hov ? 0.5 : 0.38, depthWrite: false, emissive: sel ? 0x1f5fa8 : 0x000000, emissiveIntensity: 0.4, clippingPlanes: [this.cut] }));
    return this.mats.get(k);
  }

  syncMarks(doc, state) {
    this.marks.clear();
    if (state.hideLoads) return;
    const sel = new Set(state.selection);
    for (const L of doc.loads) {
      const F = new THREE.Vector3(...L.F);
      const mag = F.length();
      if (!mag) continue;
      const dir = F.clone().normalize();
      const len = 120 + Math.min(300, mag / 3);
      const color = sel.has(L.id) ? 0x1f5fa8 : 0xd1452f;
      const arrow = new THREE.ArrowHelper(dir, new THREE.Vector3(...L.pos).sub(dir.clone().multiplyScalar(len)), len, color, 45, 26);
      arrow.traverse(o => { o.userData.id = L.id; if (o.material) { o.material.depthTest = false; o.renderOrder = 5; } });
      this.marks.add(arrow);
    }
    for (const S of doc.supports) {
      const g = new THREE.ConeGeometry(28, 50, 4);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: sel.has(S.id) ? 0x1f5fa8 : 0x2f9e8f, depthTest: false }));
      m.rotation.x = Math.PI / 2;
      m.position.set(...S.pos);
      m.renderOrder = 5;
      m.userData.id = S.id;
      this.marks.add(m);
    }
  }

  setGhost(doc) {
    this.ghost.clear();
    if (!doc) return;
    const mat = new THREE.LineBasicMaterial({ color: 0xb4472d, transparent: true, opacity: 0.7 });
    for (const p of doc.parts) {
      if (p.hidden || p.op === 'cut' || p.kind === 'path') continue;
      const l = new THREE.LineSegments(edgesFor(baseGeometry(p)), mat);
      l.raycast = () => {};
      this.ghost.add(l);
    }
  }

  // ---------- coordinates ----------
  toDoc(v) { return this.root.worldToLocal(v.clone()); }
  toWorld(v) { return this.root.localToWorld(new THREE.Vector3(v[0], v[1], v[2])); }
  ndc(ev) {
    const r = this.canvas.getBoundingClientRect();
    return new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  }
  /** Ray in document space: {o, d} */
  docRay(ev) {
    this.ray.setFromCamera(this.ndc(ev), this.camera);
    const inv = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    const o = this.ray.ray.origin.clone().applyMatrix4(inv);
    const d = this.ray.ray.direction.clone().transformDirection(inv);
    return { o, d };
  }
  /** mm per screen pixel at a document point */
  mmPerPx(p) {
    const w = this.toWorld(p);
    const dist = w.distanceTo(this.camera.position);
    const h = this.canvas.getBoundingClientRect().height || 1;
    return 2 * dist * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) / h;
  }
  screen(p) {
    const v = this.toWorld(p).project(this.camera);
    const r = this.canvas.getBoundingClientRect();
    return { x: (v.x + 1) / 2 * r.width, y: (1 - v.y) / 2 * r.height, behind: v.z > 1 };
  }

  /** Pick the nearest visible part: {id, point (doc), normal (doc, axis-snapped)} */
  pick(ev, filter) {
    this.ray.setFromCamera(this.ndc(ev), this.camera);
    const objs = [...this.meshById.values()].map(e => e.mesh).filter(m => m.visible && (!filter || filter(m.userData.id)));
    const hits = this.ray.intersectObjects(objs, false);
    for (const h of hits) {
      if (this.renderer.localClippingEnabled && this.cut.distanceToPoint(h.point) < 0) continue;
      const point = this.toDoc(h.point);
      const n = h.face ? h.face.normal.clone() : new THREE.Vector3(0, 0, 1);
      const a = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)];
      const k = a.indexOf(Math.max(...a));
      const normal = [0, 0, 0]; normal[k] = Math.sign([n.x, n.y, n.z][k]) || 1;
      return { id: h.object.userData.id, point: [point.x, point.y, point.z], normal, rawNormal: [n.x, n.y, n.z] };
    }
    return null;
  }
  pickMark(ev) {
    this.ray.setFromCamera(this.ndc(ev), this.camera);
    const hits = this.ray.intersectObjects(this.marks.children, true);
    return hits.length ? hits[0].object.userData.id : null;
  }

  // ---------- camera ----------
  frame(box, dir = 'iso') {
    const c = box.min.map((v, i) => (v + box.max[i]) / 2);
    const s = Math.max(...box.max.map((v, i) => v - box.min[i]), 300);
    const target = this.toWorld(c);
    const dist = s / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) * 1.35;
    const dirs = { iso: [0.45, -0.85, 0.42], front: [0, -1, 0.06], back: [0, 1, 0.08], left: [-1, 0, 0.05], right: [1, 0, 0.05], top: [0, -0.001, 1] };
    const d = new THREE.Vector3(...(dirs[dir] || dir)).normalize();
    const pos = this.toWorld([c[0] + d.x * dist, c[1] + d.y * dist, c[2] + d.z * dist]);
    this.controls.target.copy(target);
    this.camera.position.copy(pos);
    this.camera.lookAt(target);
    this.controls.update();
    this.wall.visible = dir !== 'back';
  }
  /** A JPEG data URL of the model from one direction, on white, without room, grid, handles or marks. */
  snapshot(box, dir, w, h) {
    const r = this.renderer, cam = this.camera;
    const saved = { pos: cam.position.clone(), target: this.controls.target.clone(), pr: r.getPixelRatio(), bg: this.scene.background,
      vis: [this.room, this.grid, this.helpers, this.marks].map(o => o.visible), wall: this.wall.visible };
    try {
      r.setPixelRatio(1);
      r.setSize(w, h, false);
      cam.aspect = w / h; cam.updateProjectionMatrix();
      this.scene.background = new THREE.Color(0xffffff);
      for (const o of [this.room, this.grid, this.helpers, this.marks]) o.visible = false;
      this.frame(box, dir);
      r.render(this.scene, cam);
      return this.canvas.toDataURL('image/jpeg', 0.88);
    } finally {
      this.scene.background = saved.bg;
      [this.room, this.grid, this.helpers, this.marks].forEach((o, i) => { o.visible = saved.vis[i]; });
      this.wall.visible = saved.wall;
      r.setPixelRatio(saved.pr);
      this.resize();
      cam.position.copy(saved.pos); this.controls.target.copy(saved.target); cam.lookAt(saved.target); this.controls.update();
    }
  }
  setRoom(doc) {
    let max = [0, 0, 0], min = [0, 0, 0];
    for (const p of doc.parts) if (isBoard(p)) { const b = bbox(p); max = max.map((v, i) => Math.max(v, b.max[i])); min = min.map((v, i) => Math.min(v, b.min[i])); }
    this.wall.position.set((min[0] + max[0]) / 2, max[1] + 2, 1500);
    this.floor.position.set((min[0] + max[0]) / 2, (min[1] + max[1]) / 2 - 1000, -0.5);
    this.grid.position.set((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, 0.2);
    this.sun.target.position.copy(this.toWorld([(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, 900]));
  }

  setSection(axis, value, on) {
    this.renderer.localClippingEnabled = on;
    // plane in world space: keep points with doc coordinate < value
    const n = [0, 0, 0]; n[axis] = -1;
    const wn = new THREE.Vector3(...n).applyQuaternion(this.root.quaternion);
    const wp = this.toWorld(n.map((v, i) => (i === axis ? value : 0)));
    this.cut.setFromNormalAndCoplanarPoint(wn, wp);
    if (!on) this.cut.constant = 1e7;
  }

  // ---------- HTML labels anchored to document points ----------
  setLabels(list) {
    for (const l of this.labels) if (l.el.parentNode) l.el.parentNode.removeChild(l.el);
    this.labels = list;
    for (const l of list) this.overlay.appendChild(l.el);
    this.placeLabels();
  }
  placeLabels() {
    const placed = [];
    const ctr = this.labelCenter ? this.screen(this.labelCenter) : null;
    for (const l of this.labels) {
      const s = this.screen(l.at);
      const w = l.el.offsetWidth || 40, h = l.el.offsetHeight || 18;
      let x = s.x + (l.dx || 0), y = s.y + (l.dy || 0);
      for (let k = 0; k < 6; k++) {
        const hit = placed.find(p => Math.abs(p.x - x) < (p.w + w) / 2 + 2 && Math.abs(p.y - y) < (p.h + h) / 2 + 1);
        if (!hit) break;
        // push away from the selected part so tags never sit on it
        const up = ctr ? y <= ctr.y : false;
        y = up ? hit.y - (hit.h + h) / 2 - 2 : hit.y + (hit.h + h) / 2 + 2;
      }
      placed.push({ x, y, w, h });
      l.el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
      l.el.style.visibility = s.behind ? 'hidden' : '';
    }
  }

  // ---------- FE results ----------
  showResults(res, scale, mode) {
    this.feGroup.clear();
    if (!res || !res.ok) return null;
    const { pos, U, disp } = res;
    let vmax = 0;
    const val = new Float64Array(disp.length);
    if (mode === 'stress') {
      // nodal average of element stress / strength (utilisation)
      const cnt = new Float64Array(disp.length);
      for (const e of [...res.shells, ...res.beams]) {
        const u = e.vm / (res.parts[e.part].strength || 1);
        for (const n of e.nodes) { val[n] = Math.max(val[n], u); cnt[n]++; }
      }
    } else val.set(disp);
    for (const v of val) vmax = Math.max(vmax, v);
    const P = n => [pos[3 * n] + U[6 * n] * scale, pos[3 * n + 1] + U[6 * n + 1] * scale, pos[3 * n + 2] + U[6 * n + 2] * scale];
    const C = n => colormap(vmax > 0 ? val[n] / vmax : 0);
    const vp = [], vc = [];
    for (const e of res.shells) {
      const [a, b, c, d] = e.nodes;
      for (const n of [a, b, c, a, c, d]) { vp.push(...P(n)); vc.push(...C(n)); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(vp, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(vc, 3));
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, clippingPlanes: [this.cut] }));
    mesh.raycast = () => {};
    this.feGroup.add(mesh);
    // element outlines
    const lp = [];
    for (const e of res.shells) {
      const ns = e.nodes;
      for (let i = 0; i < 4; i++) lp.push(...P(ns[i]), ...P(ns[(i + 1) % 4]));
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
    this.feGroup.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.12, clippingPlanes: [this.cut] })));
    if (res.beams.length) {
      const bp = [], bc = [];
      for (const e of res.beams) for (const n of e.nodes) { bp.push(...P(n)); bc.push(...C(n)); }
      const bg = new THREE.BufferGeometry();
      bg.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3));
      bg.setAttribute('color', new THREE.Float32BufferAttribute(bc, 3));
      this.feGroup.add(new THREE.LineSegments(bg, new THREE.LineBasicMaterial({ vertexColors: true, linewidth: 3 })));
    }
    if (res.maxDispAt && mode !== 'stress') {
      const s = new THREE.Mesh(new THREE.SphereGeometry(14, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false }));
      s.position.set(...res.maxDispAt);
      s.renderOrder = 6;
      this.feGroup.add(s);
    }
    return vmax;
  }
}

// perceptual-ish blue -> green -> yellow -> red
export function colormap(t) {
  t = Math.min(1, Math.max(0, t));
  const stops = [[0.18, 0.33, 0.72], [0.16, 0.62, 0.65], [0.55, 0.78, 0.33], [0.97, 0.78, 0.25], [0.84, 0.24, 0.18]];
  const x = t * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x)), f = x - i;
  return stops[i].map((v, k) => v + (stops[i + 1][k] - v) * f);
}

// Pointer interaction: selection, drag handles, placement tools, measure and split.
import * as THREE from 'three';
import { bbox, clone, round, isBoard } from '../model/doc.js';
import { moveParts, moveFace, smartPlace, split } from '../model/ops.js';

const AXIS_COLOR = [0xd1452f, 0x2f9e8f, 0x1f5fa8];
const AXIS_NAME = ['x', 'y', 'z'];
const others = a => [0, 1, 2].filter(i => i !== a);

export class Interact {
  constructor(app) {
    this.app = app;
    const vp = this.vp = app.vp;
    this.handles = [];
    this.drag = null;
    this.down = null;
    this.preview = null;
    this.measure = null;
    this.splitAxis = null;
    const c = vp.canvas;
    // capture on the parent so a handle drag starts before the orbit controls see the event
    c.parentElement.addEventListener('pointerdown', e => { if (e.target === c && this.onDown(e)) e.stopPropagation(); }, true);
    c.addEventListener('pointermove', e => this.onMove(e));
    window.addEventListener('pointerup', e => this.onUp(e));
    c.addEventListener('pointerleave', () => { if (!this.drag) { this.app.setHover(null); this.clearPreview(); } });
    vp.onFrame.push(() => this.scaleHandles());
    this.tip = document.getElementById('dragtip');
  }

  // ---------- handles ----------
  rebuildHandles() {
    const vp = this.vp, app = this.app;
    for (const h of this.handles) vp.helpers.remove(h);
    this.handles = [];
    if (app.state.tool !== 'select' || app.state.feView) return;
    const parts = app.selectedParts();
    if (!parts.length || parts.some(p => p.locked)) return;
    const boxes = parts.map(bbox);
    const min = [0, 1, 2].map(i => Math.min(...boxes.map(b => b.min[i])));
    const max = [0, 1, 2].map(i => Math.max(...boxes.map(b => b.max[i])));
    const c = min.map((v, i) => (v + max[i]) / 2);
    const mk = (geom, color, info, pos) => {
      const m = new THREE.Mesh(geom, new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 }));
      m.renderOrder = 10;
      m.position.set(...pos);
      m.userData = info;
      vp.helpers.add(m);
      this.handles.push(m);
      return m;
    };
    const single = parts.length === 1 && parts[0].kind !== 'path';
    if (single) {
      for (let a = 0; a < 3; a++) for (const s of [-1, 1]) {
        const p = c.slice(); p[a] = s > 0 ? max[a] : min[a];
        const g = new THREE.BoxGeometry(1, 1, 1);
        const sc = [1, 1, 1]; sc[a] = 0.25;
        const m = mk(g, AXIS_COLOR[a], { kind: 'face', axis: a, side: s, base: p, offset: s }, p);
        m.userData.shape = sc;
      }
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
        const p = [sx < 0 ? min[0] : max[0], sy < 0 ? min[1] : max[1], sz < 0 ? min[2] : max[2]];
        mk(new THREE.SphereGeometry(0.5, 12, 8), 0xffffff, { kind: 'corner', sides: [sx, sy, sz], base: p }, p);
      }
    }
    // move arrows from the centre
    for (let a = 0; a < 3; a++) {
      const dir = [0, 0, 0]; dir[a] = 1;
      const g = new THREE.CylinderGeometry(0, 0.45, 1, 16);
      g.translate(0, 2.6, 0);
      const shaft = new THREE.CylinderGeometry(0.09, 0.09, 2.2, 8);
      shaft.translate(0, 1.1, 0);
      const merged = mergeGeoms([g, shaft]);
      const m = mk(merged, AXIS_COLOR[a], { kind: 'move', axis: a, base: c }, c);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...dir));
    }
    const ball = mk(new THREE.SphereGeometry(0.42, 16, 12), 0xffffff, { kind: 'free', base: c }, c);
    ball.material.opacity = 0.9;
    this.scaleHandles();
  }
  scaleHandles() {
    const coarse = matchMedia('(pointer: coarse)').matches;
    const dir = new THREE.Vector3();
    this.vp.camera.getWorldDirection(dir);
    dir.transformDirection(new THREE.Matrix4().copy(this.vp.root.matrixWorld).invert());
    for (const h of this.handles) {
      // axis handles pointing at the viewer cannot be dragged sensibly: hide them
      if (h.userData.axis !== undefined) h.visible = Math.abs(dir.getComponent(h.userData.axis)) < 0.92;
      const k = this.vp.mmPerPx(h.position.toArray()) * (coarse ? 1.6 : 1);
      const u = h.userData;
      if (u.kind === 'face') {
        const px = 18 * k;
        h.scale.set(...u.shape.map(v => v * px));
        h.position.set(...u.base);
        h.position.setComponent(u.axis, u.base[u.axis] + u.side * 14 * k);
      } else if (u.kind === 'corner') h.scale.setScalar(13 * k);
      else if (u.kind === 'move') h.scale.setScalar(22 * k);
      else h.scale.setScalar(16 * k);
    }
  }
  pickHandle(ev) {
    if (!this.handles.length) return null;
    this.vp.ray.setFromCamera(this.vp.ndc(ev), this.vp.camera);
    const hits = this.vp.ray.intersectObjects(this.handles.filter(h => h.visible), false);
    return hits.length ? hits[0].object : null;
  }

  // ---------- pointer ----------
  onDown(ev) {
    if (ev.button !== 0 && ev.pointerType === 'mouse') return;
    const app = this.app;
    this.down = { x: ev.clientX, y: ev.clientY, t: performance.now() };
    if (app.state.tool === 'select' && !app.state.feView) {
      const h = this.pickHandle(ev);
      if (h) { this.startDrag(ev, h.userData); if (this.drag) return true; }
      // press on an already-selected part: drag it
      const hit = this.vp.pick(ev);
      if (hit && app.state.selection.includes(hit.id) && !app.byId(hit.id)?.locked) { this.startDrag(ev, { kind: 'body', base: hit.point, normal: hit.normal }); return !!this.drag; }
    }
    return false;
  }
  onMove(ev) {
    if (this.drag) return this.updateDrag(ev);
    if (ev.buttons && this.down) return; // orbiting
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = 0;
      this.hoverAt(ev);
    });
  }
  onUp(ev) {
    if (this.drag) return this.endDrag(ev);
    if (!this.down) return;
    const moved = Math.hypot(ev.clientX - this.down.x, ev.clientY - this.down.y);
    this.down = null;
    if (moved > 6 || ev.target !== this.vp.canvas) return;
    this.click(ev);
  }

  hoverAt(ev) {
    const app = this.app, tool = app.state.tool;
    if (tool === 'select') {
      const h = this.pickHandle(ev);
      this.vp.canvas.style.cursor = h ? 'grab' : '';
      const hit = this.vp.pick(ev);
      app.setHover(hit ? hit.id : null);
      return;
    }
    this.vp.canvas.style.cursor = 'crosshair';
    const hit = this.vp.pick(ev, id => { const p = app.byId(id); return p && p.op !== 'cut' && (tool === 'measure' || isBoard(p)); });
    this.clearPreview();
    if (!hit) { app.hint(TOOL_HINT[tool] || ''); return; }
    if (tool === 'measure') {
      const p = this.snapPoint(ev, hit);
      this.showPoint(p);
      return;
    }
    if (tool === 'split') {
      const P = app.byId(hit.id);
      const b = bbox(P);
      const s = [0, 1, 2].map(i => b.max[i] - b.min[i]);
      const a = this.splitAxis ?? s.indexOf(Math.max(...s));
      const at = Math.round(hit.point[a]);
      const min = b.min.slice(), max = b.max.slice();
      min[a] = at - 0.5; max[a] = at + 0.5;
      this.showBox(min, max, 0xb4472d, 0.7);
      this.pending = { split: { id: P.id, axis: a, at } };
      app.hint(`Split ${P.name} at ${AXIS_NAME[a]} = ${at} mm (press X, Y or Z to change direction)`);
      return;
    }
    const r = smartPlace(app.doc, tool, { point: hit.point, normal: hit.normal, partId: hit.id }, app.toolSettings());
    if (r.error) { app.hint(r.error); return; }
    if (r.load || r.support) {
      this.showPoint(r.load ? r.load.pos : r.support.pos, r.load ? 0xd1452f : 0x2f9e8f);
      this.pending = r;
      app.hint(r.load ? `Click to add a ${Math.abs(r.load.F[2])} N point load (≈${(Math.abs(r.load.F[2]) / 9.81).toFixed(0)} kg)` : 'Click to add a fixing (pinned support)');
      return;
    }
    const b = bbox(r);
    if (r.kind === 'cyl') this.showCyl(r); else this.showBox(b.min, b.max, r.op === 'cut' ? 0xb4472d : 0x1f5fa8, 0.45);
    this.pending = { part: r };
    app.hint(`${r.name}: ${b.max.map((v, i) => round(v - b.min[i])).join(' × ')} mm. Click to place.`);
  }

  click(ev) {
    const app = this.app, tool = app.state.tool;
    if (tool === 'select') {
      const mark = this.vp.pickMark(ev);
      if (mark) return app.select([mark], ev.shiftKey);
      const hit = this.vp.pick(ev);
      if (!hit) { if (!ev.shiftKey) app.select([]); return; }
      const p = app.byId(hit.id);
      let ids = [hit.id];
      if (p && p.asm && !ev.altKey) ids = app.doc.parts.filter(q => q.asm === p.asm).map(q => q.id);
      app.select(ids, ev.shiftKey || ev.metaKey || ev.ctrlKey);
      return;
    }
    if (tool === 'measure') {
      const hit = this.vp.pick(ev);
      if (!hit) return;
      const p = this.snapPoint(ev, hit);
      if (!this.measure || this.measure.b) this.measure = { a: p };
      else this.measure.b = p;
      app.showMeasure(this.measure);
      return;
    }
    if (!this.pending) return;
    const r = this.pending;
    this.clearPreview();
    if (r.split) {
      app.checkpoint();
      const out = split(app.doc, r.split.id, r.split.axis, r.split.at);
      if (out.error) { app.toast(out.error); app.undoSilently(); return; }
      app.changed();
      app.select(out.ids);
      return;
    }
    app.checkpoint();
    if (r.part) app.doc.parts.push(r.part);
    if (r.load) app.doc.loads.push(r.load);
    if (r.support) app.doc.supports.push(r.support);
    app.changed();
    const id = (r.part || r.load || r.support).id;
    if (!ev.shiftKey) app.setTool('select');
    app.select([id]);
  }

  // ---------- previews ----------
  clearPreview() {
    if (this.preview) { this.vp.helpers.remove(this.preview); this.preview = null; }
    this.pending = null;
  }
  showBox(min, max, color, opacity) {
    const s = max.map((v, i) => Math.max(0.5, v - min[i]));
    const g = new THREE.BoxGeometry(...s);
    g.translate(...min.map((v, i) => v + s[i] / 2));
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false }));
    m.add(new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color, depthTest: false })));
    m.renderOrder = 9;
    this.preview = m;
    this.vp.helpers.add(m);
  }
  showCyl(p) {
    const b = bbox(p), a = p.axis, cr = others(a);
    const r = Math.min(b.max[cr[0]] - b.min[cr[0]], b.max[cr[1]] - b.min[cr[1]]) / 2;
    const g = new THREE.CylinderGeometry(r, r, b.max[a] - b.min[a] + 6, 32);
    if (a === 2) g.rotateX(Math.PI / 2); else if (a === 0) g.rotateZ(-Math.PI / 2);
    g.translate(...b.min.map((v, i) => (v + b.max[i]) / 2));
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xb4472d, transparent: true, opacity: 0.6, depthTest: false }));
    m.renderOrder = 9;
    this.preview = m;
    this.vp.helpers.add(m);
  }
  showPoint(p, color = 0x1f5fa8) {
    const k = this.vp.mmPerPx(p);
    const m = new THREE.Mesh(new THREE.SphereGeometry(6 * k, 16, 12), new THREE.MeshBasicMaterial({ color, depthTest: false }));
    m.position.set(...p);
    m.renderOrder = 9;
    this.preview = m;
    this.vp.helpers.add(m);
  }
  /** Snap to the hit part's box corners or edge midpoints if within 14 px. */
  snapPoint(ev, hit) {
    const P = this.app.byId(hit.id);
    if (!P) return hit.point;
    const b = bbox(P);
    const cands = [];
    for (const x of [b.min[0], (b.min[0] + b.max[0]) / 2, b.max[0]]) for (const y of [b.min[1], (b.min[1] + b.max[1]) / 2, b.max[1]]) for (const z of [b.min[2], (b.min[2] + b.max[2]) / 2, b.max[2]]) cands.push([x, y, z]);
    const r = this.vp.canvas.getBoundingClientRect();
    const mx = ev.clientX - r.left, my = ev.clientY - r.top;
    let best = hit.point.map(v => round(v)), bd = 14;
    for (const c of cands) {
      const s = this.vp.screen(c);
      const d = Math.hypot(s.x - mx, s.y - my);
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }

  // ---------- dragging ----------
  startDrag(ev, info) {
    const app = this.app;
    this.vp.controls.enabled = false;
    this.vp.canvas.setPointerCapture?.(ev.pointerId);
    const ids = app.state.selection.filter(id => app.byId(id));
    const r = this.vp.docRay(ev);
    const d = { info, ids, base: clone(app.doc), start: null, x0: ev.clientX, y0: ev.clientY, lock: null };
    const viewAxis = this.viewAxis();
    if (info.kind === 'face' || info.kind === 'move') d.start = this.lineParam(r, info.base, info.axis);
    else {
      d.plane = viewAxis;
      d.start = this.planePoint(r, info.base, viewAxis);
    }
    if (d.start === null) { this.vp.controls.enabled = true; return; }
    this.drag = d;
    app.state.dragging = true;
    app.setLabelsVisible(false);
  }
  viewAxis() {
    const dir = new THREE.Vector3();
    this.vp.camera.getWorldDirection(dir);
    const inv = new THREE.Matrix4().copy(this.vp.root.matrixWorld).invert();
    dir.transformDirection(inv);
    const a = [Math.abs(dir.x), Math.abs(dir.y), Math.abs(dir.z)];
    return a.indexOf(Math.max(...a));
  }
  lineParam(r, p0, a) {
    const e = new THREE.Vector3(); e.setComponent(a, 1);
    const P0 = new THREE.Vector3(...p0);
    const w0 = P0.clone().sub(r.o);
    const b = e.dot(r.d), c = r.d.dot(r.d), dd = e.dot(w0), ee = r.d.dot(w0);
    const den = c - b * b;
    if (Math.abs(den) < 1e-6) return null;
    return (b * ee - c * dd) / den + p0[a];
  }
  planePoint(r, p0, n) {
    const dn = r.d.getComponent(n);
    if (Math.abs(dn) < 1e-6) return null;
    const t = (p0[n] - r.o.getComponent(n)) / dn;
    if (t < 0) return null;
    const p = r.o.clone().add(r.d.clone().multiplyScalar(t));
    return [p.x, p.y, p.z];
  }

  updateDrag(ev) {
    const d = this.drag, app = this.app, info = d.info;
    const r = this.vp.docRay(ev);
    const free = ev.shiftKey;
    let ops = []; // [{axis, delta, faceCoord(s)}]
    if (info.kind === 'face' || info.kind === 'move') {
      const t = this.lineParam(r, info.base, info.axis);
      if (t === null) return;
      ops.push({ axis: info.axis, delta: t - d.start });
    } else {
      const p = this.planePoint(r, info.base, d.plane);
      if (!p) return;
      const [u, v] = others(d.plane);
      const du = p[u] - d.start[u], dv = p[v] - d.start[v];
      if (info.kind === 'corner') { ops.push({ axis: u, delta: du }); ops.push({ axis: v, delta: dv }); }
      else {
        // body / free drag: lock to the dominant axis once moved a little
        const px = Math.hypot(ev.clientX - d.x0, ev.clientY - d.y0);
        if (!d.lock && px > 8) d.lock = Math.abs(du) >= Math.abs(dv) ? u : v;
        if (ev.altKey || info.kind === 'free') { ops.push({ axis: u, delta: du }); ops.push({ axis: v, delta: dv }); }
        else if (d.lock !== null) ops.push({ axis: d.lock, delta: d.lock === u ? du : dv });
      }
    }
    // snapping
    const base = d.base;
    const moving = new Set(d.ids);
    const selBoxes = d.ids.map(id => bbox(base.parts.find(p => p.id === id)));
    const sMin = [0, 1, 2].map(i => Math.min(...selBoxes.map(b => b.min[i])));
    const sMax = [0, 1, 2].map(i => Math.max(...selBoxes.map(b => b.max[i])));
    const notes = [];
    for (const op of ops) {
      const a = op.axis;
      let faces;
      if (info.kind === 'face') faces = [info.side > 0 ? sMax[a] : sMin[a]];
      else if (info.kind === 'corner') faces = [info.sides[a] > 0 ? sMax[a] : sMin[a]];
      else faces = [sMin[a], sMax[a]];
      op.delta = free ? Math.round(op.delta) : this.snap(base, moving, a, faces, op.delta, info.base, notes);
    }
    app.doc = clone(base);
    let affected = new Set();
    for (const op of ops) {
      if (!op.delta) continue;
      let m;
      if (info.kind === 'face') m = moveFace(app.doc, d.ids[0], op.axis, info.side, op.delta, app.state.connected);
      else if (info.kind === 'corner') m = moveFace(app.doc, d.ids[0], op.axis, info.sides[op.axis], op.delta, app.state.connected);
      else m = moveParts(app.doc, d.ids, op.axis, op.delta, app.state.connected);
      for (const id of [...m.moved, ...m.stretched]) if (!moving.has(id)) affected.add(id);
    }
    d.ops = ops;
    app.dragUpdate(affected);
    // tooltip
    const parts = d.ids.map(id => app.byId(id));
    const txt = ops.map(o => `${AXIS_NAME[o.axis]} ${o.delta >= 0 ? '+' : ''}${round(o.delta)}`).join('  ');
    let extra = '';
    if (parts.length === 1 && (info.kind === 'face' || info.kind === 'corner')) {
      const b = bbox(parts[0]);
      extra = ' · ' + ops.map(o => `${['W', 'D', 'H'][o.axis]} ${round(b.max[o.axis] - b.min[o.axis])}`).join(' ');
    }
    const aff = affected.size ? ` · ${affected.size} connected part${affected.size > 1 ? 's' : ''} follow` : '';
    this.tip.textContent = `${txt} mm${extra}${aff}${notes.length ? ' · snapped to ' + notes[0] : ''}`;
    const rr = this.vp.canvas.getBoundingClientRect();
    this.tip.style.transform = `translate(${ev.clientX - rr.left + 16}px, ${ev.clientY - rr.top + 16}px)`;
    this.tip.hidden = false;
  }
  snap(base, moving, a, faces, delta, ref, notes) {
    const thr = this.vp.mmPerPx(ref) * 9;
    let best = null;
    for (const p of base.parts) {
      if (moving.has(p.id) || p.hidden) continue;
      const b = bbox(p);
      for (const c of [b.min[a], b.max[a]]) for (const f of faces) {
        const dd = c - (f + delta);
        if (Math.abs(dd) < thr && (!best || Math.abs(dd) < Math.abs(best.dd))) best = { dd, name: p.name };
      }
    }
    if (best) { notes.push(best.name); return round(delta + best.dd); }
    const step = this.app.state.snapStep || 1;
    return Math.round(delta / step) * step;
  }
  endDrag(ev) {
    const d = this.drag;
    this.drag = null;
    this.tip.hidden = true;
    this.vp.controls.enabled = true;
    this.app.state.dragging = false;
    this.app.setLabelsVisible(true);
    if (!d.ops || d.ops.every(o => !o.delta)) { this.app.doc = d.base; this.app.changed(true); return; }
    this.app.commitDrag(d.base, { ...d.info, ids: d.ids, ops: d.ops });
  }
}

const TOOL_HINT = {
  shelf: 'Shelf: point inside a bay (on a side, divider or back panel) at the height you want.',
  divider: 'Divider: point between two shelves at the position you want.',
  beam: 'Beam: point at a face; a 40 x 40 batten spans to the nearest boards either side.',
  box: 'Block: click a face to place a 100 mm block against it.',
  hole: 'Hole: click a board face to drill through it.',
  load: 'Load block: click the top of a shelf to put a load across it (resize it for a patch load).',
  pointload: 'Point load: click where the force acts.',
  support: 'Fixing: click where the unit is fixed to the wall (a pinned support).',
  measure: 'Measure: click two points. Corners and mid-edges snap.',
  split: 'Split: click a part where it should be cut in two.',
};

function mergeGeoms(gs) {
  const pos = [];
  for (const g of gs) {
    const n = g.index ? g.toNonIndexed() : g;
    pos.push(...n.attributes.position.array);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}
export { TOOL_HINT, AXIS_NAME };

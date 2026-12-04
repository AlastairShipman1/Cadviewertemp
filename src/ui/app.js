// Application state, history, rendering glue and keyboard handling.
import { Viewport } from '../view/viewport.js';
import { Interact, TOOL_HINT } from '../view/interact.js';
import { bbox, clone, isBoard, round, translate, defaultFE } from '../model/doc.js';
import { moveParts, moveFace, deleteParts, duplicate, gaps } from '../model/ops.js';
import { cabinetDoc } from '../model/cabinet.js';
import { runAnalysis } from '../fe/run.js';
import * as Panels from './panels.js';
import { ICONS } from './icons.js';

const STORE = 'cabinet-designer.doc.v2'; // v2: the starting design became the ledge + steel cabinet
const OLD_STORE = 'cabinet-designer.doc.v1';
const VSTORE = 'cabinet-designer.variants.v1';
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};

export const TOOLS = [
  { id: 'select', label: 'Select', key: 'V' },
  { id: 'shelf', label: 'Shelf', key: 'S' },
  { id: 'divider', label: 'Divider', key: 'D' },
  { id: 'beam', label: 'Beam', key: 'B' },
  { id: 'box', label: 'Block', key: 'K' },
  { id: 'hole', label: 'Hole', key: 'H' },
  { id: 'split', label: 'Split', key: 'X' },
  { id: 'measure', label: 'Measure', key: 'M' },
  { sep: true },
  { id: 'load', label: 'Load block', key: 'L' },
  { id: 'pointload', label: 'Point load', key: 'P' },
  { id: 'support', label: 'Fixing', key: 'F' },
];

export class App {
  constructor() {
    const $ = id => document.getElementById(id);
    this.$ = $;
    this.variants = store.get(VSTORE) || [];
    this.doc = this.load();
    this.undo = [];
    this.redo = [];
    this.state = { selection: [], hover: null, tool: 'select', connected: true, snapStep: 5, showCuts: true, feView: false, hideLoads: false, showDims: true, tab: 'inspect', feMode: 'disp', feScale: null, autoFE: false };
    this.settings = { thickness: 18, section: 40, diameter: 35, mass: 20, force: 200, material: 'mdf', beamMaterial: 'pine' };
    this.results = null;
    this.resultsStale = false;
    this.compare = null;
    this.vp = new Viewport($('c'), $('overlay'));
    this.interact = new Interact(this);
    this.buildToolbar();
    this.bindChrome();
    this.applyTheme();
    this.changed(true);
    this.vp.setRoom(this.doc);
    this.view('iso');
    Panels.mountTabs(this);
  }

  load() {
    // keep a design from the earlier starting model as a saved version instead of losing it
    const old = store.get(OLD_STORE);
    if (old && old.parts && !store.get(STORE)) {
      this.variants.unshift({ name: 'Earlier design (first cabinet model)', t: Date.now(), doc: old });
      store.set(VSTORE, this.variants);
      try { localStorage.removeItem(OLD_STORE); } catch {}
    }
    const d = store.get(STORE);
    if (d && d.parts && d.version === 1) { d.fe = Object.assign(defaultFE(), d.fe || {}); d.loads ||= []; d.supports ||= []; d.hiddenGroups ||= []; return d; }
    return cabinetDoc();
  }
  save() { store.set(STORE, this.doc); }

  byId(id) { return this.doc.parts.find(p => p.id === id); }
  item(id) { return this.byId(id) || this.doc.loads.find(l => l.id === id) || this.doc.supports.find(s => s.id === id); }
  selectedParts() { return this.state.selection.map(id => this.byId(id)).filter(Boolean); }
  toolSettings() { return this.settings; }

  // ---------- history ----------
  checkpoint() {
    this.undo.push(JSON.stringify(this.doc));
    if (this.undo.length > 200) this.undo.shift();
    this.redo = [];
  }
  undoSilently() { const s = this.undo.pop(); if (s) this.doc = JSON.parse(s); }
  doUndo() {
    const s = this.undo.pop();
    if (!s) return this.toast('Nothing to undo');
    this.redo.push(JSON.stringify(this.doc));
    this.doc = JSON.parse(s);
    this.state.selection = this.state.selection.filter(id => this.item(id));
    this.lastOp = null;
    this.changed();
  }
  doRedo() {
    const s = this.redo.pop();
    if (!s) return this.toast('Nothing to redo');
    this.undo.push(JSON.stringify(this.doc));
    this.doc = JSON.parse(s);
    this.state.selection = this.state.selection.filter(id => this.item(id));
    this.changed();
  }

  /** Call after any document change. */
  changed(initial) {
    this.vp.sync(this.doc, this.state);
    this.interact.rebuildHandles();
    this.refreshDims();
    Panels.renderTree(this);
    Panels.renderPanel(this);
    this.renderToolbar();
    this.$('docName').value = this.doc.name;
    if (!initial) {
      this.save();
      if (this.results) { this.resultsStale = true; Panels.renderPanel(this); }
      if (this.state.autoFE && this.state.feView) this.scheduleFE();
    }
  }
  dragUpdate(affected) {
    this.state.affected = affected;
    this.vp.sync(this.doc, this.state);
    this.interact.rebuildHandles();
    this.highlightAffected(affected);
    Panels.renderPanel(this, true);
  }
  highlightAffected(ids) {
    for (const [id, e] of this.vp.meshById) {
      if (ids && ids.has(id) && e.mesh.material.emissive) {
        e.mesh.material = this.vp.material(e.mesh.material.color.getStyle(), { hover: true });
      }
    }
  }
  commitDrag(base, op) {
    this.undo.push(JSON.stringify(base));
    this.redo = [];
    this.lastOp = { base, op };
    this.state.affected = null;
    this.changed();
    this.showLastOp();
  }
  showLastOp() {
    const lo = this.lastOp;
    const el = this.$('lastop');
    if (!lo || lo.op.ops.length !== 1) { el.hidden = true; return; }
    el.hidden = false;
    this.$('lastopVal').value = round(lo.op.ops[0].delta);
  }
  /** Re-apply the last drag with an exact distance typed in the status bar. */
  redoLastOp(v) {
    const lo = this.lastOp;
    if (!lo || !isFinite(v)) return;
    const { op } = lo;
    this.doc = clone(lo.base);
    const o = op.ops[0];
    if (op.kind === 'face') moveFace(this.doc, op.ids[0], o.axis, op.side, v, this.state.connected);
    else if (op.kind === 'corner') moveFace(this.doc, op.ids[0], o.axis, op.sides[o.axis], v, this.state.connected);
    else moveParts(this.doc, op.ids, o.axis, v, this.state.connected);
    o.delta = v;
    this.changed();
    this.toast(`Moved ${v} mm`);
  }

  // ---------- selection ----------
  select(ids, add) {
    let s = add ? [...this.state.selection] : [];
    for (const id of ids) {
      const i = s.indexOf(id);
      if (add && i >= 0) s.splice(i, 1); else if (i < 0) s.push(id);
    }
    this.state.selection = s;
    if (s.length && this.state.tab !== 'inspect' && this.state.tab !== 'analysis') this.state.tab = 'inspect';
    this.vp.sync(this.doc, this.state);
    this.interact.rebuildHandles();
    this.refreshDims();
    Panels.renderTree(this);
    Panels.renderPanel(this);
    this.renderToolbar();
  }
  setHover(id) {
    if (this.state.hover === id) return;
    this.state.hover = id;
    this.vp.sync(this.doc, this.state);
    if (this.state.tool === 'select') {
      const p = id && this.byId(id);
      this.hint(p ? `${p.name} · ${p.size ? Panels.sizeText(p) : ''}${p.notes ? ' · ' + p.notes : ''}` : 'Click a part to select it. Drag handles to reshape; drag a selected part to move it. Shift-click adds to the selection.');
    }
  }
  setTool(t) {
    this.state.tool = t;
    this.interact.clearPreview();
    if (t !== 'measure') { this.interact.measure = null; this.showMeasure(null); }
    this.interact.splitAxis = null;
    this.vp.canvas.style.cursor = t === 'select' ? '' : 'crosshair';
    this.interact.rebuildHandles();
    this.refreshDims();
    this.renderToolbar();
    this.hint(TOOL_HINT[t] || 'Click a part to select it.');
    Panels.renderPanel(this);
  }

  // ---------- dimension labels ----------
  setLabelsVisible(v) { this.vp.overlay.style.visibility = v ? '' : 'hidden'; }
  refreshDims() {
    const labels = [];
    for (const o of this.dimLines || []) this.vp.helpers.remove(o);
    this.dimLines = [];
    const parts = this.selectedParts();
    if (this.measureLabels) labels.push(...this.measureLabels);
    if (this.state.showDims && this.state.tool === 'select' && parts.length === 1 && !this.state.feView && parts[0].kind !== 'path') {
      const P = parts[0];
      const b = bbox(P);
      this.vp.labelCenter = b.min.map((v, i) => (v + b.max[i]) / 2);
      // sizes along the three edges nearest the viewer
      for (let a = 0; a < 3; a++) {
        const c = b.min.map((v, i) => (v + b.max[i]) / 2);
        const at = [[c[0], b.min[1], b.max[2]], [b.max[0], c[1], b.max[2]], [b.max[0], b.min[1], c[2]]][a];
        const len = round(b.max[a] - b.min[a]);
        const lab = this.dimLabel(`${['W', 'D', 'H'][a]} ${len}`, at, 'size', len, v => {
          this.checkpoint();
          moveFace(this.doc, P.id, a, 1, v - len, this.state.connected);
          this.changed();
        });
        // keep size tags off the part itself so it can still be grabbed
        Object.assign(lab, [{ dy: -22 }, { dx: 44, dy: -22 }, { dx: 48 }][a]);
        labels.push(lab);
      }
      if (!P.locked) for (const g of gaps(this.doc, P)) {
        const a = g.axis;
        const mid = g.at.slice(); mid[a] = (g.from + g.to) / 2;
        const gap = round(g.gap);
        labels.push(this.dimLabel(`${gap}`, mid, 'xyz'[a], gap, v => {
          this.checkpoint();
          moveParts(this.doc, [P.id], a, g.side > 0 ? gap - v : v - gap, this.state.connected);
          this.changed();
        }, `Gap to ${g.part.name}. Click to type a new gap.`));
        const p0 = g.at.slice(); p0[a] = g.from;
        const p1 = g.at.slice(); p1[a] = g.to;
        this.dimLines.push(Panels.dimLine(p0, p1, ['#d1452f', '#2f9e8f', '#1f5fa8'][a]));
      }
    }
    for (const o of this.dimLines) this.vp.helpers.add(o);
    this.vp.setLabels(labels);
  }
  dimLabel(text, at, cls, value, onSet, title) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'dim ' + cls;
    el.textContent = text;
    el.title = title || 'Click to type an exact size';
    el.addEventListener('pointerdown', e => e.stopPropagation());
    el.addEventListener('click', e => {
      e.stopPropagation();
      if (!onSet) return;
      const inp = document.createElement('input');
      inp.value = value;
      inp.inputMode = 'decimal';
      el.textContent = '';
      el.appendChild(inp);
      inp.focus(); inp.select();
      let finished = false;
      const done = ok => {
        if (finished) return;
        finished = true;
        if (ok) { const v = Panels.evalExpr(inp.value); if (v !== null && v !== value) return onSet(v); }
        this.refreshDims();
      };
      inp.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter') done(true); if (ev.key === 'Escape') done(false); });
      inp.addEventListener('blur', () => done(true), { once: true });
    }, { once: false });
    return { el, at };
  }
  showMeasure(m) {
    this.measureLabels = null;
    if (this.measureLine) { this.vp.helpers.remove(this.measureLine); this.measureLine = null; }
    if (m && m.a && m.b) {
      const d = m.b.map((v, i) => v - m.a[i]);
      const L = Math.hypot(...d);
      const mid = m.a.map((v, i) => (v + m.b[i]) / 2);
      const el = this.dimLabel(`${round(L)} mm  (Δx ${round(d[0])}, Δy ${round(d[1])}, Δz ${round(d[2])})`, mid, 'meas', null, null, 'Measured distance');
      this.measureLabels = [el];
      this.measureLine = Panels.dimLine(m.a, m.b, '#1d2327');
      this.vp.helpers.add(this.measureLine);
      this.hint(`Distance ${round(L)} mm. Click again to start a new measurement.`);
    } else if (m && m.a) this.hint('Now click the second point.');
    this.refreshDims();
  }

  // ---------- toolbar and chrome ----------
  buildToolbar() {
    const host = this.$('tools');
    const mk = (html, title, fn, id) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'tb'; b.innerHTML = html; b.title = title;
      if (id) b.dataset.id = id;
      b.addEventListener('click', fn);
      host.appendChild(b);
      return b;
    };
    const sep = () => { const s = document.createElement('span'); s.className = 'sep'; host.appendChild(s); };
    for (const t of TOOLS) {
      if (t.sep) { sep(); continue; }
      mk(`${ICONS[t.id] || ''}<span>${t.label}</span><kbd>${t.key}</kbd>`, `${t.label} (${t.key})`, () => this.setTool(t.id), t.id);
    }
    sep();
    this.btnUndo = mk(`${ICONS.undo}<span class="opt">Undo</span>`, 'Undo (Ctrl+Z)', () => this.doUndo());
    this.btnRedo = mk(`${ICONS.redo}<span class="opt">Redo</span>`, 'Redo (Ctrl+Shift+Z)', () => this.doRedo());
    sep();
    this.btnAnalyse = mk(`${ICONS.analyse}<span>Analyse</span>`, 'Run the structural analysis', () => { this.state.tab = 'analysis'; Panels.renderPanel(this); Panels.renderTabs(this); this.runFE(); });
  }
  renderToolbar() {
    for (const b of this.$('tools').querySelectorAll('button[data-id]')) b.setAttribute('aria-pressed', String(b.dataset.id === this.state.tool));
    this.btnUndo.disabled = !this.undo.length;
    this.btnRedo.disabled = !this.redo.length;
  }
  bindChrome() {
    const $ = this.$;
    for (const b of document.querySelectorAll('[data-view]')) b.addEventListener('click', () => this.view(b.dataset.view));
    $('optsBtn').addEventListener('click', () => { const o = $('viewopts'); o.classList.toggle('open'); $('optsBtn').setAttribute('aria-expanded', o.classList.contains('open')); });
    $('vXray').addEventListener('change', e => { this.vp.xray = e.target.checked; this.vp.mats.clear(); this.vp.sync(this.doc, this.state); });
    $('vCuts').addEventListener('change', e => { this.state.showCuts = e.target.checked; this.vp.sync(this.doc, this.state); });
    $('vLoads').addEventListener('change', e => { this.state.hideLoads = !e.target.checked; this.vp.sync(this.doc, this.state); });
    $('vRoom').addEventListener('change', e => { this.vp.room.visible = e.target.checked; this.vp.grid.visible = e.target.checked; });
    $('vDims').addEventListener('change', e => { this.state.showDims = e.target.checked; this.refreshDims(); });
    const sec = () => {
      const a = +$('vCutAxis').value, v = +$('vCut').value;
      const all = this.doc.parts.filter(isBoard).map(bbox);
      const lo = Math.min(...all.map(b => b.min[a])) - 30, hi = Math.max(...all.map(b => b.max[a])) + 30;
      this.vp.setSection(a, lo + (hi - lo) * v / 100, v < 100);
    };
    $('vCut').addEventListener('input', sec);
    $('vCutAxis').addEventListener('change', sec);
    $('connected').addEventListener('change', e => { this.state.connected = e.target.checked; });
    $('snap').addEventListener('change', e => { this.state.snapStep = +e.target.value; });
    $('lastopVal').addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') { const v = Panels.evalExpr(e.target.value); if (v !== null) this.redoLastOp(v); e.target.blur(); } });
    $('docName').addEventListener('change', e => { this.checkpoint(); this.doc.name = e.target.value || 'Untitled'; this.changed(); });
    $('treeSearch').addEventListener('input', () => Panels.renderTree(this));
    window.addEventListener('keydown', e => this.onKey(e));
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.applyTheme());
    new MutationObserver(() => this.applyTheme()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }
  applyTheme() {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;visibility:hidden;background:var(--bg);color:var(--panel)';
    document.body.appendChild(probe);
    const cs = getComputedStyle(probe);
    this.vp.setTheme(cs.backgroundColor, cs.color);
    probe.remove();
  }
  view(v) {
    const parts = this.doc.parts.filter(p => isBoard(p) && !p.hidden);
    const bs = (parts.length ? parts : this.doc.parts).map(bbox);
    if (!bs.length) return this.vp.frame({ min: [0, 0, 0], max: [1000, 400, 1000] }, v);
    this.vp.frame({ min: [0, 1, 2].map(i => Math.min(...bs.map(b => b.min[i]))), max: [0, 1, 2].map(i => Math.max(...bs.map(b => b.max[i]))) }, v);
  }
  /** Views of the whole model for the joinery pack: [{label, jpeg (binary string), w, h}]. */
  joinerViews() {
    const st = this.state, saved = { sel: st.selection, hover: st.hover, fe: st.feView };
    st.selection = []; st.hover = null; st.feView = false;
    this.vp.sync(this.doc, st); this.interact.rebuildHandles(); this.showFE();
    const parts = this.doc.parts.filter(p => isBoard(p) && !p.hidden);
    const bs = (parts.length ? parts : this.doc.parts).map(bbox);
    const box = { min: [0, 1, 2].map(i => Math.min(...bs.map(b => b.min[i]))), max: [0, 1, 2].map(i => Math.max(...bs.map(b => b.max[i]))) };
    const shots = [['3D view', 'iso', 1200, 860], ['Front', 'front', 800, 800], ['Side', 'right', 800, 800]];
    const out = [];
    try {
      for (const [label, dir, w, h] of shots) out.push({ label, w, h, jpeg: atob(this.vp.snapshot(box, dir, w, h).split(',')[1]) });
    } finally {
      Object.assign(st, { selection: saved.sel, hover: saved.hover, feView: saved.fe });
      this.vp.sync(this.doc, st); this.interact.rebuildHandles(); this.showFE(); this.refreshDims();
    }
    return out;
  }
  frameSelection() {
    const bs = this.selectedParts().map(bbox);
    if (!bs.length) return this.view('iso');
    const min = [0, 1, 2].map(i => Math.min(...bs.map(b => b.min[i]))), max = [0, 1, 2].map(i => Math.max(...bs.map(b => b.max[i])));
    const cam = this.vp.camera.position.clone().sub(this.vp.controls.target).normalize();
    const inv = this.vp.root.quaternion.clone().invert();
    cam.applyQuaternion(inv);
    this.vp.frame({ min, max }, [cam.x, cam.y, cam.z]);
  }

  hint(t) { this.$('hint').textContent = t; }
  toast(t, ms = 2600) {
    const el = this.$('toast');
    el.textContent = t; el.hidden = false;
    clearTimeout(this._toast);
    this._toast = setTimeout(() => { el.hidden = true; }, ms);
  }

  onKey(e) {
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    const k = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    if (mod && k === 'z') { e.preventDefault(); return e.shiftKey ? this.doRedo() : this.doUndo(); }
    if (mod && k === 'y') { e.preventDefault(); return this.doRedo(); }
    if (mod && k === 'd') { e.preventDefault(); return this.duplicateSel(); }
    if (mod && k === 'a') { e.preventDefault(); return this.select(this.doc.parts.filter(p => !p.hidden).map(p => p.id)); }
    if (mod) return;
    if (k === 'escape') {
      if (this.state.tool !== 'select') this.setTool('select'); else this.select([]);
      return;
    }
    if (k === 'delete' || k === 'backspace') { e.preventDefault(); return this.deleteSel(); }
    if (this.state.tool === 'split' && ['x', 'y', 'z'].includes(k)) { this.interact.splitAxis = 'xyz'.indexOf(k); return; }
    if (k === 'f' && e.shiftKey) return this.frameSelection();
    const t = TOOLS.find(t => t.key && t.key.toLowerCase() === k);
    if (t) return this.setTool(t.id);
    const views = { 1: 'front', 2: 'left', 3: 'top', 4: 'back', 0: 'iso' };
    if (views[k]) return this.view(views[k]);
    // nudge
    const nud = { arrowleft: [0, -1], arrowright: [0, 1], arrowup: [2, 1], arrowdown: [2, -1], pageup: [1, 1], pagedown: [1, -1] }[k];
    if (nud && this.state.selection.length) {
      e.preventDefault();
      const ids = this.selectedParts().map(p => p.id);
      if (!ids.length) return;
      const step = (e.shiftKey ? 10 : 1) * this.state.snapStep;
      this.checkpoint();
      const base = JSON.parse(this.undo[this.undo.length - 1]);
      moveParts(this.doc, ids, nud[0], nud[1] * step, this.state.connected);
      this.lastOp = { base, op: { kind: 'move', ids, ops: [{ axis: nud[0], delta: nud[1] * step }] } };
      this.changed();
      this.showLastOp();
    }
  }
  deleteSel() {
    const ids = this.state.selection;
    if (!ids.length) return;
    this.checkpoint();
    deleteParts(this.doc, ids);
    this.state.selection = [];
    this.changed();
    this.toast(`Deleted ${ids.length} item${ids.length > 1 ? 's' : ''}. Ctrl+Z to undo.`);
  }
  duplicateSel() {
    const ids = this.selectedParts().map(p => p.id);
    if (!ids.length) return;
    this.checkpoint();
    const out = duplicate(this.doc, ids);
    this.changed();
    this.select(out);
  }

  // ---------- analysis ----------
  scheduleFE() {
    clearTimeout(this._fe);
    this._fe = setTimeout(() => this.runFE(), 400);
  }
  async runFE() {
    if (this.feBusy) { this.feAgain = true; return; }
    this.feBusy = true;
    const busy = this.$('busy');
    busy.hidden = false;
    const t0 = performance.now();
    const res = await runAnalysis(this.doc, (f, msg) => { this.$('busyBar').style.width = (f * 100).toFixed(0) + '%'; this.$('busyMsg').textContent = msg || 'Analysing'; });
    busy.hidden = true;
    this.feBusy = false;
    res.elapsed = performance.now() - t0;
    this.results = res;
    this.resultsStale = false;
    if (!res.ok) this.toast(res.error || 'Analysis failed', 5000);
    this.state.feView = res.ok;
    if (this.state.feScale === null && res.ok) this.state.feScale = autoScale(res, this.doc);
    this.showFE();
    this.state.tab = 'analysis';
    Panels.renderTabs(this);
    Panels.renderPanel(this);
    if (this.feAgain) { this.feAgain = false; this.runFE(); }
  }
  showFE() {
    const on = this.state.feView && this.results && this.results.ok;
    this.vp.sync(this.doc, this.state);
    this.interact.rebuildHandles();
    this.refreshDims();
    const vmax = on ? this.vp.showResults(this.results, this.state.feScale ?? autoScale(this.results, this.doc), this.state.feMode) : this.vp.showResults(null);
    Panels.renderLegend(this, on ? vmax : null);
  }
}

export function autoScale(res, doc) {
  if (!res.maxDisp) return 1;
  // show the largest movement as about 60 mm on screen-scale
  return Math.max(1, Math.round(60 / res.maxDisp));
}

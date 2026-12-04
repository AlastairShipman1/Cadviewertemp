// Side panels: parts tree, inspector, analysis, versions, cut list, file.
import * as THREE from 'three';
import { GROUPS, bbox, clone, fmtSize, partColor, isBoard, round, makePart, emptyDoc, defaultFE, newId } from '../model/doc.js';
import { MATERIALS, MATERIAL_KEYS } from '../fe/materials.js';
import { moveParts, moveFace, merge, group, ungroup, distribute, mirror, rotate90, duplicate, byId } from '../model/ops.js';
import { cabinetDoc, parseDesign } from '../model/cabinet.js';
import { toScad, cutList, cutListCSV } from '../model/export.js';
import { quotePdf, dxfZip } from '../export/pack.js';
import { isPanel } from '../export/panels.js';
import { colormap } from '../view/viewport.js';
import { ICONS } from './icons.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const sizeText = p => fmtSize(p);
const AX = ['x', 'y', 'z'];
const num = v => (Math.round(v * 10) / 10).toString();

/** Arithmetic: numbers, + - * / and brackets. Returns null if invalid. */
export function evalExpr(str) {
  const s = String(str).replace(/\s+/g, '').replace(/,/g, '.');
  let i = 0;
  const peek = () => s[i];
  function expr() { let v = term(); while (peek() === '+' || peek() === '-') { const o = s[i++]; const r = term(); v = o === '+' ? v + r : v - r; } return v; }
  function term() { let v = fac(); while (peek() === '*' || peek() === '/' || peek() === 'x') { const o = s[i++]; const r = fac(); v = o === '/' ? v / r : v * r; } return v; }
  function fac() {
    if (peek() === '-') { i++; return -fac(); }
    if (peek() === '+') { i++; return fac(); }
    if (peek() === '(') { i++; const v = expr(); if (s[i++] !== ')') throw 0; return v; }
    const m = /^\d*\.?\d+(e[+-]?\d+)?/i.exec(s.slice(i));
    if (!m) throw 0;
    i += m[0].length;
    return parseFloat(m[0]);
  }
  try { const v = expr(); if (i !== s.length || !isFinite(v)) return null; return v; } catch { return null; }
}

export function dimLine(a, b, color) {
  const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...a), new THREE.Vector3(...b)]);
  const l = new THREE.Line(g, new THREE.LineDashedMaterial({ color, dashSize: 12, gapSize: 6, depthTest: false }));
  l.computeLineDistances();
  l.renderOrder = 8;
  return l;
}

// ---------- tabs ----------
const TABS = [['parts', 'Parts', true], ['inspect', 'Edit'], ['analysis', 'Analysis'], ['versions', 'Versions'], ['cutlist', 'Cut list'], ['file', 'File']];
export function mountTabs(app) {
  renderTabs(app);
  const mq = matchMedia('(max-width: 820px)');
  const place = () => {
    const tree = document.getElementById('treeHost');
    if (mq.matches && app.state.tab === 'parts') { const h = document.getElementById('panelHost'); if (tree.parentElement !== h) { h.innerHTML = ''; h.appendChild(tree); } }
    else document.getElementById('left').appendChild(tree);
    if (!mq.matches && app.state.tab === 'parts') { app.state.tab = 'inspect'; renderTabs(app); renderPanel(app); }
  };
  mq.addEventListener('change', () => { renderTabs(app); place(); });
  app.placeTree = place;
}
export function renderTabs(app) {
  const host = document.getElementById('tabs');
  const mobile = matchMedia('(max-width: 820px)').matches;
  host.innerHTML = TABS.filter(t => !t[2] || mobile).map(([id, label]) =>
    `<button type="button" role="tab" data-tab="${id}" aria-selected="${app.state.tab === id}">${label}</button>`).join('');
  for (const b of host.querySelectorAll('button')) b.addEventListener('click', () => {
    app.state.tab = b.dataset.tab;
    renderTabs(app);
    renderPanel(app);
  });
}

// ---------- tree ----------
export function renderTree(app) {
  const host = document.getElementById('tree');
  const q = (document.getElementById('treeSearch').value || '').toLowerCase();
  const sel = new Set(app.state.selection);
  const hidden = new Set(app.doc.hiddenGroups);
  const byGroup = {};
  for (const p of app.doc.parts) {
    if (q && !p.name.toLowerCase().includes(q)) continue;
    (byGroup[p.group] ||= []).push(p);
  }
  let html = '';
  for (const g of Object.keys(GROUPS)) {
    const list = byGroup[g];
    if (!list) continue;
    const off = hidden.has(g);
    html += `<div class="grp"><div class="grp-h" data-g="${g}"><button class="eye" type="button" data-geye="${g}" title="${off ? 'Show' : 'Hide'} ${esc(GROUPS[g].label)}">${off ? ICONS.eyeOff : ICONS.eye}</button><span>${esc(GROUPS[g].label)}</span><span class="n">${list.length}</span></div>`;
    for (const p of list) {
      html += `<div class="row${sel.has(p.id) ? ' sel' : ''}${p.hidden || off ? ' faded' : ''}" data-id="${p.id}"><span class="sw" style="background:${esc(partColor(p))}"></span><span class="nm" title="${esc(p.name)}">${esc(p.name)}</span>${p.locked ? `<span class="muted" title="Locked">${ICONS.lock.replace('<svg', '<svg width="13" height="13"')}</span>` : ''}<button class="eye" type="button" data-eye="${p.id}" title="${p.hidden ? 'Show' : 'Hide'}">${p.hidden ? ICONS.eyeOff : ICONS.eye}</button></div>`;
    }
    html += '</div>';
  }
  if (app.doc.loads.length || app.doc.supports.length) {
    html += `<div class="grp"><div class="grp-h"><span>Point loads and fixings</span><span class="n">${app.doc.loads.length + app.doc.supports.length}</span></div>`;
    for (const l of [...app.doc.loads, ...app.doc.supports]) html += `<div class="row${sel.has(l.id) ? ' sel' : ''}" data-id="${l.id}"><span class="sw" style="background:${l.F ? '#d1452f' : '#2f9e8f'}"></span><span class="nm">${esc(l.name)}${l.F ? ` · ${num(Math.hypot(...l.F))} N` : ''}</span></div>`;
    html += '</div>';
  }
  host.innerHTML = html || '<p class="muted small">No parts match.</p>';
  host.onclick = e => {
    const ge = e.target.closest('[data-geye]');
    if (ge) {
      const g = ge.dataset.geye, hg = new Set(app.doc.hiddenGroups);
      hg.has(g) ? hg.delete(g) : hg.add(g);
      app.doc.hiddenGroups = [...hg];
      app.changed();
      return;
    }
    const eye = e.target.closest('[data-eye]');
    if (eye) { const p = app.byId(eye.dataset.eye); p.hidden = !p.hidden; app.changed(); return; }
    const row = e.target.closest('.row');
    if (row) app.select([row.dataset.id], e.shiftKey || e.metaKey || e.ctrlKey);
  };
  host.ondblclick = e => { if (e.target.closest('.row')) app.frameSelection(); };
}

// ---------- panel dispatch ----------
export function renderPanel(app, light) {
  const host = document.getElementById('panelHost');
  const tab = app.state.tab;
  if (light && tab !== 'inspect') return;
  if (tab === 'parts') { app.placeTree && app.placeTree(); return; }
  if (document.getElementById('treeHost').parentElement === host) document.getElementById('left').appendChild(document.getElementById('treeHost'));
  if (tab === 'inspect') return renderInspector(app, host);
  if (tab === 'analysis') return renderAnalysis(app, host);
  if (tab === 'versions') return renderVersions(app, host);
  if (tab === 'cutlist') return renderCutList(app, host);
  if (tab === 'file') return renderFile(app, host);
}

function field(label, id, value, cls = '', attrs = '') {
  return `<label class="fld ${cls}"><span>${label}</span><input id="${id}" value="${esc(value)}" inputmode="decimal" ${attrs}></label>`;
}
function bindExpr(host, id, fn) {
  const el = host.querySelector('#' + id);
  if (!el) return;
  const go = () => { const v = evalExpr(el.value); if (v === null) { el.value = el.defaultValue; return; } if (String(v) !== el.defaultValue) fn(v); };
  el.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
  el.addEventListener('change', go);
}
function edit(app, fn) { app.checkpoint(); fn(); app.changed(); }

// ---------- inspector ----------
function renderInspector(app, host) {
  const sel = app.state.selection.map(id => app.item(id)).filter(Boolean);
  if (!sel.length) return renderOverview(app, host);
  const parts = sel.filter(x => x.size);
  if (sel.length === 1 && sel[0].F) return renderLoad(app, host, sel[0]);
  if (sel.length === 1 && sel[0].type) return renderSupport(app, host, sel[0]);
  if (parts.length === 1) return renderPart(app, host, parts[0]);
  return renderMulti(app, host, parts);
}

function renderOverview(app, host) {
  const boards = app.doc.parts.filter(isBoard);
  const bs = boards.map(bbox);
  const size = bs.length ? [0, 1, 2].map(i => round(Math.max(...bs.map(b => b.max[i])) - Math.min(...bs.map(b => b.min[i])))) : [0, 0, 0];
  const kg = boards.reduce((s, p) => s + weight(p), 0);
  host.innerHTML = `
    <h2>Design</h2>
    <div class="kv"><span class="muted">Overall</span><b class="mono">${size.join(' × ')} mm</b><span class="muted">Boards</span><b>${boards.length}</b><span class="muted">Board weight</span><b>${kg.toFixed(1)} kg</b></div>
    <h3>How to use it</h3>
    <ul class="small" style="padding-left:18px;margin:0;line-height:1.6">
      <li><b>Click</b> a part to select it. Its sizes (blue) and gaps to its neighbours (coloured) appear on the model: click any of them to type an exact number.</li>
      <li><b>Drag</b> a coloured square to push or pull that face, a white ball at a corner to resize in two directions, an arrow to move along one axis, or the part itself to slide it.</li>
      <li>With <b>Move connected</b> on, boards touching the one you move stretch or follow, so the cabinet stays joined.</li>
      <li>Type a number in <b>Last move</b> (bottom bar) to redo the last drag by an exact distance.</li>
      <li><b>Shelf</b>, <b>Divider</b> and <b>Beam</b> fill the space you point at, up to the nearest boards.</li>
      <li><b>Merge</b> two boards into one, <b>Split</b> one into two, <b>Hole</b> drills through a board.</li>
      <li><b>Analyse</b> checks how much it bends and how hard it works, with self weight, the reference items' weights, load blocks and point loads.</li>
      <li>Save a <b>Version</b> before trying a what-if, then compare.</li>
    </ul>
    <h3>Keys</h3>
    <div class="small kv"><span class="mono">V S D B K H X M</span><span>tools</span><span class="mono">L P F</span><span>load block, point load, fixing</span><span class="mono">Arrows, PgUp/Dn</span><span>nudge (Shift ×10)</span><span class="mono">Ctrl+D, Del</span><span>duplicate, delete</span><span class="mono">Ctrl+Z, Ctrl+Shift+Z</span><span>undo, redo</span><span class="mono">0-4, Shift+F</span><span>views, frame selection</span><span class="mono">Shift-drag</span><span>no snapping</span></div>
    ${toolSettings(app)}`;
  bindToolSettings(app, host);
}

function toolSettings(app) {
  const s = app.settings;
  const mats = MATERIAL_KEYS.map(k => `<option value="${k}">${esc(MATERIALS[k].name)}</option>`).join('');
  return `<h3>New parts</h3><div class="grid2">
    ${field('Board thickness', 'tsT', s.thickness)}${field('Beam section', 'tsS', s.section)}
    ${field('Hole diameter', 'tsD', s.diameter)}${field('Load block kg', 'tsM', s.mass)}
    ${field('Point load N', 'tsF', s.force)}
    <label class="fld"><span>Board material</span><select id="tsMat">${mats}</select></label></div>`;
}
function bindToolSettings(app, host) {
  const s = app.settings;
  const b = (id, k) => bindExpr(host, id, v => { s[k] = v; });
  b('tsT', 'thickness'); b('tsS', 'section'); b('tsD', 'diameter'); b('tsM', 'mass'); b('tsF', 'force');
  const m = host.querySelector('#tsMat');
  if (m) { m.value = s.material; m.addEventListener('change', () => { s.material = m.value; }); }
}

function weight(p) {
  if (!isBoard(p) || p.kind === 'profile') return 0;
  const m = MATERIALS[p.material];
  if (!m) return 0;
  let v = p.size[0] * p.size[1] * p.size[2];
  if (p.kind === 'cyl') { const a = p.axis ?? 2, cr = [0, 1, 2].filter(i => i !== a); const r = Math.min(p.size[cr[0]], p.size[cr[1]]) / 2; v = Math.PI * r * r * p.size[a]; }
  return v * 1e-9 * m.rho;
}

function renderPart(app, host, p) {
  const b = bbox(p);
  const s = b.max.map((v, i) => round(v - b.min[i]));
  const isPath = p.kind === 'path';
  const mats = MATERIAL_KEYS.map(k => `<option value="${k}" ${p.material === k ? 'selected' : ''}>${esc(MATERIALS[k].name)}</option>`).join('');
  const groups = Object.entries(GROUPS).map(([k, g]) => `<option value="${k}" ${p.group === k ? 'selected' : ''}>${esc(g.label)}</option>`).join('');
  const m = MATERIALS[p.material];
  const res = app.results && app.results.ok && app.results.parts[p.id];
  host.innerHTML = `
    <label class="fld"><span>Name</span><input id="iName" value="${esc(p.name)}"></label>
    <h3>Position <span class="muted small">(front-left-bottom corner, mm)</span></h3>
    <div class="grid3">${field('x', 'iX', round(b.min[0]), 'x')}${field('y', 'iY', round(b.min[1]), 'y')}${field('z', 'iZ', round(b.min[2]), 'z')}</div>
    ${isPath ? '' : `<h3>Size <span class="muted small">(grows from that corner)</span></h3>
    <div class="grid3">${field('Width', 'iW', s[0], 'x')}${field('Depth', 'iD', s[1], 'y')}${field('Height', 'iH', s[2], 'z')}</div>`}
    ${p.kind === 'cyl' ? `<div class="grid2" style="margin-top:6px"><label class="fld"><span>Axis</span><select id="iAxis">${AX.map((a, i) => `<option value="${i}" ${p.axis === i ? 'selected' : ''}>${a}</option>`).join('')}</select></label>${field('Diameter', 'iDia', Math.min(...[0, 1, 2].filter(i => i !== p.axis).map(i => s[i])))}</div>` : ''}
    <div class="btns">${isPath || p.kind === 'profile' ? '' : '<button type="button" id="aRx">Turn about x</button><button type="button" id="aRy">Turn about y</button><button type="button" id="aRz">Turn about z</button>'}</div>
    <h3>Make-up</h3>
    <div class="grid2">
      <label class="fld"><span>Material</span><select id="iMat">${mats}</select></label>
      <label class="fld"><span>Group</span><select id="iGroup">${groups}</select></label>
    </div>
    <div class="small muted" style="margin-top:4px">${m ? `E ${m.E} MPa · ${m.rho} kg/m³ · strength ${m.strength} MPa` : ''}${weight(p) ? ` · weighs ${weight(p).toFixed(2)} kg` : ''}</div>
    <label class="chk" style="margin-top:6px"><input type="checkbox" id="iStruct" ${p.structural ? 'checked' : ''}> Structural (carries load in the analysis)</label>
    <label class="chk"><input type="checkbox" id="iCut" ${p.op === 'cut' ? 'checked' : ''}> Cut-out (subtracts from boards it passes through)</label>
    ${field('Mass it adds (kg)', 'iMass', p.mass || 0, '', p.structural ? 'disabled title="Untick Structural to give an item a mass"' : '')}
    ${isPanel(p) ? `<label class="fld" style="margin-top:6px"><span>Cut as one piece with (panel name)</span><input id="iPanel" value="${esc(p.panel || '')}" placeholder="e.g. Side L"></label><div class="small muted">Flat parts with the same panel name are cut from one board, such as the two halves of an L-shaped side.</div>` : ''}
    <label class="fld" style="margin-top:6px"><span>Notes</span><textarea id="iNotes">${esc(p.notes)}</textarea></label>
    <label class="chk"><input type="checkbox" id="iLock" ${p.locked ? 'checked' : ''}> Locked (never moves)</label>
    ${res ? `<div class="card small"><b>Analysis</b><div class="kv"><span class="muted">Moves up to</span><b>${res.maxDisp.toFixed(2)} mm</b><span class="muted">Long-term (creep)</span><b>${res.longTerm.toFixed(2)} mm</b><span class="muted">Peak stress</span><b>${res.maxStress.toFixed(2)} MPa</b><span class="muted">Safety factor</span><b class="${res.sf < 3 ? 'bad' : ''}">${fmtSF(res.sf)}</b></div></div>` : ''}
    <div class="btns">
      <button type="button" id="aDup">Duplicate</button><button type="button" id="aMir">Mirror copy</button><button type="button" id="aFrame">Zoom to</button>
      <button type="button" class="danger" id="aDel">Delete</button>
    </div>`;
  const $ = id => host.querySelector('#' + id);
  $('iName').addEventListener('change', e => edit(app, () => { p.name = e.target.value || 'Part'; }));
  const conn = () => app.state.connected;
  for (let a = 0; a < 3; a++) {
    bindExpr(host, ['iX', 'iY', 'iZ'][a], v => edit(app, () => moveParts(app.doc, [p.id], a, v - b.min[a], conn())));
    if (!isPath) bindExpr(host, ['iW', 'iD', 'iH'][a], v => edit(app, () => moveFace(app.doc, p.id, a, 1, Math.max(1, v) - s[a], conn())));
  }
  if (p.kind === 'cyl') {
    $('iAxis').addEventListener('change', e => edit(app, () => {
      const na = +e.target.value, c = b.min.map((v, i) => (v + b.max[i]) / 2);
      const dia = Math.min(...[0, 1, 2].filter(i => i !== p.axis).map(i => s[i])), len = s[p.axis];
      p.axis = na; p.size = [0, 1, 2].map(i => (i === na ? len : dia)); p.pos = c.map((v, i) => round(v - p.size[i] / 2));
    }));
    bindExpr(host, 'iDia', v => edit(app, () => {
      const c = b.min.map((x, i) => (x + b.max[i]) / 2);
      for (const i of [0, 1, 2]) if (i !== p.axis) { p.size[i] = v; p.pos[i] = round(c[i] - v / 2); }
    }));
  }
  for (const a of [0, 1, 2]) { const el = $('aR' + AX[a]); if (el) el.addEventListener('click', () => edit(app, () => rotate90(app.doc, p.id, a))); }
  $('iMat').addEventListener('change', e => edit(app, () => { p.material = e.target.value; }));
  $('iGroup').addEventListener('change', e => edit(app, () => { p.group = e.target.value; }));
  $('iStruct').addEventListener('change', e => edit(app, () => { p.structural = e.target.checked; }));
  $('iCut').addEventListener('change', e => edit(app, () => { p.op = e.target.checked ? 'cut' : 'solid'; if (p.op === 'cut') { p.structural = false; p.group = 'cut'; } else if (p.group === 'cut') p.group = 'custom'; }));
  bindExpr(host, 'iMass', v => edit(app, () => { p.mass = Math.max(0, v); }));
  $('iNotes').addEventListener('change', e => edit(app, () => { p.notes = e.target.value; }));
  if ($('iPanel')) $('iPanel').addEventListener('change', e => edit(app, () => { const v = e.target.value.trim(); if (v) p.panel = v; else delete p.panel; }));
  $('iLock').addEventListener('change', e => edit(app, () => { p.locked = e.target.checked; }));
  $('aDup').addEventListener('click', () => app.duplicateSel());
  $('aMir').addEventListener('click', () => mirrorSel(app, [p.id]));
  $('aFrame').addEventListener('click', () => app.frameSelection());
  $('aDel').addEventListener('click', () => app.deleteSel());
}

function centreX(app) {
  const bs = app.doc.parts.filter(isBoard).map(bbox);
  return (Math.min(...bs.map(b => b.min[0])) + Math.max(...bs.map(b => b.max[0]))) / 2;
}
function mirrorSel(app, ids) {
  app.checkpoint();
  const out = mirror(app.doc, ids, 0, centreX(app));
  app.changed();
  app.select(out);
  app.toast('Mirrored copy made across the cabinet centre line');
}

function renderMulti(app, host, parts) {
  const ids = parts.map(p => p.id);
  const grouped = parts.some(p => p.asm);
  host.innerHTML = `
    <h2>${parts.length} parts selected</h2>
    <p class="small muted" style="margin:0 0 6px">${parts.map(p => esc(p.name)).join(', ')}</p>
    <div class="btns"><button type="button" id="mMerge" class="primary">Merge into one</button><button type="button" id="mGroup">${grouped ? 'Ungroup' : 'Group'}</button></div>
    <h3>Space evenly between neighbours</h3>
    <div class="btns"><button type="button" data-dist="0">Across (x)</button><button type="button" data-dist="2">Up (z)</button><button type="button" data-dist="1">Depth (y)</button></div>
    <h3>Line up with the first selected</h3>
    <div class="btns">${[['Left', 0, 'min'], ['Right', 0, 'max'], ['Bottom', 2, 'min'], ['Top', 2, 'max'], ['Front', 1, 'min'], ['Back', 1, 'max']].map(([l, a, e]) => `<button type="button" data-al="${a}|${e}">${l}</button>`).join('')}</div>
    <h3>Set all to</h3>
    <div class="grid2"><label class="fld"><span>Material</span><select id="mMat"><option value="">(mixed)</option>${MATERIAL_KEYS.map(k => `<option value="${k}">${esc(MATERIALS[k].name)}</option>`).join('')}</select></label></div>
    <div class="btns"><button type="button" id="mDup">Duplicate</button><button type="button" id="mMir">Mirror copy</button><button type="button" class="danger" id="mDel">Delete</button></div>`;
  const $ = id => host.querySelector('#' + id);
  $('mMerge').addEventListener('click', () => {
    app.checkpoint();
    const r = merge(app.doc, ids);
    if (r.error) { app.undoSilently(); app.toast(r.error, 4500); return; }
    app.changed(); app.select([r.id]); app.toast('Merged into one board');
  });
  $('mGroup').addEventListener('click', () => edit(app, () => (grouped ? ungroup(app.doc, ids) : group(app.doc, ids))));
  for (const b of host.querySelectorAll('[data-dist]')) b.addEventListener('click', () => {
    app.checkpoint();
    const r = distribute(app.doc, ids, +b.dataset.dist);
    if (r.error) { app.undoSilently(); app.toast(r.error); return; }
    app.changed(); app.toast(`Even gaps of ${round(r.gap)} mm`);
  });
  for (const b of host.querySelectorAll('[data-al]')) b.addEventListener('click', () => {
    const [a, e] = b.dataset.al.split('|');
    const ref = bbox(parts[0]);
    edit(app, () => { for (const p of parts.slice(1)) { const pb = bbox(p); moveParts(app.doc, [p.id], +a, ref[e][a] - pb[e][a], false); } });
  });
  $('mMat').addEventListener('change', e => { if (e.target.value) edit(app, () => parts.forEach(p => { p.material = e.target.value; })); });
  $('mDup').addEventListener('click', () => app.duplicateSel());
  $('mMir').addEventListener('click', () => mirrorSel(app, ids));
  $('mDel').addEventListener('click', () => app.deleteSel());
}

const DIRS = { down: [0, 0, -1], up: [0, 0, 1], left: [-1, 0, 0], right: [1, 0, 0], forward: [0, -1, 0], back: [0, 1, 0] };
function renderLoad(app, host, L) {
  const mag = Math.hypot(...L.F);
  const dir = Object.keys(DIRS).find(k => DIRS[k].every((v, i) => Math.abs(v * mag - L.F[i]) < 1e-6)) || 'down';
  const part = app.byId(L.partId);
  host.innerHTML = `
    <label class="fld"><span>Name</span><input id="lName" value="${esc(L.name)}"></label>
    <div class="grid2" style="margin-top:6px">${field('Force (N)', 'lN', round(mag))}${field('or mass (kg)', 'lKg', round(mag / 9.81))}</div>
    <label class="fld" style="margin-top:6px"><span>Direction</span><select id="lDir">${Object.keys(DIRS).map(k => `<option ${k === dir ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
    <h3>Acts at</h3><div class="grid3">${field('x', 'lX', L.pos[0], 'x')}${field('y', 'lY', L.pos[1], 'y')}${field('z', 'lZ', L.pos[2], 'z')}</div>
    <p class="small muted">On ${esc(part ? part.name : 'nothing (it will be ignored)')}. A person leaning on a shelf is roughly 300 to 500 N; a child climbing, 250 to 400 N.</p>
    <div class="btns"><button type="button" class="danger" id="lDel">Delete</button></div>`;
  const $ = id => host.querySelector('#' + id);
  const setF = (m, d) => { L.F = DIRS[d].map(v => round(v * m)); };
  $('lName').addEventListener('change', e => edit(app, () => { L.name = e.target.value; }));
  bindExpr(host, 'lN', v => edit(app, () => setF(v, dir)));
  bindExpr(host, 'lKg', v => edit(app, () => setF(v * 9.81, dir)));
  $('lDir').addEventListener('change', e => edit(app, () => setF(mag, e.target.value)));
  ['lX', 'lY', 'lZ'].forEach((id, i) => bindExpr(host, id, v => edit(app, () => { L.pos[i] = v; })));
  $('lDel').addEventListener('click', () => app.deleteSel());
}
function renderSupport(app, host, S) {
  const part = app.byId(S.partId);
  host.innerHTML = `
    <label class="fld"><span>Name</span><input id="sName" value="${esc(S.name)}"></label>
    <label class="fld" style="margin-top:6px"><span>Type</span><select id="sType"><option value="pin" ${S.type === 'pin' ? 'selected' : ''}>Pinned (stops movement, lets it rotate): a screw or bracket</option><option value="fix" ${S.type === 'fix' ? 'selected' : ''}>Fixed (stops movement and rotation)</option></select></label>
    <h3>At</h3><div class="grid3">${field('x', 'sX', S.pos[0], 'x')}${field('y', 'sY', S.pos[1], 'y')}${field('z', 'sZ', S.pos[2], 'z')}</div>
    <p class="small muted">Fixes ${esc(part ? part.name : 'nothing')}. Boards standing on the floor are supported automatically (see Analysis settings).</p>
    <div class="btns"><button type="button" class="danger" id="sDel">Delete</button></div>`;
  const $ = id => host.querySelector('#' + id);
  $('sName').addEventListener('change', e => edit(app, () => { S.name = e.target.value; }));
  $('sType').addEventListener('change', e => edit(app, () => { S.type = e.target.value; }));
  ['sX', 'sY', 'sZ'].forEach((id, i) => bindExpr(host, id, v => edit(app, () => { S.pos[i] = v; })));
  $('sDel').addEventListener('click', () => app.deleteSel());
}

// ---------- analysis ----------
const fmtSF = v => (!isFinite(v) ? '∞' : v >= 100 ? '>100' : v.toFixed(1));
function renderAnalysis(app, host) {
  const fe = app.doc.fe, r = app.results;
  let html = `
    <h2>Structural check</h2>
    <p class="small muted" style="margin:0 0 8px">Boards are modelled as plates (shells) joined where they touch; slender parts as beams. Linear, elastic, first-order: a guide, not a certificate.</p>
    <div class="grid2">
      <label class="fld"><span>Mesh</span><select id="fH">${[[150, 'Quick (150 mm)'], [100, 'Normal (100 mm)'], [75, 'Fine (75 mm)'], [50, 'Very fine (50 mm)']].map(([v, l]) => `<option value="${v}" ${fe.h === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="fld"><span>Joints</span><select id="fJ"><option value="rigid" ${fe.joints === 'rigid' ? 'selected' : ''}>Rigid (glued, screwed)</option><option value="pinned" ${fe.joints === 'pinned' ? 'selected' : ''}>Hinged (loose)</option></select></label>
    </div>
    <label class="chk"><input type="checkbox" id="fSW" ${fe.selfWeight ? 'checked' : ''}> Include the boards' own weight</label>
    <label class="chk"><input type="checkbox" id="fFl" ${fe.floor ? 'checked' : ''}> Boards touching the floor are supported</label>
    <label class="chk"><input type="checkbox" id="fAuto" ${app.state.autoFE ? 'checked' : ''}> Re-run after every edit</label>
    <div class="btns"><button type="button" class="primary" id="fRun">${r ? 'Re-run analysis' : 'Run analysis'}</button>${r && r.ok ? `<button type="button" id="fShow" aria-pressed="${app.state.feView}">${app.state.feView ? 'Showing results' : 'Show results'}</button>` : ''}</div>`;
  if (r && !r.ok) html += `<p class="warnl">${esc(r.error)}</p>`;
  if (r && r.ok) {
    const parts = Object.entries(r.parts).map(([id, v]) => ({ id, ...v }));
    const worst = parts.reduce((a, b) => (b.sf < a.sf ? b : a), parts[0]);
    const maxP = r.parts[r.maxDispPart];
    const longTerm = Math.max(...parts.map(p => p.longTerm));
    html += `${app.resultsStale ? '<p class="warnl">The design has changed since this ran. Re-run to update.</p>' : ''}
    <div class="card">
      <div class="small muted">Largest movement</div>
      <div class="big">${r.maxDisp.toFixed(2)} mm</div>
      <div class="small">on ${esc(maxP ? maxP.name : '')}. After years of load (creep) about <b>${longTerm.toFixed(2)} mm</b>.</div>
      <div class="small muted" style="margin-top:8px">Hardest-working part</div>
      <div><b class="${worst.sf < 3 ? 'bad' : ''}">${esc(worst.name)}</b>: ${worst.maxStress.toFixed(2)} MPa, safety factor <b>${fmtSF(worst.sf)}</b></div>
      <div class="small muted" style="margin-top:8px">Total weight carried: ${(r.totalLoad / 9.81).toFixed(1)} kg · ${r.stats.dofs.toLocaleString()} equations, ${(r.elapsed / 1000).toFixed(1)} s</div>
    </div>
    <div class="grid2">
      <label class="fld"><span>Colour by</span><select id="fMode"><option value="disp" ${app.state.feMode === 'disp' ? 'selected' : ''}>Movement</option><option value="stress" ${app.state.feMode === 'stress' ? 'selected' : ''}>Stress ÷ strength</option></select></label>
      <label class="fld"><span>Exaggerate ×<span id="fScaleV">${app.state.feScale}</span></span><input type="range" id="fScale" min="0" max="${Math.max(10, Math.round((app.state.feScale || 1) * 4))}" value="${app.state.feScale || 0}"></label>
    </div>
    ${r.warnings.map(w => `<p class="warnl">${esc(w)}</p>`).join('')}
    <h3>By part</h3>
    <div style="overflow-x:auto"><table><thead><tr><th>Part</th><th class="n">Moves</th><th class="n">Long-term</th><th class="n">Span ÷ sag</th><th class="n">SF</th></tr></thead><tbody>
    ${parts.sort((a, b) => b.maxDisp - a.maxDisp).map(p => {
      const part = app.byId(p.id);
      let ratio = '';
      if (part && p.type === 'plate') {
        const s = part.size, t = Math.min(...s);
        if (s[2] === t) { const span = Math.max(s[0], s[1]); const v = span / Math.max(1e-6, p.longTerm); ratio = `<span class="${v < 300 ? 'bad' : v < 600 ? '' : 'good'}">${v > 9999 ? '>9999' : Math.round(v)}</span>`; }
      }
      return `<tr class="click" data-id="${p.id}"><td>${esc(p.name)}</td><td class="n">${p.maxDisp.toFixed(2)}</td><td class="n">${p.longTerm.toFixed(2)}</td><td class="n">${ratio}</td><td class="n ${p.sf < 3 ? 'bad' : ''}">${fmtSF(p.sf)}</td></tr>`;
    }).join('')}</tbody></table></div>
    <p class="small muted">Movements in mm. Long-term adds creep (MDF and chipboard roughly triple). Span ÷ sag for shelves: under 300 sags visibly; over 600 looks flat. SF is strength ÷ peak stress; keep it above 3 for wood.</p>
    ${r.loadReport && r.loadReport.length ? `<h3>Where the weight goes</h3><table><tbody>${r.loadReport.map(l => `<tr><td>${esc(l.from)}</td><td class="muted">on ${esc(l.to)}</td><td class="n">${(l.N / 9.81).toFixed(1)} kg</td></tr>`).join('')}</tbody></table>` : ''}`;
  }
  host.innerHTML = html;
  const $ = id => host.querySelector('#' + id);
  $('fH').addEventListener('change', e => edit(app, () => { fe.h = +e.target.value; }));
  $('fJ').addEventListener('change', e => edit(app, () => { fe.joints = e.target.value; }));
  $('fSW').addEventListener('change', e => edit(app, () => { fe.selfWeight = e.target.checked; }));
  $('fFl').addEventListener('change', e => edit(app, () => { fe.floor = e.target.checked; }));
  $('fAuto').addEventListener('change', e => { app.state.autoFE = e.target.checked; });
  $('fRun').addEventListener('click', () => app.runFE());
  if ($('fShow')) $('fShow').addEventListener('click', () => { app.state.feView = !app.state.feView; app.showFE(); renderAnalysis(app, host); });
  if ($('fMode')) $('fMode').addEventListener('change', e => { app.state.feMode = e.target.value; app.showFE(); });
  if ($('fScale')) $('fScale').addEventListener('input', e => { app.state.feScale = +e.target.value; $('fScaleV').textContent = e.target.value; if (app.state.feView) app.showFE(); });
  for (const tr of host.querySelectorAll('tr[data-id]')) tr.addEventListener('click', () => { app.state.tab = 'analysis'; app.select([tr.dataset.id]); });
}

export function renderLegend(app, vmax) {
  const el = document.getElementById('legend');
  if (vmax === null || vmax === undefined) { el.hidden = true; return; }
  const stops = [0, 0.25, 0.5, 0.75, 1].map(t => `rgb(${colormap(t).map(v => Math.round(v * 255)).join(',')}) ${t * 100}%`).join(',');
  const stress = app.state.feMode === 'stress';
  el.hidden = false;
  el.innerHTML = `<div><b>${stress ? 'Stress ÷ strength' : 'Movement'}</b> <span class="muted">(shape ×${app.state.feScale})</span></div><div class="bar" style="background:linear-gradient(90deg,${stops})"></div><div class="ends"><span>0</span><span>${stress ? (vmax * 100).toFixed(1) + '%' : vmax.toFixed(2) + ' mm'}</span></div><div style="margin-top:6px"><button type="button" id="legClose" class="ghost" style="min-height:26px;padding:2px 8px">Back to model</button></div>`;
  el.querySelector('#legClose').addEventListener('click', () => { app.state.feView = false; app.showFE(); renderPanel(app); });
}

// ---------- versions ----------
function partDiff(a, b) {
  const A = new Map(a.parts.map(p => [p.id, p])), B = new Map(b.parts.map(p => [p.id, p]));
  const out = [];
  for (const [id, p] of B) {
    const q = A.get(id);
    if (!q) { out.push(`Added ${p.name}`); continue; }
    const pb = bbox(p), qb = bbox(q);
    const ch = [];
    for (let i = 0; i < 3; i++) {
      if (Math.abs(pb.min[i] - qb.min[i]) > 0.05) ch.push(`${AX[i]} ${round(qb.min[i])}→${round(pb.min[i])}`);
      const sa = qb.max[i] - qb.min[i], sb = pb.max[i] - pb.min[i];
      if (Math.abs(sa - sb) > 0.05) ch.push(`${['W', 'D', 'H'][i]} ${round(sa)}→${round(sb)}`);
    }
    if (p.material !== q.material) ch.push(`${q.material}→${p.material}`);
    if (ch.length) out.push(`${p.name}: ${ch.join(', ')}`);
  }
  for (const [id, q] of A) if (!B.has(id)) out.push(`Removed ${q.name}`);
  return out;
}
function renderVersions(app, host) {
  const vs = app.variants;
  host.innerHTML = `
    <h2>Versions</h2>
    <p class="small muted" style="margin:0 0 8px">Save the design before a what-if, then load or compare. Saved in this browser.</p>
    <div style="display:flex;gap:6px"><input id="vName" placeholder="e.g. TV shelf 50 mm higher" aria-label="Version name"><button type="button" class="primary" id="vSave">Save</button></div>
    ${vs.length ? '' : '<p class="small muted">No saved versions yet.</p>'}
    ${vs.map((v, i) => {
      const diff = partDiff(v.doc, app.doc);
      return `<div class="card"><div style="display:flex;gap:6px;align-items:baseline"><b style="flex:1">${esc(v.name)}</b><span class="small muted">${esc(new Date(v.t).toLocaleString())}</span></div>
      <div class="small muted">${diff.length ? `${diff.length} difference${diff.length > 1 ? 's' : ''} from now` : 'Same as now'}</div>
      ${diff.length ? `<details class="small"><summary>What changed since</summary><ul style="padding-left:16px;margin:4px 0">${diff.slice(0, 40).map(d => `<li>${esc(d)}</li>`).join('')}</ul></details>` : ''}
      <div class="btns"><button type="button" data-vl="${i}">Load</button><button type="button" data-vc="${i}" aria-pressed="${app.compare === i}">Overlay</button><button type="button" class="danger" data-vd="${i}">Delete</button></div></div>`;
    }).join('')}`;
  const $ = id => host.querySelector('#' + id);
  const persist = () => { try { localStorage.setItem('cabinet-designer.variants.v1', JSON.stringify(app.variants)); } catch { app.toast('Could not save in this browser; export the file instead'); } };
  $('vSave').addEventListener('click', () => {
    app.variants.unshift({ name: $('vName').value || `Version ${app.variants.length + 1}`, t: Date.now(), doc: clone(app.doc) });
    persist(); renderVersions(app, host); app.toast('Version saved');
  });
  for (const b of host.querySelectorAll('[data-vl]')) b.addEventListener('click', () => {
    app.checkpoint(); app.doc = clone(app.variants[+b.dataset.vl].doc); app.state.selection = []; app.changed(); app.toast('Loaded. Ctrl+Z goes back.');
  });
  for (const b of host.querySelectorAll('[data-vc]')) b.addEventListener('click', () => {
    const i = +b.dataset.vc;
    app.compare = app.compare === i ? null : i;
    app.vp.setGhost(app.compare === null ? null : app.variants[i].doc);
    renderVersions(app, host);
    if (app.compare !== null) app.toast('Red outlines show the saved version');
  });
  for (const b of host.querySelectorAll('[data-vd]')) b.addEventListener('click', () => {
    app.variants.splice(+b.dataset.vd, 1);
    if (app.compare !== null) { app.compare = null; app.vp.setGhost(null); }
    persist(); renderVersions(app, host);
  });
}

// ---------- cut list ----------
function renderCutList(app, host) {
  const rows = cutList(app.doc);
  const area = {};
  for (const r of rows) { const k = `${r.mat} ${r.T} mm`; area[k] = (area[k] || 0) + r.L * r.W * r.qty / 1e6; }
  host.innerHTML = `<h2>Cut list</h2><p class="small muted" style="margin:0 0 8px">Rectangular boards, largest dimension first. Mouldings, cables and reference items left out.</p>
    <div style="overflow-x:auto"><table><thead><tr><th>Material</th><th class="n">T</th><th class="n">L</th><th class="n">W</th><th class="n">Qty</th></tr></thead><tbody>
    ${rows.map(r => `<tr title="${esc(r.names.join(', '))}"><td>${esc(r.mat)}</td><td class="n">${num(r.T)}</td><td class="n">${num(r.L)}</td><td class="n">${num(r.W)}</td><td class="n">${r.qty}</td></tr>`).join('')}</tbody></table></div>
    <h3>Sheet area</h3><div class="kv small">${Object.entries(area).map(([k, v]) => `<span>${esc(k)}</span><b>${v.toFixed(2)} m²</b>`).join('')}</div>
    <div class="btns"><button type="button" id="clCopy">Copy as CSV</button></div>`;
  host.querySelector('#clCopy').addEventListener('click', () => copy(app, cutListCSV(app.doc), 'Cut list copied'));
}

// ---------- file ----------
function copy(app, text, msg) {
  navigator.clipboard.writeText(text).then(() => app.toast(msg), () => showText(app, 'Copy this text', text));
}
const OK_EXT = /\.(txt|json|md|csv|html|svg)$/i;
let dlNs;
function download(app, name, text, type) {
  // Inside a Claude artifact, files go through the platform's downloads capability.
  const fallback = () => typeof text === 'string' ? showText(app, name, text) : app.toast('This view cannot save files; open the designer in a browser');
  const c = window.claude;
  if (c && typeof c.use === 'function') {
    if (!OK_EXT.test(name)) name += '.txt';
    (dlNs || (dlNs = c.use('downloads'))).then(ns => {
      if (!ns) return fallback();
      ns.save({ filename: name, data: text }).then(
        r => { if (r && r.status === 'saved') app.toast('Saved ' + name); },
        e => { if (!e || e.code !== 'declined') fallback(); });
    }, fallback);
    return;
  }
  try {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
  } catch { fallback(); }
}
function showText(app, title, text) {
  const d = document.createElement('div');
  d.className = 'dialog';
  d.innerHTML = `<div><h2>${esc(title)}</h2><textarea style="width:100%;height:50vh;font-family:var(--mono);font-size:12px" readonly>${esc(text)}</textarea><div class="btns"><button type="button" class="primary">Close</button></div></div>`;
  d.querySelector('button').addEventListener('click', () => d.remove());
  d.addEventListener('click', e => { if (e.target === d) d.remove(); });
  document.body.appendChild(d);
  d.querySelector('textarea').select();
}
function loadDoc(app, d) {
  if (!d || !Array.isArray(d.parts)) throw new Error('Not a design file');
  d.version = 1; d.loads ||= []; d.supports ||= []; d.hiddenGroups ||= []; d.fe = Object.assign(defaultFE(), d.fe || {});
  d.parts = d.parts.map(p => makePart(p));
  app.checkpoint();
  app.doc = d;
  app.state.selection = [];
  app.results = null;
  app.state.feView = false; app.showFE();
  app.changed();
  app.vp.setRoom(app.doc);
  app.view('iso');
}
function renderFile(app, host) {
  host.innerHTML = `
    <h2>Save and share</h2>
    <p class="small muted" style="margin:0 0 8px">The design saves itself in this browser as you work. To keep it elsewhere, copy or download the design file.</p>
    <div class="btns"><button type="button" id="fCopy">Copy design file</button><button type="button" id="fDown">Download design file</button></div>
    <h3>Open a design</h3>
    <textarea id="fPaste" placeholder="Paste a design file, or the whole source of a TV cabinet viewer page"></textarea>
    <div class="btns"><button type="button" id="fLoad">Open pasted design</button><label class="fld" style="flex:1"><span>or choose a file</span><input type="file" id="fFile" accept=".json,.html,.htm,.txt"></label></div>
    <h3>For joiners</h3>
    <p class="small muted" style="margin:0 0 8px">For first-round quotes, send the PDF and the viewer link. If a joiner asks for CAD, send the DXF panel outlines for their CNC.</p>
    <label class="fld"><span>Viewer link, printed on the PDF</span><input id="fLink" type="url" placeholder="https://claude.ai/artifact/…" value="${esc((app.doc.meta && app.doc.meta.viewerLink) || '')}"></label>
    <p class="small muted" style="margin:4px 0 0">Share that artifact from Claude first, so the joiner can open it.</p>
    <div class="btns"><button type="button" class="primary" id="fPdf">Quote pack (PDF)</button><button type="button" id="fDxf">DXF panels (.zip)</button></div>
    <p class="small muted" id="fJoinInfo"></p>
    <h3>Export</h3>
    <div class="btns"><button type="button" id="fScad">Copy OpenSCAD</button><button type="button" id="fScadD">Download .scad</button></div>
    <p class="small muted">Inside Claude the OpenSCAD file is saved as <code>.scad.txt</code>: remove the <code>.txt</code> before opening it.</p>
    <h3>Start again</h3>
    <div class="btns"><button type="button" id="fReset">Reload the starting cabinet</button><button type="button" id="fNew">Blank design</button></div>
    <p class="small muted">Both can be undone with Ctrl+Z.</p>`;
  const $ = id => host.querySelector('#' + id);
  const json = () => JSON.stringify(app.doc, null, 1);
  const fname = () => (app.doc.name || 'design').replace(/[^\w-]+/g, '-').toLowerCase();
  $('fCopy').addEventListener('click', () => copy(app, json(), 'Design file copied'));
  $('fDown').addEventListener('click', () => download(app, fname() + '.json', json(), 'application/json'));
  $('fLink').addEventListener('change', e => { app.doc.meta = { ...(app.doc.meta || {}), viewerLink: e.target.value.trim() }; app.save(); });
  $('fPdf').addEventListener('click', () => {
    let views = [];
    try { views = app.joinerViews(); } catch (err) { console.warn('views', err); }
    const { bytes, schedule } = quotePdf(app.doc, { views, link: (app.doc.meta && app.doc.meta.viewerLink) || '' });
    $('fJoinInfo').textContent = `${schedule.length} panel types, ${schedule.reduce((s, g) => s + g.qty, 0)} pieces.`;
    download(app, fname() + '-joinery-pack.pdf', bytes, 'application/pdf');
  });
  $('fDxf').addEventListener('click', () => download(app, fname() + '-dxf-panels.zip', dxfZip(app.doc), 'application/zip'));
  $('fScad').addEventListener('click', () => copy(app, toScad(app.doc), 'OpenSCAD copied'));
  $('fScadD').addEventListener('click', () => download(app, fname() + '.scad', toScad(app.doc), 'text/plain'));
  $('fLoad').addEventListener('click', () => { try { loadDoc(app, parseDesign($('fPaste').value)); app.toast('Design opened'); } catch (e) { app.toast('That is not a design file'); } });
  $('fFile').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try { loadDoc(app, parseDesign(await f.text())); app.toast('Design opened'); } catch { app.toast('That is not a design file'); }
  });
  $('fReset').addEventListener('click', () => { loadDoc(app, cabinetDoc()); app.toast('Starting cabinet loaded'); });
  $('fNew').addEventListener('click', () => {
    const d = emptyDoc();
    d.parts.push(makePart({ name: 'Side L', pos: [0, 0, 0], size: [18, 350, 900], group: 'carcass' }), makePart({ name: 'Side R', pos: [782, 0, 0], size: [18, 350, 900], group: 'carcass' }),
      makePart({ name: 'Bottom', pos: [18, 0, 60], size: [764, 350, 18], group: 'carcass' }), makePart({ name: 'Top', pos: [18, 0, 882], size: [764, 350, 18], group: 'carcass' }),
      makePart({ name: 'Back', pos: [18, 350, 60], size: [764, 6, 840], group: 'back', material: 'hardboard' }));
    loadDoc(app, d);
  });
}

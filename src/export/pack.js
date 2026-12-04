// Files for joiners: a PDF quote pack and a zip of DXF panel outlines.
import { bbox } from '../model/doc.js';
import { Pdf, fit, textWidth } from './pdf.js';
import { panelSchedule, otherItems, sheetSummary } from './panels.js';
import { panelDxf, allPanelsDxf, fileSafe } from './dxf.js';
import { zip } from './zip.js';

const GREY = [110, 110, 110], LIGHT = [225, 225, 225], INK = [20, 20, 20], ACC = [40, 90, 160];

export function overallSize(doc) {
  const ps = doc.parts.filter(p => p.op === 'solid' && !['reference', 'service', 'load'].includes(p.group));
  if (!ps.length) return [0, 0, 0];
  const bs = ps.map(bbox);
  return [0, 1, 2].map(i => Math.round(Math.max(...bs.map(b => b.max[i])) - Math.min(...bs.map(b => b.min[i]))));
}

/** views: [{label, jpeg (binary string), w, h}] */
export function quotePdf(doc, { views = [], link = '', date = new Date() } = {}) {
  const schedule = panelSchedule(doc), items = otherItems(doc), sheets = sheetSummary(schedule);
  const pdf = new Pdf();
  const W = pdf.W, H = pdf.H, M = 36;
  const title = doc.name || 'Cabinet';
  const dstr = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  let pageNo = 0;
  const newPage = (heading) => {
    pdf.page(); pageNo++;
    pdf.text(M, M + 6, title, { size: 9, color: GREY });
    pdf.text(W - M, M + 6, `Joinery pack · ${dstr}`, { size: 9, color: GREY, align: 'right' });
    pdf.line(M, M + 12, W - M, M + 12, { color: LIGHT });
    pdf.text(W - M, H - M + 14, `Page ${pageNo}`, { size: 8, color: GREY, align: 'right' });
    if (heading) pdf.text(M, M + 36, heading, { size: 15, bold: true });
    return M + 56;
  };

  // ---- cover
  newPage();
  const LW = 270; // left column
  let y = M + 44;
  for (const ln of wrap(title, 20, LW, true)) { pdf.text(M, y, ln, { size: 20, bold: true }); y += 24; }
  pdf.text(M, y - 4, 'Drawings and cut list for a quotation', { size: 12, color: GREY });
  const [ow, od, oh] = overallSize(doc);
  y += 26;
  const kv = (k, v, opts = {}) => { pdf.text(M, y, k, { size: 9.5, color: GREY }); pdf.text(M + 86, y, fit(v, 9.5, LW - 86), { size: 9.5, ...opts }); y += 15; };
  kv('Overall size', `${ow} wide × ${od} deep × ${oh} high (mm)`);
  kv('Panels', `${schedule.reduce((s, g) => s + g.qty, 0)} pieces, ${schedule.length} different`);
  for (const s of sheets) kv(s.what, `${s.area} m², about ${s.sheets} sheet${s.sheets > 1 ? 's' : ''} of 2440 × 1220`);
  if (link) {
    pdf.text(M, y, '3D viewer', { size: 9.5, color: GREY }); y += 13;
    const lines = link.match(/.{1,52}/g);
    for (const ln of lines) { pdf.text(M, y, ln, { size: 8.5, color: ACC }); y += 11; }
    pdf.link(M, y - 11 * lines.length - 10, LW, 11 * lines.length + 2, link);
    y += 4;
  }
  y += 8;
  pdf.text(M, y, 'Notes', { size: 10.5, bold: true }); y += 15;
  const notes = [
    'All dimensions are in millimetres and are finished sizes taken from the 3D model.',
    'Please check against site before cutting; the client will confirm final sizes.',
    'Sheet counts are rough (+20% for cutting) and are not a nesting plan.',
    'Panel drawings: "face A" is the face shown; "face B" is the one behind it.',
    'Steel parts are listed for a fabricator; rebates for them are on the panel drawings.',
    'DXF outlines for CNC are available on request (one file per panel, layered).',
  ];
  for (const n of notes) {
    pdf.text(M + 8, y, '•', { size: 9.5 });
    for (const ln of wrap(n, 9.5, LW - 18)) { pdf.text(M + 18, y, ln, { size: 9.5 }); y += 12.5; }
    y += 2;
  }
  // views
  const vx = M + LW + 24, vw = W - M - vx;
  if (views.length) {
    const [main, ...rest] = views;
    const mh = rest.length ? 300 : 460;
    pdf.image(main.jpeg, main.w, main.h, vx, M + 30, vw, mh);
    pdf.text(vx + 6, M + 30 + mh - 6, main.label, { size: 8, color: GREY });
    const sw = (vw - 10 * (rest.length - 1)) / Math.max(1, rest.length), sy = M + 30 + mh + 10, sh = H - M - 10 - sy;
    rest.forEach((v, i) => {
      const sx = vx + i * (sw + 10);
      pdf.image(v.jpeg, v.w, v.h, sx, sy, sw, sh);
      pdf.text(sx + 6, sy + sh - 6, v.label, { size: 8, color: GREY });
    });
  }

  // ---- tables
  const table = (heading, cols, rows, startY) => {
    let ty = startY ?? newPage(heading);
    const header = () => {
      pdf.rect(M, ty - 11, W - 2 * M, 16, { fill: [238, 238, 238], stroke: null });
      let x = M + 4;
      for (const c of cols) { pdf.text(c.align === 'right' ? x + c.w - 8 : x, ty, c.label, { size: 8.5, bold: true, align: c.align || 'left' }); x += c.w; }
      ty += 17;
    };
    header();
    for (const r of rows) {
      const wrapped = cols.map((c, i) => wrap(String(r[i] ?? ''), 8.5, c.w - 10));
      const lines = Math.max(...wrapped.map(w => w.length));
      if (ty + lines * 11 > H - M - 10) { ty = newPage(heading + ' (continued)'); header(); }
      let x = M + 4;
      cols.forEach((c, i) => {
        wrapped[i].forEach((ln, j) => pdf.text(c.align === 'right' ? x + c.w - 8 : x, ty + j * 11, ln, { size: 8.5, align: c.align || 'left', bold: i === 0 }));
        x += c.w;
      });
      ty += lines * 11 + 3;
      pdf.line(M, ty - 9, W - M, ty - 9, { color: LIGHT, width: 0.4 });
    }
    return ty;
  };
  table('Cut list: sheet panels', [
    { label: 'ID', w: 34 }, { label: 'Part', w: 200 }, { label: 'Material', w: 90 }, { label: 'Thk', w: 34, align: 'right' },
    { label: 'Length', w: 50, align: 'right' }, { label: 'Width', w: 50, align: 'right' }, { label: 'Qty', w: 32, align: 'right' }, { label: 'Machining', w: W - 2 * M - 490 },
  ], schedule.map(g => [g.id, g.names.join('; '), g.matName, g.T, Math.max(g.Lu, g.Lv), Math.min(g.Lu, g.Lv), g.qty, g.work.join('; ') || '—']));
  if (items.length) table('Steel, mouldings and other items', [
    { label: 'Item', w: 250 }, { label: 'Material', w: 100 }, { label: 'Size', w: 130 }, { label: 'Qty', w: 40, align: 'right' }, { label: 'Notes', w: W - 2 * M - 520 },
  ], items.map(r => [r.item, r.mat, r.size, r.qty, r.notes]));

  // ---- panel drawings, 6 to a page
  const cw = (W - 2 * M - 20) / 3, ch = (H - 2 * M - 60) / 2;
  schedule.forEach((g, i) => {
    if (i % 6 === 0) newPage('Panel drawings');
    const k = i % 6, cx = M + (k % 3) * (cw + 10), cy = M + 50 + Math.floor(k / 3) * (ch + 10);
    drawPanel(pdf, g, cx, cy, cw, ch);
  });
  return { bytes: pdf.bytes(), schedule };
}

function wrap(s, size, max, bold = false) {
  const words = s.split(/\s+/), out = [];
  let cur = '';
  for (const w of words) {
    const t = cur ? cur + ' ' + w : w;
    if (textWidth(t, size, bold) <= max || !cur) cur = t; else { out.push(cur); cur = w; }
  }
  if (cur) out.push(cur);
  return out.length ? out.map(l => fit(l, size, max, bold)) : [''];
}

function drawPanel(pdf, g, x, y, w, h) {
  pdf.rect(x, y, w, h, { stroke: LIGHT, width: 0.6 });
  pdf.text(x + 8, y + 15, `${g.id}  ${fit(g.names[0], 10, w - 60, true)}`, { size: 10, bold: true });
  pdf.text(x + 8, y + 28, fit(`${g.matName} ${g.T} mm · qty ${g.qty}${g.qty > 1 ? ` (${g.names.slice(1).join('; ')})` : ''}`, 8, w - 16), { size: 8, color: GREY });
  const notesH = 12 * Math.min(4, g.work.length) + 22;
  const ax = x + 34, ay = y + 40, aw = w - 52, ah = h - 40 - 30 - notesH;
  const s = Math.min(aw / g.Lu, ah / g.Lv);
  const ox = ax + (aw - g.Lu * s) / 2, oy = ay + (ah - g.Lv * s) / 2 + g.Lv * s; // panel origin (u=0, v=0) at bottom left
  const P = (u, v) => [ox + u * s, oy - v * s];
  pdf.poly(g.outer.map(([u, v]) => P(u, v)), { fill: [244, 240, 230], stroke: INK, width: 0.8 });
  for (const c of g.cutouts) pdf.poly(c.map(([u, v]) => P(u, v)), { fill: [255, 255, 255], stroke: INK, width: 0.8 });
  for (const k of g.pockets) {
    const [x0, y1] = P(k.u0, k.v0), [x1, y0] = P(k.u1, k.v1);
    pdf.rect(x0, y0, x1 - x0, y1 - y0, k.face === 'A' ? { fill: [205, 215, 230], stroke: ACC, width: 0.5 } : { stroke: ACC, width: 0.6, dash: [2, 1.5] });
  }
  for (const hh of g.holes) {
    const [hx, hy] = P(hh.u, hh.v), r = Math.max(1.2, hh.d / 2 * s);
    pdf.circle(hx, hy, r, { fill: hh.face === 'through' ? [255, 255, 255] : null, stroke: [170, 40, 40], width: 0.6 });
  }
  // overall dimensions
  const [bx0, by0] = P(0, 0), [bx1, by1] = P(g.Lu, g.Lv);
  pdf.line(bx0, by0 + 9, bx1, by0 + 9, { color: GREY, width: 0.4 });
  pdf.line(bx0, by0 + 5, bx0, by0 + 13, { color: GREY, width: 0.4 }); pdf.line(bx1, by0 + 5, bx1, by0 + 13, { color: GREY, width: 0.4 });
  pdf.text((bx0 + bx1) / 2, by0 + 20, String(g.Lu), { size: 8, align: 'center' });
  pdf.line(bx0 - 9, by0, bx0 - 9, by1, { color: GREY, width: 0.4 });
  pdf.line(bx0 - 13, by0, bx0 - 5, by0, { color: GREY, width: 0.4 }); pdf.line(bx0 - 13, by1, bx0 - 5, by1, { color: GREY, width: 0.4 });
  pdf.text(bx0 - 12, (by0 + by1) / 2 + 3, String(g.Lv), { size: 8, align: 'right' });
  // notes
  let ny = y + h - notesH + 8;
  pdf.text(x + 8, ny, fit(`Shown from the ${g.faceA} (face A)`, 7.5, w - 16), { size: 7.5, color: GREY }); ny += 12;
  for (const t of g.work.slice(0, 4)) { pdf.text(x + 8, ny, fit(t, 8, w - 16), { size: 8 }); ny += 12; }
  if (g.work.length > 4) pdf.text(x + w - 8, ny - 12, `+${g.work.length - 4} more`, { size: 7.5, color: GREY, align: 'right' });
  // hole positions, measured from the bottom-left corner as drawn
  if (g.holes.length) {
    const hl = g.holes.slice(0, 3).map(hh => `Ø${hh.d} at ${hh.u}, ${hh.v}`).join(' · ') + (g.holes.length > 3 ? ' …' : '');
    pdf.text(x + 8, y + h - notesH - 4, fit(`Holes from bottom-left: ${hl}`, 7.5, w - 16), { size: 7.5, color: GREY });
  }
}

/** Zip of DXF files: every panel laid out in one file, plus one file per panel. */
export function dxfZip(doc) {
  const schedule = panelSchedule(doc);
  const files = [{ name: 'all-panels.dxf', data: allPanelsDxf(schedule) }];
  for (const g of schedule) files.push({ name: `${g.id}-${fileSafe(g.names[0])}${g.qty > 1 ? `-x${g.qty}` : ''}.dxf`, data: panelDxf(g) });
  const lines = [
    `${doc.name || 'Cabinet'}: DXF panel outlines`, '',
    'Units: millimetres. One file per panel (drawn at the origin), plus all-panels.dxf with every panel laid out (not nested).',
    'Layers:',
    '  OUTLINE                      outside cut line, including notches',
    '  CUTOUT                       internal cut-outs',
    '  DRILL_<d>MM_THRU             through holes, by diameter',
    '  DRILL_<d>MM_<n>DEEP_FACE_A/B  blind holes',
    '  POCKET_<n>MM_FACE_A/B        rebates and pockets, by depth',
    '  LABELS                       text only; ignore on the machine',
    'Face A is the face shown in the drawing; face B is the one behind it.', '',
    'Panels:',
    ...schedule.map(g => `  ${g.id}  ${g.names.join('; ')}  |  ${g.matName} ${g.T} mm  ${g.Lu} x ${g.Lv}  qty ${g.qty}  |  face A = ${g.faceA}${g.work.length ? '  |  ' + g.work.join('; ') : ''}`),
  ];
  files.push({ name: 'README.txt', data: lines.join('\r\n') + '\r\n' });
  return zip(files);
}

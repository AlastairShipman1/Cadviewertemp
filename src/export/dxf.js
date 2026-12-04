// DXF (AutoCAD R12, ASCII) panel outlines for CNC, in millimetres.
// Layers: OUTLINE (cut line), CUTOUT (internal cut-outs), DRILL_<d>MM_THRU / DRILL_<d>MM_<depth>DEEP_FACE_<A|B>,
// POCKET_<depth>MM_FACE_<A|B> (rebates), LABELS (text only: ignore on the machine).

const LAYER_COLORS = { OUTLINE: 7, CUTOUT: 1, LABELS: 8 };

class Dxf {
  constructor() { this.ents = []; this.layers = new Set(['0', 'OUTLINE', 'LABELS']); }
  g(code, val) { this.ents.push(String(code), String(val)); }
  num(v) { return (Math.round(v * 1000) / 1000).toString(); }
  poly(pts, layer, ox = 0, oy = 0) {
    this.layers.add(layer);
    this.g(0, 'POLYLINE'); this.g(8, layer); this.g(66, 1); this.g(10, 0); this.g(20, 0); this.g(30, 0); this.g(70, 1);
    for (const [x, y] of pts) { this.g(0, 'VERTEX'); this.g(8, layer); this.g(10, this.num(x + ox)); this.g(20, this.num(y + oy)); this.g(30, 0); }
    this.g(0, 'SEQEND'); this.g(8, layer);
  }
  circle(x, y, r, layer) {
    this.layers.add(layer);
    this.g(0, 'CIRCLE'); this.g(8, layer); this.g(10, this.num(x)); this.g(20, this.num(y)); this.g(30, 0); this.g(40, this.num(r));
  }
  text(x, y, h, s, layer = 'LABELS') {
    this.layers.add(layer);
    this.g(0, 'TEXT'); this.g(8, layer); this.g(10, this.num(x)); this.g(20, this.num(y)); this.g(30, 0); this.g(40, this.num(h));
    this.g(1, String(s).replace(/[^\x20-\x7e]/g, c => ({ 'Ø': '%%c', '×': 'x', '–': '-', '—': '-' }[c] || '?')));
  }
  toString() {
    const out = [];
    const g = (c, v) => out.push(String(c), String(v));
    g(0, 'SECTION'); g(2, 'HEADER'); g(9, '$ACADVER'); g(1, 'AC1009'); g(9, '$INSUNITS'); g(70, 4); g(9, '$MEASUREMENT'); g(70, 1); g(0, 'ENDSEC');
    g(0, 'SECTION'); g(2, 'TABLES');
    g(0, 'TABLE'); g(2, 'LTYPE'); g(70, 1);
    g(0, 'LTYPE'); g(2, 'CONTINUOUS'); g(70, 0); g(3, 'Solid line'); g(72, 65); g(73, 0); g(40, 0);
    g(0, 'ENDTAB');
    g(0, 'TABLE'); g(2, 'LAYER'); g(70, this.layers.size);
    let n = 0;
    for (const l of this.layers) {
      const col = LAYER_COLORS[l] ?? (l.startsWith('DRILL') ? 3 + (n++ % 3) : l.startsWith('POCKET') ? 6 : 7);
      g(0, 'LAYER'); g(2, l); g(70, 0); g(62, col); g(6, 'CONTINUOUS');
    }
    g(0, 'ENDTAB'); g(0, 'ENDSEC');
    g(0, 'SECTION'); g(2, 'ENTITIES');
    out.push(...this.ents);
    g(0, 'ENDSEC'); g(0, 'EOF');
    return out.join('\r\n') + '\r\n';
  }
}

const drillLayer = h => h.face === 'through' ? `DRILL_${h.d}MM_THRU` : `DRILL_${h.d}MM_${h.depth}DEEP_FACE_${h.face}`;

function drawPanel(dx, g, ox, oy, withLabel = true) {
  dx.poly(g.outer, 'OUTLINE', ox, oy);
  for (const c of g.cutouts) dx.poly(c, 'CUTOUT', ox, oy);
  for (const h of g.holes) dx.circle(ox + h.u, oy + h.v, h.d / 2, drillLayer(h));
  for (const k of g.pockets) dx.poly([[k.u0, k.v0], [k.u1, k.v0], [k.u1, k.v1], [k.u0, k.v1]], `POCKET_${k.depth}MM_FACE_${k.face}`, ox, oy);
  if (withLabel) {
    const h = Math.max(12, Math.min(40, Math.min(g.Lu, g.Lv) / 6));
    dx.text(ox, oy - h * 1.6, h, `${g.id} ${g.names[0]}${g.qty > 1 ? ` (qty ${g.qty})` : ''}`);
    dx.text(ox, oy - h * 3.1, h * 0.7, `${g.matName} ${g.T} mm, ${g.Lu} x ${g.Lv}. Face A = ${g.faceA}`);
  }
}

/** One panel, drawn at the origin. */
export function panelDxf(g) {
  const dx = new Dxf();
  drawPanel(dx, g, 0, 0);
  return dx.toString();
}

/** Every panel, laid out in rows for a quick look (not nested for cutting). */
export function allPanelsDxf(schedule, rowWidth = 6000, gap = 150) {
  const dx = new Dxf();
  let x = 0, y = 0, rowH = 0;
  for (const g of schedule) {
    if (x > 0 && x + g.Lu > rowWidth) { x = 0; y -= rowH + gap * 2; rowH = 0; }
    drawPanel(dx, g, x, y - g.Lv);
    x += g.Lu + gap; rowH = Math.max(rowH, g.Lv);
  }
  return dx.toString();
}

export const fileSafe = s => s.replace(/[^\w.-]+/g, ' ').trim().replace(/\s+/g, '-').slice(0, 60);

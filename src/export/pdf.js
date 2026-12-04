// Minimal PDF writer: A4 pages, Helvetica text, lines, rectangles, circles and JPEG images.
// Coordinates in points with the origin at the top left of the page (y down), converted on output.

const HELV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722,
  667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556,
  333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const WIN = { 0x2013: 150, 0x2014: 151, 0x2018: 145, 0x2019: 146, 0x201c: 147, 0x201d: 148, 0x2022: 149, 0x2026: 133, 0x20ac: 128, 0x2212: 45, 0x2248: 126 };

function enc(s) {
  let o = '';
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    const b = c >= 32 && c < 127 ? c : c >= 160 && c < 256 ? c : WIN[c] ?? 63;
    const x = String.fromCharCode(b);
    o += x === '(' || x === ')' || x === '\\' ? '\\' + x : x;
  }
  return o;
}
export function textWidth(s, size, bold = false) {
  let w = 0;
  for (const ch of String(s)) { const c = ch.codePointAt(0); w += c >= 32 && c < 127 ? HELV[c - 32] : 556; }
  return w * size / 1000 * (bold ? 1.07 : 1);
}
export function fit(s, size, max, bold) {
  s = String(s);
  if (textWidth(s, size, bold) <= max) return s;
  while (s.length > 1 && textWidth(s + '…', size, bold) > max) s = s.slice(0, -1);
  return s + '…';
}

export class Pdf {
  constructor(w = 842, h = 595) { this.W = w; this.H = h; this.pages = []; this.images = []; this.cur = null; }
  page() { this.cur = []; this.cur.links = []; this.pages.push(this.cur); return this; }
  /** A clickable area (top-left box) that opens a web address. */
  link(x, y, w, h, url) { if (/^https?:\/\//.test(url)) this.cur.links.push({ x, y, w, h, url }); return this; }
  op(s) { this.cur.push(s); return this; }
  n(v) { return (Math.round(v * 100) / 100).toString(); }
  color(rgb, stroke = false) { const [r, g, b] = rgb.map(v => this.n(v / 255)); return this.op(`${r} ${g} ${b} ${stroke ? 'RG' : 'rg'}`); }
  text(x, y, s, { size = 10, bold = false, color = [20, 20, 20], align = 'left' } = {}) {
    let xx = x;
    if (align !== 'left') { const w = textWidth(s, size, bold); xx = align === 'right' ? x - w : x - w / 2; }
    this.color(color);
    return this.op(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${this.n(xx)} ${this.n(this.H - y)} Td (${enc(s)}) Tj ET`);
  }
  line(x1, y1, x2, y2, { width = 0.5, color = [0, 0, 0], dash = null } = {}) {
    this.color(color, true);
    this.op(`${this.n(width)} w ${dash ? `[${dash.join(' ')}] 0 d` : '[] 0 d'}`);
    return this.op(`${this.n(x1)} ${this.n(this.H - y1)} m ${this.n(x2)} ${this.n(this.H - y2)} l S`);
  }
  rect(x, y, w, h, { fill = null, stroke = [0, 0, 0], width = 0.5, dash = null } = {}) {
    if (fill) this.color(fill);
    if (stroke) { this.color(stroke, true); this.op(`${this.n(width)} w ${dash ? `[${dash.join(' ')}] 0 d` : '[] 0 d'}`); }
    return this.op(`${this.n(x)} ${this.n(this.H - y - h)} ${this.n(w)} ${this.n(h)} re ${fill && stroke ? 'B' : fill ? 'f' : 'S'}`);
  }
  poly(pts, { fill = null, stroke = [0, 0, 0], width = 0.6 } = {}) {
    if (fill) this.color(fill);
    if (stroke) { this.color(stroke, true); this.op(`${this.n(width)} w [] 0 d`); }
    const s = pts.map(([x, y], i) => `${this.n(x)} ${this.n(this.H - y)} ${i ? 'l' : 'm'}`).join(' ');
    return this.op(`${s} h ${fill && stroke ? 'B' : fill ? 'f' : 'S'}`);
  }
  circle(cx, cy, r, { fill = null, stroke = [0, 0, 0], width = 0.5 } = {}) {
    const k = 0.5523 * r, y = this.H - cy, n = v => this.n(v);
    if (fill) this.color(fill);
    if (stroke) { this.color(stroke, true); this.op(`${n(width)} w [] 0 d`); }
    return this.op(`${n(cx + r)} ${n(y)} m ${n(cx + r)} ${n(y + k)} ${n(cx + k)} ${n(y + r)} ${n(cx)} ${n(y + r)} c ` +
      `${n(cx - k)} ${n(y + r)} ${n(cx - r)} ${n(y + k)} ${n(cx - r)} ${n(y)} c ${n(cx - r)} ${n(y - k)} ${n(cx - k)} ${n(y - r)} ${n(cx)} ${n(y - r)} c ` +
      `${n(cx + k)} ${n(y - r)} ${n(cx + r)} ${n(y - k)} ${n(cx + r)} ${n(y)} c ${fill && stroke ? 'B' : fill ? 'f' : 'S'}`);
  }
  /** jpeg: binary string of a JPEG file; drawn into the box (x, y, w, h) keeping its aspect. */
  image(jpeg, pw, ph, x, y, w, h) {
    const id = this.images.length;
    this.images.push({ data: jpeg, w: pw, h: ph });
    const s = Math.min(w / pw, h / ph), dw = pw * s, dh = ph * s;
    const ox = x + (w - dw) / 2, oy = y + (h - dh) / 2;
    return this.op(`q ${this.n(dw)} 0 0 ${this.n(dh)} ${this.n(ox)} ${this.n(this.H - oy - dh)} cm /Im${id} Do Q`);
  }
  /** The file as bytes. */
  bytes() {
    const objs = [];
    const add = s => { objs.push(s); return objs.length; };
    const fontR = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const fontB = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const imgIds = this.images.map(im => add(`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.data.length} >>\nstream\n${im.data}\nendstream`));
    const xo = imgIds.map((id, i) => `/Im${i} ${id} 0 R`).join(' ');
    const res = `<< /Font << /F1 ${fontR} 0 R /F2 ${fontB} 0 R >> /XObject << ${xo} >> >>`;
    const pagesId = objs.length + 1 + this.pages.length * 2;
    const pageIds = [];
    for (const ops of this.pages) {
      const body = ops.join('\n');
      const cid = add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
      const annots = ops.links.map(l => `<< /Type /Annot /Subtype /Link /Rect [${this.n(l.x)} ${this.n(this.H - l.y - l.h)} ${this.n(l.x + l.w)} ${this.n(this.H - l.y)}] /Border [0 0 0] /A << /S /URI /URI (${enc(l.url)}) >> >>`);
      pageIds.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${this.W} ${this.H}] /Resources ${res} /Contents ${cid} 0 R${annots.length ? ` /Annots [${annots.join(' ')}]` : ''} >>`));
    }
    add(`<< /Type /Pages /Kids [${pageIds.map(i => `${i} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);
    const cat = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
    let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
    const offs = [];
    objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
    out += `trailer\n<< /Size ${objs.length + 1} /Root ${cat} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    const b = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) b[i] = out.charCodeAt(i) & 0xff;
    return b;
  }
}

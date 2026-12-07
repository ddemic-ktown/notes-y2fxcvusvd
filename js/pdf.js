// pdf.js — a small PDF writer for invoices (added with invoices, stage 1).
// No library and no extra outside site: the app already depends on gstatic for
// Firebase, and a PDF library would be one more. This covers what an invoice needs:
// Letter pages, Helvetica and Helvetica-Bold, text, rules and grey bars, more than
// one page. Text is Windows-1252; anything outside it prints as "?".

// Helvetica advance widths (1/1000 em) for characters 32–126.
const HW = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
// The Windows-1252 characters people actually type that aren't Latin-1.
const CP = { 0x20AC: 128, 0x201A: 130, 0x2026: 133, 0x2018: 145, 0x2019: 146,
             0x201C: 147, 0x201D: 148, 0x2022: 149, 0x2013: 150, 0x2014: 151, 0x2122: 153 };
function byteOf(ch) {
  const c = ch.codePointAt(0);
  if (c >= 32 && c < 127) return c;
  if (c >= 160 && c <= 255) return c;
  if (CP[c]) return CP[c];
  if (c === 9) return 32;
  return 63;   // '?'
}
function esc(str) {
  let o = '';
  for (const ch of String(str == null ? '' : str)) {
    const b = byteOf(ch);
    if (b === 40 || b === 41 || b === 92) o += '\\' + String.fromCharCode(b);
    else if (b < 127) o += String.fromCharCode(b);
    else o += '\\' + b.toString(8).padStart(3, '0');
  }
  return o;
}
export function textWidth(str, size, bold = false) {
  let w = 0;
  for (const ch of String(str == null ? '' : str)) {
    const b = byteOf(ch);
    w += (b >= 32 && b < 127) ? HW[b - 32] : 556;
  }
  return (w * size / 1000) * (bold ? 1.06 : 1);   // bold runs a little wider
}
// Lines no wider than maxW; a word longer than a whole line is broken.
export function wrapText(str, size, maxW, bold = false) {
  const out = [];
  String(str == null ? '' : str).split(/\r?\n/).forEach(para => {
    let line = '';
    para.split(/\s+/).filter(Boolean).forEach(word => {
      const tryLine = line ? line + ' ' + word : word;
      if (textWidth(tryLine, size, bold) <= maxW) { line = tryLine; return; }
      if (line) out.push(line);
      line = '';
      while (textWidth(word, size, bold) > maxW) {
        let n = word.length;
        while (n > 1 && textWidth(word.slice(0, n), size, bold) > maxW) n--;
        out.push(word.slice(0, n));
        word = word.slice(n);
      }
      line = word;
    });
    out.push(line);
  });
  return out.length ? out : [''];
}

const f2 = (n) => (Math.round(n * 100) / 100).toString();
export class PdfDoc {
  constructor() { this.pages = []; this.images = []; this.newPage(); }
  newPage() { this.ops = []; this.pages.push(this.ops); }
  text(x, y, str, size = 10, bold = false, gray = 0) {
    this.ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${gray} g ${f2(x)} ${f2(y)} Td (${esc(str)}) Tj ET`);
  }
  textRight(xRight, y, str, size = 10, bold = false, gray = 0) {
    this.text(xRight - textWidth(str, size, bold), y, str, size, bold, gray);
  }
  textCenter(cx, y, str, size = 10, bold = false, gray = 0) {
    this.text(cx - textWidth(str, size, bold) / 2, y, str, size, bold, gray);
  }
  line(x1, y1, x2, y2, width = 0.5, gray = 0) {
    this.ops.push(`${gray} G ${width} w ${f2(x1)} ${f2(y1)} m ${f2(x2)} ${f2(y2)} l S`);
  }
  rect(x, y, w, h, gray = 0.93) {
    this.ops.push(`${gray} g ${f2(x)} ${f2(y)} ${f2(w)} ${f2(h)} re f`);
  }
  box(x, y, w, h, width = 0.6, gray = 0.45) {
    this.ops.push(`${gray} G ${width} w ${f2(x)} ${f2(y)} ${f2(w)} ${f2(h)} re S`);
  }
  // A JPEG, embedded as-is (DCTDecode). Returns the name to draw it with.
  addJpeg(bytes, w, h) {
    this.images.push({ bytes, w, h });
    return 'Im' + this.images.length;
  }
  image(name, x, y, w, h) {
    this.ops.push(`q ${f2(w)} 0 0 ${f2(h)} ${f2(x)} ${f2(y)} cm /${name} Do Q`);
  }
  // The whole file, as bytes. Text parts are pure ASCII (esc() writes the rest as
  // octal), so their lengths are byte counts; images go in as raw bytes.
  output() {
    const objs = [
      { s: '<< /Type /Catalog /Pages 2 0 R >>' },
      { s: '' },
      { s: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>' },
      { s: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>' },
    ];
    const imgRefs = this.images.map((im, i) => {
      objs.push({ s: `<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>`, bin: im.bytes });
      return `/Im${i + 1} ${objs.length} 0 R`;
    });
    const xobj = imgRefs.length ? ` /XObject << ${imgRefs.join(' ')} >>` : '';
    const kids = [];
    this.pages.forEach(ops => {
      const content = ops.join('\n');
      objs.push({ s: `<< /Length ${content.length} >>\nstream\n${content}\nendstream` });
      const contentNum = objs.length;
      objs.push({ s: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xobj} >> /Contents ${contentNum} 0 R >>` });
      kids.push(objs.length);
    });
    objs[1].s = `<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
    const enc = new TextEncoder();
    const parts = [];
    let len = 0;
    const put = (p) => { const b = typeof p === 'string' ? enc.encode(p) : p; parts.push(b); len += b.length; };
    put('%PDF-1.4\n');
    const offsets = [];
    objs.forEach((o, i) => {
      offsets.push(len);
      put(`${i + 1} 0 obj\n`);
      if (o.bin) { put(o.s + '\nstream\n'); put(o.bin); put('\nendstream'); } else put(o.s);
      put('\nendobj\n');
    });
    const xref = len;
    put(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join(''));
    put(`trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const out = new Uint8Array(len);
    let at = 0;
    parts.forEach(p => { out.set(p, at); at += p.length; });
    return out;
  }
}

// The customer's copy of an invoice, laid out like the company's own invoice
// (stage 3): logo, address and contact blocks at the top; Date / Invoice # table;
// Invoice To, P.O. No. and Project boxes; Qty / Description / U/M / Rate / Amount;
// a totals box and the GST/HST number. Measurements are in points from the TOP
// of a Letter page (612 × 792) and flipped when drawn.
// m: { number, date, po, project, billTo: [lines], rows: [{ qty, desc, um, unit, amount }]
//      (strings), subtotal, gstLabel, gst, total }
// look: { logo: { bytes, w, h } | null, address, website, contacts: [text, text], gstNo }
export function invoicePdf(m, look = {}) {
  const d = new PdfDoc();
  const Y = (top) => 792 - top;
  const L = 14, R = 598;
  const C = { qty: [L, 41], desc: [41, 459], um: [459, 495], rate: [495, 549], amt: [549, R] };
  const TABLE_TOP = 309, HEAD_H = 22, LH = 11;
  const BOTTOM_LAST = 617, BOTTOM_FULL = 748;
  const logo = look.logo && look.logo.bytes ? { name: d.addJpeg(look.logo.bytes, look.logo.w, look.logo.h), ...look.logo } : null;
  const lines = (txt) => String(txt || '').split(/\r?\n/).map(t => t.trim()).filter(Boolean);

  // Rows, wrapped, and split into pages: full pages hold more, the last one keeps
  // room for the totals box.
  const rows = (m.rows || []).map(r => ({ ...r, w: wrapText(r.desc || '', 9, C.desc[1] - C.desc[0] - 8) }));
  const cap = (bottom) => bottom - (TABLE_TOP + HEAD_H) - 8;
  const pages = [[]];
  let used = 0;
  rows.forEach(r => {
    const h = r.w.length * LH + 2;
    if (used + h > cap(BOTTOM_FULL) && pages[pages.length - 1].length) { pages.push([]); used = 0; }
    pages[pages.length - 1].push(r);
    used += h;
  });
  if (used > cap(BOTTOM_LAST)) {
    // The last page is too full for the totals box: what fits above it stays, the
    // rest (always less than a page) moves to one more page that carries the totals.
    const last = pages.pop();
    const keep = [];
    let u = 0;
    while (last.length && u + last[0].w.length * LH + 2 <= cap(BOTTOM_LAST)) { u += last[0].w.length * LH + 2; keep.push(last.shift()); }
    if (keep.length) pages.push(keep);
    pages.push(last);
  }

  const header = () => {
    let y = 30;
    if (logo) {
      const lh = Math.min(72, 150 * logo.h / logo.w);
      const lw = lh * logo.w / logo.h;
      d.image(logo.name, 22, Y(30 + lh), lw, lh);
      y = 30 + lh + 14;
    } else y = 46;
    [...lines(look.address), ...lines(look.website)].forEach(t => { d.text(22, Y(y), t, 10, true); y += 13; });
    (look.contacts || []).slice(0, 2).forEach((block, i) => {
      let cy = 46;
      lines(block).slice(0, 5).forEach(t => { d.text(i ? 386 : 219, Y(cy), t, 10, true, 0.45); cy += 14; });
    });
    d.textRight(580, Y(146), 'Invoice', 22, true);
    // Date / Invoice #
    d.box(423, Y(196), 158, 42);
    d.line(423, Y(175), 581, Y(175), 0.6, 0.45);
    d.line(504, Y(154), 504, Y(196), 0.6, 0.45);
    d.textCenter(463.5, Y(168), 'Date', 9);
    d.textCenter(542.5, Y(168), 'Invoice #', 9);
    d.textCenter(463.5, Y(189), m.date || '', 9);
    d.textCenter(542.5, Y(189), m.number || '', 9);
    // Invoice To
    d.box(L, Y(304), 242, 101);
    d.line(L, Y(225), 256, Y(225), 0.6, 0.45);
    d.text(26, Y(218), 'Invoice To', 9);
    let by = 237;
    (m.billTo || []).slice(0, 6).forEach(t => { d.text(17, Y(by), t, 9); by += 11; });
    // P.O. No. / Project
    d.box(292, Y(305), R - 292, 44);
    d.line(292, Y(283), R, Y(283), 0.6, 0.45);
    d.line(396, Y(261), 396, Y(305), 0.6, 0.45);
    d.textCenter(344, Y(276), 'P.O. No.', 9);
    d.textCenter(497, Y(276), 'Project', 9);
    if (m.po) d.textCenter(344, Y(298), m.po, 9);
    if (m.project) d.textCenter(497, Y(298), m.project, 9);
  };
  const table = (bottom) => {
    d.box(L, Y(bottom), R - L, bottom - TABLE_TOP);
    d.line(L, Y(TABLE_TOP + HEAD_H), R, Y(TABLE_TOP + HEAD_H), 0.6, 0.45);
    [C.desc[0], C.um[0], C.rate[0], C.amt[0]].forEach(x => d.line(x, Y(TABLE_TOP), x, Y(bottom), 0.6, 0.45));
    const mid = (c) => (c[0] + c[1]) / 2;
    d.textCenter(mid(C.qty), Y(TABLE_TOP + 15), 'Qty', 9);
    d.textCenter(mid(C.desc), Y(TABLE_TOP + 15), 'Description', 9);
    d.textCenter(mid(C.um), Y(TABLE_TOP + 15), 'U/M', 9);
    d.textCenter(mid(C.rate), Y(TABLE_TOP + 15), 'Rate', 9);
    d.textCenter(mid(C.amt), Y(TABLE_TOP + 15), 'Amount', 9);
  };
  pages.forEach((pageRows, pi) => {
    if (pi) d.newPage();
    const last = pi === pages.length - 1;
    header();
    table(last ? BOTTOM_LAST : BOTTOM_FULL);
    let y = TABLE_TOP + HEAD_H + 11;
    pageRows.forEach(r => {
      if (r.qty) d.text(C.qty[0] + 4, Y(y), r.qty, 9);
      r.w.forEach((t, i) => d.text(C.desc[0] + 4, Y(y + i * LH), t, 9));
      if (r.um) d.text(C.um[0] + 4, Y(y), r.um, 9);
      if (r.unit) d.textRight(C.rate[1] - 4, Y(y), r.unit, 9);
      if (r.amount) d.textRight(C.amt[1] - 4, Y(y), r.amount, 9);
      y += r.w.length * LH + 2;
    });
    if (pages.length > 1) d.textRight(R, Y(780), `Page ${pi + 1} of ${pages.length}`, 8, false, 0.45);
    if (!last) return;
    // Totals
    d.box(L, Y(730), R - L, 109);
    d.line(414, Y(621), 414, Y(730), 0.6, 0.45);
    d.line(414, Y(657), R, Y(657), 0.6, 0.45);
    d.line(414, Y(693), R, Y(693), 0.6, 0.45);
    d.text(426, Y(644), 'Subtotal', 12, true);
    d.textRight(R - 8, Y(644), m.subtotal || '', 10);
    d.text(426, Y(680), m.gstLabel || 'Total GST (5%)', 12, true);
    d.textRight(R - 8, Y(680), m.gst || '', 10);
    d.text(426, Y(718), 'Total', 16, true);
    d.textRight(R - 8, Y(718), m.total || '', 10);
    if (look.gstNo) {
      d.text(35, Y(754), 'GST/HST No.', 9);
      d.text(123, Y(754), look.gstNo, 9);
    }
  });
  return d.output();
}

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
  constructor() { this.pages = []; this.newPage(); }
  newPage() { this.ops = []; this.pages.push(this.ops); }
  text(x, y, str, size = 10, bold = false, gray = 0) {
    this.ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${gray} g ${f2(x)} ${f2(y)} Td (${esc(str)}) Tj ET`);
  }
  textRight(xRight, y, str, size = 10, bold = false, gray = 0) {
    this.text(xRight - textWidth(str, size, bold), y, str, size, bold, gray);
  }
  line(x1, y1, x2, y2, width = 0.5, gray = 0) {
    this.ops.push(`${gray} G ${width} w ${f2(x1)} ${f2(y1)} m ${f2(x2)} ${f2(y2)} l S`);
  }
  rect(x, y, w, h, gray = 0.93) {
    this.ops.push(`${gray} g ${f2(x)} ${f2(y)} ${f2(w)} ${f2(h)} re f`);
  }
  // The whole file. Every byte is ASCII (esc() writes the rest as octal), so string
  // lengths are byte offsets and the cross-reference table can be counted directly.
  output() {
    const objs = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '',   // the page tree, filled in below
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    ];
    const kids = [];
    this.pages.forEach(ops => {
      const content = ops.join('\n');
      objs.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
      const contentNum = objs.length;
      objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentNum} 0 R >>`);
      kids.push(objs.length);
    });
    objs[1] = `<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
    let out = '%PDF-1.4\n';
    const offsets = [];
    objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`
      + offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
    out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return new TextEncoder().encode(out);
  }
}

// The customer's copy of an invoice. `inv`: { company, number, date, billTo: [lines],
// rows: [{ desc, qty, unit, amount }] (strings, already formatted), subtotal, gstLabel,
// gst, total }. A plain layout for now — it follows the sample invoice in a later stage.
export function invoicePdf(inv) {
  const d = new PdfDoc();
  const L = 50, R = 562, TOP = 742, BOTTOM = 56;
  const cDesc = L + 6, cQty = 386, cUnit = 470, cAmt = R - 6, descW = 290;
  const LH = 13;
  let y = TOP;
  const head = (first) => {
    y = TOP;
    if (inv.company) d.text(L, y, inv.company, 16, true);
    d.textRight(R, y, 'INVOICE', 20, true);
    y -= 22;
    d.textRight(R, y, `Invoice # ${inv.number || ''}`, 10);
    y -= 14;
    if (inv.date) d.textRight(R, y, `Date: ${inv.date}`, 10);
    if (!first) { y -= 14; d.textRight(R, y, `Page ${d.pages.length}`, 9, false, 0.45); }
    y -= 28;
    if (first && inv.billTo && inv.billTo.length) {
      d.text(L, y, 'BILL TO', 9, true, 0.45);
      y -= 15;
      inv.billTo.forEach(t => { d.text(L, y, t, 11); y -= 14; });
      y -= 14;
    }
    d.rect(L, y - 6, R - L, 20);
    d.text(cDesc, y, 'Description', 10, true);
    d.textRight(cQty, y, 'Qty', 10, true);
    d.textRight(cUnit, y, 'Unit price', 10, true);
    d.textRight(cAmt, y, 'Amount', 10, true);
    y -= 22;
  };
  head(true);
  (inv.rows || []).forEach(r => {
    const lines = wrapText(r.desc || '', 10, descW);
    const h = lines.length * LH + 7;
    if (y - h < BOTTOM) { d.newPage(); head(false); }
    lines.forEach((t, i) => d.text(cDesc, y - i * LH, t, 10));
    if (r.qty) d.textRight(cQty, y, r.qty, 10);
    if (r.unit) d.textRight(cUnit, y, r.unit, 10);
    if (r.amount) d.textRight(cAmt, y, r.amount, 10);
    y -= h;
    d.line(L, y + LH - 3, R, y + LH - 3, 0.3, 0.82);
  });
  if (y - 70 < BOTTOM) { d.newPage(); head(false); }
  y -= 8;
  d.textRight(cUnit, y, 'Subtotal', 10);
  d.textRight(cAmt, y, inv.subtotal || '', 10);
  y -= 16;
  d.textRight(cUnit, y, inv.gstLabel || 'GST', 10);
  d.textRight(cAmt, y, inv.gst || '', 10);
  y -= 10;
  d.line(cUnit - 70, y, R, y, 0.7, 0);
  y -= 16;
  d.textRight(cUnit, y, 'Total', 12, true);
  d.textRight(cAmt, y, inv.total || '', 12, true);
  return d.output();
}

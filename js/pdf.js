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

// READ-ONLY FLAG (v2026.12.11-1625): every PDF is written with the Standard security handler
// (40-bit RC4, revision 2): an empty password to open it, a random one to change it, and
// permissions of print and copy only — no editing, no annotations. Viewers that honour
// permissions (Acrobat and most others) won't edit it; a few apps ignore the flag.
function md5(bytes) {
  const S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
  const K = [];
  for (let i = 0; i < 64; i++) K.push(Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0);
  const n = bytes.length;
  const padLen = (((n + 8) >> 6) + 1) * 64;
  const buf = new Uint8Array(padLen);
  buf.set(bytes);
  buf[n] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(padLen - 8, (n * 8) >>> 0, true);
  dv.setUint32(padLen - 4, Math.floor(n / 536870912) >>> 0, true);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  for (let off = 0; off < padLen; off += 64) {
    const M = [];
    for (let j = 0; j < 16; j++) M.push(dv.getUint32(off + j * 4, true));
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      F = (F + A + K[i] + M[g]) >>> 0;
      A = D; D = C; C = B;
      B = (B + ((F << S[i]) | (F >>> (32 - S[i])))) >>> 0;
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
  }
  const out = new Uint8Array(16);
  const ov = new DataView(out.buffer);
  [a0, b0, c0, d0].forEach((v, i) => ov.setUint32(i * 4, v, true));
  return out;
}
function rc4(key, data) {
  const S = new Uint8Array(256);
  for (let i = 0; i < 256; i++) S[i] = i;
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + S[i] + key[i % key.length]) & 255;
    const t = S[i]; S[i] = S[j]; S[j] = t;
  }
  const out = new Uint8Array(data.length);
  for (let k = 0, i = 0, j = 0; k < data.length; k++) {
    i = (i + 1) & 255;
    j = (j + S[i]) & 255;
    const t = S[i]; S[i] = S[j]; S[j] = t;
    out[k] = data[k] ^ S[(S[i] + S[j]) & 255];
  }
  return out;
}
const PDF_PAD = new Uint8Array([0x28, 0xBF, 0x4E, 0x5E, 0x4E, 0x75, 0x8A, 0x41, 0x64, 0x00, 0x4E, 0x56, 0xFF, 0xFA, 0x01, 0x08,
  0x2E, 0x2E, 0x00, 0xB6, 0xD0, 0x68, 0x3E, 0x80, 0x2F, 0x0C, 0xA9, 0xFE, 0x64, 0x53, 0x69, 0x7A]);
const PDF_PERMS = -44;   // print + copy; no modify, no annotations
const cat = (...arrs) => { const n = arrs.reduce((t, a) => t + a.length, 0); const o = new Uint8Array(n); let at = 0; arrs.forEach(a => { o.set(a, at); at += a.length; }); return o; };
const hex = (b) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
function rand16() {
  const b = new Uint8Array(16);
  if (globalThis.crypto && crypto.getRandomValues) crypto.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  return b;
}
function pdfSecurity() {
  const id = rand16();
  const owner = md5(rand16()).slice(0, 5);          // padded random owner password, hashed (Alg. 3)
  const O = rc4(owner, PDF_PAD);
  const p = new Uint8Array(4);
  new DataView(p.buffer).setInt32(0, PDF_PERMS, true);
  const key = md5(cat(PDF_PAD, O, p, id)).slice(0, 5);   // Alg. 2, empty user password
  const U = rc4(key, PDF_PAD);                            // Alg. 4
  return {
    id, dict: `<< /Filter /Standard /V 1 /R 2 /O <${hex(O)}> /U <${hex(U)}> /P ${PDF_PERMS} >>`,
    objKey: (num) => md5(cat(key, new Uint8Array([num & 255, (num >> 8) & 255, (num >> 16) & 255, 0, 0]))).slice(0, 10),
  };
}

const f2 = (n) => (Math.round(n * 100) / 100).toString();
export class PdfDoc {
  // drawPages (v2026.12.11-1625): the same drawing as plain commands, for the in-app preview.
  constructor() { this.pages = []; this.images = []; this.drawPages = []; this.newPage(); }
  newPage() { this.ops = []; this.pages.push(this.ops); this.cmds = []; this.drawPages.push(this.cmds); }
  text(x, y, str, size = 10, bold = false, gray = 0) {
    this.ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${gray} g ${f2(x)} ${f2(y)} Td (${esc(str)}) Tj ET`);
    this.cmds.push({ k: 't', x, y, s: String(str == null ? '' : str), size, bold, gray });
  }
  textRight(xRight, y, str, size = 10, bold = false, gray = 0) {
    this.text(xRight - textWidth(str, size, bold), y, str, size, bold, gray);
  }
  textCenter(cx, y, str, size = 10, bold = false, gray = 0) {
    this.text(cx - textWidth(str, size, bold) / 2, y, str, size, bold, gray);
  }
  line(x1, y1, x2, y2, width = 0.5, gray = 0) {
    this.ops.push(`${gray} G ${width} w ${f2(x1)} ${f2(y1)} m ${f2(x2)} ${f2(y2)} l S`);
    this.cmds.push({ k: 'l', x1, y1, x2, y2, width, gray });
  }
  rect(x, y, w, h, gray = 0.93) {
    this.ops.push(`${gray} g ${f2(x)} ${f2(y)} ${f2(w)} ${f2(h)} re f`);
    this.cmds.push({ k: 'r', x, y, w, h, gray });
  }
  box(x, y, w, h, width = 0.6, gray = 0.45) {
    this.ops.push(`${gray} G ${width} w ${f2(x)} ${f2(y)} ${f2(w)} ${f2(h)} re S`);
    this.cmds.push({ k: 'b', x, y, w, h, width, gray });
  }
  // A JPEG, embedded as-is (DCTDecode). Returns the name to draw it with.
  addJpeg(bytes, w, h) {
    this.images.push({ bytes, w, h });
    return 'Im' + this.images.length;
  }
  image(name, x, y, w, h) {
    this.ops.push(`q ${f2(w)} 0 0 ${f2(h)} ${f2(x)} ${f2(y)} cm /${name} Do Q`);
    this.cmds.push({ k: 'i', name, x, y, w, h });
  }
  // The whole file, as bytes. Text parts are pure ASCII (esc() writes the rest as
  // octal), so their lengths are byte counts; images go in as raw bytes.
  output({ lock = true } = {}) {
    const enc = new TextEncoder();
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
      objs.push({ s: `<< /Length ${content.length} >>`, bin: enc.encode(content) });
      const contentNum = objs.length;
      objs.push({ s: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xobj} >> /Contents ${contentNum} 0 R >>` });
      kids.push(objs.length);
    });
    objs[1].s = `<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
    const sec = lock ? pdfSecurity() : null;
    if (sec) objs.push({ s: sec.dict });
    const parts = [];
    let len = 0;
    const put = (p) => { const b = typeof p === 'string' ? enc.encode(p) : p; parts.push(b); len += b.length; };
    put('%PDF-1.4\n');
    const offsets = [];
    objs.forEach((o, i) => {
      offsets.push(len);
      put(`${i + 1} 0 obj\n`);
      if (o.bin) { put(o.s + '\nstream\n'); put(sec ? rc4(sec.objKey(i + 1), o.bin) : o.bin); put('\nendstream'); } else put(o.s);
      put('\nendobj\n');
    });
    const xref = len;
    put(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join(''));
    const trail = sec ? ` /Encrypt ${objs.length} 0 R /ID [<${hex(sec.id)}> <${hex(sec.id)}>]` : '';
    put(`trailer\n<< /Size ${objs.length + 1} /Root 1 0 R${trail} >>\nstartxref\n${xref}\n%%EOF\n`);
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
//      (strings), subtotal, gstLabel, gst, total, deposit?, balance? }
// look: { logo: { bytes, w, h } | null, address, website, contacts: [text, text], gstNo }
export function invoicePdf(m, look = {}) { return invoiceDoc(m, look).output(); }
// The drawn invoice, before it becomes a file (v2026.12.11-1625): the PDF and the preview share it.
export function invoiceDoc(m, look = {}) {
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

  // One line at 9 pt, or two smaller ones when it's too long for its box (v2026.12.31-0756: Project is often an address).
  const boxed = (cx, w, txt) => {
    const t = String(txt || '').trim();
    if (!t) return;
    if (wrapText(t, 9, w).length === 1) { d.textCenter(cx, Y(298), t, 9); return; }
    let size = 8, ls = wrapText(t, size, w);
    while (ls.length > 2 && size > 5.5) { size -= 0.5; ls = wrapText(t, size, w); }
    ls.slice(0, 2).forEach((l, i) => d.textCenter(cx, Y(ls.length === 1 ? 298 : 292 + i * 9.5), l, size));
  };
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
    d.textRight(580, Y(146), m.title || 'Invoice', 22, true);
    // Date / Invoice #
    d.box(423, Y(196), 158, 42);
    d.line(423, Y(175), 581, Y(175), 0.6, 0.45);
    d.line(504, Y(154), 504, Y(196), 0.6, 0.45);
    d.textCenter(463.5, Y(168), 'Date', 9);
    d.textCenter(542.5, Y(168), m.numLabel || 'Invoice #', 9);
    d.textCenter(463.5, Y(189), m.date || '', 9);
    d.textCenter(542.5, Y(189), m.number || '', 9);
    // Invoice To
    d.box(L, Y(304), 242, 101);
    d.line(L, Y(225), 256, Y(225), 0.6, 0.45);
    d.text(26, Y(218), m.toLabel || 'Invoice To', 9);
    let by = 237;
    (m.billTo || []).slice(0, 6).forEach(t => { d.text(17, Y(by), t, 9); by += 11; });
    // P.O. No. / Project
    d.box(292, Y(305), R - 292, 44);
    d.line(292, Y(283), R, Y(283), 0.6, 0.45);
    d.line(396, Y(261), 396, Y(305), 0.6, 0.45);
    d.textCenter(344, Y(276), 'P.O. No.', 9);
    d.textCenter(497, Y(276), 'Project', 9);
    boxed(344, 98, m.po);
    boxed(497, 196, m.project);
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
      r.w.forEach((t, i) => {
        // ☐ / ☑ (v2026.12.12-0659): Helvetica has no box, so it's drawn.
        const bx = /^([☐☑]) /.exec(t);
        if (!bx) { d.text(C.desc[0] + 4, Y(y + i * LH), t, 9); return; }
        const x0 = C.desc[0] + 4, yb = Y(y + i * LH) - 1;
        d.box(x0, yb, 7, 7, 0.6, 0);
        if (bx[1] === '☑') { d.line(x0 + 1.3, yb + 3.6, x0 + 3, yb + 1.6, 0.9, 0); d.line(x0 + 3, yb + 1.6, x0 + 6, yb + 6, 0.9, 0); }
        d.text(x0 + 10, Y(y + i * LH), t.slice(2), 9);
      });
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
    if (m.balance) {
      // A deposit (v2026.12.12-0006): five rows in the same box — Less deposit and Balance due under Total.
      const tr = [['Subtotal', m.subtotal, 11], [m.gstLabel || 'Total GST (5%)', m.gst, 11], ['Total', m.total, 11],
        ['Less deposit', m.deposit, 11], ['Balance due', m.balance, 14]];
      const h = 109 / tr.length;
      tr.forEach(([lab, val, sz], i) => {
        const top = 621 + i * h;
        if (i) d.line(414, Y(top), R, Y(top), 0.6, 0.45);
        d.text(426, Y(top + h * 0.68), lab, sz, true);
        d.textRight(R - 8, Y(top + h * 0.68), val || '', 10);
      });
    } else {
    d.line(414, Y(657), R, Y(657), 0.6, 0.45);
    d.line(414, Y(693), R, Y(693), 0.6, 0.45);
    d.text(426, Y(644), 'Subtotal', 12, true);
    d.textRight(R - 8, Y(644), m.subtotal || '', 10);
    d.text(426, Y(680), m.gstLabel || 'Total GST (5%)', 12, true);
    d.textRight(R - 8, Y(680), m.gst || '', 10);
    d.text(426, Y(718), 'Total', 16, true);
    d.textRight(R - 8, Y(718), m.total || '', 10);
    }
    // How to pay (v2026.12.11-1625), in the empty left part of the totals box.
    const pay = [];
    if (m.kind !== 'estimate') lines(look.payment).forEach(t => pay.push(...wrapText(t, 9.5, 414 - L - 22)));
    pay.slice(0, 7).forEach((t, i) => d.text(L + 10, Y(640 + i * 13), t, 9.5));
    if (look.gstNo) {
      d.text(35, Y(754), 'GST/HST No.', 9);
      d.text(123, Y(754), look.gstNo, 9);
    }
  });
  return d;
}

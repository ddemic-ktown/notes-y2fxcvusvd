// iif.js — Parse work notes and generate QuickBooks IIF files

const MONTH_NAMES = ['january','february','march','april','may','june',
  'july','august','september','october','november','december'];

// ---------- Fuzzy matching ----------
function levenshtein(a, b) {
  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, (_, i) => {
    const row = new Array(n + 1).fill(0);
    row[0] = i;
    return row;
  });
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = a[i-1] === b[j-1]
        ? dp[i-1][j-1]
        : 1 + Math.min(dp[i-1][j], dp[i][j-1], dp[i-1][j-1]);
    }
  }
  return dp[m][n];
}

function normalize(s) {
  return s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

const NOISE_WORDS = new Set(['and', 'the', 'at', 'in', 'of', 'a', 'an', 'for', 'on', 'to', 'by', 'or']);

function queryWords(s) {
  return normalize(s).split(' ').filter(w => w.length > 1 && !NOISE_WORDS.has(w));
}

// Recall-oriented: fraction of query words found in haystack
function recallScore(qWords, haystackText) {
  if (!qWords.length) return 0;
  const hWords = new Set(normalize(haystackText).split(' ').filter(w => w.length > 1));
  let matched = 0;
  for (const w of qWords) {
    if (hWords.has(w)) { matched++; continue; }
    for (const hw of hWords) {
      const dist = levenshtein(w, hw);
      if (dist <= Math.max(1, Math.floor(Math.max(w.length, hw.length) * 0.3))) {
        matched += 0.7; break;
      }
    }
  }
  return matched / qWords.length;
}

// Length-weighted recall: longer/more-distinctive words count more than short ones.
// e.g. "tamarack" (weight 6) vs "rob" (weight 1) — avoids short first-name false matches.
function weightedRecallScore(qWords, haystackText) {
  if (!qWords.length) return 0;
  const hWords = new Set(normalize(haystackText).split(' ').filter(w => w.length > 1));
  let matched = 0;
  let total = 0;
  for (const w of qWords) {
    const weight = Math.max(1, w.length - 2);
    total += weight;
    if (hWords.has(w)) { matched += weight; continue; }
    for (const hw of hWords) {
      const dist = levenshtein(w, hw);
      if (dist <= Math.max(1, Math.floor(Math.max(w.length, hw.length) * 0.3))) {
        matched += weight * 0.7; break;
      }
    }
  }
  return total > 0 ? matched / total : 0;
}

// Reverse-direction match: scans a chunk of free-form text (e.g. one line of
// a work note) for mentions of a *known* customer — checking both their name
// and any other recorded info (address, notes, etc. from their default note).
// This lets the parser pick out the right customer even when the line also
// contains unrelated narrative, instead of requiring that text be commented out.
// customers = [{ name, searchText }] where searchText includes full note body
// (title + everything else, e.g. address)
export function matchCustomerToText(text, customers) {
  if (!customers.length) return { name: '', score: 0 };
  const textWords = queryWords(text);
  let best = { name: '', score: 0 };
  for (const c of customers) {
    const nameWords = queryWords(c.name || '');
    if (!nameWords.length) continue;
    const infoWords = queryWords(c.searchText || c.name || '');
    const nameScore = recallScore(nameWords, text);
    const infoScore = recallScore(infoWords, text);
    // Reverse score: what fraction (by word weight) of the text's words appear
    // in this customer's full info? A customer whose note contains ALL the
    // clue words from the line (e.g. both "rob" and "tamarack") scores much
    // higher than one whose name merely shares a short word like "rob".
    const reverseScore = weightedRecallScore(textWords, c.searchText || c.name || '');
    const score = Math.max(
      nameScore,
      reverseScore * 0.7,
      nameScore * 0.5 + infoScore * 0.3 + reverseScore * 0.2
    );
    if (score > best.score) best = { name: c.name, score };
  }
  return best;
}

// customers = [{ name, searchText }] where searchText includes full note body
export function fuzzyMatchCustomer(query, customers) {
  if (!customers.length) return { name: query, score: 0 };
  const qw = queryWords(query);
  if (!qw.length) return { name: customers[0].name || query, score: 0 };

  let best = { name: customers[0].name || query, score: 0 };
  for (const c of customers) {
    const nameScore = recallScore(qw, c.name || '');
    const fullScore = recallScore(qw, c.searchText || c.name || '');
    // Use full-text score but give a small bonus when name alone is a strong match
    const score = Math.max(nameScore, nameScore * 0.4 + fullScore * 0.6);
    if (score > best.score) best = { name: c.name, score };
  }
  return best;
}

// ---------- Time parsing ----------
function parseTimeValue(s) {
  s = s.trim().toLowerCase();
  const ampm = s.endsWith('am') ? 'am' : s.endsWith('pm') ? 'pm' : null;
  const t = s.replace(/[amp]/g, '').trim();
  let hours = 0, minutes = 0;
  if (t.includes(':')) {
    [hours, minutes] = t.split(':').map(Number);
  } else if (t.includes('.')) {
    [hours, minutes] = t.split('.').map(Number);
  } else {
    hours = parseFloat(t) || 0;
  }
  if (ampm === 'pm' && hours < 12) hours += 12;
  if (ampm === 'am' && hours === 12) hours = 0;
  return hours + (minutes || 0) / 60;
}

function parseTimeRange(s) {
  const m = s.match(/^([\d.:]+(?:am|pm)?)\s*[-–]\s*([\d.:]+(?:am|pm)?)$/i);
  if (!m) return null;
  const start = parseTimeValue(m[1]);
  const end = parseTimeValue(m[2]);
  let diff = end - start;
  if (diff <= 0) diff += 12;
  return Math.round(diff * 100) / 100;
}

function parseHoursDuration(s) {
  const m = s.match(/^([\d.]+)\s*hrs?$/i);
  if (!m) return null;
  return parseFloat(m[1]);
}

// ---------- Date parsing ----------
// Builds a real Date, rejecting anything that would silently roll over
// (Feb 30 becoming Mar 2, month 13 becoming next January, and so on).
function makeDate(year, monthIndex, day) {
  if (!(monthIndex >= 0 && monthIndex <= 11)) return null;
  if (!(day >= 1 && day <= 31)) return null;
  const d = new Date(year, monthIndex, day);
  if (d.getFullYear() !== year || d.getMonth() !== monthIndex || d.getDate() !== day) return null;
  return d;
}

// Two-digit years are this century: 26 -> 2026.
function fullYear(n) {
  return n < 100 ? 2000 + n : n;
}

// A whole line that is nothing but a date. Recognised forms:
//   August 14 | august 14th | Aug 14 | Aug. 14 | Sept 14 | August 14, 2026
//   Thu Aug 14 | Thursday, August 14        (leading weekday optional)
//   8/14 | 8/14/26 | 8/14/2026              (month/day, North American order)
//   2026-08-14                              (ISO)
// Dash-separated numerics like "8-14" are deliberately NOT dates — that is the
// time-range syntax used on work lines ("davor 8-4 smith").
function parseDate(line) {
  const clean = line.trim().replace(/,/g, ' ').replace(/\s+/g, ' ').trim();

  // ISO: 2026-08-14
  const iso = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) {
    return makeDate(parseInt(iso[1], 10), parseInt(iso[2], 10) - 1, parseInt(iso[3], 10));
  }

  // Slash: 8/14, 8/14/26, 8/14/2026
  const slash = clean.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/);
  if (slash) {
    const year = slash[3] ? fullYear(parseInt(slash[3], 10)) : new Date().getFullYear();
    return makeDate(year, parseInt(slash[1], 10) - 1, parseInt(slash[2], 10));
  }

  // Month name, full or abbreviated, with an optional leading weekday.
  const WEEKDAY = '(?:mon|tues?|wed(?:nes)?|thur?s?|fri|sat(?:ur)?|sun)(?:day)?\\.?';
  const re = new RegExp(
    `^(?:${WEEKDAY}\\s+)?([a-z]{3,})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+(\\d{2}|\\d{4}))?$`,
    'i'
  );
  const m = clean.match(re);
  if (!m) return null;
  // The word must be a real month or a truncation of one — "aug"/"sept" yes,
  // "augustus" no.
  const word = m[1].toLowerCase();
  const month = MONTH_NAMES.findIndex(name => name.startsWith(word));
  const day = parseInt(m[2], 10);
  const year = m[3] ? fullYear(parseInt(m[3], 10)) : new Date().getFullYear();
  return makeDate(year, month, day);
}

export function formatDate(d) {
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  // Two-digit year (v2026.10.01-2033): QuickBooks Desktop's .iif import expects MM/DD/YY.
  const yy = String(d.getFullYear() % 100).padStart(2, '0');
  return `${mm}/${dd}/${yy}`;
}

export function formatDuration(hours) {
  const h = Math.floor(hours);
  const m = Math.round((hours - h) * 60);
  return `${h}:${String(m).padStart(2, '0')}`;
}


// ---------- Main parser ----------
// employees = [{ name: 'Davor' }, ...] — passed in from app settings
// range: optional { from: Date|null, to: Date|null } — days outside the range are
// skipped BEFORE the expensive customer matching. Employee state is still tracked
// across skipped days so "who's active" carries into the selected range correctly.
export function parseHoursNote(text, customers, employees, range = {}) {
  // Normalise employee list — use passed-in list or fall back to defaults
  const empList = (employees && employees.length)
    ? employees.map(e => (typeof e === 'string' ? e : e.name).trim())
    : ['Davor', 'Janet'];

  // Parse the whole note — the caller's date range decides what gets processed.
  // (Old "// ---- IIF exported ----" markers are comment lines, harmlessly skipped.)
  const lines = text.split('\n');
  const entries = [];
  let currentDate = null;
  let activeEmployees = [];

  // Indexed, because each entry records WHICH line it came from. The hours
  // screen writes corrections back into the note, and locating the line by
  // matching its text would be unsafe: identical lines genuinely recur
  // ("davor 8-4 smith" on Monday and again on Tuesday), so an edit would land
  // on the wrong day. Position is the key; the text is only a sanity check.
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const rawLine = lines[lineIndex];
    // Strip inline comments (// and everything after)
    const uncommented = rawLine.replace(/\/\/.*$/, '');
    const line = uncommented.trim();
    if (!line) continue;

    const stripped = line.replace(/^[-•*]\s*/, '').trim();
    if (!stripped) continue;

    // Try date line
    const parsedDate = parseDate(stripped);
    if (parsedDate) {
      currentDate = parsedDate;
      activeEmployees = [];
      continue;
    }
    if (!currentDate) continue;

    // Detect employees from the configured list. Notes usually mention just the
    // first name ("davor"), while settings hold the full QuickBooks name
    // ("Davor Demic(Hours)") — match either, but always report the full name.
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const empDefs = empList.map(full => {
      const first = full.trim().split(/[\s(]+/)[0];
      return {
        full,
        fullRe: new RegExp(`\\b${esc(full)}(?!\\w)`, 'i'),
        firstRe: new RegExp(`\\b${esc(first)}\\b`, 'i'),
      };
    });
    let working = stripped;
    const foundDefs = empDefs.filter(d => d.fullRe.test(working) || d.firstRe.test(working));

    let employeesFound = [];
    let employeeConfidence = 1.0;

    if (foundDefs.length > 0) {
      employeesFound = foundDefs.map(d => d.full);
      activeEmployees = employeesFound.slice();
    } else {
      employeesFound = activeEmployees.slice();
      employeeConfidence = activeEmployees.length > 0 ? 0.85 : 0;
    }

    // Out of the selected date range — employee state is updated (above), but
    // skip the hours parsing and expensive customer matching entirely.
    if ((range.from && currentDate < range.from) || (range.to && currentDate > range.to)) continue;

    // Remove employee name mentions (full or first) and "and" between them
    let cleaned = working;
    for (const d of empDefs) {
      cleaned = cleaned
        .replace(new RegExp(d.fullRe.source, 'gi'), '')
        .replace(new RegExp(d.firstRe.source, 'gi'), '');
    }
    cleaned = cleaned.replace(/\band\b/gi, '').trim();

    // Extract all time ranges (e.g. "9.15-3.05, 3.05-4.40") and sum them
    let hours = null;
    let hoursConfidence = 1.0;
    const timeRangeRe = /([\d.:]+(?:am|pm)?)\s*[-–]\s*([\d.:]+(?:am|pm)?)/gi;
    let trMatch;
    let totalHours = 0;
    let foundRanges = false;
    const usedRanges = [];
    while ((trMatch = timeRangeRe.exec(cleaned)) !== null) {
      const rangeHours = parseTimeRange(trMatch[0]);
      if (rangeHours !== null && rangeHours > 0) {
        totalHours += rangeHours;
        usedRanges.push(trMatch[0]);
        foundRanges = true;
      }
    }
    if (foundRanges) {
      hours = Math.round(totalHours * 100) / 100;
      for (const r of usedRanges) cleaned = cleaned.replace(r, '');
      cleaned = cleaned.trim();
    }

    // Extract duration (e.g. "3.5hrs")
    if (hours === null) {
      const durMatch = cleaned.match(/([\d.]+\s*hrs?)/i);
      if (durMatch) {
        hours = parseHoursDuration(durMatch[1]);
        cleaned = cleaned.replace(durMatch[0], '').trim();
      }
    }

    if (!hours || hours <= 0) hoursConfidence = 0;

    // First, look for a *known* customer mentioned anywhere in the remaining
    // text (by name and/or address/notes on file). This lets the parser
    // ignore surrounding narrative ("fixed the faucet, very happy, etc.")
    // without needing it commented out.
    const known = cleaned ? matchCustomerToText(cleaned, customers) : { name: '', score: 0 };

    let customerText, match;
    if (known.score >= 0.5) {
      customerText = known.name;
      match = known;
    } else {
      // No confident match to a known customer — use an obvious placeholder
      // so the entry stands out in review and is easy to fill in by hand.
      customerText = 'Bilbo Baggins';
      match = { name: customerText, score: 0 };
    }

    const confidence = Math.round(
      (employeeConfidence * 0.3 + (match.score || 0) * 0.5 + hoursConfidence * 0.2) * 100
    );
    const needsReview = confidence < 80 || !hours || !customerText || employeesFound.length === 0;

    let issue = '';
    if (!employeesFound.length) issue = 'No employees detected';
    else if (!hours || hours <= 0) issue = 'Hours unclear';
    else if (!customerText) issue = 'No customer found';
    else if (match.score < 0.5) issue = 'Customer uncertain';

    entries.push({
      date: currentDate,
      dateFormatted: formatDate(currentDate),
      employees: employeesFound,
      customer: customerText,
      customerMatched: match.score >= 0.4 ? match.name : customerText,
      customerScore: match.score,
      hours: hours || 0,
      hoursFormatted: hours ? formatDuration(hours) : '',
      confidence,
      raw: rawLine.trim(),
      lineIndex,          // position in the note body — see the loop comment
      needsReview,
      issue,
    });
  }

  return entries;
}

// ---------- IIF generation ----------
// QuickBooks service items per employee classification. These must exist as
// Service-type items in the QB company file, with these EXACT names — the match
// is literal, and a wrong character fails every row with "The specified Item is
// not present in QuickBooks or is not Service Type Item [15182]".
//
// These are only the FALLBACK now (v2026.08.19-1223): the real values live in
// Settings → Time Logger, because the correct spelling is a fact about someone's
// QuickBooks file and nobody should need a code change to correct it. That is
// exactly how the space after the colon became a problem — it was unarguable in
// a constant and there was no way to try the other spelling.
export const DEFAULT_ITEM_APPRENTICE = 'Service Rates:Labour Rate';
export const DEFAULT_ITEM_JOURNEYMAN = 'Service Rates:Standard Labour';

// employeeTypeMap: lowercased employee name → position id
// items: { positionId: item } — blank or missing falls back to the
// defaults above rather than writing an empty ITEM, which QuickBooks would
// reject with a less obvious error than a wrong name.
// payrollMap (v2026.10.01-2229): lowercased employee name → QuickBooks PAYROLL item.
// Employees on payroll need their hours transferred to it (PITEM +
// XFERTOPAYROLL=Y), or the import errors on their rows. Blank = not on
// payroll: PITEM empty and N, which is what every row effectively was before.
// otMap (v2026.10.01-2234): lowercased name → OVERTIME payroll item. When an employee
// has both, each day's hours are counted in entry order and anything past
// OT_DAILY_HOURS goes to the overtime item (BC's daily rule); a row that
// crosses the line is split in two. Days are keyed by e.dateIso.
export const OT_DAILY_HOURS = 8;
export function generateIIF(entries, employeeTypeMap = {}, companyName = 'Company Organizer Ninja', items = {}, payrollMap = {}, otMap = {}) {
  const ITEM_APPRENTICE = String(items.apprentice || '').trim() || DEFAULT_ITEM_APPRENTICE;
  const ITEM_JOURNEYMAN = String(items.journeyman || '').trim() || DEFAULT_ITEM_JOURNEYMAN;
  const lines = [
    `!TIMERHDR\tVER\tREV\tCOMPANYNAME`,
    `TIMERHDR\t8\t0\t${companyName}`,
    // BILLINGSTATUS added v2026.09.18-0912: 0 = not billable, 1 = billable.
    // Without the column QuickBooks treats every row as chargeable, so
    // non-billable time would turn up when you invoice the customer. The ITEM
    // is deliberately the SAME for both — the hours are paid either way, only
    // the billing flag differs.
    `!TIMEACT\tDATE\tJOB\tEMP\tITEM\tPITEM\tDURATION\tXFERTOPAYROLL\tBILLINGSTATUS\tNOTE`,
  ];
  const usedByEmpDay = {};          // `${emp}|${day}` → hours already counted
  for (const e of entries) {
    if (!e.employees.length || !e.hours || !e.customerMatched) continue;
    const billing = e.billable === false ? 0 : 1;
    for (const emp of e.employees) {
      // items is { positionId: item } (v2026.12.12-0801); an unknown position falls back as before.
      const t = employeeTypeMap[emp.toLowerCase()];
      const item = String(items[t] || '').trim() || (t === 'apprentice' ? ITEM_APPRENTICE : ITEM_JOURNEYMAN);
      // NOTE stays EMPTY. The crew line's note ("travel", "warranty") is
      // internal — it explains the hours to you, not to QuickBooks. The entry
      // still carries `e.note` if that decision is ever revisited.
      const pitem = String(payrollMap[emp.toLowerCase()] || '').trim();
      const otItem = String(otMap[emp.toLowerCase()] || '').trim();
      const xfer = pitem ? 'Y' : 'N';
      const row = (p, x, dur) =>
        `TIMEACT\t${e.dateFormatted}\t${e.customerMatched}\t${emp}\t${item}\t${p}\t${dur}\t${x}\t${billing}\t`;
      if (!pitem || !otItem) {
        lines.push(row(pitem, xfer, e.hoursFormatted));
        continue;
      }
      const key = `${emp.toLowerCase()}|${e.dateIso || e.dateFormatted}`;
      const before = usedByEmpDay[key] || 0;
      const hours = Number(e.hours) || 0;
      usedByEmpDay[key] = before + hours;
      const regular = Math.max(0, Math.min(hours, OT_DAILY_HOURS - before));
      const over = hours - regular;
      if (over <= 0) { lines.push(row(pitem, 'Y', e.hoursFormatted)); continue; }
      if (regular > 0) lines.push(row(pitem, 'Y', formatDuration(regular)));
      lines.push(row(otItem, 'Y', formatDuration(over)));
    }
  }
  return lines.join('\n');
}

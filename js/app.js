// app.js — bootstraps auth, wires UI, and re-renders on Firestore cache updates.
import { Storage } from "./storage.js";
import { invoicePdf, invoiceDoc } from "./pdf.js";   // v2026.12.07-0415; invoiceDoc for the preview (v2026.12.11-1625)
import {
  auth, googleProvider, signInWithPopup, signOut, onAuthStateChanged,
  sendSignInLinkToEmail, isSignInWithEmailLink, signInWithEmailLink,
  signInWithEmailAndPassword, updatePassword,
} from "./firebase-init.js";
// formatDate is aliased: app.js already has its own formatDate(iso) for note
// timestamps, and iif.js's returns the MM/DD/YY that QuickBooks expects.
// parseHoursNote is deliberately NOT imported any more (v2026.08.18-2325): the
// hours chart is built from calendar jobs now. The parser is still exported
// from iif.js, unchanged, so switching back is a one-line change.
import { generateIIF, fuzzyMatchCustomer,
         DEFAULT_ITEM_APPRENTICE, DEFAULT_ITEM_JOURNEYMAN,
         formatDate as iifFormatDate, formatDuration } from "./iif.js";
import { LocalFiles } from "./files.js";

// STARTUP TIMES (v2026.12.14-2152): when each step of opening the app finished, in ms since the page
// started loading. Kept for the last 20 starts on the device and sent to the company
// (Settings › Startup times), so a slow start can be traced to its step.
var startupMarks = { code: Math.round(performance.now()) };
var startupDone = false;
function startupMark(k) { if (!startupDone && startupMarks[k] === undefined) startupMarks[k] = Math.round(performance.now()); }

// Version format: vYYYY.MM.DD-HHMM (Pacific time).
// On every change: add a new entry at the TOP of CHANGELOG (APP_VERSION follows automatically),
// delete entries beyond 100, and set sw.js VERSION to match.
// Commit message format: "vYYYY.MM.DD-HHMM: description" — version prefix always comes before the description.
const CHANGELOG = [
  ['v2026.12.19-1046', 'Jobs: a Booking page and an Hours & notes page (− and +, filled in from the job length, Enter moves on, Confirm); employees enter their own hours and note; clearer hours history; red dot on past jobs missing hours; new jobs start at a default time or after the day’s last job'],
  ['v2026.12.19-0922', 'Bills: Mark paid, and repeats (weekly, every 2 weeks, monthly with business-day rules, yearly); changing or deleting a repeat asks just this one or all; typing on a zoomed or wide screen follows the cursor even in a box + Item just added'],
  ['v2026.12.17-2120', 'Bills on the calendar (+ › New bill; ⋯ › Show bills; red under Any time; admins and bookkeepers only); deleting a group asks whether to keep its lines; group totals also at the bottom; Paste list adds when tapped again; every screen lights a nav button'],
  ['v2026.12.16-0331', 'View as a customer with no account now shows their jobs'],
  ['v2026.12.16-0308', 'Customers see their own jobs in solid green on the calendar, so they stand out from the grey Booked times'],
  ['v2026.12.16-0304', 'Settings › Jobs: pick the days customers see no Booked times (Saturday and Sunday to start)'],
  ['v2026.12.16-0251', 'View as any customer, with or without an account (with their Booked times); the nav row stays on the PDF preview; the long-press copy menu works again in invoice descriptions and notes'],
  ['v2026.12.14-2152', 'Faster start: the app remembers your company on each device and opens from saved data straight away, and loads its code side by side; Settings › Startup times shows how long each start took (admins see everyone’s)'],
  ['v2026.12.14-2141', 'Zoomed-in typing: the screen moves a chunk at a time a few letters before the edge, shows the start of a box on a new line, never scrolls past a box’s end, and keeps the line two lines above the keyboard'],
  ['v2026.12.14-1930', 'Smoother customer search; zoomed in, the screen follows the cursor as you type; nav highlight catches up after a slow start; bigger, steadier day-view text; invoice group names, PO, Project and invoice settings boxes grow to fit'],
  ['v2026.12.13-2304', 'Customers see grey Booked times on the calendar where you have other work — times only, overlapping jobs merged, no details; the customer’s name in a job menu opens their screen'],
  ['v2026.12.12-2229', 'Estimates become visible to the customer when Sent, like invoices; the invoice / estimate number boxes use the full keyboard'],
  ['v2026.12.12-2219', 'Estimates: + → New estimate (or the customer ⋯), numbered E-1001, Draft or Sent, typed labour only, no deposit, visible to the customer from the start; Convert to invoice copies one into a new invoice; they share the Invoices list, with Estimates and Invoices in Filter'],
  ['v2026.12.12-2026', 'Tidy addresses: neater cards — name, address and Map on top, the box full width underneath; no “needs …” text'],
  ['v2026.12.12-1947', 'Tidy addresses: the box starts empty; the row shows the address as the note has it now'],
  ['v2026.12.12-1943', 'Tidy addresses: Enter saves and opens the next customer’s map; every map opens in one reused tab, and the Map button now showing there is outlined'],
  ['v2026.12.12-1932', 'Tidy addresses: paste the whole address from the map — its street replaces the note’s (keeping the note’s unit), Canada is dropped; a row saves when you leave its box'],
  ['v2026.12.12-1923', 'Tidy addresses: an all-lower-case or all-capitals street becomes “Main St” (directions like N or NW stay capitals), and a unit letter is a capital (12A)'],
  ['v2026.12.12-1921', 'Settings → Tidy addresses: one button tidies every complete customer address (street line, then “City, BC V1Y 2B3”); Find missing info lists the ones missing a city, province or postal code, with a Map button and a box to finish each'],
  ['v2026.12.12-1609', 'Price table: Presets saves and re-applies a filter (missing items and vendors are skipped); the invoice hold menu and note cards no longer select text on a long press; customers don’t get Directions to their own job'],
  ['v2026.12.12-1224', 'Invoices lock once Sent, Past 14 days or Paid; Revise makes “1042 Rev1” dated today and the old one becomes Void; deleting a sent invoice voids it; Void invoices hide unless filtered for, and a revision’s History shows the versions it replaced'],
  ['v2026.12.12-1114', 'Invoice preview: Share PDF on a phone, Download PDF on a computer — the button says what it does'],
  ['v2026.12.12-1108', 'Job editor: Date under When, title and ✕ stay put, Nobody on this job yet is plain text; a customer’s name on their note opens the customer; calendar search covers all jobs and fills the screen; invoice + stays up while typing; no markup on labour; a customer’s phone calendar says “{company} coming to work”; every Delete is red; invoice History opens a window showing each email and its addresses'],
  ['v2026.12.12-0952', 'Tour: a new Invoices part (8; Running your company is 9, Install 10); How … works in the invoice, invoice list, Home and Notes without a customer ⋯ menus; nav buttons, the Calendar button’s switching, Positions and Settings → Invoices explained; stale filter and classification wording fixed'],
  ['v2026.12.12-0917', 'Notes never lose typing to an update (it waits until you leave the note or invoice) or to a device left open (a note saves only what you typed; a change from elsewhere comes in with a bubble, and if you were typing too yours is kept and theirs is a tap away); Refresh and Update save first'],
  ['v2026.12.12-0801', 'Settings → Crew: Positions — an editable list (starts with Journeyman and Apprentice) that picks each person’s QuickBooks item and invoice labour line; Settings → Invoices: Other labour — an editable list starting with Service call; colours and the colour key follow both'],
  ['v2026.12.12-0720', 'Calendar button in the calendar: another month → this month; this month → today’s day; a day → its month. Back still leaves the calendar'],
  ['v2026.12.12-0704', 'Plain screen titles instead of breadcrumb trails; a customer’s note is titled with the customer’s name'],
  ['v2026.12.12-0659', 'Invoice: a line with no quantity or price is a memo (no 0s); descriptions continue - and ☐ lists, a tap ticks a box, ☐ Checkbox in description in ⋯, boxes print on the PDF; Invoice visible to customer on the right; room to scroll at any zoom (invoice and note). Shared-with pills show who opened the note last first. Nav buttons outlined inside a section; one ⋯ or + menu at a time, and a tap outside only closes it; pinned notes move with ↑ ↓ in Layout (Done Layout); a second nav tap gives the starting view without an extra Back step'],
  ['v2026.12.12-0011', 'Invoice: Status, History, then Invoice visible to customer'],
  ['v2026.12.12-0006', 'Invoices: Deposit received under the totals, with Balance due on the invoice, PDF, preview and list; Visible to customer sits beside the status and turns on when the invoice is Sent. Back closes the PDF preview, an open ⋯ or + menu, and calendar search results first; Back from a customer opened on Home returns Home'],
  ['v2026.12.11-2320', 'Employees see the job address first on notes (cards and inside the note), the customer’s name under it; invoice status history; Earlier invoices shows while typing the number, highest first'],
  ['v2026.12.11-2308', 'Invoice status (Not sent, Sent, Paid, Past 14 days): emailing marks it Sent, 14 days later it shows Past 14 days, change it any time; status tags and a status Filter on the list; customers see Paid. Every nav button returns to where you were in it (Settings: how many minutes), and a second tap gives its starting view'],
  ['v2026.12.11-2253', 'Filters: a Filter button with Turn filter off beside it, no blue bars (calendar shows Filter (n)); group resize looks like the day view’s, and both use the corner arrow; invoice email To = first address, the rest CC, plus Always CC in Settings; invoices remember the open invoice, its zoom and spot for 10 minutes; Invoices button inside an invoice opens the list'],
  ['v2026.12.11-2233', 'Same layout on every screen: Ctrl + wheel or a trackpad pinch zooms on a computer (zoom buttons gone); invoice PDFs only from Preview, which also has Email; price table Layout in ⋯ and a Turn filter off bar; hours chart ⋯; calendar filter picks several customers and employees by typing; See invoices for a customer; help last in every ⋯; room to scroll the last line to mid-screen; invoice: tap empty space to finish typing'],
  ['v2026.12.11-2200', 'Invoice editor adds lines with the standard round blue + (its menu pops up above it and never zooms)'],
  ['v2026.12.11-2150', 'Invoices: one + Add menu (Item, Several items, Labour, Group, Blank line); Labour takes calendar hours or hours not in it; Several items = price table or pasted list; lines show only the main boxes (tap for U/M, markup, type); typing a description suggests labour and price table items'],
  ['v2026.12.11-1625', 'Invoices: Preview, Email invoice (Settings → Invoices: subject and message with {name} and {number}), payment instructions on the PDF, + Blank line, long descriptions grow, PDF marked read-only, pasted $ amounts are line totals, city on its own line; price table: the price box scrolls into view and the last row can scroll up to mid-screen'],
  ['v2026.12.10-2238', 'Invoice group fold arrow is a big chevron filling its button'],
  ['v2026.12.10-2046', 'Calendar icon shows a month grid or a day page to match the view, and tapping it in the calendar switches between them; bigger invoice group fold arrow'],
  ['v2026.12.09-2220', 'Invoice groups: corner handle to take in or let go of lines, fold arrow to collapse; hours lines show Type, Name and Date separately; table view rows on two lines (switch in ⋯)'],
  ['v2026.12.09-1707', 'Invoice group markup fills into its lines instead of stacking; a line whose markup you type is outlined and keeps it; erase it to rejoin the group'],
  ['v2026.12.09-1630', 'Invoice groups outlined all round; rows tinted by kind, each labour type its own shade; colour key in the invoice ⋯ menu; long-press menus no longer select text'],
  ['v2026.12.09-1607', 'Day view ⋯ can hide the daily hour totals; price table search says when it only searches the filter; invoice drag line lands right when zoomed; Add to phone calendar'],
  ['v2026.12.09-1429', 'Invoice table view is full size — the whole page scrolls sideways and zooms out to show the whole sheet — with a row-number column'],
  ['v2026.12.09-1345', 'Invoice editor zooms like a picture (toolbar stays put; Keep invoice zoom in Settings); labour and material lines have their own colour outline; search bar flashes white; selecting text in a note no longer ticks boxes; Copy customer has an undo bubble'],
  ['v2026.12.07-0808', 'Pin notes to Home (hold a note, or the note ⋯ menu): pinned notes stay at the top of their section; the top bar is all icons; day view hour tallies lose the Hours heading'],
  ['v2026.12.07-0533', 'Invoice table view now scrolls sideways on phones (the screen no longer stretches past the edge); no gap beside the pinned description'],
  ['v2026.12.07-0526', 'Invoices: hold an invoice in the list for Create PDF, Duplicate and Delete; Add hours sorts hours into a group per type (and Clear all ticks); an hours group prints as one line with its hours and rate; table view scrolls sideways on Android'],
  ['v2026.12.07-0516', 'Invoice editor: Table view (⋯ menu) — one row per line, groups with their items underneath; remembered on this device'],
  ['v2026.12.07-0450', 'Invoices (stage 3): the PDF follows your own invoice — logo, contacts, Invoice To, P.O. No., Project, U/M, totals box, GST/HST no.; Settings → Invoices holds the look and the next invoice number; customers can see invoices you share with them'],
  ['v2026.12.07-0437', 'Invoices (stage 2): hourly rates in Settings; Add hours from the calendar (one line per person per day per type, already-invoiced hours marked); Add material from the price table; Paste a list; the PDF combines hours by type'],
  ['v2026.12.07-0415', 'Invoices (stage 1): Invoices tab; pick a customer and number (earlier ones listed); items and groups with qty, price and markup; group totals add up or can be typed (flagged when off); drag to reorder; GST 5%; Create PDF'],
  ['v2026.12.07-0350', 'Fix: the app could hang on the loading screen once Firebase’s leftover save entries filled the browser’s storage — finished ones are now cleared on startup'],
  ['v2026.12.05-0014', 'Settings: Keep note zoom and Keep calendar zoom — open at the zoom you left them at instead of normal size'],
  ['v2026.12.05-0009', 'Note and month calendar zoom: a short pause at normal size while pinching'],
  ['v2026.12.05-0006', 'Month calendar keeps its layout when zoomed out, like the note; zoomed out, a pinch zooms around your fingers instead of the middle'],
  ['v2026.12.05-0001', 'Month calendar and note editor zoom out to 1/5 to see more; a zoomed-out note keeps its line wrapping'],
  ['v2026.12.04-2355', 'Month calendar and note editor: pinch magnifies them as they are (nothing rearranges), one finger moves around, the toolbar stays put; back to normal on leaving the screen'],
  ['v2026.12.04-2336', 'Copy customer in the customer ⋯ menu; deleting a customer no longer says Not found; day view shows each person’s hours for the day; pinch zooms only the month calendar and the note text, not the toolbar; the + stays up at any zoom'],
  ['v2026.12.03-2212', 'Day view: jobs go in the first free column, may sit over the blank part of another box but over its text only as a last resort, and stretch into empty columns; finishing a calendar search goes back to this month; Settings → Jobs has a Default job length'],
  ['v2026.11.30-2325', 'Day view outlines today in blue; price table ⋯ menu has Undo delete after the bubble is gone; holding the + then letting go now works like a tap; pinch zooms only the body on customer notes, My hours, Settings and the note lists, so the header stays put'],
  ['v2026.11.28-1224', 'Price table: vendors have a phone number and a Call button; view-only users can tap a vendor to call too'],
  ['v2026.11.27-0546', 'Pinch only zooms the area that has its own zoom (Home and customer lists, price table, hours chart) — headers no longer zoom the page; leftover page zoom resets when you change screen'],
  ['v2026.11.27-0540', 'Day view: pinching the header or toolbar no longer zooms the whole page'],
  ['v2026.11.27-0532', 'Fix: the View as bar no longer covers the calendar toolbar'],
  ['v2026.11.27-0429', 'Day view: every job shows all of its text at any zoom — it wraps, and shrinks to fit when the box is small'],
  ['v2026.11.27-0333', 'Settings › View as… (admins): preview the app as one of your people, or as a role; read-only, with a bar to come back'],
  ['v2026.11.27-0307', 'Fix: a zoomed-in month view pans left and right'],
  ['v2026.11.27-0244', 'Zoomed-in month view pans sideways again; day view text grows with the zoom; Home pinch-zooms like the customer list'],
  ['v2026.11.27-0229', 'Phone month view: text at half size (pinch to read), and each day shows its crew once beside the date instead of on every job'],
  ['v2026.11.27-0155', 'Month view pinch stays on the same dates; customer list zoom keeps names and addresses whole (date grows less, drops under the name); day view: a second finger puts a picked-up job back, and lift-and-let-go now really selects'],
  ['v2026.11.25-2357', 'Pinch: no zoom buttons on phones; price table zooms around your fingers; a pinch never picks up a job or opens a cell, and lifting one finger keeps scrolling. Day view: hold a job and let go to select it on top of the others. Customer list pinch-zooms. More room around Undo/Redo'],
  ['v2026.11.25-2126', 'Desktop month view: a busy day makes its week taller instead of getting its own scroll bars'],
  ['v2026.11.25-2104', 'Day view zooms (pinch, − / +, Ctrl + wheel) down to the whole day; it no longer jumps after moving or resizing a job, and scrolls along when you drag a job to the edge. The calendar reopens where you left it for 10 minutes'],
  ['v2026.11.22-0950', 'Day view: tap an empty time for a new job there; new jobs start an hour long; a job being moved or resized is outlined, shows its new time live and dims the rest. Price table Move to top/bottom lands in one step and scrolls to it. Thicker calendar outlines on desktop'],
  ['v2026.11.22-0916', 'Day view: press and hold anywhere on a job to move it, on phones and with a mouse; the length handle in the corner is bigger'],
  ['v2026.11.19-2214', 'Calendar: a swipe that starts sideways and turns up or down now scrolls the months (Android and iPhone)'],
  ['v2026.11.19-2203', 'Price table Layout: arrows gone — tick rows or columns, then Move to top/bottom (far left/right for columns); a filter that is on stays on'],
  ['v2026.11.19-2156', 'Price table: Filter and Layout on the toolbar (Finish layout while rearranging), Apply with nothing ticked cancels, Edit filter keeps your picks, new items and vendors join the filter, search inside the filter offers outside matches with + Filter; calendar always uses Scroll view and its columns always fit the screen'],
  ['v2026.11.16-1833', 'Employees get Call and Text in the job menu too: the customer’s phone numbers are now saved on each job'],
  ['v2026.11.11-1914', 'Calendar: week view removed; the ⋯ menu has Scroll view / Swipe view to switch how months change'],
  ['v2026.11.10-2103', 'Fix: the price table was blank after the last update'],
  ['v2026.11.10-2054', 'Tidy-up: consistent wording (vendor, Job note, Turn filter off, How long), day view gets a ⋯ menu, Text button on the job menu, price sort as three choices, A−/A+ zoom, Trash under Backup, one sign-in link button'],
  ['v2026.11.10-2040', 'Tour tidy-up: job menu, + button and files steps brought up to date, repeats removed, Install moved to the last part (Calendar, Jobs, Hours and Running your company each move up one)'],
  ['v2026.11.10-2025', 'Security: customer files accept only safe types (photos, video, audio, PDF, text, Office); anything else is refused, and only safe types open in a tab'],
  ['v2026.11.10-2015', 'Security: new passwords need 10 characters, price CSV exports are safe to open in Excel, clearer message when an email is already invited elsewhere'],
  ['v2026.11.10-2012', 'Security: removing a member also clears any leftover invite for their email'],
  ['v2026.11.10-2008', 'Security: record ids are cleaned before they are written into the page, and the page now has a content security policy'],
  ['v2026.11.09-1731', 'Calendar moves its today circle to the new day after midnight or when the phone wakes, without leaving the screen'],
  ['v2026.11.09-1723', 'Job menu: bigger text, crew tags and the full note; new Call button (picks a number when the customer has several)'],
  ['v2026.11.09-1718', 'Phone month view: one line per job in time order, crew dots only when the crew changes, up to 8 per day; each week grows to fit its busiest day'],
  ['v2026.11.07-0850', 'Job menu (tap a job in the calendar): added Duplicate to next day and Delete job'],
  ['v2026.11.03-1620', 'Calendar Scroll view: the blue outline stays on this month instead of following the month at the top'],
  ['v2026.10.28-2322', 'Calendar Scroll view: each week row grows to fit its busiest day (all jobs shown), up to about 30% of the screen'],
  ['v2026.10.28-2315', 'Settings › Members: Shared notes button per employee/customer — lists what is shared with them (notes and price table), open or unshare from there'],
  ['v2026.10.28-2312', 'Calendar for employees: the address is the heading, the customer name is smaller and grey underneath'],
  ['v2026.10.28-2308', 'Job editor: tapping an hours or other typing field scrolls it into view above Save/Cancel once the keyboard is up'],
  ['v2026.10.28-2305', 'Calendar: new Settings › Calendar swipe › Scroll — months scroll continuously, the month at the top is outlined and named'],
  ['v2026.10.28-0047', 'Android: app colour changed from blue to dark grey so the system buttons bar is dark (may need the app re-added to the home screen)'],
];
const APP_VERSION = CHANGELOG[0][0];

// Canonical site address — all emailed sign-in links point here.
const APP_URL = 'https://ddemic-ktown.github.io/notes-y2fxcvusvd/';

// ---------- DOM refs ----------
const listView = document.getElementById('list-view');
const customersView = document.getElementById('customers-view');
const customerNotesView = document.getElementById('customer-notes-view');
const settingsView = document.getElementById('settings-view');
const sectionView = document.getElementById('section-view');
const sectionViewList = document.getElementById('section-view-list');
const sectionViewControls = document.getElementById('section-view-controls');
const editorView = document.getElementById('editor-view');
// Declared up here with the other screens, not down in the hours section:
// hideAllScreens() reads it, and a screen ref must never be in the temporal
// dead zone when navigation runs.
const hoursView = document.getElementById('hours-view');
const signinView = document.getElementById('signin-view');
const bootView = document.getElementById('boot-view');

// Restoring a session is asynchronous, and on iOS it is slow. These track
// whether we are still waiting for it, so a not-resolved-yet auth state stops
// being mistaken for a signed-out one. Used by onAuthStateChanged below.
const SESSION_FLAG = 'jp-had-session';
// 12s, up from 6 (v2026.09.18-2338). A cold start on iOS with a slow network
// was outrunning the old window, and the fall-through is the sign-in form —
// which looks like the session was lost when it was only slow.
const RESTORE_GRACE_MS = 12000;
let firstAuthEmission = true;
let restoreTimer = null;
function hadSession() { try { return localStorage.getItem(SESSION_FLAG) === '1'; } catch (e) { return false; } }
function markSession() { try { localStorage.setItem(SESSION_FLAG, '1'); } catch (e) {} }
function clearSessionFlag() { try { localStorage.removeItem(SESSION_FLAG); } catch (e) {} }
function showBoot() {
  if (!bootView) return;
  hideAllScreens();
  bootView.classList.add('active');
}
// "Updating to vX…" on the loading screens. Set just before an update's
// reload (showUpdatingScreen) and again by the NEW code on the way back up, so
// the note covers the whole gap instead of the app silently blinking.
const UPDATING_KEY = 'jp-updating-to';
function setUpdateNote(text) {
  document.querySelectorAll('.boot-update-note').forEach(el => {
    el.textContent = text || '';
    el.hidden = !text;
  });
}
function showUpdatingScreen(version) {
  try { localStorage.setItem(UPDATING_KEY, version || '1'); } catch (e) {}
  showBoot();
  setUpdateNote(version ? `Updating to ${version}…` : 'Updating to the latest version…');
}
// After the reload the new code is running, so APP_VERSION IS the version just
// installed. Cleared at once; the note hides itself once the app is long up,
// so a later sign-out doesn't show a stale "Updating".
try {
  if (localStorage.getItem(UPDATING_KEY)) {
    localStorage.removeItem(UPDATING_KEY);
    setUpdateNote(`Updating to ${APP_VERSION}…`);
    setTimeout(() => setUpdateNote(''), 15000);
  }
} catch (e) {}
const signinBtn = document.getElementById('signin-btn');
const signinError = document.getElementById('signin-error');
const signinMessage = document.getElementById('signin-message');
const signinEmailInput = document.getElementById('signin-email');
const signinPasswordInput = document.getElementById('signin-password');
const emailSigninBtn = document.getElementById('email-signin-btn');
const magicLinkBtn = document.getElementById('magic-link-btn');
const forgotPasswordBtn = document.getElementById('forgot-password-btn');
const setPasswordModal = document.getElementById('set-password-modal');
const setPasswordInput = document.getElementById('set-password-input');
const setPasswordConfirm = document.getElementById('set-password-confirm');
const setPasswordError = document.getElementById('set-password-error');
const setPasswordSave = document.getElementById('set-password-save');
const setPasswordSkip = document.getElementById('set-password-skip');
const signoutBtn = document.getElementById('signout-btn');
const accountEmailEl = document.getElementById('account-email');
const accountOrgEl = document.getElementById('account-org');

const notesList = document.getElementById('notes-list');
const customersList = document.getElementById('customers-list');
const customerNotesList = document.getElementById('customer-notes-list');

const titleInput = document.getElementById('editor-title');
const bodyInput = document.getElementById('editor-body');

const fab = document.getElementById('fab');
const customersFab = document.getElementById('customers-fab');
const customerNotesFab = document.getElementById('customer-notes-fab');

const sortAlphaBtn = document.getElementById('sort-alpha');
const sortRecentBtn = document.getElementById('sort-recent');
const customerSearchInput = document.getElementById('customer-search');
const customerNotesSearchInput = document.getElementById('customer-notes-search');
const homeSearchInput = document.getElementById('home-search-input');
const settingsBtn = document.getElementById('settings-btn');
const keywordInput = document.getElementById('keyword-input');
const keywordAddBtn = document.getElementById('keyword-add-btn');
const keywordListEl = document.getElementById('keyword-list');
const employeeInput = document.getElementById('employee-input');
const employeeAddBtn = document.getElementById('employee-add-btn');
const employeeListEl = document.getElementById('employee-list');
const importCsvInput = document.getElementById('import-csv');
const importCsvBtn = document.getElementById('import-csv-btn');
const importHasHeader = document.getElementById('import-has-header');
const importStatus = document.getElementById('import-status');
const checkboxBtn = document.getElementById('checkbox-btn');
const datePickerBtn = document.getElementById('date-picker-btn');
const editorMoreBtn = document.getElementById('editor-more-btn');
const editorMoreDropdown = document.getElementById('editor-more-dropdown');
const datePickerInput = document.getElementById('date-picker-input');
const noteSearchInput = document.getElementById('note-search-input');
const noteSearchCount = document.getElementById('note-search-count');
const searchPrevBtn = document.getElementById('search-prev-btn');
const searchNextBtn = document.getElementById('search-next-btn');
const deleteBtn = document.getElementById('delete-btn');
const orphanView = document.getElementById('orphan-view');
const orphanList = document.getElementById('orphan-list');
const orphanSelectAllBtn = document.getElementById('orphan-select-all-btn');
const orphanDeleteSelectedBtn = document.getElementById('orphan-delete-selected-btn');
const orphanSortAlphaBtn = document.getElementById('orphan-sort-alpha');
const orphanSortRecentBtn = document.getElementById('orphan-sort-recent');

// ---------- settings (backed by Firestore via Storage) ----------
const PINNED_SECTIONS = {
  aggregator: 'Aggregator notes',
  recent: 'Recent customer notes',
  notes: 'Generic notes',
};
const DEFAULT_PINNED_ORDER = ['aggregator', 'recent', 'notes'];

function getKeywords() {
  const arr = Storage.getSettings().keywords;
  return Array.isArray(arr) ? arr : [];
}
async function setKeywords(list) { await Storage.setSetting('keywords', list); }

// ---------- employees (Time Logger) ----------
// Employees are { name, type } where type is a position id (Settings → Crew → Positions, v2026.12.12-0801;
// 'journeyman' and 'apprentice' are the two every company starts with).
// Legacy entries were plain strings — normalized here as journeyman.
// A stored colour is only honoured if it's a real #rrggbb — it goes straight
// into a style attribute, and a junk value would either do nothing or, worse,
// carry something unexpected into the markup.
function validHex(c) { return typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : null; }
function normalizeEmployee(e) {
  if (typeof e === 'string') return { name: e, type: 'journeyman', colour: null };
  return {
    name: e.name,
    type: typeof e.type === 'string' && e.type ? e.type : 'journeyman',   // a position id (v2026.12.12-0801)
    colour: validHex(e.colour),
    // QuickBooks payroll item (v2026.10.01-2229); blank = not on payroll.
    payrollItem: typeof e.payrollItem === 'string' ? e.payrollItem.trim() : '',
    otItem: typeof e.otItem === 'string' ? e.otItem.trim() : '',     // v2026.10.01-2234
  };
}
function getEmployees() {
  const arr = Storage.getSettings().employees;
  const list = Array.isArray(arr) && arr.length ? arr : ['Davor', 'Janet'];
  return list.map(normalizeEmployee);
}
function getEmployeeNames() { return getEmployees().map(e => e.name); }
// Map of lowercased employee name → type, for the IIF generator
// lowercased name → payroll item, for the IIF generator (v2026.10.01-2229)
function getEmployeePayrollMap() {
  const map = {};
  getEmployees().forEach(e => { if (e.payrollItem) map[e.name.toLowerCase()] = e.payrollItem; });
  return map;
}
function getEmployeeOtMap() {   // v2026.10.01-2234
  const map = {};
  getEmployees().forEach(e => { if (e.otItem) map[e.name.toLowerCase()] = e.otItem; });
  return map;
}
function getEmployeeTypeMap() {
  const map = {};
  getEmployees().forEach(e => { map[e.name.toLowerCase()] = e.type; });
  return map;
}
// ---------- POSITIONS AND OTHER LABOUR (v2026.12.12-0801) ----------
// Positions (Settings → Crew) are what a crew member IS — Journeyman, Apprentice, or whatever the
// trade uses. A position picks the person's QuickBooks service item and their labour line on an
// invoice. Other labour (Settings → Invoices) is billing that isn't a person's position — Service
// call to start with. Both are lists of { id, name, removed? } in PRIVATE settings (staff only, like
// the crew's types). The ids 'journeyman', 'apprentice' and 'service' are the ones the app used
// before the lists existed, so no stored data had to change. A removed entry is kept, flagged, so
// old invoices and hours still print its name and rate; it only leaves the pickers.
const DEFAULT_POSITIONS = [{ id: 'journeyman', name: 'Journeyman' }, { id: 'apprentice', name: 'Apprentice' }];
const DEFAULT_OTHER_LABOUR = [{ id: 'service', name: 'Service call' }];
function cleanTypeList(raw, dflt) {
  const list = (Array.isArray(raw) && raw.length ? raw : dflt)
    .filter(p => p && typeof p.id === 'string' && /^[a-z0-9]+$/i.test(p.id))
    .map(p => ({ id: p.id, name: String(p.name || '').trim() || p.id, ...(p.removed ? { removed: true } : {}) }));
  return list.length ? list : dflt.map(p => ({ ...p }));
}
function getPositions(all = false) {
  const l = cleanTypeList(Storage.getSettings().positions, DEFAULT_POSITIONS);
  const live = l.filter(p => !p.removed);
  return all ? l : (live.length ? live : [l[0]]);
}
function getOtherLabour(all = false) {
  const l = cleanTypeList(Storage.getSettings().otherLabour, DEFAULT_OTHER_LABOUR);
  return all ? l : l.filter(p => !p.removed);
}
function positionName(id) { const p = getPositions(true).find(x => x.id === id); return p ? p.name : id; }
const newTypeId = (prefix) => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
// One list editor for both: rename on change, ↑ ↓, ✕ (with an undo bubble), add.
function renderTypeListEditor(boxId, list, opts) {
  const box = document.getElementById(boxId);
  const ae = document.activeElement;
  if (!box || (box.contains(ae) && ae.tagName === 'INPUT')) return;   // don't yank the cursor mid-rename
  const live = list.filter(p => !p.removed);
  box.innerHTML = live.map((p, i) => `<li class="pos-row" data-id="${escapeHtml(p.id)}">
      <input class="signin-input pos-name" value="${escapeHtml(p.name)}" aria-label="Name" autocomplete="off" />
      <button type="button" class="section-ctrl" data-pos-dir="-1" aria-label="Move up"${i ? '' : ' disabled'}>↑</button>
      <button type="button" class="section-ctrl" data-pos-dir="1" aria-label="Move down"${i < live.length - 1 ? '' : ' disabled'}>↓</button>
      <button type="button" class="employee-remove" data-pos-del aria-label="Remove ${escapeHtml(p.name)}">×</button>
    </li>`).join('') || '<li class="keyword-empty">None.</li>';
  if (box.dataset.wired) return;
  box.dataset.wired = '1';
  box.addEventListener('change', (e) => {
    const inp = e.target.closest('.pos-name'); if (!inp) return;
    const id = inp.closest('[data-id]').dataset.id;
    const name = inp.value.trim();
    const cur = opts.get(true);
    if (!name) { inp.value = (cur.find(p => p.id === id) || {}).name || ''; return; }
    opts.save(cur.map(p => p.id === id ? { ...p, name } : p));
  });
  box.addEventListener('click', (e) => {
    const row = e.target.closest('[data-id]'); if (!row) return;
    const id = row.dataset.id;
    const cur = opts.get(true);
    const mv = e.target.closest('[data-pos-dir]');
    if (mv && !mv.disabled) {
      const liveIds = cur.filter(p => !p.removed).map(p => p.id);
      const j = liveIds.indexOf(id) + Number(mv.dataset.posDir);
      if (j < 0 || j >= liveIds.length) return;
      const a = cur.findIndex(p => p.id === id), b = cur.findIndex(p => p.id === liveIds[j]);
      [cur[a], cur[b]] = [cur[b], cur[a]];
      opts.save(cur);
      return;
    }
    if (e.target.closest('[data-pos-del]')) {
      const why = opts.canRemove ? opts.canRemove(id, cur) : '';
      if (why) { showActionToast(why); return; }
      const name = (cur.find(p => p.id === id) || {}).name || '';
      opts.save(cur.map(p => p.id === id ? { ...p, removed: true } : p));
      showActionToast(`${name} removed — tap to undo`, () => opts.save(opts.get(true).map(p => p.id === id ? (({ removed, ...rest }) => rest)(p) : p)));
    }
  });
  const add = document.getElementById(opts.addInput), btn = document.getElementById(opts.addBtn);
  const doAdd = () => {
    const name = (add.value || '').trim(); if (!name) return;
    const cur = opts.get(true);
    const back = cur.find(p => p.removed && p.name.toLowerCase() === name.toLowerCase());
    if (cur.some(p => !p.removed && p.name.toLowerCase() === name.toLowerCase())) { add.value = ''; return; }
    opts.save(back ? cur.map(p => p === back ? { id: p.id, name } : p) : [...cur, { id: newTypeId(opts.prefix), name }]);
    add.value = '';
  };
  if (btn) btn.addEventListener('click', doAdd);
  if (add) add.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } });
}
async function savePositions(list) { await Storage.setSetting('positions', list); refreshTypeViews(); }
async function saveOtherLabour(list) { await Storage.setSetting('otherLabour', list); refreshTypeViews(); }
function refreshTypeViews() {
  renderEmployeeList(); renderIifItemFields(); renderInvRateSettings(); applyLabourColours();
  if (invEdit) { renderInvLines(); renderInvKey(); }
}
function renderPositionList() {
  renderTypeListEditor('position-list', getPositions(true), {
    get: (all) => getPositions(all), save: savePositions, prefix: 'p',
    addInput: 'position-input', addBtn: 'position-add-btn',
    canRemove: (id, cur) => {
      if (cur.filter(p => !p.removed).length <= 1) return 'Keep at least one position.';
      const who = getEmployees().filter(e => e.type === id).map(e => e.name);
      return who.length ? `Change ${who.join(', ')}’s position first.` : '';
    },
  });
  const sel = document.getElementById('employee-type-input');
  if (sel && document.activeElement !== sel) {
    const keep = sel.value;
    sel.innerHTML = getPositions().map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join('');
    if (getPositions().some(p => p.id === keep)) sel.value = keep;
  }
}
function renderOtherLabourList() {
  renderTypeListEditor('other-labour-list', getOtherLabour(true), {
    get: (all) => getOtherLabour(all), save: saveOtherLabour, prefix: 'o',
    addInput: 'other-labour-input', addBtn: 'other-labour-add-btn',
  });
}
// Colours for positions and other labour beyond the three the stylesheet already knows.
const LABOUR_SHADES = [['#7c3aed', '#a78bfa'], ['#db2777', '#f472b6'], ['#0891b2', '#22d3ee'], ['#ca8a04', '#facc15'],
  ['#4f46e5', '#818cf8'], ['#be123c', '#fb7185'], ['#15803d', '#4ade80'], ['#9333ea', '#c084fc']];
function applyLabourColours() {
  let st = document.getElementById('inv-type-colours');
  if (!st) { st = document.createElement('style'); st.id = 'inv-type-colours'; document.head.appendChild(st); }
  const extra = [...getPositions(true), ...getOtherLabour(true)].filter(p => !['journeyman', 'apprentice', 'service'].includes(p.id));
  st.textContent = extra.map((p, i) => {
    const [l, d] = LABOUR_SHADES[i % LABOUR_SHADES.length];
    return `#invoice-view .inv-t-${p.id}, .inv-key .inv-t-${p.id} { --k: ${l}; } body.dark-mode #invoice-view .inv-t-${p.id}, body.dark-mode .inv-key .inv-t-${p.id} { --k: ${d}; }`;
  }).join('\n');
}
function renderInvKey() {
  const box = document.getElementById('inv-key-labour');
  if (!box) return;
  box.innerHTML = invRateTypes().map(t => `<span class="inv-key-row"><i class="inv-swatch inv-k-labour inv-t-${escapeHtml(t.key)}"></i>${escapeHtml(t.label)}${t.other ? '' : ' labour'}</span>`).join('');
}

// ---------- QuickBooks service items ----------
// Which QB Service item each POSITION bills against (v2026.12.12-0801: one per position, private key iifItems
// { positionId: item }). Stored per company because it describes THEIR QuickBooks file. Empty means
// "use the built-in default" — see generateIIF. Until iifItems is first written, the two old keys
// (iifItemJourneyman / iifItemApprentice) are read instead.
function getIifItems() {
  const st = Storage.getSettings();
  const saved = st.iifItems && typeof st.iifItems === 'object' ? st.iifItems : null;
  const out = {};
  getPositions(true).forEach(p => {
    const legacy = p.id === 'apprentice' ? st.iifItemApprentice : (p.id === 'journeyman' ? st.iifItemJourneyman : '');
    const v = saved ? saved[p.id] : legacy;
    out[p.id] = String(v || '').trim() || (p.id === 'apprentice' ? DEFAULT_ITEM_APPRENTICE : DEFAULT_ITEM_JOURNEYMAN);
  });
  return out;
}
function renderIifItemFields() {
  const box = document.getElementById('iif-item-list');
  // Only when not focused: this runs on every settings render, and the settings listener fires
  // on your own write — so it would otherwise yank the cursor out of the field you are typing in.
  if (!box || box.contains(document.activeElement)) return;
  const items = getIifItems();
  box.innerHTML = getPositions().map(p => `<label class="employee-field">
      <span class="employee-field-label">${escapeHtml(p.name)} item</span>
      <input type="text" class="signin-input" data-iif-pos="${escapeHtml(p.id)}" value="${escapeHtml(items[p.id])}" autocomplete="off" spellcheck="false"
        placeholder="${escapeHtml(p.id === 'apprentice' ? DEFAULT_ITEM_APPRENTICE : DEFAULT_ITEM_JOURNEYMAN)}" />
    </label>`).join('');
}
function wireIifItemFields() {
  const box = document.getElementById('iif-item-list');
  if (!box || box.dataset.wired) return;
  box.dataset.wired = '1';
  // 'change', not 'input': one Firestore write when you finish, not one per keystroke.
  box.addEventListener('change', async (e) => {
    const el = e.target.closest('[data-iif-pos]'); if (!el) return;
    const all = getIifItems();
    const v = el.value.trim();
    if (v) all[el.dataset.iifPos] = v; else delete all[el.dataset.iifPos];
    await Storage.setSetting('iifItems', all);
    // Cleared means "back to the default" — show what will actually be written.
    if (!v) { el.blur(); renderIifItemFields(); }
  });
}

// FEATURE FLAG. Set to false and the rename button disappears everywhere; the
// code behind it (Storage.renameEmployee) stays put, so turning it back on is
// the same one-word change. Same pattern as ALLOW_SELF_SIGNUP in storage.js.
// Note it only stops FUTURE renames — it does not undo ones already made.
const ALLOW_EMPLOYEE_RENAME = true;

async function setEmployees(list) { await Storage.setSetting('employees', list); }
async function addEmployee(name, type) {
  const n = (name || '').trim();
  if (!n) return false;
  const list = getEmployees();
  if (list.some(e => e.name.toLowerCase() === n.toLowerCase())) return false;
  // Save exactly as typed — the name must match QuickBooks' employee list verbatim
  await setEmployees([...list, {
    name: n,
    type: getPositions().some(p => p.id === type) ? type : getPositions()[0].id,
    colour: pickNewEmployeeColour(list),
  }]);
  return true;
}
async function setEmployeeColour(name, hex) {
  const c = validHex(hex);
  if (!c) return;
  await setEmployees(getEmployees().map(e => e.name === name ? { ...e, colour: c } : e));
}
// A colour nobody is using yet, picked at random from the seed set. NOT simply
// random: with 12 seeds a plain random pick collides with the second employee
// about 8% of the time and it climbs fast — which is the whole complaint that
// started this. Once every seed is taken there's nothing left to avoid, so it
// falls back to a random hex and the admin can adjust it.
function pickNewEmployeeColour(list) {
  const used = new Set((list || getEmployees()).map(e => e.colour).filter(Boolean));
  const free = EMP_COLOURS.filter(c => !used.has(c));
  if (free.length) return free[Math.floor(Math.random() * free.length)];
  return '#' + Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0');
}
// Existing employees predate stored colours. Give them distinct ones in list
// order, in ONE write, the first time an admin opens Settings. Without this the
// clash that prompted the feature would persist until each was set by hand.
let colourBackfillDone = false;
async function backfillEmployeeColours() {
  if (colourBackfillDone || !isAdminRole()) return false;
  const list = getEmployees();
  if (!list.some(e => !e.colour)) { colourBackfillDone = true; return false; }
  colourBackfillDone = true;   // set BEFORE awaiting: renderEmployeeList can run again
  const used = new Set(list.map(e => e.colour).filter(Boolean));
  const next = list.map(e => {
    if (e.colour) return e;
    const free = EMP_COLOURS.find(c => !used.has(c));
    const colour = free || ('#' + Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0'));
    used.add(colour);
    return { ...e, colour };
  });
  await setEmployees(next);
  return true;
}
async function removeEmployee(name) {
  await setEmployees(getEmployees().filter(e => e.name !== name));
}
async function setEmployeeType(name, type) {
  await setEmployees(getEmployees().map(e => e.name === name ? { ...e, type } : e));
}
function renderEmployeeList() {
  const list = getEmployees();
  renderPositionList();   // v2026.12.12-0801
  if (!employeeListEl) return;
  // One-time: give pre-existing employees distinct colours. Fire-and-forget —
  // the settings listener re-renders this list when the write lands.
  backfillEmployeeColours();
  if (list.length === 0) {
    employeeListEl.innerHTML = '<li class="keyword-empty">No employees yet.</li>';
    return;
  }
  // Optional link to an app account: the calendar schedules by NAME, but the
  // server can only enforce "see your own jobs" with a uid. Linking a name to a
  // member lets that person see their schedule; unlinked names still schedule.
  const links = Storage.getSettings().employeeLinks || {};
  const members = Storage.listMembers().filter(m => m.role === 'employee' || m.role === 'admin');
  // A CARD, not a .keyword-pill. The pill was built to hold one keyword and an
  // ✕; an employee carries a colour, a name, two dropdowns and a delete, and
  // squeezing all that into an inline pill is what truncated the account name.
  // The labels are visible now too — two unlabelled dropdowns side by side gave
  // no clue which was which.
  employeeListEl.innerHTML = list.map(e => `
    <li class="employee-card">
      <div class="employee-card-top">
        <input type="color" class="employee-colour" data-emp-colour="${escapeHtml(e.name)}"
               value="${e.colour || employeeColour(e.name)}"
               aria-label="Calendar colour for ${escapeHtml(e.name)}" />
        <span class="employee-name">${escapeHtml(e.name)}</span>
        ${ALLOW_EMPLOYEE_RENAME ? `<button data-emp-rename="${escapeHtml(e.name)}" class="employee-rename" aria-label="Rename ${escapeHtml(e.name)}">Rename</button>` : ''}
        <button data-emp="${escapeHtml(e.name)}" class="employee-remove" aria-label="Remove ${escapeHtml(e.name)}">×</button>
      </div>
      <div class="employee-card-fields">
        <label class="employee-field">
          <span class="employee-field-label">Position</span>
          <select class="employee-type-select" data-emp-type="${escapeHtml(e.name)}" aria-label="Position for ${escapeHtml(e.name)}">
            ${(getPositions().some(p => p.id === e.type) ? getPositions() : [...getPositions(), { id: e.type, name: positionName(e.type) }])
              .map(p => `<option value="${escapeHtml(p.id)}" ${e.type === p.id ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}
          </select>
        </label>
        <label class="employee-field">
          <span class="employee-field-label">App account</span>
          <select class="employee-link-select" data-emp-link="${escapeHtml(e.name)}" aria-label="App account for ${escapeHtml(e.name)}">
            <option value="">No app account</option>
            ${members.map(m => `<option value="${escapeHtml(m.uid)}" ${links[e.name] === m.uid ? 'selected' : ''}>${escapeHtml(m.name || m.email || m.uid)}</option>`).join('')}
          </select>
        </label>
      </div>
      <label class="employee-field">
        <span class="employee-field-label">Payroll item (QuickBooks)</span>
        <input type="text" class="signin-input employee-payroll-input" data-emp-payroll="${escapeHtml(e.name)}"
               value="${escapeHtml(e.payrollItem || '')}" placeholder="Leave blank if not on payroll"
               autocomplete="off" spellcheck="false" aria-label="QuickBooks payroll item for ${escapeHtml(e.name)}" />
      </label>
      <label class="employee-field">
        <span class="employee-field-label">Overtime payroll item (QuickBooks)</span>
        <input type="text" class="signin-input employee-payroll-input" data-emp-ot="${escapeHtml(e.name)}"
               value="${escapeHtml(e.otItem || '')}" placeholder="Hours past 8 in a day go here"
               autocomplete="off" spellcheck="false" aria-label="QuickBooks overtime payroll item for ${escapeHtml(e.name)}" />
      </label>
    </li>
  `).join('');
  wireEmployeeRelink();
  // Payroll item (v2026.10.01-2229). 'change', not 'input' — one settings write when you
  // finish typing. Must match QuickBooks' payroll item name exactly.
  employeeListEl.querySelectorAll('input[data-emp-payroll]').forEach(inp => {
    inp.addEventListener('change', async () => {
      const v = inp.value.trim();
      await setEmployees(getEmployees().map(e => e.name === inp.dataset.empPayroll ? { ...e, payrollItem: v } : e));
    });
  });
  employeeListEl.querySelectorAll('input[data-emp-ot]').forEach(inp => {   // v2026.10.01-2234
    inp.addEventListener('change', async () => {
      const v = inp.value.trim();
      await setEmployees(getEmployees().map(e => e.name === inp.dataset.empOt ? { ...e, otItem: v } : e));
    });
  });
  employeeListEl.querySelectorAll('select[data-emp-link]').forEach(sel => {
    sel.addEventListener('change', async () => {
      const next = { ...(Storage.getSettings().employeeLinks || {}) };
      if (sel.value) next[sel.dataset.empLink] = sel.value;
      else delete next[sel.dataset.empLink];
      await Storage.setSetting('employeeLinks', next);
    });
  });
  // 'change', NOT 'input'. A colour input fires continuously while the wheel is
  // dragged, and on 'input' every frame of that drag would be a Firestore
  // settings write — the same mistake the home-screen steppers made before they
  // were debounced. 'change' fires once, when the picker is dismissed.
  employeeListEl.querySelectorAll('input[data-emp-colour]').forEach(inp => {
    inp.addEventListener('change', async () => {
      await setEmployeeColour(inp.dataset.empColour, inp.value);
      renderEmployeeList();
    });
  });
  employeeListEl.querySelectorAll('button[data-emp]').forEach(btn => {
    btn.addEventListener('click', async () => {
      await removeEmployee(btn.dataset.emp);
      renderEmployeeList();
    });
  });
  employeeListEl.querySelectorAll('select[data-emp-type]').forEach(sel => {
    sel.addEventListener('change', async () => {
      await setEmployeeType(sel.dataset.empType, sel.value);
    });
  });
  employeeListEl.querySelectorAll('button[data-emp-rename]').forEach(btn => {
    btn.addEventListener('click', () => {
      const from = btn.dataset.empRename;
      // askForName rather than window.prompt: the prompt often showed without
      // raising the keyboard in an installed PWA. It must be the FIRST thing in
      // the handler — an await before it breaks the gesture and the focus with
      // it. Everything that follows moved into the .then().
      askForName({
        title: `Rename “${from}”`,
        hint: 'This changes the name on every job they are on, past and future — and it is the name that lands in QuickBooks.',
        value: from,
        saveLabel: 'Rename',
      }).then(async to => {
      if (!to || to === from) return;
      btn.disabled = true;
      const prev = btn.textContent;
      btn.textContent = 'Renaming…';
      let res;
      try {
        res = await Storage.renameEmployee(from, to);
      } catch (err) {
        res = { ok: false, msg: err && err.message ? err.message : String(err) };
      }
      btn.disabled = false;
      btn.textContent = prev;
      renderEmployeeList();
      if (!res || !res.ok) { showAlert((res && res.msg) || 'Could not rename.', 'Rename failed'); return; }
      showAlert(`${res.jobs} job${res.jobs === 1 ? '' : 's'} updated.`, `Renamed to “${to}”`);
      });
    });
  });
}
async function addKeyword(word) {
  const w = (word || '').trim();
  if (!w) return false;
  const list = getKeywords();
  if (list.some(k => k.toLowerCase() === w.toLowerCase())) return false;
  await setKeywords([...list, w]);
  return true;
}
async function removeKeyword(word) {
  await setKeywords(getKeywords().filter(k => k !== word));
}
function renderKeywordList() {
  const list = getKeywords();
  if (list.length === 0) {
    keywordListEl.innerHTML = '<li class="keyword-empty">No keywords yet.</li>';
    return;
  }
  keywordListEl.innerHTML = list.map(w => `
    <li class="keyword-pill">
      <span>${escapeHtml(w)}</span>
      <button data-word="${escapeHtml(w)}" aria-label="Remove ${escapeHtml(w)}">×</button>
    </li>
  `).join('');
  keywordListEl.querySelectorAll('button[data-word]').forEach(btn => {
    btn.addEventListener('click', async () => {
      await removeKeyword(btn.dataset.word);
      renderKeywordList();
    });
  });
}

function getRecentCount() {
  const n = parseInt(Storage.getSettings().recentCount, 10);
  if (Number.isNaN(n) || n < 0) return 4;
  return Math.min(n, 20);
}
// Home-screen stepper writes are debounced: tapping + five times should cost
// one Firestore write, not five. The UI updates immediately either way.
let _settingsFlushTimer = null;
let _settingsDirty = false;
function queueSetting(key, value) {
  Storage.setSettingLocal(key, value); // instant UI
  _settingsDirty = true;
  if (_settingsFlushTimer) clearTimeout(_settingsFlushTimer);
  _settingsFlushTimer = setTimeout(flushSettings, 400);
}
function flushSettings() {
  if (_settingsFlushTimer) { clearTimeout(_settingsFlushTimer); _settingsFlushTimer = null; }
  if (!_settingsDirty) return;
  _settingsDirty = false;
  Storage.writeSettings();
}
// Never lose a queued setting when the app is closed or backgrounded
window.addEventListener('pagehide', flushSettings);
document.addEventListener('visibilitychange', () => { if (document.hidden) flushSettings(); });


function getAggregatorCount() {
  const n = parseInt(Storage.getSettings().aggregatorCount, 10);
  if (Number.isNaN(n) || n < 0) return 4;
  return n;
}

function getGeneralNotesCount() {
  const n = parseInt(Storage.getSettings().generalNotesCount, 10);
  if (Number.isNaN(n) || n < 0) return 5;
  return n;
}

function getPinnedOrder() {
  const raw = Storage.getSettings().pinnedOrder;
  if (!Array.isArray(raw)) return DEFAULT_PINNED_ORDER.slice();
  const filtered = raw.filter(k => k in PINNED_SECTIONS);
  for (const k of DEFAULT_PINNED_ORDER) {
    if (!filtered.includes(k)) filtered.push(k);
  }
  return filtered;
}
function movePinnedSection(key, direction) {
  // Swap against the VISIBLE neighbour — with a section hidden, the stored
  // order has a gap in it and swapping there would look like nothing happened.
  const visible = getVisiblePinnedOrder();
  const vi = visible.indexOf(key);
  if (vi === -1) return;
  const vj = vi + direction;
  if (vj < 0 || vj >= visible.length) return;
  const order = getPinnedOrder();
  const i = order.indexOf(key), j = order.indexOf(visible[vj]);
  if (i === -1 || j === -1) return;
  [order[i], order[j]] = [order[j], order[i]];
  queueSetting('pinnedOrder', order); // debounced write, instant UI
}
// ---------- hideable features (per user, synced) ----------
// A feature the user has switched off vanishes from the app but keeps all its
// data — the toggle only controls what is rendered. Stored as a list of keys in
// the synced pref `na-hidden-features`, so it follows the person to their other
// devices without touching anyone else in the org. Adding another hideable
// feature is one entry here plus a check wherever it renders.
const FEATURE_TOGGLES = [
  { key: 'aggregator', label: 'Aggregators',
    hint: 'The keyword sections on the home screen and the Aggregator Keywords list in Settings.' },
  { key: 'hours', label: 'Hours & QuickBooks export',
    hint: 'The hours chart and the QuickBooks .iif export, including the service item names in Settings. Employees and customer accounts stay — the calendar needs them.' },
  // Screens (v2026.10.02-1840). Off = no nav button and the screen won't open; nothing
  // is deleted. Customers off keeps customer NOTES on Home and in search, and
  // the job editor's customer picker — the calendar needs customers.
  { key: 'customers', label: 'Customers',
    hint: 'The Customers button and the customer list. Customer notes still show on Home and in search, and jobs can still pick a customer.' },
  { key: 'calendar', label: 'Calendar',
    hint: 'The Calendar button, the calendar and its tutorials. Hours keeps working from Settings.' },
  { key: 'price', label: 'Price Table',
    hint: 'The Price Table button, the table and its tutorial.' },
  // 'hoursCard' (Hours button on the home screen) removed v2026.10.01-1646: Home no
  // longer has an Hours button — it lives in Settings › QuickBooks only.
];

function getHiddenFeatures() {
  try {
    const raw = JSON.parse(localStorage.getItem('na-hidden-features') || '[]');
    return Array.isArray(raw) ? raw.filter(k => FEATURE_TOGGLES.some(f => f.key === k)) : [];
  } catch { return []; }
}
function isFeatureOn(key) { return !getHiddenFeatures().includes(key); }
function setFeatureOn(key, on) {
  const next = getHiddenFeatures().filter(k => k !== key);
  if (!on) next.push(key);
  localStorage.setItem('na-hidden-features', JSON.stringify(next));
  pushUserPrefs();
}
// The stored pinned order is left alone when a section is hidden, so switching
// the feature back on returns it to its old position rather than the bottom.
function getVisiblePinnedOrder() {
  return getPinnedOrder().filter(k => k !== 'aggregator' || isFeatureOn('aggregator'));
}
// Checkbox per feature, SHOWN-when-checked. Rebuilt on every Settings visit so
// a change synced from another device is reflected without a reload.
function renderFeatureToggles() {
  const wrap = document.getElementById('feature-toggle-list');
  if (!wrap) return;
  wrap.innerHTML = FEATURE_TOGGLES.map(f => `
    <label class="setting-check">
      <input type="checkbox" data-feature="${f.key}" ${isFeatureOn(f.key) ? 'checked' : ''} />
      <span>
        ${escapeHtml(f.label)}
        <em class="setting-check-hint">${escapeHtml(f.hint)}</em>
      </span>
    </label>`).join('');
  wrap.querySelectorAll('input[data-feature]').forEach(box => {
    box.addEventListener('change', () => {
      setFeatureOn(box.dataset.feature, box.checked);
      applyFeatureVisibility();
      renderNotesList();     // the home screen is what the toggle mostly affects
    });
  });
}
// Anything OUTSIDE the home screen that a hidden feature owns. The home screen
// itself is handled by getVisiblePinnedOrder inside renderNotesList.
function applyFeatureVisibility() {
  const kw = document.getElementById('keyword-settings-card');
  if (kw) kw.hidden = !isFeatureOn('aggregator');

  // Hours has two switches. The big one takes everything the chart and the
  // QuickBooks export own; the small one takes only the home screen shortcut.
  // Employees and customer accounts are NOT part of either — the calendar
  // schedules against that list, so it has to survive.
  const hoursOn = isFeatureOn('hours');
  // tutorial-btn-7 is the HOURS tour (renumbered again v2026.11.10-2040: Install went last).
  ['hours-export-block', 'qb-items-block', 'tutorial-btn-7', 'editor-help-hours']
    .forEach(id => { const el = document.getElementById(id); if (el) el.hidden = !hoursOn; });
  // QuickBooks export is its own section since v2026.10.03-2129 — nothing left in it
  // without Hours, so it goes as a whole. (Crew and customer accounts live
  // elsewhere and are unaffected.)
  const qbRow = document.getElementById('qb-export-row');
  if (qbRow) qbRow.hidden = !hoursOn;
  // Screen switches (v2026.10.02-1840)
  const show = (id, on) => { const el = document.getElementById(id); if (el) el.hidden = !on; };
  show('tutorial-btn-4', isFeatureOn('price'));
  show('tutorial-btn-5', isFeatureOn('calendar'));
  show('tutorial-btn-6', isFeatureOn('calendar'));
  show('customer-cal-btn', isFeatureOn('calendar'));
  show('customer-hours-btn', isFeatureOn('hours'));
}
// The home shortcut needs BOTH: hiding the feature outright must not leave a
// card pointing at a screen that now sends you straight back home.

// ---------- preferences that follow the user ----------
// These describe the PERSON, so they sync via users/{uid}/prefs/app and
// show up on every device they sign in on. Deliberately excluded:
// na-price-zoom and jp-gallery-cols (screen-size dependent — a phone value is
// wrong on a desktop) and na-install-hint-dismissed (per device by nature).
// localStorage stays the working copy: everything applies instantly and still
// works offline; the cloud copy is written through.
const SYNCED_PREFS = ['na-theme', 'na-clock-24', 'na-move-checked',
                      'na-collapse-search', 'na-customer-sort',
                      'na-hidden-features', 'na-pinned-notes',   // pins: v2026.12.07-0808
                      'na-price-presets',   // price filter presets (v2026.12.12-1609)
                      'na-resume-mins',   // v2026.12.11-2308
                      'na-show-bills'];   // v2026.12.17-2120
let prefsLoaded = false;      // don't write back the values we just read in

function collectLocalPrefs() {
  const out = {};
  // null means "not set" — cycling Theme back to Auto REMOVES the key, and
  // that has to propagate, so store the null rather than dropping the field.
  for (const k of SYNCED_PREFS) out[k] = localStorage.getItem(k);
  return out;
}
function pushUserPrefs() {
  if (!prefsLoaded) return;   // still applying the cloud copy
  Storage.saveUserPrefs(collectLocalPrefs());
}
async function initUserPrefs() {
  const cloud = await Storage.loadUserPrefs();
  if (cloud) {
    for (const k of SYNCED_PREFS) {
      if (!(k in cloud)) continue;              // unknown/absent: leave local alone
      const v = cloud[k];
      if (v === null || v === undefined) localStorage.removeItem(k);
      else localStorage.setItem(k, String(v));
    }
    // Re-apply everything the values feed, since they may have just changed.
    applyTheme();
    applyClockButton();
    refreshSearchCollapse();
    const mc = document.getElementById('setting-move-checked');
    if (mc) mc.checked = getMoveCheckedToBottom();
    const cs = document.getElementById('setting-collapse-search');
    if (cs) cs.checked = getCollapseSearch();
    renderFeatureToggles();
    // A feature switched off on another device changes what the home screen
    // shows, so redraw it if that is what is on screen right now.
    if (listView && listView.classList.contains('active')) renderNotesList();
    prefsLoaded = true;
  } else {
    // First sign-in on this account: seed the cloud from whatever is already
    // set here, so nobody loses the setup they've been using.
    prefsLoaded = true;
    pushUserPrefs();
  }
  // Unconditional: some of what this hides (the ⋯ menu's hours help, the
  // Tutorial 7 button) lives outside Settings, so it must be applied at
  // startup whether or not a cloud copy came back.
  applyFeatureVisibility();
}

// Customer sort is a per-device viewing preference (localStorage), NOT an org
// setting: org settings are admin-writable only, so a bookkeeper's tap on A–Z
// was rejected by the rules and snapped back. Local also means no Firestore
// write per tap.
// PINNED NOTES (v2026.12.07-0808): per person — a synced pref, so pins follow you to your other
// devices and nobody else's Home changes. Newest pin first. A pinned note heads its own
// Home section and is never cut by the section's count.
function getPinnedNotes() {
  try { const a = JSON.parse(localStorage.getItem('na-pinned-notes') || '[]'); return Array.isArray(a) ? a.filter(x => typeof x === 'string') : []; }
  catch (e) { return []; }
}
function isNotePinned(id) { return !!id && getPinnedNotes().includes(id); }
function setNotePinned(id, on) {
  const a = getPinnedNotes().filter(x => x !== id);
  if (on) a.unshift(id);
  try { localStorage.setItem('na-pinned-notes', JSON.stringify(a)); } catch (e) {}
  pushUserPrefs();
}
// Toggle with the way back, and redraw Home if that's where we are.
function toggleNotePin(id) {
  const was = isNotePinned(id);
  setNotePinned(id, !was);
  const redraw = () => { if (listView && listView.classList.contains('active')) renderNotesList(); updatePinBtn(); };
  redraw();
  showActionToast(was ? 'Unpinned — tap to undo' : '📌 Pinned to Home — tap to undo', () => { setNotePinned(id, was); redraw(); });
}
// ORDER OF PINS (v2026.12.12-0659): in Layout, ↑ ↓ on a pinned note swap it with the next pin shown in its section.
function movePinnedNote(id, dir, shown) {
  const i = shown.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= shown.length) return;
  const a = getPinnedNotes();
  const ai = a.indexOf(id), aj = a.indexOf(shown[j]);
  if (ai < 0 || aj < 0) return;
  [a[ai], a[aj]] = [a[aj], a[ai]];
  try { localStorage.setItem('na-pinned-notes', JSON.stringify(a)); } catch (e) {}
  pushUserPrefs();
}
function addPinMoveCtrls() {
  const pins = getPinnedNotes();
  if (!pins.length || !notesList) return;
  const groups = { cust: [], gen: [] };
  notesList.querySelectorAll('.note-card[data-kind="note"][data-id]').forEach(c => {
    const n = pins.includes(c.dataset.id) ? Storage.getNote(c.dataset.id) : null;
    if (n) groups[n.customerId ? 'cust' : 'gen'].push(c);
  });
  Object.values(groups).forEach(list => {
    const shown = list.map(c => c.dataset.id);
    list.forEach((c, i) => {
      const s = document.createElement('span');
      s.className = 'pin-ctrls';
      s.innerHTML = `<button type="button" class="section-ctrl" data-pin-dir="-1" aria-label="Move pinned note up"${i ? '' : ' disabled'}>↑</button>`
        + `<button type="button" class="section-ctrl" data-pin-dir="1" aria-label="Move pinned note down"${i < list.length - 1 ? '' : ' disabled'}>↓</button>`;
      s.addEventListener('pointerdown', (e) => e.stopPropagation());   // not a hold-to-pin
      s.addEventListener('click', (e) => {
        e.stopPropagation();
        const b = e.target.closest('[data-pin-dir]');
        if (!b || b.disabled) return;
        movePinnedNote(c.dataset.id, Number(b.dataset.pinDir), shown);
        renderNotesList();
      });
      c.appendChild(s);
    });
  });
}
function pinMark(n) { return isNotePinned(n.id) ? '<span class="pin-mark" title="Pinned to Home" aria-label="Pinned">📌</span>' : ''; }
function updatePinBtn() {
  const b = document.getElementById('pin-note-btn');
  if (!b) return;
  b.hidden = !(currentType === 'note' && currentId);
  b.textContent = isNotePinned(currentId) ? 'Unpin from Home' : 'Pin to Home';
}
// Press and hold a note on Home to pin or unpin it. The tap a hold leaves behind is eaten.
var pinHoldAt = 0;
// LONG PRESS LEAVES NOTHING SELECTED (v2026.12.09-1630): the browser's own hold-to-select fires
// under the finger as a menu opens, so the selection is dropped now, a moment later,
// and when the finger lifts.
function clearHoldSelection() {
  const clr = () => { try { const s = window.getSelection(); if (s && s.rangeCount && !(document.activeElement && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName))) s.removeAllRanges(); } catch (e) {} };
  clr(); setTimeout(clr, 60); setTimeout(clr, 300);
  ['pointerup', 'touchend'].forEach(t => document.addEventListener(t, () => setTimeout(clr, 0), { once: true, capture: true }));
}
function wirePinHold(card) {
  if (!card.dataset.id || card.dataset.kind !== 'note') return;
  let timer = null, sx = 0, sy = 0;
  const stop = () => { clearTimeout(timer); timer = null; };
  card.addEventListener('pointerdown', (e) => {
    if (e.button && e.button > 0) return;
    sx = e.clientX; sy = e.clientY; stop();
    timer = setTimeout(() => { timer = null; pinHoldAt = Date.now(); try { if (navigator.vibrate) navigator.vibrate(10); } catch (err) {} clearHoldSelection(); toggleNotePin(card.dataset.id); }, 500);
  });
  card.addEventListener('pointermove', (e) => { if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 8) stop(); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => card.addEventListener(t, stop));
  card.addEventListener('contextmenu', (e) => { e.preventDefault(); if (Date.now() - pinHoldAt > 600) { pinHoldAt = Date.now(); toggleNotePin(card.dataset.id); } });
  card.addEventListener('click', (e) => { if (Date.now() - pinHoldAt < 600) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
}
function getCustomerSort() {
  let v = localStorage.getItem('na-customer-sort');
  if (v === null) {
    // One-time carry-over from the old org setting
    const orgVal = Storage.getSettings().customerSort;
    v = orgVal === 'recent' ? 'recent' : 'alpha';
    localStorage.setItem('na-customer-sort', v);
  }
  return v === 'recent' ? 'recent' : 'alpha';
}
async function setCustomerSort(v) {
  localStorage.setItem('na-customer-sort', v === 'recent' ? 'recent' : 'alpha');
  pushUserPrefs();
}

let customerSearchTerm = '';
let customerNotesSearchTerm = '';
let sectionRecentLimit = 50;
let homeSearchTerm = '';

// ---------- editor state ----------
let currentId = null;
let currentType = null;
let currentIsDefault = false;
let returnScreen = 'notes';
let activeCustomerId = null;
let activeKeyword = null;
let customerNotesReturnTo = { screen: 'customers' };
let saveTimer = null;
let swReg = null;
let handlingPopstate = false;
let currentPopstateTarget = null;
let searchMatches = [];
let searchIndex = 0;

// ---------- helpers ----------
function splitTitleAndBody(body) {
  const text = body || '';
  const nl = text.indexOf('\n');
  if (nl === -1) return { title: text, body: '' };
  return { title: text.slice(0, nl), body: text.slice(nl + 1) };
}
function composeBody(title, body) {
  const t = (title || '').trim();
  const b = body || '';
  if (!t && !b.trim()) return '';
  if (!b) return t;
  return t + '\n' + b;
}
function stripKeywordToList(paragraph, keyword) {
  const lines = paragraph.split('\n');
  if (lines.length === 0) return '';
  const first = lines[0];
  const lower = first.toLowerCase();
  const kw = keyword.toLowerCase();
  let head = first;
  if (lower.startsWith(kw)) {
    head = first.substring(keyword.length).replace(/^[\s:,.\-–—]+/, '');
  }
  const all = [head, ...lines.slice(1)].map(l => l.trim()).filter(l => l !== '');
  return all.join(', ');
}
// ---------- near-match names (v2026.09.21-2312) ----------
// Duplicate customers, items and vendors were reported by a tester: "allows
// duplicates to exist. Is there a way to suggest a close match?"
//
// NOTHING here blocks anything. Two customers can genuinely share a name, an
// item can genuinely read like another, and a hard stop on that would be worse
// than the duplicate it prevents. This only ever SAYS what already exists,
// beside the control that is about to create one.
//
// Deliberately conservative: three cheap rules that catch the duplicates people
// actually make (a rename, a retype, a stray plural) and stay quiet otherwise.
// A noisy hint is one people stop reading, which is the failure mode that
// matters here.
function normaliseName(s) {
  return String(s || '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')   // punctuation and & / - all read as a space
    .trim()
    .replace(/\s+/g, ' ');
}
// Levenshtein, capped: anything past `max` is "not similar" and stops early.
function editDistanceWithin(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = a[i - 1] === b[j - 1]
        ? prev[j - 1]
        : 1 + Math.min(prev[j - 1], prev[j], cur[j - 1]);
      if (cur[j] < best) best = cur[j];
    }
    if (best > max) return false;   // whole row already too far
    prev = cur;
  }
  return prev[b.length] <= max;
}
// `existing` is a list of names; returns up to `limit` that look like `name`.
// An exact ORIGINAL-string match to `self` is excluded, so renaming something
// to what it is already called says nothing.
function similarNames(name, existing, { limit = 2, self = null } = {}) {
  const n = normaliseName(name);
  if (n.length < 3) return [];      // too short to judge
  const out = [];
  for (const raw of existing) {
    if (raw === self) continue;
    const e = normaliseName(raw);
    if (!e || e.length < 3) continue;
    const same = e === n;
    const contains = (e.includes(n) || n.includes(e)) && Math.min(e.length, n.length) >= 4;
    // A DIGIT difference is a series, not a typo: "screwless 1g" and
    // "screwless 2g" are two real items, as are "Eaton 100A" and "Eaton 200A".
    // Without this the price table warns on every item you add to a range,
    // which is exactly where it would be added most often.
    const series = !same && n.replace(/\d+/g, '') === e.replace(/\d+/g, '');
    // One typo for short names, two once there is enough text to be sure.
    const typo = !series && editDistanceWithin(n, e, n.length >= 8 ? 2 : 1);
    if (same || (contains && !series) || typo) {
      out.push(raw);
      if (out.length >= limit) break;
    }
  }
  return out;
}
// The customer names as they are displayed — the first line of each default note.
function allCustomerNames(look) {
  const L = look || customerLookup();
  return Storage.listCustomers().map(c => {
    const b = (L.def.get(c.id) || {}).body || '';
    const nl = b.indexOf('\n');
    return (nl === -1 ? b : b.slice(0, nl)).trim();
  }).filter(Boolean);
}
// The muted second line under a "Create …" row. Empty string when nothing is
// close, so the row is unchanged in the ordinary case.
function similarCustomersHtml(query, look) {
  const hits = similarNames(query, allCustomerNames(look));
  if (!hits.length) return '';
  return `<span class="create-similar">Already have: ${escapeHtml(hits.join(', '))}</span>`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}
// Returns an empty-state message for notes lists, swapping in the Firestore error
// (if the notes listener failed) instead of the misleading "no notes yet" text.
function notesEmptyState(defaultMessage) {
  const err = Storage.getNotesError();
  if (err) {
    return `<p class="empty-state error-state">Couldn't load notes — ${escapeHtml(err)}</p>`;
  }
  return `<p class="empty-state">${defaultMessage}</p>`;
}
function formatDate(iso) {
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const weekday = d.toLocaleDateString([], { weekday: 'short' });
  if (sameDay) {
    const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: !getClock24() });
    return `${weekday}, ${time}`;
  }
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString([], sameYear
    ? { weekday: 'short', month: 'short', day: 'numeric' }
    : { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}
function formatDateTime(iso) {
  const d = new Date(iso);
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: !getClock24() });
  const date = d.toLocaleDateString([], sameYear
    ? { weekday: 'short', month: 'short', day: 'numeric' }
    : { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  return `${date}, ${time}`;
}

// ---------- screen navigation ----------
// ---------- in-app Back button (installed apps without a system back) ----------
// iOS home-screen apps have no browser chrome AND no edge-swipe back, so the
// app must provide one. Android always has system back, so it's excluded.
// Desktop PWAs also hide chrome, so they get it too.
const isStandaloneApp = window.navigator.standalone === true
  || window.matchMedia('(display-mode: standalone)').matches
  || window.matchMedia('(display-mode: fullscreen)').matches;
const isAndroid = /android/i.test(navigator.userAgent);
if (isStandaloneApp && !isAndroid) document.body.classList.add('show-app-back');

// How many history entries this app has pushed. At 0 we're at the bottom of
// the stack (home), so the Back button hides — it can never exit the app.
let appHistoryDepth = 0;
function updateAppBackButtons() {
  document.querySelectorAll('.app-back-btn').forEach(btn => { btn.hidden = appHistoryDepth <= 0; });
  // Floating Back (v2026.09.30-2048): only when the setting asks for it, the app has an
  // in-app Back at all, and there is somewhere to go back to.
  const bottom = document.body.classList.contains('show-app-back')
    && document.body.classList.contains('back-bottom');
  document.body.classList.toggle('back-floating', bottom && appHistoryDepth > 0);
  const fb = document.getElementById('float-back-btn');
  if (fb) fb.hidden = !(bottom && appHistoryDepth > 0);
}
// Settings › Back button: 'top' (default) or 'bottom'. This device only.
function getBackPos() {
  try { return localStorage.getItem('na-back-pos') === 'bottom' ? 'bottom' : 'top'; } catch (e) { return 'top'; }
}
function applyBackPos() {
  document.body.classList.toggle('back-bottom', getBackPos() === 'bottom');
  const btn = document.getElementById('back-pos-cycle-btn');
  if (btn) {
    const label = getBackPos() === 'bottom' ? 'Bottom right' : 'Top';
    btn.textContent = label;
    btn.setAttribute('aria-label', `Back button: ${label}. Tap to change.`);
  }
  const row = document.getElementById('back-pos-setting');
  if (row) row.hidden = !document.body.classList.contains('show-app-back');
  updateAppBackButtons();
}
// Every screen change routes through pushState/replaceState; wrap them so the
// depth count stays honest without touching each call site.
// What Back just left (v2026.12.12-0006): a Back that only closes a menu puts that entry back.
let histTop = history.state, histPrev = null;
const _pushState = history.pushState.bind(history);
// A second tap on a nav button redraws its own screen on the SAME Back step (v2026.12.12-0659).
let navReplaceNext = false;
history.pushState = (...args) => {
  if (navReplaceNext) { navReplaceNext = false; history.replaceState(...args); return; }
  const state = args[0];
  histTop = state;
  if (state && state.screen === 'home') appHistoryDepth = 0;
  else appHistoryDepth++;
  _pushState(...args);
  updateAppBackButtons();
};
const _replaceState = history.replaceState.bind(history);
history.replaceState = (...args) => {
  const state = args[0];
  histTop = state;
  if (state && state.screen === 'home') appHistoryDepth = 0;
  _replaceState(...args);
  updateAppBackButtons();
};
window.addEventListener('popstate', () => {
  histPrev = histTop; histTop = history.state;
  appHistoryDepth = Math.max(0, appHistoryDepth - 1);
  updateAppBackButtons();
});
// FLOOR (v2026.10.01-1846). Android Chrome may skip history steps it judges were added
// without a tap, and could skip straight past Home and close the app from a
// sub-screen. So the launch entry becomes a hidden 'floor' with Home pushed
// above it. Landing on the floor from anywhere but Home shows Home and puts
// Home back on top (see the popstate handler). Raw push/replace: these are
// not screen changes and must not touch the Back-button depth.
(() => {
  const st = history.state;
  if (st && st.screen === 'floor') return;
  _replaceState({ screen: 'floor' }, '');
  _pushState({ screen: 'home' }, '');
})();
histTop = history.state;

// ---------- modals own the back press ----------
// A sheet used to stay open while the SCREEN BEHIND IT navigated, because
// modals never took part in history at all.
//
// Done with a MutationObserver on the `hidden` attribute rather than by
// converting every open/close site: there are ~35 of them across 11 modals,
// and one missed site would leave the history stack unbalanced — a worse bug
// than the one being fixed. Watching the state itself cannot be missed, works
// however a sheet is opened or closed (✕, tap outside, Save, Escape), and
// covers any modal added later without anyone remembering to wire it up.
const modalStack = [];
let modalBackSwallow = 0;   // history.back() calls we issued ourselves
let modalSyncing = false;   // we are the ones changing .hidden — don't echo
// The invoice PDF preview (v2026.12.12-0006) owns a back press like a sheet: Back returns to the invoice.
document.querySelectorAll('.modal-overlay, #inv-preview').forEach(el => {
  new MutationObserver(() => {
    // Mid-navigation, hideAllScreens closes the job modal. Consuming an entry
    // then would eat a second screen off the stack.
    if (handlingPopstate || modalSyncing) return;
    const open = !el.hidden;
    const at = modalStack.indexOf(el);
    if (open && at === -1) {
      modalStack.push(el);
      history.pushState({ modal: el.id }, '');
    } else if (!open && at !== -1) {
      modalStack.splice(at, 1);
      modalBackSwallow++;
      history.back();          // retire the entry this sheet pushed
    }
  }).observe(el, { attributes: true, attributeFilter: ['hidden'] });
});
// PAGE LOCK while any sheet is open (v2026.09.30-2033). Opening the keyboard in a sheet
// shrinks --app-vh, and every fixed screen sized from it (price chart,
// calendar, hours) reflowed behind the sheet — on iPhone that read as the
// chart scrolling by itself. Freeze their height at what it was when the sheet
// opened; the sheet itself still follows --app-vh.
(() => {
  const overlays = Array.from(document.querySelectorAll('.modal-overlay'));
  const root = document.documentElement;
  const sync = () => {
    const open = overlays.some(o => !o.hidden);
    if (open === root.classList.contains('modal-open')) return;
    if (open) {
      const vh = getComputedStyle(root).getPropertyValue('--app-vh').trim();
      root.style.setProperty('--app-vh-locked', vh || '100dvh');
    }
    root.classList.toggle('modal-open', open);
  };
  overlays.forEach(o => new MutationObserver(sync)
    .observe(o, { attributes: true, attributeFilter: ['hidden'] }));
  sync();
})();
(() => {
  const fb = document.getElementById('float-back-btn');
  if (fb) fb.addEventListener('click', () => { if (appHistoryDepth > 0) history.back(); });
  const cyc = document.getElementById('back-pos-cycle-btn');
  if (cyc) cyc.addEventListener('click', () => {
    try {
      if (getBackPos() === 'bottom') localStorage.removeItem('na-back-pos');
      else localStorage.setItem('na-back-pos', 'bottom');
    } catch (e) {}
    applyBackPos();
  });
  applyBackPos();
})();
document.querySelectorAll('.app-back-btn').forEach(btn => {
  // history.back() fires the same popstate path Android's system back uses,
  // so editor cleanup / save flushing / return-screen logic is shared.
  btn.addEventListener('click', () => { if (appHistoryDepth > 0) history.back(); });
});
updateAppBackButtons();

// ---------- calendar ----------
// Month grid built by hand (no library): one cell per day, one line per job,
// employee names colour-coded. Jobs are scheduled by Time Logger NAME; uids
// are derived from the Settings links so rules can filter an employee's view.
const calendarView = document.getElementById('calendar-view');
const calendarDayView = document.getElementById('calendar-day-view');
const calGrid = document.getElementById('cal-grid');
// Stable per-name colours from a fixed palette — no setup, and a person keeps
// their colour as employees come and go.
// SEED colours for new employees, not "the palette" — since v2026.08.02-2016
// each employee stores their own colour and an admin can set it to anything.
// Twelve rather than eight: these are handed out unused-first, so the count is
// how many people get a distinct colour with no thought from anyone.
// All are dark enough for white text; employeeTextColour handles custom picks.
const EMP_COLOURS = [
  '#2563eb', '#16a34a', '#d97706', '#9333ea', '#db2777', '#0891b2',
  '#65a30d', '#dc2626', '#0d9488', '#4f46e5', '#ea580c', '#475569',
];
// The employee's OWN colour when they have one. The hash below is now only a
// fallback for a name that appears on a job but isn't in Settings — a
// subcontractor, or a name typed before it was added to the list.
//
// The hash was the whole story until v2026.08.02-2016, and it could not work:
// eight buckets means two of four employees collide 59% of the time, and the
// arithmetic was weaker still — 31 ≡ -1 (mod 8), so `h % 8` collapsed to an
// alternating sum of character codes and clustered common names together.
// Taking the high bits instead is WORSE, not better: short names never grow h
// far enough for them to vary. Don't "fix" it that way.
function employeeColour(name) {
  const own = getEmployees().find(e => e.name === name);
  if (own && own.colour) return own.colour;
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return EMP_COLOURS[h % EMP_COLOURS.length];
}
// White or near-black, whichever is readable on the given background.
//
// Needed because the colour is now arbitrary: .cal-chip used to hardcode
// `color: #fff`, which was safe while all eight colours were dark, and stops
// being safe the moment someone picks pale yellow. Standard sRGB relative
// luminance with the usual 0.55 cut.
function employeeTextColour(hex) {
  const c = validHex(hex);
  if (!c) return '#fff';
  const lin = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const r = lin(parseInt(c.slice(1, 3), 16));
  const g = lin(parseInt(c.slice(3, 5), 16));
  const b = lin(parseInt(c.slice(5, 7), 16));
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) > 0.55 ? '#111827' : '#fff';
}
// Background and readable text for one employee's chip, in one place — three
// call sites draw chips (month cell, day card, job editor) and all three would
// otherwise have to remember the text colour.
function chipStyle(name) {
  const bg = employeeColour(name);
  return `background:${bg};color:${employeeTextColour(bg)}`;
}
// A "crew" is a set of employees working a job. Several jobs often share the
// same crew, and repeating the same names down a day (or a month cell) is
// noise — so a crew is shown once and its jobs listed against it.
function crewKey(job) {
  return (job.employeeNames || []).slice().sort().join('|');
}
// crewBarStyle is gone as of v2026.09.18-1542. It painted a stripe of employee
// colours down the left of a day block, from when the block showed no names —
// the crew pills carry the same colours and the names as well, so the stripe
// was saying the same thing twice in less detail.
// ---------- job crew ----------
// A job's people are a LIST, not a set: the same person can appear twice on one
// job, once billable and once not (travel, warranty, shop time). Older jobs
// have only employeeNames + employeeHours, so this rebuilds the list from them
// — everything before this existed was billable by definition.
function jobCrew(job) {
  if (!job) return [];
  if (Array.isArray(job.crew) && job.crew.length) {
    return job.crew.map(c => ({
      name: String(c.name || ''),
      hours: Number.isFinite(Number(c.hours)) && Number(c.hours) > 0 ? Number(c.hours) : null,
      billable: c.billable !== false,
      note: String(c.note || ''),
    })).filter(c => c.name);
  }
  const hrs = job.employeeHours || {};
  return (job.employeeNames || []).map(n => ({
    name: n,
    hours: Number.isFinite(Number(hrs[n])) && Number(hrs[n]) > 0 ? Number(hrs[n]) : null,
    billable: true,
    note: '',
  }));
}
// employeeNames / employeeHours stay on the record, derived from the crew. They
// are what the calendar chips, the employee-role read filter, employeeUids and
// the rename sweep still key on, and dropping them would break all four.
// employeeHours holds each person's TOTAL across their lines, billable or not.
function crewLegacyFields(crew) {
  const names = [];
  const hours = {};
  crew.forEach(c => {
    if (!names.includes(c.name)) names.push(c.name);
    if (c.hours) hours[c.name] = Math.round(((hours[c.name] || 0) + c.hours) * 100) / 100;
  });
  return { employeeNames: names, employeeHours: hours };
}
// "Dave: 4/2" when someone has two lines on the job, "Dave: 4" when they have
// one, bare "Dave" when no hours are entered. Entry order, so the numbers read
// in the order they were added.
function crewChipLabel(crew, name, short) {
  const label = short ? name.split(/[\s(]+/)[0] : name;
  const nums = crew.filter(c => c.name === name && c.hours).map(c => +c.hours.toFixed(2));
  return nums.length ? `${label}: ${nums.join('/')}` : label;
}
// Distinct names, in the order they first appear.
function crewNames(crew) {
  const out = [];
  crew.forEach(c => { if (!out.includes(c.name)) out.push(c.name); });
  return out;
}

// One place decides what a job is titled on the calendar. A no-work entry has
// no customer by construction, so it would otherwise read "No customer".
const NO_WORK_LABEL = 'No Work';
function jobTitle(j) {
  if (j.noWork) return NO_WORK_LABEL;
  return j.customerName || (j.customerId ? customerCrumbLabel(j.customerId) : '');
}

// Employees (v2026.10.28-2312): on the calendar the ADDRESS is what they need — where
// to go — so it takes the customer name's place as the heading, and the name
// becomes a subdued second line. Admins, bookkeepers and customers unchanged;
// a job without an address falls back to the customer name.
function calAddrFirst(j) {
  return !!(j && !j.noWork && (j.address || '').trim() && Storage.getRole() === 'employee');
}
function calHeadLabel(j) { return calAddrFirst(j) ? j.address.trim() : jobTitle(j); }

function groupByCrew(jobs) {
  const map = new Map();
  jobs.forEach(j => {
    const k = crewKey(j);
    if (!map.has(k)) map.set(k, { key: k, names: (j.employeeNames || []).slice(), jobs: [] });
    map.get(k).jobs.push(j);
  });
  return [...map.values()];
}

const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];
let calCursor = new Date();      // any date inside the displayed month
let calSelectedDate = null;      // 'YYYY-MM-DD' for the day view

// The current-time line's label (v2026.10.03-1636). Follows the 12/24-hour setting;
// compact drops AM/PM (was for the week columns, removed in v2026.11.11-1914).
function nowTimeLabel(compact) {
  const t = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: !getClock24() });
  return compact ? t.replace(/\s?[AaPp]\.?\s?[Mm]\.?$/, '') : t;
}
function ymd(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
function parseYmd(s) {
  const [y, m, d] = String(s).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}
function shiftYmd(s, days) {
  const d = parseYmd(s);
  d.setDate(d.getDate() + days);      // rolls months and years, DST-safe
  return ymd(d);
}
function shortDay(s) {
  return parseYmd(s).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}
// "Phone" for layout decisions made in JS rather than CSS — matches the
// 430px breakpoint styles.css already uses, so the two can't drift apart.
// A MediaQueryList, not a width read, so we can also react when it changes
// (a desktop window dragged narrow, or a tablet rotated).
const PHONE_MQ = window.matchMedia('(max-width: 430px)');
function isPhoneWidth() { return PHONE_MQ.matches; }

// "15th" — used by the calendar breadcrumbs, which now read
// Home › August › Thursday 15th. The month is the crumb before it, so
// repeating it in the last crumb was noise.
function ordinalDay(n) {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return n + 'th';
  return n + ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
}
function dayCrumbLabel(s) {
  const d = parseYmd(s);
  if (Number.isNaN(d.getTime())) return String(s);
  return `${d.toLocaleDateString([], { weekday: 'long' })} ${ordinalDay(d.getDate())}`;
}

function prettyDate(s) {
  const d = parseYmd(s);
  return d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}
// Days shown in the grid: the 1st back to Sunday, through the last day forward
// to Saturday, so every week row is complete.
// Week view was removed in v2026.11.11-1914; forget a saved choice of it.
try { localStorage.removeItem('na-cal-mode'); } catch (e) {}
// Settings › Calendar swipe (v2026.09.30-2127): 'sideways' (default) or 'vertical', for the
// month grid only. This device only.
// DORMANT (v2026.11.19-2156): every device gets Scroll view and the switches are hidden
// (calendar ⋯ menu and Settings). Swipe view let one long customer name widen all
// seven columns past the screen on a phone. To bring it back: set this to false
// and remove `hidden` from #cal-scroll-btn and the Settings › Calendar swipe row.
const CAL_SWIPE_DORMANT = true;
function calSwipeVertical() {
  if (CAL_SWIPE_DORMANT) return false;
  try { return localStorage.getItem('na-cal-swipe') === 'vertical'; } catch (e) { return false; }
}
// 'scroll' (v2026.10.28-2305): month view becomes one continuous scroll of months.
function calSwipeScroll() {
  if (CAL_SWIPE_DORMANT) return true;
  try { return localStorage.getItem('na-cal-swipe') === 'scroll'; } catch (e) { return false; }
}
function calScrollOn() { return calSwipeScroll(); }
// Turning Scroll on remembers the swipe direction it replaced (na-cal-swipe-prev), so
// turning it off from the calendar's ⋯ menu goes back to that. (v2026.11.11-1914)
function setCalSwipe(mode) {
  try {
    const cur = localStorage.getItem('na-cal-swipe');
    if (mode === 'scroll' && cur !== 'scroll') {
      if (cur === 'vertical') localStorage.setItem('na-cal-swipe-prev', 'vertical');
      else localStorage.removeItem('na-cal-swipe-prev');
    }
    if (mode === 'sideways') localStorage.removeItem('na-cal-swipe');
    else localStorage.setItem('na-cal-swipe', mode);
  } catch (e) {}
  calScrollAnchor = null; calScrollStart = null;
  applyCalSwipeButton();
}
function applyCalSwipeButton() {
  const btn = document.getElementById('cal-swipe-cycle-btn');
  const label = calSwipeScroll() ? 'Scroll' : (calSwipeVertical() ? 'Up and down' : 'Sideways');
  if (btn) {
    btn.textContent = label;
    btn.setAttribute('aria-label', `Calendar swipe: ${label}. Tap to change.`);
  }
  // Calendar ⋯ menu row (v2026.11.11-1914): says where it GOES, like the old Week view row.
  const menuBtn = document.getElementById('cal-scroll-btn');
  if (menuBtn) menuBtn.textContent = calSwipeScroll() ? 'Swipe view' : 'Scroll view';
}
(() => {
  const btn = document.getElementById('cal-swipe-cycle-btn');
  if (btn) btn.addEventListener('click', () => {
    try {
      // Sideways → Up and down → Scroll → Sideways
      setCalSwipe(calSwipeScroll() ? 'sideways' : (calSwipeVertical() ? 'scroll' : 'vertical'));
    } catch (e) {}
  });
  const menuBtn = document.getElementById('cal-scroll-btn');
  if (menuBtn) menuBtn.addEventListener('click', () => {
    let back = 'sideways';
    try { back = localStorage.getItem('na-cal-swipe-prev') === 'vertical' ? 'vertical' : 'sideways'; } catch (e) {}
    setCalSwipe(calSwipeScroll() ? back : 'scroll');
    calCursor = new Date(calCursor.getFullYear(), calCursor.getMonth(), 1);
    renderCalendar();
  });
  applyCalSwipeButton();
})();

function monthGridDays(cursor) {
  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const start = new Date(first);
  start.setDate(first.getDate() - first.getDay());
  const last = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0);
  const end = new Date(last);
  end.setDate(last.getDate() + (6 - last.getDay()));
  const days = [];
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) days.push(new Date(d));
  return days;
}

// CALENDAR MEMORY (v2026.11.25-2104). Leaving the calendar saves the view, the day and the
// scroll position, per device. openCalendar() — the way IN from Home and the nav
// bar — goes back there within 10 minutes, even across an app restart; after
// that it opens on this month. Back/forward and the crumbs still go where they say.
const CAL_MEMORY_MS = 10 * 60 * 1000;   // the default; the setting decides (v2026.12.11-2308)
// "Return to where I left off for N minutes" (v2026.12.11-2308) — every nav button. 0 = off.
function resumeMins() { const v = parseFloat(localStorage.getItem('na-resume-mins')); return Number.isFinite(v) && v >= 0 ? v : 10; }
function resumeMs() { return resumeMins() * 60000; }
function saveCalMemory() {
  let st = null;
  if (calendarDayView && calendarDayView.classList.contains('active') && calSelectedDate) {
    const sc = document.getElementById('cal-day-scroll');
    st = { view: 'day', date: calSelectedDate, dayTop: sc ? sc.scrollTop : 0 };
  } else if (calendarView && calendarView.classList.contains('active')) {
    st = { view: 'month', ym: calYm(calCursor), anchor: calScrollAnchor };
  }
  if (!st) return;
  st.at = Date.now();
  try { localStorage.setItem('na-cal-memory', JSON.stringify(st)); } catch (e) {}
}
document.addEventListener('visibilitychange', () => { if (document.hidden) saveCalMemory(); });
function openCalendar() {
  let st = null;
  try { st = JSON.parse(localStorage.getItem('na-cal-memory') || 'null'); } catch (e) {}
  const fresh = st && Date.now() - (Number(st.at) || 0) < resumeMs();
  if (fresh && st.view === 'day' && /^\d{4}-\d{2}-\d{2}$/.test(st.date || '')) {
    showCalendarDay(st.date);
    const sc = document.getElementById('cal-day-scroll');
    if (sc && Number.isFinite(st.dayTop)) sc.scrollTop = st.dayTop;
    return;
  }
  if (fresh && st.view === 'month' && /^\d{4}-\d{2}$/.test(st.ym || '')) {
    const [y, m] = st.ym.split('-').map(Number);
    calCursor = new Date(y, m - 1, 1);
    calScrollAnchor = st.anchor && st.anchor.ym ? st.anchor : null;
  } else {
    calCursor = new Date();
    calScrollAnchor = null;
  }
  calScrollStart = null;
  showCalendar();
}
function showCalendar() {
  if (!isFeatureOn('calendar')) { goHome(); return; }   // switched off in Features (v2026.10.02-1840)
  hideAllScreens();
  calendarView.classList.add('active');
  renderCalendar();
  requestAnimationFrame(() => { if (calMagnify) calMagnify.restore(); });   // Keep calendar zoom (v2026.12.05-0014)
  if (!handlingPopstate) history.pushState({ screen: 'calendar' }, '');
}

// ---------- name prompt ----------
// window.prompt() in an installed PWA frequently shows WITHOUT raising the
// keyboard — every rename began with an extra tap on the field. A real input
// can be focused, but only if the focus call happens in the same task as the
// tap that opened it: an `await` before it breaks the gesture chain and the
// keyboard stays down. So this shows and focuses SYNCHRONOUSLY and hands back a
// promise for the answer. Call it as the first thing in a click handler.
//
// Resolves to the trimmed string, '' when Delete was pressed (only offered when
// onDelete is set), or null when cancelled.
let nameModalResolve = null;
// `similar`: a list of existing names. When given, the hint line becomes LIVE —
// it names close matches as you type, and goes back to the static `hint` when
// there are none. Save is never disabled: this reports, it does not police.
// (v2026.09.21-2312)
let nameModalSimilar = null;
let nameModalBaseHint = '';
function refreshNameModalHint() {
  const input = document.getElementById('name-modal-input');
  const hintEl = document.getElementById('name-modal-hint');
  if (!hintEl || !input) return;
  const hits = nameModalSimilar
    ? similarNames(input.value, nameModalSimilar, { limit: 2, self: nameModalSelf })
    : [];
  const text = hits.length ? `Already have: ${hits.join(', ')}` : nameModalBaseHint;
  hintEl.textContent = text;
  hintEl.hidden = !text;
  hintEl.classList.toggle('modal-hint-warn', hits.length > 0);
}
let nameModalSelf = null;
// phone (v2026.11.28-1224): pass a string to show a Phone field and a 📞 Call button; Save then
// resolves to { name, phone } instead of the name. readOnly: look and call only —
// no Save, no Delete, no keyboard.
let nameModalPhoneMode = false;
function telHref(phone) {
  const d = String(phone || '').replace(/[^\d+]/g, '');
  if (!d) return '';
  return 'tel:' + (/^\d{10}$/.test(d) ? '+1' + d : d);
}
function refreshNameModalCall() {
  const ph = document.getElementById('name-modal-phone');
  const call = document.getElementById('name-modal-call');
  if (!ph || !call) return;
  const href = telHref(ph.value);
  call.hidden = !href;
  if (href) call.href = href; else call.removeAttribute('href');
}
function nameModalAnswer() {
  const input = document.getElementById('name-modal-input');
  const name = input.value.trim();
  if (!nameModalPhoneMode) return name;
  if (!name) return '';                       // cleared name = delete, as before
  return { name, phone: (document.getElementById('name-modal-phone').value || '').trim() };
}
function askForName({ title, hint = '', value = '', saveLabel = 'Save', deletable = false, similar = null, phone = undefined, readOnly = false }) {
  const modal = document.getElementById('name-modal');
  const input = document.getElementById('name-modal-input');
  const hintEl = document.getElementById('name-modal-hint');
  const saveBtn = document.getElementById('name-modal-save');
  const delBtn = document.getElementById('name-modal-delete');
  if (!modal || !input) return Promise.resolve(null);
  // A second call while one is open cancels the first rather than stranding it.
  if (nameModalResolve) { const r = nameModalResolve; nameModalResolve = null; r(null); }
  document.getElementById('name-modal-title').textContent = title;
  nameModalSimilar = similar;
  nameModalBaseHint = hint;
  // Renaming something to what it is already called is not a duplicate.
  nameModalSelf = value || null;
  hintEl.textContent = hint;
  hintEl.hidden = !hint;
  hintEl.classList.remove('modal-hint-warn');
  saveBtn.textContent = saveLabel;
  delBtn.hidden = !deletable || readOnly;
  saveBtn.hidden = readOnly;
  input.value = value;
  input.readOnly = readOnly;
  nameModalPhoneMode = phone !== undefined;
  const phoneRow = document.getElementById('name-modal-phone-row');
  const phoneInput = document.getElementById('name-modal-phone');
  if (phoneRow) phoneRow.hidden = !nameModalPhoneMode;
  if (phoneInput) {
    phoneInput.value = nameModalPhoneMode ? (phone || '') : '';
    phoneInput.readOnly = readOnly;
    // Read-only and no number: say so rather than show an empty box.
    phoneInput.hidden = readOnly && !phone;
    phoneInput.placeholder = 'Phone number';
  }
  refreshNameModalCall();
  if (readOnly && nameModalPhoneMode && !phone) { hintEl.textContent = 'No phone number saved.'; hintEl.hidden = false; }
  else refreshNameModalHint();
  modal.hidden = false;
  if (readOnly) return new Promise(res => { nameModalResolve = res; });
  // preventScroll: iOS otherwise scrolls whatever is behind the sheet to
  // "reveal" the field — the price chart lurched on every add/rename.
  input.focus({ preventScroll: true });
  input.select();
  return new Promise(res => { nameModalResolve = res; });
}
function closeNameModal(answer) {
  const modal = document.getElementById('name-modal');
  if (modal) modal.hidden = true;
  const r = nameModalResolve;
  nameModalResolve = null;
  if (r) r(answer);
}
(() => {
  const modal = document.getElementById('name-modal');
  const input = document.getElementById('name-modal-input');
  if (!modal || !input) return;
  document.getElementById('name-modal-save').addEventListener('click',
    () => closeNameModal(nameModalAnswer()));
  const phoneInput = document.getElementById('name-modal-phone');
  if (phoneInput) {
    phoneInput.addEventListener('input', refreshNameModalCall);
    phoneInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); closeNameModal(nameModalAnswer()); }
    });
  }
  document.getElementById('name-modal-delete').addEventListener('click',
    () => closeNameModal(''));
  document.getElementById('name-modal-close').addEventListener('click',
    () => closeNameModal(null));
  modal.addEventListener('click', e => { if (e.target === modal) closeNameModal(null); });
  input.addEventListener('input', refreshNameModalHint);
  // Enter is the fast path on a phone: the keyboard's own Go key.
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); if (!input.readOnly) closeNameModal(nameModalAnswer()); }
    if (e.key === 'Escape') { e.preventDefault(); closeNameModal(null); }
  });
})();

// ---------- confirm / alert ----------
// Same modal for both. No keyboard involved, so unlike askForName these can be
// called from anywhere — but askConfirm returns a PROMISE, so a caller that
// used `if (!confirm(x)) return;` has to await it or move into .then().
// showAlert is fire-and-forget: nothing waits on an acknowledgement.
let askModalResolve = null;
function openAskModal({ title, message, okLabel, danger, withCancel }) {
  const modal = document.getElementById('ask-modal');
  if (!modal) return Promise.resolve(!withCancel);
  if (askModalResolve) { const r = askModalResolve; askModalResolve = null; r(false); }
  document.getElementById('ask-modal-title').textContent = title;
  document.getElementById('ask-modal-message').textContent = message || '';
  const ok = document.getElementById('ask-modal-ok');
  ok.textContent = okLabel;
  ok.classList.toggle('danger-item', !!danger);
  document.getElementById('ask-modal-cancel').hidden = !withCancel;
  modal.hidden = false;
  return new Promise(res => { askModalResolve = res; });
}
function closeAskModal(answer) {
  const modal = document.getElementById('ask-modal');
  if (modal) modal.hidden = true;
  const r = askModalResolve;
  askModalResolve = null;
  if (r) r(answer);
}
// Destructive by default — every current caller is a delete or a removal.
function askConfirm(message, { title = 'Are you sure?', okLabel = 'Delete', danger = true } = {}) {
  return openAskModal({ title, message, okLabel, danger, withCancel: true });
}
function showAlert(message, title = 'JobPilot') {
  return openAskModal({ title, message, okLabel: 'OK', danger: false, withCancel: false });
}
(() => {
  const modal = document.getElementById('ask-modal');
  if (!modal) return;
  document.getElementById('ask-modal-ok').addEventListener('click', () => closeAskModal(true));
  document.getElementById('ask-modal-cancel').addEventListener('click', () => closeAskModal(false));
  document.getElementById('ask-modal-close').addEventListener('click', () => closeAskModal(false));
  // Backdrop and Escape both mean "no" — the safe answer for a delete.
  modal.addEventListener('click', e => { if (e.target === modal) closeAskModal(false); });
  document.addEventListener('keydown', e => {
    if (modal.hidden) return;
    if (e.key === 'Escape') { e.preventDefault(); closeAskModal(false); }
    if (e.key === 'Enter') { e.preventDefault(); closeAskModal(true); }
  });
})();

// ---------- calendar search ----------
// Searches the jobs the app HAS: the live window (~3 months) plus any month
// already visited. A wider search would mean a server query per keystroke,
// which is a different feature.
let calSearchTerm = '';

function clearCalSearch() {
  calSearchTerm = '';
  const input = document.getElementById('cal-search');
  if (input) input.value = '';
  const box = document.getElementById('cal-results');
  if (box) { box.hidden = true; box.innerHTML = ''; }
  const grid = document.getElementById('cal-grid');
  if (grid && grid.hidden) { grid.hidden = false; calBackToToday(); }
}
// Leaving a search lands on THIS month (v2026.12.03-2212). Unhiding the grid used to
// reset its scroll, which left you on the first loaded month.
function calBackToToday() {
  if (!calendarView || !calendarView.classList.contains('active')) return;
  if (calScrollOn()) { calScrollJumpTo(new Date()); return; }
  calCursor = new Date(); renderCalendar();
}

function calSearchMatches(term) {
  const q = term.trim().toLowerCase();
  if (!q) return [];
  const hideNotes = isCustomerRole();
  // ALL jobs (v2026.12.12-1108), not just the filter's — the filter is for the calendar; searching inside it
  // found nothing for jobs it hid, and that read as "no such job". (Was filter-only since v2026.09.30-2044.)
  return Storage.listJobs().filter(j => {
    const hay = [
      jobTitle(j),
      j.address || '',
      hideNotes ? '' : (j.description || ''),
      crewNames(jobCrew(j)).join(' '),
    ].join(' ').toLowerCase();
    return hay.includes(q);
  }).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
}

function renderCalSearchResults() {
  const box = document.getElementById('cal-results');
  const grid = document.getElementById('cal-grid');
  if (!box || !grid) return;
  if (!calSearchTerm.trim()) {
    box.hidden = true; box.innerHTML = '';
    if (grid.hidden) { grid.hidden = false; calBackToToday(); }
    return;
  }
  // The results REPLACE the grid rather than floating over it: a phone has no
  // room for both, and a list you have to dismiss to see the calendar again is
  // worse than one that simply is the calendar while you are searching.
  grid.hidden = true;
  box.hidden = false;
  const hits = calSearchMatches(calSearchTerm);
  if (!hits.length) {
    box.innerHTML = `<p class="empty-state">No jobs match “${escapeHtml(calSearchTerm.trim())}”.</p>`;
    return;
  }
  box.innerHTML = `<p class="cal-results-count">${hits.length} job${hits.length === 1 ? '' : 's'}${calFilterOn() ? ' · searching all jobs — the filter only applies to the calendar' : ''}</p>`
    + hits.map(j => {
    const crew = jobCrew(j);
    const chips = crewNames(crew).map(n =>
      `<span class="cal-chip" style="${chipStyle(n)}">${escapeHtml(crewChipLabel(crew, n, true))}</span>`).join('');
    const when = j.date ? prettyDate(j.date) : '—';
    const time = (j.start || j.end) ? `${j.start || ''}${j.end ? '–' + j.end : ''}` : '';
    const note = isCustomerRole() ? '' : (j.description || '').trim();
    return `<article class="cal-result${j.noWork ? ' cal-nowork' : ' cal-working'}" data-date="${escapeHtml(j.date || '')}" data-job="${escapeHtml(j.id)}">
      <p class="cal-result-when">${escapeHtml(when)}${time ? ` · ${escapeHtml(time)}` : ''}</p>
      <p class="cal-result-who">${escapeHtml(jobTitle(j) || 'No customer')}</p>
      ${j.address ? `<p class="cal-result-addr">${escapeHtml(j.address)}</p>` : ''}
      <div class="cal-result-crew">${chips}</div>
      ${note ? `<p class="cal-result-note">${escapeHtml(note)}</p>` : ''}
    </article>`;
  }).join('');
  box.querySelectorAll('.cal-result[data-date]').forEach(card => {
    // The job menu (v2026.10.04-1840), with "Show this day" — what a tap used to do.
    card.addEventListener('click', () => openJobMenu(card.dataset.job, { showDay: true }));
  });
}

const calSearchInput = document.getElementById('cal-search');
if (calSearchInput) {
  calSearchInput.addEventListener('input', () => {
    calSearchTerm = calSearchInput.value;
    renderCalSearchResults();
  });
}

// ---------- calendar filter (v2026.09.30-2042) ----------
// One employee and/or one customer. Remembered on this device and left on
// until the ✕ on the bar clears it — leaving the calendar does not.
// Several of each since v2026.12.11-2233: { emps: [names], custs: [ids] }. A job shows if one of
// the ticked customers is its customer AND (when employees are ticked) one of them is on it.
let calFilter = { emps: [], custs: [] };
try {
  const saved = JSON.parse(localStorage.getItem('na-cal-filter') || 'null');
  if (saved) calFilter = {
    emps: Array.isArray(saved.emps) ? saved.emps.map(String) : (saved.emp ? [String(saved.emp)] : []),
    custs: Array.isArray(saved.custs) ? saved.custs.map(String) : (saved.cust ? [String(saved.cust)] : []),
  };
} catch (e) {}
function calFilterOn() {
  // Admin and bookkeeper only — anyone else never sees the control, so a
  // filter saved under another role must not quietly hide their jobs.
  return (isAdminRole() || isBookkeeperRole()) && !!(calFilter.emps.length || calFilter.custs.length);
}
function calFilterMatch(j) {
  if (!calFilterOn()) return true;
  if (calFilter.emps.length && !crewNames(jobCrew(j)).some(n => calFilter.emps.includes(n))) return false;
  if (calFilter.custs.length && !calFilter.custs.includes(j.customerId)) return false;
  return true;
}
function calJobsByDate(d) { return Storage.listJobsByDate(d).filter(calFilterMatch); }
// BILLS ON THE CALENDAR (v2026.12.17-2120): admins and bookkeepers only (the server lets no one else read
// them), on their due date — red under Any time in the day view, a red line in the month. ⋯ ›
// Show bills turns them off and on (synced pref na-show-bills; on to start).
function canBills() { return isAdminRole() || isBookkeeperRole(); }
function showBillsOn() { try { return localStorage.getItem('na-show-bills') !== '0'; } catch (e) { return true; } }
// REPEATING BILLS (v2026.12.19-0922). bill.repeat = { every: 'none'|'week'|'2week'|'month'|'year', until,
// and for 'month': rule 'day'|'dayBefore'|'dayAfter'|'firstBiz'|'lastBiz'|'nth', day, nth (5 = last),
// weekday }. Each repeat has a SLOT key — the nominal date for weekly ones, 'YYYY-MM' monthly,
// 'YYYY' yearly, 'once' for a one-off — so a rule change doesn't lose which ones are paid.
// bill.paid[slot] = date marked paid; bill.over[slot] = this one's own supplier/amount/note/date
// ("Just this one"); bill.skip = slots deleted on their own.
var bcHolidayCache = {};
function bcHolidays(y) {   // BC bank holidays; one on a weekend is taken on the next free weekday
  if (bcHolidayCache[y]) return bcHolidayCache[y];
  const H = new Set();
  const nthMon = (m, n) => { const d = new Date(y, m, 1); while (d.getDay() !== 1) d.setDate(d.getDate() + 1); d.setDate(d.getDate() + 7 * (n - 1)); return d; };
  // Easter (anonymous Gregorian), for Good Friday
  const a1 = y % 19, b1 = Math.floor(y / 100), c1 = y % 100, d1 = Math.floor(b1 / 4), e1 = b1 % 4, f1 = Math.floor((b1 + 8) / 25),
    g1 = Math.floor((b1 - f1 + 1) / 3), h1 = (19 * a1 + b1 - d1 - g1 + 15) % 30, i1 = Math.floor(c1 / 4), k1 = c1 % 4,
    l1 = (32 + 2 * e1 + 2 * i1 - h1 - k1) % 7, m1 = Math.floor((a1 + 11 * h1 + 22 * l1) / 451),
    em = Math.floor((h1 + l1 - 7 * m1 + 114) / 31) - 1, ed = ((h1 + l1 - 7 * m1 + 114) % 31) + 1;
  const goodFri = new Date(y, em, ed - 2);
  const victoria = new Date(y, 4, 24); while (victoria.getDay() !== 1) victoria.setDate(victoria.getDate() - 1);
  [nthMon(1, 3), goodFri, victoria, nthMon(7, 1), nthMon(8, 1), nthMon(9, 2)].forEach(d => H.add(ymd(d)));
  [[0, 1], [6, 1], [8, 30], [10, 11], [11, 25], [11, 26]].forEach(([m, day]) => {
    const d = new Date(y, m, day);
    while (d.getDay() === 0 || d.getDay() === 6 || H.has(ymd(d))) d.setDate(d.getDate() + 1);
    H.add(ymd(d));
  });
  return (bcHolidayCache[y] = H);
}
function isBizDay(d) { const w = d.getDay(); return w !== 0 && w !== 6 && !bcHolidays(d.getFullYear()).has(ymd(d)); }
function billMonthDate(rp, y, m) {
  const dim = new Date(y, m + 1, 0).getDate();
  const N = Math.min(Math.max(1, Number(rp.day) || 1), dim);
  const step = (d, by) => { while (!isBizDay(d)) d.setDate(d.getDate() + by); return ymd(d); };
  switch (rp.rule) {
    case 'dayBefore': return step(new Date(y, m, N), -1);
    case 'dayAfter': return step(new Date(y, m, N), 1);
    case 'firstBiz': return step(new Date(y, m, 1), 1);
    case 'lastBiz': return step(new Date(y, m, dim), -1);
    case 'nth': {
      const wd = Number(rp.weekday) || 0, n = Number(rp.nth) || 1;
      const d = n >= 5 ? new Date(y, m, dim) : new Date(y, m, 1);
      while (d.getDay() !== wd) d.setDate(d.getDate() + (n >= 5 ? -1 : 1));
      if (n < 5) d.setDate(d.getDate() + 7 * (n - 1));
      return ymd(d);
    }
    default: return ymd(new Date(y, m, N));
  }
}
function billRepeating(b) { return !!(b && b.repeat && b.repeat.every && b.repeat.every !== 'none'); }
// The repeats of a bill that land between from and to (YYYY-MM-DD), → [{ key, date }].
function billOccs(b, from, to) {
  const out = [];
  const skip = new Set(b.skip || []), over = b.over || {};
  const add = (key, date) => {
    if (skip.has(key)) return;
    const d = (over[key] && over[key].date) || date;
    if (d >= from && d <= to) out.push({ key, date: d });
  };
  if (!b.date) return out;
  if (!billRepeating(b)) { add('once', b.date); return out; }
  const rp = b.repeat, until = rp.until || '';
  const lo = shiftYmd(from, -45), hi = shiftYmd(to, 45);   // moved ones and business-day shifts
  if (rp.every === 'week' || rp.every === '2week') {
    const stepDays = rp.every === 'week' ? 7 : 14;
    const gap = Math.round((parseYmd(lo) - parseYmd(b.date)) / 864e5);
    for (let k = Math.max(0, Math.floor(gap / stepDays)); k < 2000; k++) {
      const d = shiftYmd(b.date, k * stepDays);
      if (d > hi || (until && d > until)) break;
      add(d, d);
    }
  } else if (rp.every === 'month') {
    const s = parseYmd(b.date), l = parseYmd(lo);
    let y = Math.max(s.getFullYear() * 12 + s.getMonth(), l.getFullYear() * 12 + l.getMonth());
    for (let n = 0; n < 24; n++, y++) {
      const yy = Math.floor(y / 12), mm = y % 12;
      const d = billMonthDate(rp, yy, mm);
      if (d > hi || (until && d > until)) break;
      if (d < b.date) continue;
      add(`${yy}-${String(mm + 1).padStart(2, '0')}`, d);
    }
  } else if (rp.every === 'year') {
    const s = parseYmd(b.date);
    for (let yy = Math.max(s.getFullYear(), parseYmd(lo).getFullYear()); yy <= parseYmd(hi).getFullYear(); yy++) {
      const dim = new Date(yy, s.getMonth() + 1, 0).getDate();
      const d = ymd(new Date(yy, s.getMonth(), Math.min(s.getDate(), dim)));
      if (until && d > until) break;
      if (d < b.date) continue;
      add(String(yy), d);
    }
  }
  return out;
}
// What a date shows: one entry per bill repeat on it, with this one's own changes applied.
function calBillsFor(d) {
  if (!canBills() || !showBillsOn()) return [];
  const out = [];
  Storage.listBills().forEach(b => billOccs(b, d, d).forEach(o => {
    const v = { ...b, ...((b.over || {})[o.key] || {}), date: o.date };
    out.push({ ...v, id: b.id, key: o.key, paid: !!(b.paid || {})[o.key] });
  }));
  return out.sort((x, y) => String(x.supplier || '').localeCompare(String(y.supplier || '')));
}
function billLabel(b, short) {
  const amt = Number(b.amount);
  const money = Number.isFinite(amt) && amt ? (short ? '$' + Math.round(amt).toLocaleString('en-CA') : invMoney(amt)) : '$';
  return short ? money : `${money}${b.supplier ? ' · ' + b.supplier : ''}`;
}
// BOOKED (v2026.12.13-2304): for a customer, the times on a date taken by other work, overlapping and
// back-to-back jobs merged so it shows WHEN, not how many jobs or crews. A No work day, or a job
// with no time, books the whole day. → { allDay, ranges: [[startMin, endMin], …] } or null.
function calBusyFor(dateStr) {
  if (!isCustomerRole()) return null;
  if (busyHiddenDays().includes(parseYmd(dateStr).getDay())) return null;   // v2026.12.16-0304
  const slots = Storage.listBusyByDate(dateStr);
  if (!slots.length) return null;
  let allDay = false;
  const r = [];
  slots.forEach(b => {
    const sp = b.noWork ? null : jobSpan(b);
    if (!sp) { allDay = true; return; }
    r.push([sp.start, sp.end]);
  });
  r.sort((x, y) => x[0] - y[0]);
  const ranges = [];
  r.forEach(([s0, e0]) => {
    const last = ranges[ranges.length - 1];
    if (last && s0 <= last[1]) last[1] = Math.max(last[1], e0);
    else ranges.push([s0, e0]);
  });
  return { allDay, ranges };
}
function saveCalFilter() {
  try {
    if (calFilter.emps.length || calFilter.custs.length) localStorage.setItem('na-cal-filter', JSON.stringify(calFilter));
    else localStorage.removeItem('na-cal-filter');
  } catch (e) {}
}
// No bar since v2026.12.11-2253: the Filter button says how many are ticked (names on hover), and
// Turn filter off sits beside it while a filter is on — same as the price table.
function renderCalFilterBars() {
  const on = calFilterOn();
  const n = on ? calFilter.emps.length + calFilter.custs.length : 0;
  const names = on ? [...calFilter.custs.map(id => customerCrumbLabel(id) || 'Customer'), ...calFilter.emps] : [];
  ['cal-filter-btn', 'calday-filter-btn'].forEach(id => {
    const b = document.getElementById(id);
    if (!b) return;
    b.textContent = n ? `Filter (${n})` : 'Filter';
    b.title = names.length ? 'Showing: ' + names.join(', ') : '';
    b.classList.toggle('active', !!n);
  });
  document.querySelectorAll('.cal-filter-off').forEach(b => { b.hidden = !on; });
}
function rerenderCalendarScreens() {
  renderCalFilterBars();
  if (calSearchTerm.trim()) renderCalSearchResults();
  if (calendarView && calendarView.classList.contains('active')) renderCalendar();
  const dayView = document.getElementById('calendar-day-view');
  if (dayView && dayView.classList.contains('active')) renderCalendarDay();
}
// The filter sheet (v2026.12.11-2233): a search box over a tick list for each of customers and
// employees. Ticked names stay listed at the top; typing lists matches below them.
var calFilterDraft = null;
function openCalFilter() {
  const modal = document.getElementById('cal-filter-modal');
  if (!modal) return;
  calFilterDraft = { emps: new Set(calFilter.emps), custs: new Set(calFilter.custs) };
  ['cal-filter-cust-q', 'cal-filter-emp-q'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
  drawCalFilterLists();
  modal.hidden = false;
}
function drawCalFilterLists() {
  if (!calFilterDraft) return;
  const row = (kind, val, label, on) => `<label class="cal-filter-row"><input type="checkbox" data-kind="${kind}" value="${escapeHtml(val)}"${on ? ' checked' : ''} /><span>${escapeHtml(label)}</span></label>`;
  const words = (id) => String((document.getElementById(id) || {}).value || '').toLowerCase().split(/\s+/).filter(Boolean);
  // Customers: the ticked ones, then up to 30 matches for what's typed.
  const cq = words('cal-filter-cust-q');
  const label = (id) => customerCrumbLabel(id) || 'Customer';
  const custs = Storage.liveCustomers().map(c => ({ id: c.id, label: label(c.id) })).sort((a, b) => a.label.localeCompare(b.label));
  const ticked = custs.filter(c => calFilterDraft.custs.has(c.id));
  [...calFilterDraft.custs].filter(id => !custs.some(c => c.id === id)).forEach(id => ticked.push({ id, label: label(id) }));
  const found = cq.length ? custs.filter(c => !calFilterDraft.custs.has(c.id) && cq.every(w => c.label.toLowerCase().includes(w))).slice(0, 30) : [];
  const cl = document.getElementById('cal-filter-cust-list');
  if (cl) cl.innerHTML = ticked.map(c => row('cust', c.id, c.label, true)).join('') + found.map(c => row('cust', c.id, c.label, false)).join('')
    + (!ticked.length && !found.length ? `<p class="muted setting-hint">${cq.length ? 'No customers match.' : 'All customers. Type a name to pick some.'}</p>` : '');
  // Employees: few enough to list them all; typing narrows the unticked ones.
  const eq = words('cal-filter-emp-q');
  const emps = getEmployeeNames().slice().sort((a, b) => a.localeCompare(b));
  [...calFilterDraft.emps].forEach(n => { if (!emps.includes(n)) emps.unshift(n); });
  const eTicked = emps.filter(n => calFilterDraft.emps.has(n));
  const eRest = emps.filter(n => !calFilterDraft.emps.has(n) && (!eq.length || eq.every(w => n.toLowerCase().includes(w))));
  const el = document.getElementById('cal-filter-emp-list');
  if (el) el.innerHTML = eTicked.map(n => row('emp', n, n, true)).join('') + eRest.map(n => row('emp', n, n, false)).join('')
    + (!eTicked.length && !eRest.length ? '<p class="muted setting-hint">No one matches.</p>' : '');
}
(() => {
  const btn = document.getElementById('cal-filter-btn');
  const modal = document.getElementById('cal-filter-modal');
  if (btn) btn.addEventListener('click', openCalFilter);
  const dayBtn = document.getElementById('calday-filter-btn');   // day view's ⋯
  if (dayBtn) dayBtn.addEventListener('click', openCalFilter);
  const close = () => { if (modal) modal.hidden = true; calFilterDraft = null; };
  const closeBtn = document.getElementById('cal-filter-close');
  if (closeBtn) closeBtn.addEventListener('click', close);
  if (modal) modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  ['cal-filter-cust-q', 'cal-filter-emp-q'].forEach(id => {
    const q = document.getElementById(id);
    if (q) q.addEventListener('input', drawCalFilterLists);
  });
  if (modal) modal.addEventListener('change', (e) => {
    const cb = e.target.closest('input[type="checkbox"][data-kind]');
    if (!cb || !calFilterDraft) return;
    const set = cb.dataset.kind === 'emp' ? calFilterDraft.emps : calFilterDraft.custs;
    if (cb.checked) set.add(cb.value); else set.delete(cb.value);
  });
  const apply = document.getElementById('cal-filter-apply');
  if (apply) apply.addEventListener('click', () => {
    if (calFilterDraft) calFilter = { emps: [...calFilterDraft.emps], custs: [...calFilterDraft.custs] };
    saveCalFilter();
    close();
    rerenderCalendarScreens();
  });
  const reset = document.getElementById('cal-filter-reset');   // v2026.09.30-2250
  if (reset) reset.addEventListener('click', () => {
    calFilter = { emps: [], custs: [] };
    saveCalFilter();
    close();
    rerenderCalendarScreens();
  });
  document.querySelectorAll('.cal-filter-off').forEach(b => b.addEventListener('click', () => {
    calFilter = { emps: [], custs: [] };
    saveCalFilter();
    rerenderCalendarScreens();
  }));
})();

// One month-grid cell. Pulled out of renderCalendar (v2026.10.28-2305) so the
// continuous-scroll view draws its months with exactly the same cells.
function calCellHtml(d, refMonth, shortPills, todayStr, noCap) {
  // noCap (v2026.10.28-2322): Scroll view lists every job — its rows grow to fit instead.
  // Phone month: up to 8 jobs; the week row grows to fit (v2026.11.09-1718).
  const phoneCap = noCap ? Infinity : 8;
    const s = ymd(d);
    const jobs = calJobsByDate(s);
    const busy = calBusyFor(s);   // a customer's view of other work (v2026.12.13-2304)
    const bills = calBillsFor(s);   // v2026.12.17-2120
    const otherMonth = d.getMonth() !== refMonth.getMonth();
    const classes = ['cal-cell'];
    if (otherMonth) classes.push('cal-other');
    if (!jobs.length && !busy && !bills.length) classes.push('cal-empty');   // greyed when nobody is on
    if (s === todayStr) classes.push('cal-today');
    // DESKTOP: one job per entry, two lines — customer on top, the crew
    // underneath. There is room for it, and grouping by crew meant a cell read
    // as a list of names with the customers bolted on the end. The phone keeps
    // the grouped layout below: a thumbnail-sized cell cannot carry two lines
    // per job, and there the colour is what you read a week by anyway.
    // The desktop month grid grows its rows to fit, so there is nothing to
    // hide behind a +N — it lists every job.
    let shown = 0;
    const lines = shortPills ? '' : jobs.map(j => {
      shown++;
      const who = calHeadLabel(j) || '—';
      const jcrew = jobCrew(j);
      const jnames = crewNames(jcrew);
      const chips = jnames.length
        ? jnames.map(n =>
            `<span class="cal-chip" style="${chipStyle(n)}" title="${escapeHtml(n)}">${escapeHtml(crewChipLabel(jcrew, n, true))}</span>`
          ).join('')
        : '<span class="cal-chip cal-chip-none">—</span>';
      // The note is the third line. Customers don't get it, same rule as the
      // day view — it often carries internal remarks.
      const jnote = isCustomerRole() ? '' : (j.description || '').trim();
      const noteLine = jnote ? `<span class="cal-job-note">${escapeHtml(jnote)}</span>` : '';
      return `<div class="cal-job cal-job-stacked${j.noWork ? ' cal-nowork' : ' cal-working'}">
        <span class="cal-job-who">${escapeHtml(who)}${jobNeedsHours(j) ? '<span class="hrs-due" title="Hours needed"></span>' : ''}</span>
        <span class="cal-job-crew">${chips}</span>
        ${noteLine}
      </div>`;
    }).join('');

    // PHONE (v2026.11.09-1718): one line per job, in start-time order.
    // Crew (v2026.11.27-0229): shown ONCE per day, beside the date — everyone on any of the
    // day's jobs, each person once, in the order they first appear. The job lines
    // no longer carry dots. One letter per person.
    let headDots = '';
    if (shortPills && jobs.length) {
      const dayNames = [];
      jobs.forEach(j => crewNames(jobCrew(j)).forEach(n => { if (!dayNames.includes(n)) dayNames.push(n); }));
      headDots = dayNames.length
        ? dayNames.map(n => {
            const first = n.split(/[\s(]+/)[0];
            return `<span class="cal-chip cal-chip-initial" style="${chipStyle(n)}" title="${escapeHtml(n)}">${escapeHtml(first.slice(0, 1).toUpperCase())}</span>`;
          }).join('')
        : '<span class="cal-chip cal-chip-none">—</span>';
    }
    const groupedLines = !shortPills ? '' : jobs.slice(0, phoneCap).map(j => {
      shown++;
      return `<div class="cal-job cal-job-line${j.noWork ? ' cal-nowork-text' : ''}"><span class="cal-job-who">${escapeHtml(calHeadLabel(j) || '—')}</span></div>`;
    }).join('');

    const more = jobs.length > shown ? `<div class="cal-more">+${jobs.length - shown}</div>` : '';
    const bookedLine = busy ? `<div class="cal-job ${shortPills ? 'cal-job-line' : 'cal-job-stacked'} cal-booked"><span class="cal-job-who">Booked${!shortPills && !busy.allDay
      ? ' ' + busy.ranges.map(([x, y]) => `${fmtClock(x)}–${fmtClock(y % 1440)}`).join(', ') : ''}</span></div>` : '';
    return `<div class="${classes.join(' ')}" data-date="${s}">
      <div class="cal-daynum">${d.getDate()}${headDots ? `<span class="cal-day-dots">${headDots}</span>` : ''}</div>${lines}${groupedLines}${bookedLine}${more}${bills.map(b =>
        `<div class="cal-job ${shortPills ? 'cal-job-line' : 'cal-job-stacked'} cal-bill${b.paid ? ' cal-bill-paid' : ''}"><span class="cal-job-who">${escapeHtml(billLabel(b, shortPills))}</span></div>`).join('')}
    </div>`;
}

// CONTINUOUS SCROLL (v2026.10.28-2305). Settings › Calendar swipe › Scroll: the month
// view is months stacked one under another in their own scroller. The month at
// the top of the screen names the breadcrumb and is the calCursor (so + and
// Jump to today start from it). This month (today's) gets a blue outline. More months
// are added when you get near either end; each month's jobs load as it is drawn.
let calScrollStart = null;     // 1st of the first month drawn
let calScrollCount = 0;        // how many months are drawn
let calScrollAnchor = null;    // { ym: 'YYYY-MM', offset } — what stays put across a redraw
const CAL_SCROLL_ADD = 6;
function calYm(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
function calScrollCrumbs() {
  const calYear = calCursor.getFullYear();
  renderCrumbs('crumbs-calendar', [
    { label: 'Home', go: 'home' },
    { label: MONTH_NAMES[calCursor.getMonth()] + (calYear === new Date().getFullYear() ? '' : ` ${calYear}`) },
  ]);
}
function calScrollJumpTo(d) {
  calCursor = new Date(d.getFullYear(), d.getMonth(), 1);
  calScrollAnchor = { ym: calYm(calCursor), offset: 0 };
  calScrollStart = null;       // rebuild the range around it
  renderCalendar();
}
function renderCalendarScroll() {
  const cur = new Date(calCursor.getFullYear(), calCursor.getMonth(), 1);
  if (!calScrollAnchor) calScrollAnchor = { ym: calYm(cur), offset: 0 };
  if (!calScrollStart) {
    calScrollStart = new Date(cur.getFullYear(), cur.getMonth() - 3, 1);
    calScrollCount = 10;
  }
  const months = [];
  for (let i = 0; i < calScrollCount; i++) months.push(new Date(calScrollStart.getFullYear(), calScrollStart.getMonth() + i, 1));
  // One either side too, for the jobs of the spill days.
  for (let i = -1; i <= calScrollCount; i++) {
    Storage.ensureJobMonth(ymd(new Date(calScrollStart.getFullYear(), calScrollStart.getMonth() + i, 1)));
  }
  calScrollCrumbs();
  const canEdit = isAdminRole();
  const calFab = document.getElementById('cal-fab');
  if (calFab) calFab.style.display = canEdit || isBookkeeperRole() ? '' : 'none';   // bookkeepers add bills (v2026.12.17-2120)
  const shortPills = isPhoneWidth();
  const todayStr = ymd(new Date());
  const head = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d => `<div class="cal-head">${d}</div>`).join('');
  const blocks = months.map(m => {
    const cells = monthGridDays(m).map(d => d.getMonth() !== m.getMonth()
      ? '<div class="cal-cell cal-blank" aria-hidden="true"></div>'   // other month: it has its own block
      : calCellHtml(d, m, shortPills, todayStr, true)).join('');
    const ym = calYm(m);
    const title = MONTH_NAMES[m.getMonth()] + ' ' + m.getFullYear();
    // The outline marks THIS month (today's) and stays put as you scroll (v2026.11.03-1620).
    return `<section class="cal-mblock${ym === calYm(new Date()) ? ' cal-mblock-active' : ''}" data-ym="${ym}">`
      + `<div class="cal-mtitle">${escapeHtml(title)}</div><div class="cal-cells">${cells}</div></section>`;
  }).join('');
  calGrid.classList.toggle('cal-grid-tall', !shortPills);
  calGrid.classList.add('cal-grid-scroll');
  calGrid.innerHTML = `<div class="cal-headrow">${head}</div><div class="cal-scroll">${blocks}</div>`;
  renderCalSearchResults();
  wireCalCells(calGrid);
  const sc = calGrid.querySelector('.cal-scroll');
  // Put the anchor month back exactly where it was (or at the top on a jump).
  const place = () => {
    const a = sc.querySelector(`.cal-mblock[data-ym="${calScrollAnchor.ym}"]`);
    if (a) sc.scrollTop = a.offsetTop - calScrollAnchor.offset;
  };
  place();
  requestAnimationFrame(place);   // again once fonts/layout settle
  let busy = false;
  sc.addEventListener('scroll', () => {
    if (busy) return;
    busy = true;
    requestAnimationFrame(() => { busy = false; calScrollTick(sc); });
  }, { passive: true });
}
function calScrollTick(sc) {
  if (!sc.isConnected) return;
  const blocks = [...sc.querySelectorAll('.cal-mblock')];
  if (!blocks.length) return;
  // The month at the top: the last one whose top is at or above the top edge
  // (plus a little, so a month barely peeking in doesn't take over).
  const line = sc.scrollTop + 40;
  let top = blocks[0];
  for (const b of blocks) { if (b.offsetTop <= line) top = b; else break; }
  calScrollAnchor = { ym: top.dataset.ym, offset: top.offsetTop - sc.scrollTop };
  if (top.dataset.ym !== calYm(calCursor)) {
    const [y, m] = top.dataset.ym.split('-').map(Number);
    calCursor = new Date(y, m - 1, 1);
    calScrollCrumbs();
  }
  // Near an end: add more months and redraw (the anchor keeps the view still).
  const nearTop = sc.scrollTop < sc.clientHeight;
  const nearBottom = sc.scrollTop + sc.clientHeight > sc.scrollHeight - sc.clientHeight;
  if (nearTop) {
    calScrollStart = new Date(calScrollStart.getFullYear(), calScrollStart.getMonth() - CAL_SCROLL_ADD, 1);
    calScrollCount += CAL_SCROLL_ADD;
    renderCalendar();
  } else if (nearBottom) {
    calScrollCount += CAL_SCROLL_ADD;
    renderCalendar();
  }
}
function wireCalCells(root) {
  root.querySelectorAll('.cal-cell[data-date]').forEach(cell => {
    cell.addEventListener('click', () => {
      const date = cell.dataset.date;
      const jobs = Storage.listJobsByDate(date);
      // Spec: tapping an EMPTY day goes straight to the new-job screen
      if (!jobs.length && isAdminRole()) openJobModal(null, date);
      else showCalendarDay(date);
    });
  });
}

function renderCalendar() {
  if (calGrid && calScrollOn()) { renderCalFilterBars(); renderCalendarScroll(); return; }
  if (calGrid) calGrid.classList.remove('cal-grid-scroll');
  renderCalFilterBars();
  // Older months aren't in the live window — pull them once, on demand. The
  // grid draws trailing days of both neighbours, so cover those too.
  for (const off of [-1, 0, 1]) {
    Storage.ensureJobMonth(ymd(new Date(calCursor.getFullYear(), calCursor.getMonth() + off, 1)));
  }
  if (!calGrid) return;
  // Home › August. The year is dropped: you can see which month you're in from
  // the grid, and the crumb is a place, not a date stamp. It comes back only
  // when you've wandered out of the current year, where it is the one thing you
  // actually need to know.
  const calYear = calCursor.getFullYear();
  const thisYear = new Date().getFullYear();
  renderCrumbs('crumbs-calendar', [
    { label: 'Home', go: 'home' },
    { label: MONTH_NAMES[calCursor.getMonth()] + (calYear === thisYear ? '' : ` ${calYear}`) },
  ]);
  const canEdit = isAdminRole();
  const calFab = document.getElementById('cal-fab');
  if (calFab) calFab.style.display = canEdit || isBookkeeperRole() ? '' : 'none';   // bookkeepers add bills (v2026.12.17-2120)

  const days = monthGridDays(calCursor);
  const todayStr = ymd(new Date());
  // On a phone a pill shows the INITIAL only —
  // the colour is what you actually read a week by, and the names ate the room
  // the customer needed. Full name stays in the title attribute and the day view.
  const shortPills = isPhoneWidth();
  const head = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']
    .map(d => `<div class="cal-head">${d}</div>`).join('');
  const cells = days.map(d => calCellHtml(d, calCursor, shortPills, todayStr)).join('');
  // Cues so it's obvious there's more either side — naming the month beats
  // a bare arrow, and both are tappable for people who'd rather not swipe.
  const cueLabel = (delta) => {
    return MONTH_NAMES[new Date(calCursor.getFullYear(), calCursor.getMonth() + delta, 1).getMonth()];
  };
  // One row, prev on the left and next on the right — the same shape the day
  // view uses, now that both change with a left/right swipe.
  // Arrows follow Settings › Calendar swipe (v2026.09.30-2127).
  const cueBack = calSwipeVertical() ? '∧' : '‹';
  const cueFwd = calSwipeVertical() ? '∨' : '›';
  const cues = `<div class="cal-cues">`
    + `<button type="button" class="cal-cue cal-cue-side" data-shift="-1">${cueBack} ${escapeHtml(cueLabel(-1))}</button>`
    + `<span class="cal-cue-current">${escapeHtml(cueLabel(0))}</span>`
    + `<button type="button" class="cal-cue cal-cue-side" data-shift="1">${escapeHtml(cueLabel(1))} ${cueFwd}</button>`
    + `</div>`;
  // Desktop: week rows size to their content, so a busy week is taller than a
  // quiet one.
  calGrid.classList.toggle('cal-grid-tall', !shortPills);
  // Phone: each week as tall as its busiest day, still filling the screen (v2026.11.09-1718).
  calGrid.classList.toggle('cal-grid-fit', shortPills);
  calGrid.innerHTML = cues + `<div class="cal-headrow">${head}</div><div class="cal-cells">${cells}</div>`;
  // A redraw while a search is open must not put the grid back on screen.
  renderCalSearchResults();
  calGrid.querySelectorAll('.cal-cue').forEach(btn => {
    btn.addEventListener('click', () => calShiftMonth(parseInt(btn.dataset.shift, 10)));
  });
  wireCalCells(calGrid);
}

// FIT TEXT (v2026.11.27-0429): every job shows ALL of its text. When it doesn't fit its box,
// that box's text is shrunk (--fit, multiplied into the day zoom's text size)
// until it does — a box can't grow, or it would show the wrong length.
// Each box on its own, so a long job keeps full-size text.
// v2026.12.14-1930: the notes shrink FIRST (--fit-note), so the name, time and address keep their size;
// then everything, but never below 70% — it used to go to a fifth, unreadable. What still
// doesn't fit is cut off with a "…" (.cal-block-cut), and hovering shows all of it.
var DAY_FIT_MIN = 0.7;
function fitDayBlock(b) {
  if (!b || !b.clientHeight) return;
  b.classList.remove('cal-block-cut');
  b.removeAttribute('title');
  b.style.setProperty('--fit', '1');
  b.style.setProperty('--fit-note', '1');
  const fits = () => b.scrollHeight <= b.clientHeight + 1;
  if (fits()) return;
  const search = (set) => {
    let lo = DAY_FIT_MIN, hi = 1;
    set(lo);
    if (!fits()) return false;
    for (let i = 0; i < 6; i++) {
      const mid = (lo + hi) / 2;
      set(mid);
      if (fits()) lo = mid; else hi = mid;
    }
    set(Math.round(lo * 1000) / 1000);
    return true;
  };
  const hasNote = !!b.querySelector(':scope > .cal-block-note');
  if (hasNote && search(v => b.style.setProperty('--fit-note', String(v)))) return;
  // The notes stay at 70% of normal while the rest comes down to meet them.
  const setAll = (v) => { b.style.setProperty('--fit', String(v)); b.style.setProperty('--fit-note', String(Math.min(1, DAY_FIT_MIN / v))); };
  if (search(setAll)) return;
  setAll(DAY_FIT_MIN);
  b.classList.add('cal-block-cut');
  b.title = [...b.querySelectorAll(':scope > :not(.cal-resize)')].map(e => e.innerText.trim()).filter(Boolean).join('\n');
}
function fitDayBlocks() {
  document.querySelectorAll('#cal-day-timeline .cal-block').forEach(fitDayBlock);
}
window.addEventListener('resize', () => {
  if (calendarDayView && calendarDayView.classList.contains('active')) fitDayBlocks();
});
let calDayScrolledFor = null;   // the day the day view's opening scroll was done for (v2026.11.25-2104)
function showCalendarDay(dateStr) {
  if (!isFeatureOn('calendar')) { goHome(); return; }   // switched off in Features (v2026.10.02-1840)
  Storage.ensureJobMonth(dateStr);
  calSelectedDate = dateStr;
  hideAllScreens();
  calendarDayView.classList.add('active');
  calDaySelectedId = null;
  calDayScrolledFor = null;      // opening a day: do the opening scroll (v2026.11.25-2104)
  renderCalendarDay();
  updateDayZoomButtons();
  if (!handlingPopstate) history.pushState({ screen: 'calendar-day', date: dateStr }, '');
}

// DAY HOURS (v2026.12.04-2336): under the day, one line per person with hours on the day's
// jobs — their pill, the total, then (billable / not billable). Follows the filter,
// like the jobs above it. The same hours are already on the job pills for anyone who
// can see the job; customers don't get it.
// DAILY HOUR TOTALS can be switched off in the day view's ⋯ menu; remembered on this
// device (v2026.12.09-1607).
function dayTotalsOn() { try { return localStorage.getItem('na-day-totals') !== 'off'; } catch (e) { return true; } }
var lastDayHoursJobs = [];
function renderDayHours(jobs) {
  const box = document.getElementById('cal-day-hours');
  if (!box) return;
  lastDayHoursJobs = jobs || [];
  if (!dayTotalsOn()) { box.hidden = true; box.innerHTML = ''; return; }
  const tot = new Map();
  if (!isCustomerRole()) {
    jobs.filter(j => !j.noWork)
      .sort((a, b) => (minutesFromHHMM(a.start) ?? 1e9) - (minutesFromHHMM(b.start) ?? 1e9))
      .forEach(j => jobCrew(j).forEach(c => {
        if (!c.hours) return;
        const t = tot.get(c.name) || { bill: 0, nb: 0 };
        if (c.billable) t.bill += c.hours; else t.nb += c.hours;
        tot.set(c.name, t);
      }));
  }
  if (!tot.size) { box.hidden = true; box.innerHTML = ''; return; }
  const f = (n) => String(Math.round(n * 100) / 100);
  box.innerHTML = [...tot].map(([name, t]) =>   // no heading (v2026.12.07-0808)
    `<div class="cal-day-hours-row"><span class="cal-chip" style="${chipStyle(name)}">${escapeHtml(name)}</span>`
    + `<span class="cal-day-hours-num">${f(t.bill + t.nb)} h <span class="cal-day-hours-split">(${f(t.bill)} / ${f(t.nb)})</span></span></div>`
  ).join('');
  box.hidden = false;
}

// ---------- day timeline ----------
// A Google-style day view: hour rail on the left, jobs drawn as blocks
// positioned by start time and sized by duration. Long-press a block to drag
// it to a new time; drag the corner handle to change its length. Jobs with no
// times can't be placed on a timeline, so they sit in a strip above it.
// While a block is being dragged or resized, swallow the scroll the browser
// would otherwise do. Only effective because a long-press involves no movement
// — once a scroll is under way, touchmove stops being cancelable.
let calTouchOwned = false;
// Set when a long-press drag or a resize actually claims the gesture, and
// cleared at the start of the NEXT touch — not on release. The day-swipe
// handler reads it at touchend, and calTouchOwned is already false by then
// (it's cleared on pointerup, and pointer/touch ordering isn't guaranteed).
let calDragClaimed = false;
function blockCalDragScroll(e) {
  if (calTouchOwned && e.cancelable) e.preventDefault();
}

// DAY ZOOM (v2026.11.25-2104): one hour of timeline in px. Was a fixed 56. Pinch, the − / +
// buttons or Ctrl + wheel change it, from "the whole day fits" up to DAY_ZOOM_MAX.
// Remembered per device. Everything that positions or snaps reads it live.
const DAY_ZOOM_DEFAULT = 56;
const DAY_ZOOM_MAX = 160;
let HOUR_PX = (() => {
  const v = Number(localStorage.getItem('na-day-zoom'));
  return Number.isFinite(v) && v >= 8 && v <= DAY_ZOOM_MAX ? v : DAY_ZOOM_DEFAULT;
})();
const SNAP_MIN = 15;         // dragging snaps to quarter hours
// Default job length (v2026.12.03-2212): Settings → Jobs, company-wide, in minutes. A new job starts
// this long, and a job with a start but no end draws this long. Was a fixed hour.
function defaultJobMinutes() {
  const v = Number(Storage.getSettings().defaultJobMinutes);
  return Number.isFinite(v) && v >= 15 && v <= 12 * 60 ? v : 60;
}

// ---------- clock format ----------
// Display only. Times are ALWAYS stored as 24h "HH:MM" (see hhmmFromMinutes) —
// this just controls how they're drawn, so switching the setting can never
// change or corrupt saved jobs. Unset follows whatever the device's locale
// does, which is right for most people without them touching anything.
function getClockPref() {
  const v = localStorage.getItem('na-clock-24');
  if (v === '1') return '24';
  if (v === '0') return '12';
  return 'auto';                 // absence of the key IS the auto state
}
function getClock24() {
  const p = getClockPref();
  if (p !== 'auto') return p === '24';
  try { return Intl.DateTimeFormat().resolvedOptions().hour12 === false; }
  catch { return false; }
}
function fmtClock(min) {
  const clamped = Math.max(0, Math.min(24 * 60 - 1, Math.round(min)));
  const h = Math.floor(clamped / 60), mi = clamped % 60;
  if (getClock24()) return `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
  // 0 is 12 AM and 12 is 12 PM — the modulo alone gets both wrong.
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(mi).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
// The hour rail is narrow, so drop the ":00" in 12h mode — "8 AM" is what a
// paper day-planner prints.
function fmtHourLabel(h) {
  if (getClock24()) return `${String(h).padStart(2, '0')}:00`;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12} ${h < 12 ? 'AM' : 'PM'}`;
}

function minutesFromHHMM(t) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || ''));
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return h * 60 + mi;
}
// WRAPS rather than clamps (v2026.09.21-2226). Clamping to 23:59 is what made
// a night shift impossible: "8:04 PM plus 8 hours" landed on 11:59 PM, and
// reopening the job then recounted the hours from that wrong end. A time past
// midnight belongs to the next day, which jobSpan now understands.
function hhmmFromMinutes(min) {
  const DAY = 24 * 60;
  const wrapped = ((Math.round(min) % DAY) + DAY) % DAY;
  return `${String(Math.floor(wrapped / 60)).padStart(2, '0')}:${String(wrapped % 60).padStart(2, '0')}`;
}
function snapMinutes(min) { return Math.round(min / SNAP_MIN) * SNAP_MIN; }
// The same snap in PIXELS, for the live drag preview. Both ends already snapped
// on DROP, but the block followed the finger smoothly and then jumped, which
// reads as "it doesn't snap". (v2026.09.24-2001)
let SNAP_PX = HOUR_PX * SNAP_MIN / 60;          // 14px at 56px/hour
function setHourPx(px) {
  HOUR_PX = px;
  SNAP_PX = HOUR_PX * SNAP_MIN / 60;
  try { localStorage.setItem('na-day-zoom', String(Math.round(px * 100) / 100)); } catch (e) {}
}
// The smallest zoom: all 24 hours in the visible part of the scroller.
function dayFitPx() {
  const sc = document.getElementById('cal-day-scroll');
  const h = sc ? sc.clientHeight : 0;
  return h > 0 ? Math.max(8, Math.floor((h - 8) / 24 * 100) / 100) : 8;
}
function snapPx(px) { return Math.round(px / SNAP_PX) * SNAP_PX; }
// An end EARLIER than the start means the job runs past midnight — a night
// shift, not a mistake (v2026.09.21-2226). `end` is what the day timeline
// draws, so it stops at midnight; `trueEnd` is the real finish and is what
// durations are measured against. An end EQUAL to the start is still a job
// with no length, and gets the default.
function jobSpan(job) {
  const DAY = 24 * 60;
  const start = minutesFromHHMM(job.start);
  if (start == null) return null;                       // untimed
  let end = minutesFromHHMM(job.end);
  let overnight = false;
  if (end == null || end === start) end = start + defaultJobMinutes();
  else if (end < start) { end += DAY; overnight = true; }
  return { start, end: Math.min(end, DAY), trueEnd: end, overnight };
}
// DAY LAYOUT (v2026.12.03-2212). Jobs are placed in start order, each in the first of:
//   1. a column that is free for the job's whole time;
//   2. a column where it only covers the BLANK lower part of the boxes there —
//      their text ends above where this job starts (textPx, measured after a draw);
//   3. a new column, while columns stay at least ~110px wide (maxCols);
//   4. no other choice: over the column where it hides the least text, as long as
//      the box underneath keeps its first line — otherwise a narrow extra column.
// Then each box stretches right across columns that are empty for its whole time.
// The column count is per overlap cluster, so one busy morning doesn't squeeze
// the afternoon. A box drawn over another is indented, so the one underneath
// still shows down its left side.
const CASCADE_INDENT = 14;   // px a box drawn over another is pushed in by
const CASCADE_CLEAR  = 28;   // px of a box that must stay above one drawn over it

function layoutLanes(spans, textPx, maxCols = 3) {
  const placed = spans.map(() => ({ lane: 0, lanes: 1, span: 1, depth: 0, visible: Infinity }));
  // Where each box's text ends, in minutes. Not measured yet = the whole box is text.
  const textEnd = spans.map((s, i) => {
    const px = textPx && textPx[i];
    return Number.isFinite(px) ? Math.min(s.end, s.start + (px / HOUR_PX) * 60) : s.end;
  });
  // Same start: the longer job first, so it gets the column further left.
  const order = spans.map((s, i) => ({ s, i })).sort((a, b) =>
    a.s.start - b.s.start || b.s.end - a.s.end);

  // Cluster: a run of jobs joined by time overlap.
  let cluster = [], clusterEnd = -Infinity;
  const clusters = [];
  order.forEach(o => {
    if (cluster.length && o.s.start >= clusterEnd) { clusters.push(cluster); cluster = []; }
    cluster.push(o);
    clusterEnd = Math.max(clusterEnd, o.s.end);
  });
  if (cluster.length) clusters.push(cluster);

  const overlaps = (k, s) => spans[k].start < s.end && spans[k].end > s.start;
  clusters.forEach(items => {
    const cols = [];   // the job indexes placed in each column
    items.forEach(({ s, i }) => {
      let col = -1, depth = 0;
      const under = (c) => cols[c].filter(k => overlaps(k, s));
      const above = (ks) => 1 + Math.max(...ks.map(k => placed[k].depth));
      for (let c = 0; c < cols.length && col < 0; c++) if (!under(c).length) col = c;           // 1
      for (let c = 0; c < cols.length && col < 0; c++) {                                         // 2
        const u = under(c);
        if (u.every(k => textEnd[k] <= s.start + 0.5)) { col = c; depth = above(u); }
      }
      if (col < 0 && cols.length < maxCols) col = cols.length;                                 // 3
      let lastResort = false;
      if (col < 0) {                                                                            // 4
        // Only over boxes that keep at least their first line showing above it.
        // If none would, a narrow extra column beats a box you can't read at all.
        let best = Infinity;
        cols.forEach((_, c) => {
          const u = under(c);
          if (u.some(k => ((s.start - spans[k].start) / 60) * HOUR_PX < CASCADE_CLEAR)) return;
          const hidden = u.reduce((t, k) =>
            t + Math.max(0, Math.min(textEnd[k], s.end) - Math.max(spans[k].start, s.start)), 0);
          if (hidden < best) { best = hidden; col = c; lastResort = true; }
        });
      }
      if (col < 0) col = cols.length;
      if (lastResort) {
        const u = under(col);
        depth = above(u);
        // Those boxes now only show down to this one's top: size their text for that strip.
        u.forEach(k => {
          placed[k].visible = Math.min(placed[k].visible, Math.max(0, ((s.start - spans[k].start) / 60) * HOUR_PX));
        });
      }
      if (col === cols.length) cols.push([]);
      cols[col].push(i);
      placed[i].lane = col;
      placed[i].depth = depth;
    });
    const total = Math.max(1, cols.length);
    items.forEach(({ s, i }) => {
      placed[i].lanes = total;
      let span = 1;
      for (let c = placed[i].lane + 1; c < total && !cols[c].some(k => overlaps(k, s)); c++) span++;
      placed[i].span = span;
    });
  });
  return placed;
}
// Where each drawn box's text ends, in px from its top (Infinity if it isn't on screen to measure).
function measureDayText(timeline) {
  return [...timeline.querySelectorAll('.cal-block')].map(b => {
    const r = b.getBoundingClientRect();
    if (!r.height) return Infinity;
    let bottom = 0;
    for (const c of b.children) {
      if (c.classList.contains('cal-resize') || getComputedStyle(c).position === 'absolute') continue;
      const cr = c.getBoundingClientRect();
      if (cr.height) bottom = Math.max(bottom, cr.bottom - r.top);
    }
    return bottom + 4;   // the box's bottom padding, and a little air
  });
}

function renderCalendarDay() {
  const timeline = document.getElementById('cal-day-timeline');
  const untimedWrap = document.getElementById('cal-day-untimed');
  if (!timeline || !calSelectedDate) return;
  // A taller window can fit more than the saved zoom shows: never below "whole day". (v2026.11.25-2104)
  const fit = dayFitPx();
  if (HOUR_PX < fit) { HOUR_PX = fit; SNAP_PX = HOUR_PX * SNAP_MIN / 60; }
  // Text follows the zoom (v2026.11.27-0244): up to 1.6× zoomed in, down to 0.85× zoomed out.
  if (calendarDayView) calendarDayView.style.setProperty('--day-text',
    String(Math.round(Math.max(0.85, Math.min(1.6, Math.sqrt(HOUR_PX / DAY_ZOOM_DEFAULT))) * 100) / 100));
  // Home › August › Thursday 15th. The middle crumb names the MONTH rather than
  // saying "Calendar" — it goes to the same place, and a trail reads better as
  // where you are than as what the screen is called.
  const dayDate = parseYmd(calSelectedDate);
  const dayMonth = Number.isNaN(dayDate.getTime())
    ? 'Calendar'
    : MONTH_NAMES[dayDate.getMonth()] + (dayDate.getFullYear() === new Date().getFullYear()
        ? '' : ` ${dayDate.getFullYear()}`);
  renderCrumbs('crumbs-calendar-day', [
    { label: 'Home', go: 'home' },
    { label: dayMonth, go: 'calendar' },
    { label: dayCrumbLabel(calSelectedDate) },
  ]);
  // Swipe cues, same idea as the month view's — naming the day beats a bare
  // arrow, and both are tappable for anyone who'd rather not swipe. The day you
  // are ON sits between them: two dates and nothing marking the current one
  // meant the prev cue got read as today's date.
  const prevBtn = document.getElementById('cal-day-prev');
  const nextBtn = document.getElementById('cal-day-next');
  const curDay = document.getElementById('cal-day-current');
  if (prevBtn) prevBtn.textContent = `‹ ${shortDay(shiftYmd(calSelectedDate, -1))}`;
  if (nextBtn) nextBtn.textContent = `${shortDay(shiftYmd(calSelectedDate, 1))} ›`;
  if (curDay) curDay.textContent = shortDay(calSelectedDate);
  // Today gets a blue outline (v2026.11.30-2325) — same accent as today's cell in the month grid.
  if (calendarDayView) calendarDayView.classList.toggle('cal-day-is-today', calSelectedDate === ymd(new Date()));

  const canEdit = isAdminRole();
  const dayFab = document.getElementById('cal-day-fab');
  if (dayFab) dayFab.style.display = canEdit || isBookkeeperRole() ? '' : 'none';

  renderCalFilterBars();
  const jobs = calJobsByDate(calSelectedDate);
  renderDayHours(jobs);
  const timed = [], untimed = [];
  jobs.forEach(j => { (jobSpan(j) ? timed : untimed).push(j); });

  // Untimed jobs — nowhere to put them on a clock, so they get their own strip
  if (untimed.length) {
    untimedWrap.hidden = false;
    untimedWrap.innerHTML = '<p class="cal-untimed-label">Any time</p>' + untimed.map(j => {
      const who = calHeadLabel(j) || 'No customer';
      const ucust = calAddrFirst(j) && jobTitle(j) ? ` <span class="cal-untimed-cust">${escapeHtml(jobTitle(j))}</span>` : '';
      const ucrew = jobCrew(j);
      const chips = crewNames(ucrew).map(n =>
        `<span class="cal-chip" style="${chipStyle(n)}">${escapeHtml(crewChipLabel(ucrew, n, false))}</span>`).join('');
      return `<div class="cal-untimed-job${j.noWork ? ' cal-nowork' : ' cal-working'}" data-job="${escapeHtml(j.id)}">${escapeHtml(who)}${jobNeedsHours(j) ? '<span class="hrs-due" title="Hours needed"></span>' : ''}${ucust} ${chips}</div>`;
    }).join('');
  } else {
    untimedWrap.hidden = true;
    untimedWrap.innerHTML = '';
  }

  // Booked times for a customer (v2026.12.13-2304): grey bands behind their own jobs, and an all-day line.
  const busyDay = calBusyFor(calSelectedDate);
  if (busyDay && busyDay.allDay) {
    if (untimedWrap.hidden) { untimedWrap.hidden = false; untimedWrap.innerHTML = '<p class="cal-untimed-label">Any time</p>'; }
    untimedWrap.insertAdjacentHTML('beforeend', '<div class="cal-untimed-job cal-booked">Booked — all day</div>');
  }
  // Bills (v2026.12.17-2120): red, under Any time.
  const dayBills = calBillsFor(calSelectedDate);
  if (dayBills.length) {
    if (untimedWrap.hidden) { untimedWrap.hidden = false; untimedWrap.innerHTML = '<p class="cal-untimed-label">Any time</p>'; }
    untimedWrap.insertAdjacentHTML('beforeend', dayBills.map(b => `<div class="cal-untimed-bill cal-bill${b.paid ? ' cal-bill-paid' : ''}" data-bill="${escapeHtml(b.id)}" data-key="${escapeHtml(b.key)}" data-date="${escapeHtml(b.date)}">${b.paid ? '✓ ' : ''}${escapeHtml(billLabel(b))}${b.note ? ` <span class="cal-bill-note">${escapeHtml(String(b.note).split('\n')[0].slice(0, 80))}</span>` : ''}</div>`).join(''));
  }
  const bands = busyDay ? busyDay.ranges.map(([x, y]) => `<div class="cal-booked-band" style="top:${(x / 60) * HOUR_PX}px;height:${Math.max(18, ((y - x) / 60) * HOUR_PX - 2)}px">Booked ${fmtClock(x)}–${fmtClock(y % 1440)}</div>`).join('') : '';
  const spans = timed.map(jobSpan);
  const tw = timeline.clientWidth;
  const maxCols = tw ? Math.max(2, Math.floor((tw - 52) / 110)) : 3;
  let lanes = layoutLanes(spans, null, maxCols);
  const hours = Array.from({ length: 24 }, (_, h) => `
    <div class="cal-hour" style="top:${h * HOUR_PX}px">
      <span class="cal-hour-label">${fmtHourLabel(h)}</span>
    </div>`).join('');
  const buildBlocks = () => timed.map((j, i) => {
    const { start, end, trueEnd, overnight } = spans[i];
    const { lane, lanes: n, span, depth, visible } = lanes[i];
    const top = (start / 60) * HOUR_PX;
    const height = Math.max(22, ((end - start) / 60) * HOUR_PX - 2);
    // A cascaded block is pushed in from the left and keeps its right edge, so
    // the block underneath stays visible along its left flank as well as above.
    const indent = depth * CASCADE_INDENT;
    const width = `calc((100% - 52px) / ${n} * ${span} - 4px - ${indent}px)`;
    const left = `calc(52px + ((100% - 52px) / ${n}) * ${lane} + 2px + ${indent}px)`;
    // Only the strip above the next block is on screen, so lay the text out for
    // that instead of the block's real height.
    const shown = Math.min(height, visible);
    const who = calHeadLabel(j) || 'No customer';
    const addrFirst = calAddrFirst(j);
    const bcrew = jobCrew(j);
    const names = crewNames(bcrew);
    // An overnight job is drawn down to midnight only, so the label carries the
    // real finish with a +1 rather than reading as a job that ends at 12:00 AM.
    const timeTxt = overnight
      ? `${fmtClock(start)}–${fmtClock(trueEnd % (24 * 60))} +1`
      : `${fmtClock(start)}–${fmtClock(end)}`;
    // Who's on the job is shown on the block itself now (the legend that used
    // to carry it is gone). The note follows only when the block is tall
    // enough to hold a line without slicing it.
    const chips = names.length
      ? names.map(n =>
          `<span class="cal-chip" style="${chipStyle(n)}">${escapeHtml(crewChipLabel(bcrew, n, true))}</span>`
        ).join('')
      : '<span class="cal-chip cal-chip-none">—</span>';
    // The note often carries internal remarks, so customers don't get it.
    const note = isCustomerRole() ? '' : (j.description || '').trim();
    // TEXT SIZE follows the room the block actually has. A whole afternoon on
    // one job used to be rendered at the same 13px as a half-hour call, with
    // most of the block empty underneath. Tier 1 and 2 step the type up and
    // also RELAX the line caps: below them the name and address are one
    // ellipsised line each, which is what wasted the space.
    let sizeTier = shown >= 150 ? 2 : (shown >= 96 ? 1 : 0);
    // Width matters as much as height. A block sharing its column is a
    // fraction of the screen wide, and big type in a narrow box is worse than
    // small type — every line wraps after two words.
    const across = n / span;   // how many boxes share the width here
    sizeTier = Math.max(0, sizeTier - (across >= 3 ? 2 : (across >= 2 ? 1 : 0)));
    const sizeClass = sizeTier === 2 ? ' cal-block-xl' : (sizeTier === 1 ? ' cal-block-lg' : '');
    // The customer and the crew share a line. Normally the row WRAPS, so the
    // chips sit beside a short name and drop underneath a long one. On a short
    // block there is no underneath — a half-hour job is ~24px — so `tight`
    // forbids the wrap and lets the NAME truncate instead: losing the tail of
    // a name you can read the start of beats losing the chips entirely.
    const tight = shown < 52;
    // Employees: the second line is the customer name instead (see calAddrFirst).
    // All of the text, always (v2026.11.27-0429): nothing is left out on a short block any
    // more — fitDayBlock() shrinks a box's text until it all fits instead.
    const addr = addrFirst ? (jobTitle(j) ? `<div class="cal-block-addr cal-block-cust">${escapeHtml(jobTitle(j))}</div>` : '')
      : (j.address ? `<div class="cal-block-addr">${escapeHtml(j.address)}</div>` : '');
    // 📍 directions (v2026.10.03-0725) — its own tap target; see the stopPropagation below.
    // (The 📍 pin went in v2026.10.04-1840 — Directions is in the job menu a tap opens.)
    const pin = '';
    return `<div class="cal-block${j.id === calDaySelectedId ? ' cal-block-selected' : ''}${tight ? ' cal-block-tight' : ''}${addrFirst ? ' cal-block-addrhead' : ''}${sizeClass}${j.noWork ? ' cal-nowork' : ' cal-working'}" data-job="${escapeHtml(j.id)}" style="top:${top}px;height:${height}px;left:${left};width:${width};z-index:${1 + depth}">
      <div class="cal-block-time">${escapeHtml(timeTxt)}</div>
      <div class="cal-block-head">
        <div class="cal-block-who">${escapeHtml(who)}${jobNeedsHours(j) ? '<span class="hrs-due" title="Hours needed"></span>' : ''}</div>
        <div class="cal-block-chips">${chips}</div>
      </div>
      ${addr}
      ${note ? `<div class="cal-block-note">${escapeHtml(note)}</div>` : ''}
      ${canEdit ? '<div class="cal-resize" aria-hidden="true"></div>' : ''}
      ${pin}
    </div>`;
  }).join('');
  timeline.style.height = `${24 * HOUR_PX}px`;
  // Current time (v2026.10.01-1646) — today only; moved each minute by tickNowLines.
  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  const nowLine = calSelectedDate === ymd(new Date())
    ? `<div class="cal-now" data-now="day" style="top:${(nowMin / 60) * HOUR_PX}px"><span class="cal-now-label">${nowTimeLabel(false)}</span></div>` : '';
  // Draw, measure where each box's text ends, and lay out again knowing which parts
  // of each box are blank (v2026.12.03-2212). A wider box can wrap its text differently, so
  // repeat until the layout stops changing — at most three draws.
  for (let pass = 0; ; pass++) {
    timeline.innerHTML = hours + bands + buildBlocks() + nowLine;
    if (pass === 2 || !timed.length) break;
    const next = layoutLanes(spans, measureDayText(timeline), maxCols);
    if (JSON.stringify(next) === JSON.stringify(lanes)) break;
    lanes = next;
  }
  fitDayBlocks();
  // The pin must not start a drag, open the job or count as a day swipe.
  timeline.querySelectorAll('.cal-pin').forEach(a => {
    ['pointerdown', 'pointerup', 'click', 'touchstart', 'touchend'].forEach(ev =>
      a.addEventListener(ev, (e) => e.stopPropagation()));
  });

  if (!jobs.length) {
    untimedWrap.hidden = false;
    untimedWrap.innerHTML = `<p class="cal-untimed-label">Nothing scheduled${canEdit ? ' — tap a time or + to add a job' : ''}</p>`;
  }

  wireDayInteractions(canEdit);
  // Tap an empty time (v2026.11.22-0950): a new job starting there, the default length. Nothing is
  // saved until Save, same as +. Taps on a job, or the end of a drag, land on
  // the block and are ignored here.
  if (canEdit) timeline.onclick = (e) => {
    if (e.target.closest('.cal-block, .cal-now, a, button')) return;
    const y = e.clientY - timeline.getBoundingClientRect().top;
    const min = Math.max(0, Math.min(24 * 60 - SNAP_MIN, snapMinutes((y / HOUR_PX) * 60)));
    openJobModal(null, calSelectedDate, { start: hhmmFromMinutes(min) });
  };
  else timeline.onclick = null;

  // Open on the first job rather than at midnight — but only when a day is
  // OPENED or changed (v2026.11.25-2104). Every move, resize, save or delete redraws too,
  // and jumping back to the first job each time read as a random scroll.
  const scroller = document.getElementById('cal-day-scroll');
  if (scroller && calDayScrolledFor !== calSelectedDate) {
    const firstStart = spans.length ? Math.min(...spans.map(s => s.start)) : 8 * 60;
    scroller.scrollTop = Math.max(0, (firstStart / 60) * HOUR_PX - HOUR_PX);
    calDayScrolledFor = calSelectedDate;
  }
}

// Zoom to px, keeping the time under focusY (a clientY; default the middle) still. (v2026.11.25-2104)
function zoomDay(px, focusY) {
  const sc = document.getElementById('cal-day-scroll');
  const tl = document.getElementById('cal-day-timeline');
  if (!sc || !tl) return;
  px = Math.max(dayFitPx(), Math.min(DAY_ZOOM_MAX, px));
  if (Math.abs(px - HOUR_PX) < 0.25) return;
  const fy = focusY == null ? sc.clientHeight / 2 : focusY - sc.getBoundingClientRect().top;
  const min = ((sc.scrollTop + fy - tl.offsetTop) / HOUR_PX) * 60;
  setHourPx(px);
  renderCalendarDay();
  sc.scrollTop = Math.max(0, (min / 60) * HOUR_PX + tl.offsetTop - fy);
  updateDayZoomButtons();
}
function updateDayZoomButtons() {
  const out = document.getElementById('calday-zoom-out');
  const inn = document.getElementById('calday-zoom-in');
  if (out) out.disabled = HOUR_PX <= dayFitPx() + 0.25;
  if (inn) inn.disabled = HOUR_PX >= DAY_ZOOM_MAX - 0.25;
}
(() => {
  const STEP = 1.4;
  const out = document.getElementById('calday-zoom-out');
  const inn = document.getElementById('calday-zoom-in');
  if (out) out.addEventListener('click', () => zoomDay(HOUR_PX / STEP));
  if (inn) inn.addEventListener('click', () => zoomDay(HOUR_PX * STEP));
  const sc = document.getElementById('cal-day-scroll');
  const tl = document.getElementById('cal-day-timeline');
  if (!sc || !tl) return;
  // Ctrl + wheel — also what a Mac trackpad pinch sends.
  sc.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    zoomDay(HOUR_PX * Math.exp(-e.deltaY * 0.01), e.clientY);
  }, { passive: false });
  // Two-finger pinch. The page's own pinch-zoom is off here (CSS touch-action and
  // gesturestart on iPhone). While the fingers are down the timeline is only
  // STRETCHED — re-drawing would remove the element a finger is on, and its touch
  // events would stop reaching us — then drawn properly at the new zoom on release.
  // (v2026.11.25-2357) Moving both fingers also scrolls, and lifting one carries on scrolling
  // with the other; the new zoom is drawn only once EVERY finger is up. All of it
  // only when the browser isn't already scrolling (touchmove still cancelable) —
  // a scroll that was under way when the second finger landed keeps going natively.
  let pinch = null;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const midOf = (t) => (t[0].clientY + t[1].clientY) / 2;
  sc.addEventListener('gesturestart', (e) => e.preventDefault());
  sc.addEventListener('touchstart', (e) => {
    if (calTouchOwned) return;
    if (e.touches.length === 2 && !pinch) {
      const midY = midOf(e.touches);
      const fy = midY - sc.getBoundingClientRect().top;
      pinch = { d0: dist(e.touches), origin: sc.scrollTop + fy - tl.offsetTop, scale: 1, oneY: null };
      tl.style.transformOrigin = `0 ${pinch.origin}px`;
    } else if (e.touches.length === 2 && pinch) {
      // A finger back down after lifting one: carry on from the current stretch.
      pinch.d0 = dist(e.touches) / pinch.scale;
      pinch.oneY = null;
    }
  }, { passive: true });
  sc.addEventListener('touchmove', (e) => {
    if (!pinch) return;
    const top = sc.getBoundingClientRect().top;
    if (e.touches.length === 2) {
      const fit = dayFitPx();
      pinch.scale = Math.max(fit / HOUR_PX, Math.min(DAY_ZOOM_MAX / HOUR_PX, dist(e.touches) / pinch.d0));
      tl.style.transform = `scaleY(${pinch.scale})`;
      // Keep the pinched point between the fingers as they move up or down.
      if (e.cancelable) sc.scrollTop = tl.offsetTop + pinch.origin - (midOf(e.touches) - top);
    } else if (e.touches.length === 1) {
      const y = e.touches[0].clientY;
      if (pinch.oneY != null && e.cancelable) sc.scrollTop -= y - pinch.oneY;
      pinch.oneY = y;
    }
  }, { passive: true });
  const endPinch = () => {
    if (!pinch) return;
    const p = pinch;
    pinch = null;
    // Where the pinched point sits on screen now, and the time it stands for.
    const atScreen = tl.offsetTop + p.origin - sc.scrollTop;
    const min = (p.origin / HOUR_PX) * 60;
    tl.style.transform = '';
    tl.style.transformOrigin = '';
    if (Math.abs(p.scale - 1) <= 0.02) { sc.scrollTop = tl.offsetTop + p.origin - atScreen; return; }
    setHourPx(Math.max(dayFitPx(), Math.min(DAY_ZOOM_MAX, HOUR_PX * p.scale)));
    renderCalendarDay();
    sc.scrollTop = Math.max(0, (min / 60) * HOUR_PX + tl.offsetTop - atScreen);
    updateDayZoomButtons();
  };
  sc.addEventListener('touchend', (e) => {
    if (!pinch) return;
    if (e.touches.length === 0) endPinch();
    else if (e.touches.length === 1) pinch.oneY = e.touches[0].clientY;
  }, { passive: true });
  sc.addEventListener('touchcancel', endPinch, { passive: true });
})();

// DAY MULTI-TOUCH GUARD (v2026.11.25-2357). A pinch that began with a finger resting on a job
// turned into a long-press and picked the job up. From the moment a second
// finger lands until EVERY finger is up, nothing can be picked up, and the tap
// a pinch leaves behind is swallowed (it used to open the job menu).
// Also: a SELECTED job (long-press and let go without moving) — the next press
// anywhere outside it only cancels the selection and does nothing else.
let dayPtrs = 0;
let dayMulti = false;
let daySwallowClickUntil = 0;
let dayIgnorePointer = null;
const dayLongPressCancels = new Set();
let calDaySelectedId = null;
function clearDaySelection() {
  if (!calDaySelectedId) return;
  calDaySelectedId = null;
  document.querySelectorAll('#cal-day-timeline .cal-block-selected').forEach(b => b.classList.remove('cal-block-selected'));
}
if (calendarDayView) {
  // iPhone ignores touch-action for pinch; this stops the page zooming there (v2026.11.27-0540).
  calendarDayView.addEventListener('gesturestart', (e) => e.preventDefault());
  calendarDayView.addEventListener('pointerdown', (e) => {
    if (e.isPrimary) { dayPtrs = 0; dayMulti = false; dayIgnorePointer = null; }
    dayPtrs++;
    if (dayPtrs >= 2) {
      dayMulti = true;
      dayLongPressCancels.forEach(fn => { try { fn(); } catch (err) {} });
    }
    if (calDaySelectedId && dayPtrs === 1) {
      const sel = e.target.closest && e.target.closest('.cal-block-selected');
      if (!sel) { clearDaySelection(); dayIgnorePointer = e.pointerId; }
    }
  }, true);
  const up = (e) => {
    if (dayMulti || e.pointerId === dayIgnorePointer) daySwallowClickUntil = Date.now() + 400;
    dayPtrs = Math.max(0, dayPtrs - 1);
    if (!dayPtrs) dayMulti = false;
  };
  calendarDayView.addEventListener('pointerup', up, true);
  calendarDayView.addEventListener('pointercancel', up, true);
  calendarDayView.addEventListener('click', (e) => {
    if (!dayMulti && Date.now() >= daySwallowClickUntil) return;
    e.stopPropagation();
    e.preventDefault();
  }, true);
}

// Tap opens the editor; long-press drags the block to a new time; the corner
// handle changes its length. Admin only — employees can't write jobs.
function wireDayInteractions(canEdit) {
  const timeline = document.getElementById('cal-day-timeline');
  if (!timeline) return;
  timeline.querySelectorAll('.cal-untimed-job, #cal-day-untimed .cal-untimed-job').forEach(() => {});
  document.querySelectorAll('#cal-day-untimed .cal-untimed-job:not(.cal-booked)').forEach(el => {
    el.addEventListener('click', () => openJobMenu(el.dataset.job));
  });
  document.querySelectorAll('#cal-day-untimed [data-bill]').forEach(el => {   // v2026.12.17-2120
    el.addEventListener('click', () => openBillModal(el.dataset.bill, el.dataset.date, el.dataset.key));
  });

  dayLongPressCancels.clear();
  timeline.querySelectorAll('.cal-block').forEach(block => {
    const jobId = block.dataset.job;
    let pressTimer = null, dragging = false, resizing = false;
    dayLongPressCancels.add(() => {
      if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
      // A second finger while this job is picked up (v2026.11.27-0155): put it back exactly
      // as it was, save nothing, and let the pinch have the gesture. No redraw —
      // that would pull the element out from under a finger mid-pinch.
      if (dragging || resizing) {
        dragging = resizing = false;
        block.style.top = `${liftTop}px`;
        block.style.height = `${liftH}px`;
        if (timeEl) timeEl.textContent = liftTimeTxt;
        moved = false;
        drop();
        releaseCalTouch();
      }
    });
    let startY = 0, origTop = 0, origH = 0, moved = false;
    let downX = 0, downY = 0;   // where the finger landed, to tell scroll from press
    const takeOverCalTouch = () => {
      calTouchOwned = true;
      calDragClaimed = true;     // survives past pointerup, for the swipe check
      document.addEventListener('touchmove', blockCalDragScroll, { passive: false });
    };
    const releaseCalTouch = () => {
      calTouchOwned = false;
      document.removeEventListener('touchmove', blockCalDragScroll, { passive: false });
    };
    // Picked up (v2026.11.22-0950): outlined, the other jobs dimmed, and the time shown live —
    // on the block's own time line, or in a tag above it when the block is too
    // short to have one (the block clips, so the tag lives on the timeline).
    const job0 = Storage.getJob(jobId);
    const span0 = job0 ? jobSpan(job0) : null;
    const dragLen = span0 ? span0.trueEnd - span0.start : defaultJobMinutes();
    const timeEl = block.querySelector('.cal-block-time');
    let liveTag = null;
    const showLive = () => {
      const s = snapMinutes((parseFloat(block.style.top) / HOUR_PX) * 60);
      const len = resizing
        ? Math.max(SNAP_MIN, snapMinutes((parseFloat(block.style.height) / HOUR_PX) * 60))
        : dragLen;
      const e = s + len;
      const txt = `${fmtClock(s)}–${fmtClock(e % (24 * 60))}${e > 24 * 60 ? ' +1' : ''}`;
      // A short box shrinks its time line to fit, so it gets the tag above instead.
      if (timeEl && !block.classList.contains('cal-block-tight')) { timeEl.textContent = txt; return; }
      if (!liveTag) {
        liveTag = document.createElement('div');
        liveTag.className = 'cal-live-time';
        timeline.appendChild(liveTag);
      }
      liveTag.textContent = txt;
      liveTag.style.left = block.style.left;
      liveTag.style.top = `${Math.max(0, block.offsetTop - 20)}px`;
    };
    // Where it was when picked up (v2026.11.27-0155). A job only counts as MOVED once it
    // sits on a different time or length than this — finger wobble used to count,
    // so a lift-and-let-go was saved unchanged instead of leaving the job selected.
    let liftTop = 0, liftH = 0, liftTimeTxt = '';
    const lift = () => {
      liftTop = parseFloat(block.style.top);
      liftH = parseFloat(block.style.height);
      liftTimeTxt = timeEl ? timeEl.textContent : '';
      block.classList.add('cal-block-dragging');
      timeline.classList.add('cal-lifting');
      showLive();
    };
    const drop = () => {
      block.classList.remove('cal-block-dragging');
      timeline.classList.remove('cal-lifting');
      if (liveTag) { liveTag.remove(); liveTag = null; }
      stopEdgeScroll();
    };
    // Apply the finger's position (v2026.11.25-2104: shared by pointermove and the edge scroll).
    let lastY = 0;
    const applyMove = (clientY) => {
      lastY = clientY;
      const done = () => {
        moved = parseFloat(block.style.top) !== liftTop || parseFloat(block.style.height) !== liftH;
        showLive();
      };
      if (resizing) {
        // A block is drawn 2px shorter than it really is (the gap between
        // stacked blocks), so snap the TRUE height and take the gap off again —
        // otherwise the preview sits 2px out of step and shifts on release.
        const maxH = 24 * HOUR_PX - parseFloat(block.style.top) - 2;
        const h = Math.min(maxH, Math.max(SNAP_PX - 2, snapPx(origH + 2 + (clientY - startY)) - 2));
        block.style.height = `${h}px`;
        fitDayBlock(block);
      } else {
        // `top` is exactly (start / 60) * HOUR_PX with no offset, so this snaps
        // cleanly. Clamped after snapping: at the very bottom of the day that can
        // leave a non-multiple, which is better than letting the block overhang.
        const next = Math.max(0, Math.min(24 * HOUR_PX - origH, snapPx(origTop + (clientY - startY))));
        block.style.top = `${next}px`;
      }
      done();
    };
    // EDGE SCROLL (v2026.11.25-2104): near the top or bottom of the day, scroll it and carry
    // the job along — faster the closer to the edge. Stops at midnight either end.
    const daySc = document.getElementById('cal-day-scroll');
    let edgeRaf = null;
    const EDGE = 48;
    const edgeStep = () => {
      edgeRaf = null;
      if ((!dragging && !resizing) || !daySc) return;
      const r = daySc.getBoundingClientRect();
      let v = 0;
      if (lastY < r.top + EDGE) v = -Math.ceil(((r.top + EDGE - lastY) / EDGE) * 14);
      else if (lastY > r.bottom - EDGE) v = Math.ceil(((lastY - (r.bottom - EDGE)) / EDGE) * 14);
      if (!v) return;
      const before = daySc.scrollTop;
      daySc.scrollTop = before + v;
      const d = daySc.scrollTop - before;
      if (d) {
        if (resizing) origH += d; else origTop += d;
        applyMove(lastY);
      }
      edgeRaf = requestAnimationFrame(edgeStep);
    };
    const kickEdgeScroll = () => { if (!edgeRaf) edgeRaf = requestAnimationFrame(edgeStep); };
    function stopEdgeScroll() { if (edgeRaf) { cancelAnimationFrame(edgeRaf); edgeRaf = null; } }

    const beginDrag = (y) => {
      dragging = true;
      moved = false;
      startY = y;
      origTop = parseFloat(block.style.top);
      origH = parseFloat(block.style.height);
      lift();
      // The block stays `touch-action: pan-y` in CSS so the day can still be
      // scrolled with a finger that happens to land on a card. Setting
      // touch-action here would do NOTHING — the browser latched it when the
      // finger landed. What does work: a true long-press means the finger
      // hasn't moved, so no scroll has started and touchmove is still
      // cancelable. preventDefault on it holds the gesture.
      takeOverCalTouch();
      if (navigator.vibrate) navigator.vibrate(10); // "it lifted" feedback
    };

    block.addEventListener('pointerdown', (e) => {
      if (!canEdit) return;
      if (dayMulti || e.pointerId === dayIgnorePointer) return;   // pinching / cancelling a selection (v2026.11.25-2357)
      if (e.target.classList.contains('cal-resize')) {
        resizing = true;
        startY = e.clientY;
        origTop = parseFloat(block.style.top);
        origH = parseFloat(block.style.height);
        block.setPointerCapture(e.pointerId);
        e.preventDefault();
        takeOverCalTouch();
        lift();
        return;
      }
      downX = e.clientX; downY = e.clientY;
      // Mouse (v2026.11.22-0916): a press on the text began selecting it, and the selection
      // swallowed the drag. The click that opens the job menu still fires.
      if (e.pointerType === 'mouse') e.preventDefault();
      pressTimer = setTimeout(() => {
        pressTimer = null;
        if (dayMulti) return;
        beginDrag(e.clientY);
        block.setPointerCapture(e.pointerId);
      }, 450);
    });
    // Android's long-press menu fires about when the drag would start, and
    // cancels the pointer — the drag died with it. (v2026.11.22-0916)
    if (canEdit) block.addEventListener('contextmenu', (e) => e.preventDefault());
    block.addEventListener('pointermove', (e) => {
      if (resizing) {
        applyMove(e.clientY);
        kickEdgeScroll();
        return;
      }
      if (!dragging) {
        // A real scroll gesture shouldn't turn into a drag. This compares
        // against where the finger LANDED — the old check used a variable that
        // is only set once dragging starts, so it always measured zero and
        // never cancelled.
        if (pressTimer && Math.hypot(e.clientX - downX, e.clientY - downY) > 8) {
          clearTimeout(pressTimer);
          pressTimer = null;
        }
        return;
      }
      applyMove(e.clientY);
      kickEdgeScroll();
    });
    const finish = async (e) => {
      if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
      if (!dragging && !resizing) return;                 // plain tap handled below
      const wasDragging = dragging, wasResizing = resizing;
      dragging = resizing = false;
      drop();
      releaseCalTouch();              // hand scrolling back to the browser
      if (!moved) {
        // Picked up and let go without moving (v2026.11.25-2357): it stays SELECTED — in
        // front, outlined, handle showing — so a handle another job covers can be
        // reached. The click this release leaves behind must not open the menu.
        if (wasDragging) { calDaySelectedId = jobId; daySwallowClickUntil = Date.now() + 400; }
        renderCalendarDay();
        return;
      }
      calDaySelectedId = null;
      const job = Storage.getJob(jobId);
      if (!job) return;
      const span = jobSpan(job);
      const duration = span ? span.trueEnd - span.start : defaultJobMinutes();
      if (wasDragging) {
        const newStart = snapMinutes((parseFloat(block.style.top) / HOUR_PX) * 60);
        await Storage.saveJob({ ...job, start: hhmmFromMinutes(newStart), end: hhmmFromMinutes(newStart + duration) });
      } else if (wasResizing) {
        const startMin = span ? span.start : 0;
        const newLen = Math.max(SNAP_MIN, snapMinutes((parseFloat(block.style.height) / HOUR_PX) * 60));
        // The drag changed how long the job runs, so the stored Hours has to
        // follow it — otherwise the block and the number disagree.
        await Storage.saveJob({
          ...job,
          start: hhmmFromMinutes(startMin),
          end: hhmmFromMinutes(startMin + newLen),
          duration: Math.round((newLen / 60) * 100) / 100,
        });
      }
      renderCalendarDay();
    };
    block.addEventListener('pointerup', finish);
    block.addEventListener('pointercancel', finish);
    block.addEventListener('click', () => {
      if (moved) { moved = false; return; }              // that was a drag, not a tap
      // A tap on the selected job itself just lets it go (v2026.11.25-2357).
      if (calDaySelectedId === jobId) { clearDaySelection(); return; }
      openJobMenu(jobId);                                // menu for every role (v2026.10.04-1840)
    });
  });
}

// Day view's own Jump to today (v2026.11.10-2054): re-renders in place, no new history entry.
const calDayToday = document.getElementById('calday-today');
if (calDayToday) calDayToday.addEventListener('click', () => {
  calSelectedDate = ymd(new Date());
  Storage.ensureJobMonth(calSelectedDate);
  renderCalendarDay();
});
const calToday = document.getElementById('cal-today');
if (calToday) calToday.addEventListener('click', () => {
  if (calScrollOn()) { calScrollJumpTo(new Date()); return; }   // v2026.10.28-2305
  calCursor = new Date(); renderCalendar();
});
// A window dragged narrow (or a tablet rotated) crosses the phone breakpoint
// without any navigation, and the pills are rendered HTML — so redraw, or the
// initials stay behind on a screen with room for names.
PHONE_MQ.addEventListener('change', () => {
  if (calendarView && calendarView.classList.contains('active')) renderCalendar();
});
// Swipe UP for the next month, DOWN for the previous — the grid moves the way
// your finger does, as if scrolling forward through a continuous calendar.
// A fade with a 5px nudge in the direction you moved: enough to read as
// forward or back, but no big transform to stutter on a cheap phone. Only
// fires on a deliberate shift — saving a job shouldn't make the day slide.
function calSlide(el, dir) {
  if (!el || !dir) return;
  try { if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return; }
  catch (e) {}
  const cls = `cal-enter-${dir}`;
  el.classList.remove('cal-enter-up', 'cal-enter-down', 'cal-enter-left', 'cal-enter-right');
  void el.offsetWidth;                 // restart the animation if it's replayed
  el.classList.add(cls);
  el.addEventListener('animationend', () => el.classList.remove(cls), { once: true });
}
// The swipe, the wheel and the ‹ › cues all come through here.
function calShiftMonth(delta) {
  calCursor = new Date(calCursor.getFullYear(), calCursor.getMonth() + delta, 1);
  renderCalendar();
  // renderCalendar rebuilds .cal-cells, so grab it after the render
  calSlide(calGrid && calGrid.querySelector('.cal-cells'),
    calSwipeVertical() ? (delta > 0 ? 'up' : 'down') : (delta > 0 ? 'left' : 'right'));
}
// Desktop: a SIDEWAYS wheel/trackpad scroll changes months, which is the same
// feel as the swipe. Vertical is left alone so the grid can scroll its own
// overflow; a plain mouse with no horizontal axis uses the ‹ › cues, which are
// ordinary buttons.
if (calGrid) {
  let lastWheel = 0;
  calGrid.addEventListener('wheel', (e) => {
    if (calScrollOn()) return;                               // continuous scroll: no month jumps
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;   // vertical scroll
    if (Math.abs(e.deltaX) < 10) return;                    // stray sideways drift
    // One flick of a trackpad fires many events — don't jump three months.
    if (Date.now() - lastWheel < 300) return;
    lastWheel = Date.now();
    calShiftMonth(e.deltaX > 0 ? 1 : -1);
  }, { passive: true });
}

if (calGrid) {
  let sx = 0, sy = 0, tracking = false, atTop = true, atBottom = true;
  let startZoom = 1;
  calGrid.addEventListener('touchstart', (e) => {
    // A second finger makes it a pinch, never a swipe (v2026.09.30-2250).
    if (e.touches.length !== 1) { tracking = false; return; }
    sx = e.touches[0].clientX; sy = e.touches[0].clientY; tracking = true;
    startZoom = viewportZoom();
    // Up-and-down mode: a grid that scrolls its own overflow only changes
    // month once it was ALREADY at that edge when the finger landed —
    // otherwise the swipe is just a scroll. (v2026.09.30-2127)
    const sc = calGrid.querySelector('.cal-cells');
    const scrolls = sc && getComputedStyle(sc).overflowY !== 'visible' && sc.scrollHeight > sc.clientHeight + 2;
    atTop = !scrolls || sc.scrollTop <= 1;
    atBottom = !scrolls || sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 2;
  }, { passive: true });
  calGrid.addEventListener('touchend', (e) => {
    if (!tracking) return;
    tracking = false;
    if (calScrollOn()) return;   // continuous scroll: the finger just scrolls (v2026.10.28-2305)
    if (e.touches.length || Math.abs(viewportZoom() - startZoom) > 0.01) return;   // pinch
    const t = e.changedTouches[0];
    const dx = t.clientX - sx, dy = t.clientY - sy;
    if (calSwipeVertical()) {
      // Up = forward, the grid moving the way the finger does.
      if (Math.abs(dy) > 60 && Math.abs(dy) > Math.abs(dx) * 1.5) {
        if (dy < 0 && atBottom) calShiftMonth(1);
        else if (dy > 0 && atTop) calShiftMonth(-1);
      }
      return;
    }
    // Left = forward, matching the day view. Vertical is deliberately NOT
    // handled here: the grid scrolls its own overflow that way.
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      calShiftMonth(dx < 0 ? 1 : -1);
    }
  });
}

// SCROLL RESCUE (v2026.11.19-2214). Android and iPhone both decide at the start of a
// swipe what it is for. One that starts sideways on the month scroll latched onto
// something that can't move, and turning it up or down did nothing until you let
// go. So: if the finger has clearly moved up or down and the months haven't
// followed, move them here for the rest of that swipe. Incremental, so months
// added at either end mid-swipe don't make it jump. No glide after letting go.
if (calGrid) {
  let r = null;
  calGrid.addEventListener('touchstart', (e) => {
    r = null;
    if (e.touches.length !== 1 || viewportZoom() > 1.01) return;   // pinch / zoomed in: the page pans
    const el = e.target.closest && e.target.closest('.cal-scroll');
    if (!el) return;
    const cell = e.target.closest('.cal-cell');
    const inner = cell && cell.scrollHeight > cell.clientHeight + 2 ? cell : null;
    const t = e.touches[0];
    r = { el, inner, sy: t.clientY, y: t.clientY, top: el.scrollTop, innerTop: inner ? inner.scrollTop : 0, active: false };
  }, { passive: true });
  calGrid.addEventListener('touchmove', (e) => {
    if (!r) return;
    if (e.touches.length !== 1) { r = null; return; }
    const y = e.touches[0].clientY;
    if (!r.active) {
      if (Math.abs(y - r.sy) < 24) return;
      // The browser is scrolling something already: leave it alone.
      if (r.el.scrollTop !== r.top || (r.inner && r.inner.scrollTop !== r.innerTop)) { r = null; return; }
      r.active = true;
    }
    r.el.scrollTop += r.y - y;
    r.y = y;
  }, { passive: true });
  const end = () => { r = null; };
  calGrid.addEventListener('touchend', end, { passive: true });
  calGrid.addEventListener('touchcancel', end, { passive: true });
}

// Midnight rollover (v2026.11.09-1731): "today" is only worked out when the
// calendar draws, so a phone left open overnight kept yesterday circled until
// something redrew it. Redraw the open calendar view once the date changes —
// checked on the minute tick and whenever the app comes back on screen.
let calTodaySeen = ymd(new Date());
function calCheckDayRollover() {
  const now = ymd(new Date());
  if (now === calTodaySeen) return;
  calTodaySeen = now;
  if (calendarDayView && calendarDayView.classList.contains('active')) renderCalendarDay();
  else if (calendarView && calendarView.classList.contains('active')) renderCalendar();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) calCheckDayRollover(); });
window.addEventListener('pageshow', calCheckDayRollover);

// Keep the current-time lines moving (v2026.10.01-1646). Repositions the lines
// already drawn rather than re-rendering, so nothing scrolls or flickers.
setInterval(() => {
  calCheckDayRollover();
  const n = new Date().getHours() * 60 + new Date().getMinutes();
  document.querySelectorAll('.cal-now-label').forEach(el => { el.textContent = nowTimeLabel(el.dataset.compact === '1'); });
  document.querySelectorAll('.cal-now').forEach(el => {
    if (el.dataset.now === 'day') el.style.top = ((n / 60) * HOUR_PX) + 'px';
  });
}, 60000);

// Swipe left/right to change the day. Re-renders in place rather than calling
// showCalendarDay, which would push a history entry per swipe and bury the
// back button under a stack of days.
function calShiftDay(delta) {
  if (!calSelectedDate) return;
  calSelectedDate = shiftYmd(calSelectedDate, delta);
  Storage.ensureJobMonth(calSelectedDate);       // swiping can cross a month
  renderCalendarDay();
  const dir = delta > 0 ? 'left' : 'right';
  calSlide(document.getElementById('cal-day-scroll'), dir);
  const untimed = document.getElementById('cal-day-untimed');
  if (untimed && !untimed.hidden) calSlide(untimed, dir);
}
const calDayMain = document.querySelector('.cal-day-main');
if (calDayMain) {
  calDayMain.querySelectorAll('.cal-cue-side').forEach(btn => {
    btn.addEventListener('click', () => calShiftDay(parseInt(btn.dataset.shift, 10)));
  });
  let sx = 0, sy = 0, tracking = false;
  let dayStartZoom = 1;
  calDayMain.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { tracking = false; return; }   // pinch (v2026.09.30-2250)
    // Swipes starting ON a job block used to be discarded here, on the theory
    // that such a finger "belongs to the drag gesture". It doesn't: a drag
    // needs a 450ms long-press, and the block's own pointermove cancels that
    // timer after 8px of travel — so a swipe across a job can never become a
    // drag. All the guard achieved was that you couldn't change day by swiping
    // anywhere a job was drawn. Judged at touchend instead, on whether a drag
    // actually took over.
    calDragClaimed = false;
    sx = e.touches[0].clientX; sy = e.touches[0].clientY; tracking = true;
    dayStartZoom = viewportZoom();
  }, { passive: true });
  calDayMain.addEventListener('touchend', (e) => {
    if (!tracking) return;
    tracking = false;
    if (calDragClaimed) return;     // that was a drag or a resize, not a swipe
    if (e.touches.length || Math.abs(viewportZoom() - dayStartZoom) > 0.01) return;   // pinch
    const t = e.changedTouches[0];
    const dx = t.clientX - sx, dy = t.clientY - sy;
    // Clearly horizontal only — the timeline scrolls vertically.
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      calShiftDay(dx < 0 ? 1 : -1);       // swipe left = next day
    }
  });
}

// ---------- job editor ----------
const jobModal = document.getElementById('job-modal');
let jobEditingId = null;
let jobChosenCustomer = null; // { id, name, addresses: [] }
// Job editor rework (v2026.10.03-1734) — title, unsaved-changes check.
let jobTitlePrefix = '';      // 'Copy · ' after Duplicate
let jobOpenedFromHome = false; // Home + → New job: stay home on save, offer the calendar (v2026.10.03-2008)
let jobSnapshot = '';         // the form as it opened, to tell if anything changed
function updateJobTitle() {
  const el = document.getElementById('job-modal-title');
  if (!el) return;
  const date = (document.getElementById('job-date') || {}).value;
  const noWork = !!(document.getElementById('job-nowork') || {}).checked;
  let when = '';
  if (date) {
    const d = parseYmd(date);
    if (!Number.isNaN(d.getTime())) when = d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  }
  const who = noWork ? NO_WORK_LABEL : (jobChosenCustomer ? jobChosenCustomer.name : (jobEditingId ? 'Job' : 'New job'));
  el.textContent = jobTitlePrefix + (when ? `${who} · ${when}` : who);
}
function jobFormState() {
  const v = (id) => ((document.getElementById(id) || {}).value || '');
  return JSON.stringify({
    date: v('job-date'), start: v('job-start'), end: v('job-end'), dur: getJobDuration(),
    desc: v('job-desc'), addr: v('job-address'),
    noWork: !!(document.getElementById('job-nowork') || {}).checked,
    cust: jobChosenCustomer ? jobChosenCustomer.id : null,
    crew: jobCrewDraft.filter(c => c && c.name).map(c => [c.name, c.hours, c.billable, c.note || '']),
  });
}
// ✕, Cancel and a tap outside all come here. They close AT ONCE — never a
// "Discard changes?" question, which stops the work to ask (see CLAUDE.md,
// "Don't stop the workflow"). If anything had changed, a bubble offers the way
// back for a few seconds, with every edit exactly as it was. (v2026.10.03-1749)
function captureJobDraft() {
  const v = (id) => ((document.getElementById(id) || {}).value || '');
  return {
    id: jobEditingId, prefix: jobTitlePrefix, snapshot: jobSnapshot, fromHome: jobOpenedFromHome,
    chosen: jobChosenCustomer ? { ...jobChosenCustomer } : null,
    crew: jobCrewDraft.map(c => ({ ...c })),
    date: v('job-date'), start: v('job-start'), end: v('job-end'), dur: getJobDuration(),
    desc: v('job-desc'), addr: v('job-address'),
    addrShown: !document.getElementById('job-address-wrap').hidden,
    noWork: !!(document.getElementById('job-nowork') || {}).checked,
  };
}
function restoreJobDraft(d) {
  // The job may have been deleted in the meantime — then it comes back as new.
  const id = d.id && Storage.getJob(d.id) ? d.id : null;
  openJobModal(id, d.date);
  const set = (elId, val) => { const el = document.getElementById(elId); if (el) el.value = val; };
  set('job-date', d.date); set('job-start', d.start); set('job-end', d.end);
  setJobDuration(d.dur == null ? NaN : Number(d.dur));
  set('job-desc', d.desc); set('job-address', d.addr);
  document.getElementById('job-address-wrap').hidden = !d.addrShown;
  jobChosenCustomer = d.chosen;
  renderJobCustomer('');
  renderJobEmployees(d.crew);
  const nw = document.getElementById('job-nowork'); if (nw) nw.checked = d.noWork;
  applyNoWorkState();
  jobTitlePrefix = id ? d.prefix : (d.id ? '' : d.prefix);
  // Keep the ORIGINAL snapshot, so closing again still knows it is unsaved
  jobSnapshot = d.snapshot;
  jobOpenedFromHome = !!d.fromHome;
  updateJobTitle();
  requestAnimationFrame(() => {
    document.querySelectorAll('#job-employees [data-crew-note]').forEach(autoGrowNote);
    autoGrowNote(document.getElementById('job-desc'));
  });
}
function requestCloseJobModal() {
  if (jobModal.hidden) return;
  const changed = jobFormState() !== jobSnapshot;
  const draft = changed ? captureJobDraft() : null;
  jobModal.hidden = true;
  if (draft) showActionToast('Changes weren’t saved — tap to go back', () => restoreJobDraft(draft));
}

// Address candidates from the customer's default note: skip the name line and
// anything that looks like a phone or email; keep lines with both digits and
// letters (street lines). None → leave blank, one → auto-fill, several → ask.
// A street word is enough on its own (v2026.09.24-2005). The digit rule alone
// missed every address with no street number — "Okaview Road", a rural road, a
// named property — and those simply never appeared as options. Requiring a
// street WORD instead of a number keeps the list tight: an ordinary note line
// ("call before 9am", "gate code on the left") still doesn't qualify.
// BC-centric; extend it as needed.
// ---------- contact recognition (v2026.10.03-2159) ----------
// The customer's FIRST note is read line by line, and a line counts only if it
// clearly IS an address, a phone number or an email. Everything else in the
// note — job notes, gate codes, "started framing Tuesday" — is ignored. Used by
// the contact buttons (Navigate / Call / Text / Email), the job editor's
// address choice and the customer search results, so they all agree.
const CONTACT_LABEL_RE = /^(?:address|addr|home|work|office|cell|cellphone|mobile|mob|phone|ph|tel|telephone|fax|email|e-mail|mail|contact)\b\s*[:.\-–]?\s*|^[chwmef]\s*[:.]\s*/i;
const STREET_TYPES = 'st|street|rd|road|ave|av|avenue|dr|drive|way|ln|lane|ct|court|crt|pl|place|cres|cr|crescent|blvd|boulevard|hwy|highway|tr|trl|trail|terr|terrace|close|bay|row|park|gate|green|ridge|heights|hts|loop|mews|vista|point|pt|cir|circle|pkwy|parkway|sq|square|landing|crossing|common|cmn|grove|hill|view|rise|walk|wynd|alley|line|sideroad|concession|estates|manor|glen|pass|run|woods?|meadows?|harbour|centre|cove|link|path|dale|field|plaza|gardens|gdns';
const STREET_WORD_RE = new RegExp(`\\b(?:${STREET_TYPES})\\b\\.?`, 'i');
const UNIT_WORD = '(?:unit|suite|ste|apt|apartment|#)';
const UNIT_BEFORE_RE = new RegExp(`^${UNIT_WORD}\\s*[a-z0-9]+\\s*[,\\-–]?\\s*(?=\\d)`, 'i');   // "Unit 12, 123 …" / "#12-123 …"
const UNIT_DASH_RE = /^\d+[a-z]?\s*-\s*(?=\d+\s+\S)/i;                                   // "12-123 Main St"
const UNIT_AFTER_RE = new RegExp(`[\\s,]+${UNIT_WORD}\\s*[\\w-]+\\.?\\s*$`, 'i');          // "… Dr. Suite 12"
const PO_BOX_RE = /\b(?:p\.?\s*o\.?\s*box|box\s+\d+)\b/i;
const RURAL_RE = /^(?:r\.?\s?r\.?|rural\s+route)\s*#?\s*\d+/i;
const PROVINCES = 'BC|AB|SK|MB|ON|QC|NB|NS|PE|PEI|NL|YT|NT|NU|British Columbia|Alberta|Saskatchewan|Manitoba|Ontario|Quebec|New Brunswick|Nova Scotia|Newfoundland|Yukon';
const POSTAL_RE = /\b[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z]\s?\d[ABCEGHJ-NPRSTV-Z]\d\b/i;
const CITY_LINE_RE = new RegExp(`^[A-Za-z][A-Za-z .'’-]{1,40},?\\s*(?:${PROVINCES})\\b[\\s,]*(?:[A-Z]\\d[A-Z]\\s?\\d[A-Z]\\d)?\\s*$|^[A-Za-z][A-Za-z .'’-]{1,40},?\\s*[A-Z]\\d[A-Z]\\s?\\d[A-Z]\\d\\s*$|^[A-Z]\\d[A-Z]\\s?\\d[A-Z]\\d\\s*$`, 'i');
const PHONE_FIND_RE = /(?:\+?1[\s.\-]?)?\(?\d{3}\)?[\s.\-]?\d{3}[\s.\-]?\d{4}(?:\s*(?:x|ext\.?|extension)\s*\d{1,5})?/gi;
const EMAIL_FIND_RE = /[\w.+\-]+@[\w\-]+(?:\.[\w\-]+)+/g;

function stripContactLabel(line) { return line.replace(CONTACT_LABEL_RE, '').trim(); }
function wordCount(s) { return (s.match(/[A-Za-z]{2,}/g) || []).length; }

// The bit a maps app can find: no unit/suite, before or after the street.
function navAddress(addr) {
  let a = String(addr || '').trim();
  a = a.replace(UNIT_BEFORE_RE, '').replace(UNIT_DASH_RE, '');
  // a unit after the street may sit before a ", City" part
  a = a.replace(new RegExp(`[\\s,]+${UNIT_WORD}\\s*[\\w-]+\\.?(?=\\s*(,|$))`, 'i'), '');
  return a.replace(/\s{2,}/g, ' ').replace(/\s+,/g, ',').trim();
}

function looksLikeAddress(line) {
  const l = stripContactLabel(line);
  if (!l || PO_BOX_RE.test(l)) return false;
  if (wordCount(l) > 10) return false;                   // a sentence, not an address
  if (EMAIL_FIND_RE.test(l)) { EMAIL_FIND_RE.lastIndex = 0; return false; }
  EMAIL_FIND_RE.lastIndex = 0;
  if (RURAL_RE.test(l)) return true;
  const core = l.replace(UNIT_BEFORE_RE, '').replace(UNIT_DASH_RE, '');
  if (!/^\d{1,6}[a-z]?\s+\S/i.test(core)) return false;  // must start with a house number
  if (/^\d{1,6}[a-z]?\s+(?:x|by)\s+\d/i.test(core)) return false;  // "2 x 4", "12 by 8"
  // Words an address doesn't contain but a to-do line does ("3 boxes screws on Main St")
  if (/\b(?:on|at|for|to|of|with|from|need|needs|get|bring|buy|order|call|ask|pick|drop|boxes?|sheets?|pcs|pieces|bags?|rolls?)\b/i.test(core)) return false;
  return STREET_WORD_RE.test(core.replace(/^\d{1,6}[a-z]?\s+/, ''));
}

function parseContactInfo(body) {
  const out = { addresses: [], phones: [], emails: [] };
  const lines = String(body || '').split('\n').slice(1).map(l => l.trim());
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw) continue;
    const isFax = /\bfax\b/i.test(raw);
    const l = stripContactLabel(raw);
    // Email: the line is an email, perhaps with a name or label beside it.
    const emails = l.match(EMAIL_FIND_RE);
    if (emails) {
      const rest = l.replace(EMAIL_FIND_RE, ' ');
      if (wordCount(rest) <= 3 && !/\d{3}/.test(rest)) {
        emails.forEach(e => { if (!out.emails.includes(e)) out.emails.push(e); });
        continue;
      }
    }
    // Phone: the line is a number (or two), perhaps with a short label.
    const phones = l.match(PHONE_FIND_RE);
    if (phones) {
      const rest = l.replace(PHONE_FIND_RE, ' ').replace(/[\/,;|&]|\band\b|\bor\b/gi, ' ');
      if (wordCount(rest) <= 2 && !/\d/.test(rest)) {
        if (!isFax) phones.forEach(p => {
          const ext = (p.match(/(?:x|ext\.?|extension)\s*(\d{1,5})\s*$/i) || [])[1] || '';
          let digits = p.replace(/(?:x|ext\.?|extension)\s*\d{1,5}\s*$/i, '').replace(/\D/g, '');
          if (digits.length === 11 && digits[0] === '1') digits = digits.slice(1);
          if (digits.length !== 10) return;
          if (out.phones.some(x => x.digits === digits)) return;
          out.phones.push({ display: p.trim(), digits, ext, tel: `+1${digits}${ext ? ',' + ext : ''}` });
        });
        continue;
      }
    }
    // Address, with the next line joined on when it is the city / postal code.
    if (looksLikeAddress(raw)) {
      let full = stripContactLabel(raw);
      const next = lines[i + 1] || '';
      if (next && CITY_LINE_RE.test(next) && !POSTAL_RE.test(full) && !new RegExp(`\\b(?:${PROVINCES})\\b`).test(full)) {
        full = `${full.replace(/[,\s]+$/, '')}, ${next.replace(/^[,\s]+/, '')}`;
        i++;
      }
      if (!out.addresses.some(a => a.full === full)) out.addresses.push({ full, nav: navAddress(full) });
    }
  }
  return out;
}

// The customer's addresses as typed (suite and all) — see parseContactInfo.
function addressCandidates(customerId) {
  const def = customerId ? Storage.getDefaultNoteForCustomer(customerId) : null;
  return def ? parseContactInfo(def.body).addresses.map(x => x.full) : [];
}

// ---------- TIDY ADDRESSES (v2026.12.12-1921) ----------
// Settings → Tidy addresses (admins). Reads each customer's details note with the same address
// spotting as the contact buttons, and rewrites ONLY the address line(s) as
//   [unit - ]number street-name-as-typed
//   City, PR A1A 1A1
// Street types stay exactly as typed. "Tidy complete addresses" does every address that has a
// street number and name, city, province and postal code, with one undo for the lot. "Find missing
// info" lists the next batch missing a city, province or postal code, each with a Map button (to
// read the code off the map) and a box for the city line. Postal codes are not looked up: that
// takes a paid address service. Anything it can't read is named, never touched.
const TIDY_PROV = { 'british columbia': 'BC', alberta: 'AB', saskatchewan: 'SK', manitoba: 'MB', ontario: 'ON', quebec: 'QC',
  'new brunswick': 'NB', 'nova scotia': 'NS', newfoundland: 'NL', yukon: 'YT', pei: 'PE' };
function tidyCase(t) { return (t === t.toLowerCase() || t === t.toUpperCase()) ? t.toLowerCase().replace(/(^|[\s'’-])[a-z]/g, c => c.toUpperCase()) : t; }
function tidyCityParts(text) {
  let rest = String(text || '').replace(/\s{2,}/g, ' ').replace(/^[,\s]+|[,\s]+$/g, '');
  let postal = '';
  const pm = rest.match(POSTAL_RE);
  if (pm) {
    const p = pm[0].toUpperCase().replace(/\s/g, '');
    postal = p.slice(0, 3) + ' ' + p.slice(3);
    rest = (rest.slice(0, pm.index) + ' ' + rest.slice(pm.index + pm[0].length)).replace(/^[,\s]+|[,\s]+$/g, '');
  }
  let prov = '';
  const pr = rest.match(new RegExp(`(?:^|[\\s,])(${PROVINCES})\\.?$`, 'i'));
  if (pr) { prov = TIDY_PROV[pr[1].toLowerCase()] || pr[1].toUpperCase(); rest = rest.slice(0, pr.index).replace(/[,\s]+$/, ''); }
  return { city: rest ? tidyCase(rest.replace(/^[,\s]+/, '')) : '', prov, postal };
}
// The street's case (v2026.12.12-1923): all lower or all capitals → each word capitalized, directions in
// capitals; mixed case ("McCurdy Rd") is left as typed. The street type stays the word typed.
function tidyStreetCase(name) {
  if (name !== name.toLowerCase() && name !== name.toUpperCase()) return name;
  return name.toLowerCase().replace(/(^|[\s'’-])([a-z])/g, (m, a, b) => a + b.toUpperCase())
    .replace(/\b(n|s|e|w|ne|nw|se|sw)\b\.?$/i, (d) => d.toUpperCase());
}
function tidyCityLine(cp) {
  return `${cp.city}${cp.city && (cp.prov || cp.postal) ? ', ' : ''}${cp.prov}${cp.prov && cp.postal ? ' ' : ''}${cp.postal}`;
}
// "#12-345 Main St Suite 4, Kelowna" → { unit, number, name, rest }
// whole: the line holds only the street (the city is on the next line) — never split it.
function tidyStreet(line, whole = false) {
  let s = String(line || '').replace(/\s{2,}/g, ' ').trim(), unit = '', rest = '';
  let m = s.match(new RegExp(`^${UNIT_WORD}\\s*([a-z0-9]+)\\s*[,\\-–]?\\s*(?=\\d)`, 'i'));
  if (m) { unit = m[1]; s = s.slice(m[0].length); }
  else if ((m = s.match(/^(\d+[a-z]?)\s*[-–]\s*(?=\d+\s+\S)/i))) { unit = m[1]; s = s.slice(m[0].length); }
  const comma = s.indexOf(',');
  let street = comma >= 0 ? s.slice(0, comma) : s;
  rest = comma >= 0 ? s.slice(comma + 1) : '';
  const ua = street.match(new RegExp(`\\s+${UNIT_WORD}\\s*([\\w-]+)\\.?\\s*$`, 'i'));
  if (ua && !unit) { unit = ua[1]; street = street.slice(0, ua.index); }
  if (comma < 0 && !whole) {
    // No comma: the street ends at its LAST street-type word (plus a direction); the rest is the city.
    const mm = street.match(new RegExp(`^(\\d{1,6}[a-z]?\\s+.*\\b(?:${STREET_TYPES})\\b\\.?(?:\\s+(?:N|S|E|W|NE|NW|SE|SW)\\b\\.?)?)(.*)$`, 'i'));
    if (!mm) return null;
    street = mm[1]; rest = mm[2];
    const u2 = rest.match(new RegExp(`^\\s*${UNIT_WORD}\\s*([\\w-]+)\\.?`, 'i'));
    if (u2 && !unit) { unit = u2[1]; rest = rest.slice(u2[0].length); }
  } else {
    const u3 = rest.match(new RegExp(`^\\s*${UNIT_WORD}\\s*([\\w-]+)\\.?\\s*(?:,|$)`, 'i'));
    if (u3 && !unit) { unit = u3[1]; rest = rest.slice(u3[0].length); }
  }
  const nm = street.trim().match(/^(\d{1,6}[a-z]?)\s+(.+)$/i);
  if (!nm) return null;
  return { unit: unit.replace(/^#/, '').toUpperCase(), number: nm[1].toUpperCase(), name: tidyStreetCase(nm[2].trim().replace(/,+$/, '')), rest: rest.trim() };
}
// One customer's details note → what tidying would do.
//   { kind: 'none' } | { kind: 'unreadable', reason } | { kind: 'ok', start, len, streetLine, cp, missing }
function tidyAnalyse(body) {
  const all = String(body || '').split('\n');
  const found = [];
  for (let i = 1; i < all.length; i++) if (looksLikeAddress(all[i])) found.push(i);
  if (!found.length) {
    for (let i = 1; i < all.length; i++) {
      const l = stripContactLabel(all[i]);
      if (l && STREET_WORD_RE.test(l) && !/^\d/.test(l) && wordCount(l) <= 5 && !/[@]/.test(l) && !PHONE_FIND_RE.test(l)) { PHONE_FIND_RE.lastIndex = 0; return { kind: 'unreadable', reason: 'no street number' }; }
      PHONE_FIND_RE.lastIndex = 0;
    }
    return { kind: 'none' };
  }
  if (found.length > 1) return { kind: 'unreadable', reason: 'more than one address' };
  const i = found[0];
  const raw = all[i].trim();
  if (RURAL_RE.test(stripContactLabel(raw))) return { kind: 'unreadable', reason: 'rural route' };
  const labelM = raw.match(CONTACT_LABEL_RE);
  const next = (all[i + 1] || '').trim();
  const plainCity = /^[A-Za-z][A-Za-z .'’-]{1,40}$/.test(next) && wordCount(next) <= 3 && !STREET_WORD_RE.test(next);
  const body1 = stripContactLabel(raw);
  // City on the next line and none on this one: this line is all street ("2190 Hwy 97 N").
  const whole = !!next && (CITY_LINE_RE.test(next) || plainCity) && !body1.includes(',') && !POSTAL_RE.test(body1)
    && !new RegExp(`\\b(?:${PROVINCES})\\b`).test(body1);
  const st = tidyStreet(body1, whole);
  if (!st) return { kind: 'unreadable', reason: 'street not clear' };
  let cityText = st.rest, len = 1;
  if (next && (CITY_LINE_RE.test(next) || (!cityText && plainCity))) {
    if (!cityText) { cityText = next; len = 2; }
    else if (!POSTAL_RE.test(cityText) && CITY_LINE_RE.test(next)) { cityText = `${cityText} ${next}`; len = 2; }
  }
  const cp = tidyCityParts(cityText);
  if (/\d/.test(cp.city)) return { kind: 'unreadable', reason: 'street not clear' };   // a number in the city means the split went wrong
  const streetLine = (labelM ? labelM[0] : '') + (st.unit ? `${st.unit} - ` : '') + `${st.number} ${st.name}`;
  const missing = [];
  if (!cp.city) missing.push('city');
  if (!cp.prov) missing.push('province');
  if (!cp.postal) missing.push('postal code');
  return { kind: 'ok', start: i, len, streetLine, cp, missing, unit: st.unit, label: labelM ? labelM[0] : '' };
}
// What was typed or pasted into a Find missing info box → the new street and city lines (v2026.12.12-1932).
// A whole address pasted from the map wins outright — its street is correct — except that the
// map never has the unit, so the note's own unit goes in front. Just a city line keeps the note's
// street. null when nothing usable was found.
function tidyFromTyped(a, typed) {
  const t = String(typed || '').replace(/[,\s]*\bCanada\b\.?\s*$/i, '').trim();
  if (!t) return null;
  if (/^\d{1,6}[a-z]?\s+\S/i.test(t)) {
    const st = tidyStreet(t);
    if (!st) return null;
    const cp = tidyCityParts(st.rest);
    if ((!cp.city && !cp.postal) || /\d/.test(cp.city)) return null;
    return { streetLine: (a.label || '') + (a.unit ? `${a.unit} - ` : '') + `${st.number} ${st.name}`, cityLine: tidyCityLine(cp) };
  }
  const cp = tidyCityParts(t);
  if ((!cp.city && !cp.postal && !cp.prov) || /\d/.test(cp.city)) return null;
  return { streetLine: a.streetLine, cityLine: tidyCityLine(cp) };
}
function tidyBody(body, a, cityLine) {
  const all = String(body || '').split('\n');
  all.splice(a.start, a.len, a.streetLine, cityLine);
  return all.join('\n');
}
function tidyCustomers() {
  return Storage.listCustomers().map(c => ({ c, note: Storage.getDefaultNoteForCustomer(c.id) })).filter(x => x.note);
}
function tidyMapUrl(q) {
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return ios ? `https://maps.apple.com/?q=${encodeURIComponent(q)}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}
function tidyCompleteAddresses() {
  if (!isAdminRole()) return;
  const before = [];
  tidyCustomers().forEach(({ note }) => {
    const a = tidyAnalyse(note.body);
    if (a.kind !== 'ok' || a.missing.length) return;
    const next = tidyBody(note.body, a, tidyCityLine(a.cp));
    if (next === note.body) return;
    before.push({ id: note.id, body: note.body });
    Storage.updateNote(note.id, next);
  });
  const st = document.getElementById('tidy-status');
  if (st) st.textContent = before.length ? '' : 'Nothing to tidy — every complete address is already in the tidy format.';
  if (before.length) showActionToast(`${before.length} address${before.length === 1 ? '' : 'es'} tidied — tap to undo`, () => {
    before.forEach(b => Storage.updateNote(b.id, b.body));
    showActionToast('Put back as they were', null, 2500);
  }, 10000);
}
function tidyFindMissing() {
  if (!isAdminRole()) return;
  const box = document.getElementById('tidy-list');
  if (!box) return;
  const nIn = document.getElementById('tidy-find-count');
  const n = Math.max(1, Math.min(500, parseInt(nIn && nIn.value, 10) || 20));
  const missing = [], unreadable = [];
  tidyCustomers().forEach(({ c, note }) => {
    const a = tidyAnalyse(note.body);
    if (a.kind === 'ok' && a.missing.length) missing.push({ c, note, a });
    else if (a.kind === 'unreadable') unreadable.push({ c, a });
  });
  const name = (c) => customerCrumbLabel(c.id);
  const rows = missing.slice(0, n).map(({ c, note, a }) => {
    const pre = tidyCityLine(a.cp);   // shown beside the street; the box starts empty (v2026.12.12-1947)
    const q = [a.streetLine.replace(CONTACT_LABEL_RE, ''), a.cp.city, a.cp.prov].filter(Boolean).join(', ');
    return `<div class="tidy-row" data-note="${escapeHtml(note.id)}">
        <button type="button" class="inv-link tidy-name" data-cust="${escapeHtml(c.id)}">${escapeHtml(name(c))}</button>
        <span class="tidy-street">${escapeHtml(a.streetLine + (pre ? ', ' + pre : ''))}</span>
        <a class="secondary tidy-map" href="${escapeHtml(tidyMapUrl(q))}" target="jp-tidy-map">Map</a>
        <input class="inv-input tidy-city" value="" data-orig="" placeholder="Paste the address from the map, or type the city line" autocomplete="off" aria-label="Address for ${escapeHtml(name(c))}: paste it from the map, or type the city line" />
      </div>`;
  }).join('');
  box.innerHTML = (missing.length
      ? `<p class="muted setting-hint">${Math.min(n, missing.length)} of ${missing.length} still missing something. Paste the address from the map (or type just the city line); it saves when you leave the box, and Enter goes to the next.</p><div class="tidy-table">${rows}</div>`
      : '<p class="muted setting-hint">No addresses are missing a city, province or postal code.</p>')
    + (unreadable.length ? `<p class="muted setting-hint tidy-unread">Couldn't read, fix by hand: ${unreadable.map(({ c, a }) => `${escapeHtml(name(c))} (${escapeHtml(a.reason)})`).join(' · ')}</p>` : '');
  const first = box.querySelector('.tidy-city');
  if (first) first.focus();
}
(() => {
  const b1 = document.getElementById('tidy-addr-btn');
  if (b1) b1.addEventListener('click', tidyCompleteAddresses);
  const b2 = document.getElementById('tidy-find-btn');
  if (b2) b2.addEventListener('click', tidyFindMissing);
  const box = document.getElementById('tidy-list');
  if (!box) return;
  // ONE MAP TAB (v2026.12.12-1943): every map — a Map button or the next row after Enter — opens in the same
  // named tab, and the button whose address it is showing is outlined.
  const openMap = (a) => {
    if (!a) return;
    try { const w = window.open(a.href, 'jp-tidy-map'); if (w) w.opener = null; } catch (err) {}
    box.querySelectorAll('.tidy-map-current').forEach(x => x.classList.remove('tidy-map-current'));
    a.classList.add('tidy-map-current');
  };
  box.addEventListener('click', (e) => {
    const nb = e.target.closest('[data-cust]');
    if (nb) { showCustomerNotes(nb.dataset.cust); return; }
    const mp = e.target.closest('.tidy-map');
    if (mp) { e.preventDefault(); openMap(mp); }
  });
  // Saves on Enter (then the next row) and when the box loses focus (v2026.12.12-1932); an untouched box saves nothing.
  const saveRow = (inp, quietIfBad) => {
    const row = inp.closest('[data-note]');
    if (!row || inp.disabled || row.classList.contains('tidy-done')) return true;
    if (inp.value === inp.dataset.orig) return true;
    const note = Storage.getNote(row.dataset.note);
    if (!note) return true;
    const a = tidyAnalyse(note.body);
    if (a.kind !== 'ok') return true;
    const got = tidyFromTyped(a, inp.value);
    if (!got) { if (!quietIfBad || inp.value.trim()) showActionToast('Couldn’t read that address'); return false; }
    const before = note.body;
    Storage.updateNote(note.id, tidyBody(note.body, { ...a, streetLine: got.streetLine }, got.cityLine));
    row.classList.add('tidy-done');
    const streetEl = row.querySelector('.tidy-street'); if (streetEl) streetEl.textContent = `${got.streetLine}, ${got.cityLine}`;
    inp.value = got.cityLine; inp.dataset.orig = got.cityLine;
    inp.disabled = true;
    showActionToast(`${customerCrumbLabel(note.customerId)} saved — tap to undo`, () => {
      Storage.updateNote(note.id, before);
      row.classList.remove('tidy-done'); inp.disabled = false; inp.focus();
    });
    return true;
  };
  box.addEventListener('keydown', (e) => {
    const inp = e.target.closest('.tidy-city');
    if (!inp || e.key !== 'Enter') return;
    e.preventDefault();
    if (!saveRow(inp, false)) return;
    const rows = [...box.querySelectorAll('.tidy-city:not(:disabled)')].filter(x => x !== inp);
    if (rows[0]) {
      rows[0].focus(); rows[0].setSelectionRange(rows[0].value.length, rows[0].value.length);
      openMap(rows[0].closest('.tidy-row').querySelector('.tidy-map'));   // the next one's map (v2026.12.12-1943)
    }
  });
  box.addEventListener('focusout', (e) => {
    const inp = e.target.closest('.tidy-city');
    if (inp) saveRow(inp, true);
  });
})();

// ---------- job menu & add to calendar (v2026.10.04-1840) ----------
// A tap on a job opens this for every role: add it to your own calendar,
// directions, and (admins) Edit. iPhone/iPad get a calendar FILE (Apple
// Calendar opens it); Android and computers get a Google Calendar link —
// Google Calendar on Android can't open a calendar file.
function isAppleMobile() {
  return /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
function jobCalendarParts(j) {
  // A customer's own calendar gets who is coming, not their own name (v2026.12.12-1108).
  const title = isCustomerRole() ? `${(Storage.getOrgName() || '').trim() || 'Your contractor'} coming to work` : (jobTitle(j) || 'Job');
  const crew = crewNames(jobCrew(j));
  const notes = [];
  if (crew.length) notes.push(`Crew: ${crew.join(', ')}`);
  if (!isCustomerRole() && j.description) notes.push(j.description);
  const sp = jobSpan(j);
  const d = parseYmd(j.date);
  const at = (min) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, min);
  return {
    title, location: j.address ? navAddress(j.address) : '', notes: notes.join('\n'),
    allDay: !sp,
    start: sp ? at(sp.start) : d,
    end: sp ? at(sp.trueEnd) : new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1),
  };
}
function calStamp(dt, allDay) {
  const p = (n) => String(n).padStart(2, '0');
  const day = `${dt.getFullYear()}${p(dt.getMonth() + 1)}${p(dt.getDate())}`;
  return allDay ? day : `${day}T${p(dt.getHours())}${p(dt.getMinutes())}00`;
}
function googleCalendarUrl(j) {
  const c = jobCalendarParts(j);
  const q = new URLSearchParams({
    action: 'TEMPLATE', text: c.title,
    dates: `${calStamp(c.start, c.allDay)}/${calStamp(c.end, c.allDay)}`,
    details: c.notes, location: c.location,
  });
  try { q.set('ctz', Intl.DateTimeFormat().resolvedOptions().timeZone); } catch (e) {}
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}
function jobIcs(j) {
  const c = jobCalendarParts(j);
  const esc = (v) => String(v || '').replace(/\\/g, '\\\\').replace(/[,;]/g, (m) => '\\' + m).replace(/\r?\n/g, '\\n');
  const now = new Date();
  const utc = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}T${String(now.getUTCHours()).padStart(2, '0')}${String(now.getUTCMinutes()).padStart(2, '0')}00Z`;
  const dt = (k, v) => c.allDay ? `${k};VALUE=DATE:${calStamp(v, true)}` : `${k}:${calStamp(v, false)}`;
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//JobPilot//EN', 'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT', `UID:${j.id}@jobpilot`, `DTSTAMP:${utc}`, dt('DTSTART', c.start), dt('DTEND', c.end),
    `SUMMARY:${esc(c.title)}`,
    ...(c.location ? [`LOCATION:${esc(c.location)}`] : []),
    ...(c.notes ? [`DESCRIPTION:${esc(c.notes)}`] : []),
    'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
}
let jobMenuId = null;
let jobMenuPhones = [];
function openJobMenu(jobId, opts = {}) {
  clearHoldSelection();   // v2026.12.09-1630
  const j = Storage.getJob(jobId);
  const menu = document.getElementById('job-menu');
  if (!j || !menu) return;
  jobMenuId = jobId;
  { // The customer's name opens their screen (v2026.12.13-2304) — for those who can see customers.
    const t = document.getElementById('job-menu-title');
    const label = calHeadLabel(j) || 'Job';
    if (j.customerId && canViewAllRole() && !calAddrFirst(j) && Storage.getCustomer(j.customerId)) {
      t.innerHTML = `<button type="button" class="inv-link job-menu-cust" data-cust="${escapeHtml(j.customerId)}">${escapeHtml(label)}</button>`;
      t.querySelector('button').addEventListener('click', () => { menu.hidden = true; showCustomerNotes(j.customerId); });
    } else t.textContent = label;
  }
  const sp = jobSpan(j);
  const when = shortDate(j.date) + (sp ? ` · ${fmtClock(sp.start)}–${fmtClock(sp.trueEnd % 1440)}` : '');
  const jcrew = jobCrew(j);
  const crew = crewNames(jcrew);
  document.getElementById('job-menu-sub').textContent = [when, calAddrFirst(j) ? jobTitle(j) : (j.address || '')].filter(Boolean).join(' · ');
  // Crew as coloured tags and the whole note (v2026.11.09-1723). Customers never
  // see the note — same rule as the day view.
  const crewEl = document.getElementById('job-menu-crew');
  crewEl.innerHTML = crew.map(n => `<span class="cal-chip" style="${chipStyle(n)}">${escapeHtml(crewChipLabel(jcrew, n, false))}</span>`).join('');
  crewEl.hidden = !crew.length;
  const noteEl = document.getElementById('job-menu-note');
  const note = isCustomerRole() ? '' : (j.description || '').trim();
  noteEl.textContent = note;
  noteEl.hidden = !note;
  // Call: the numbers in the customer's main note, as on the customer screen.
  // Employees can't read that note, so they get the copy saved on the job (v2026.11.16-1833).
  const def = j.customerId ? Storage.getDefaultNoteForCustomer(j.customerId) : null;
  jobMenuPhones = extractContacts(def ? def.body : '').phones;
  if (!jobMenuPhones.length && Array.isArray(j.customerPhones)) jobMenuPhones = j.customerPhones.filter(p => p && p.digits);
  const call = document.getElementById('job-menu-call');
  call.hidden = !jobMenuPhones.length;
  if (jobMenuPhones.length === 1) call.href = `tel:${jobMenuPhones[0].tel}`;
  else call.removeAttribute('href');
  // Text, same numbers (v2026.11.10-2054). A text goes to the number alone, no extension.
  const text = document.getElementById('job-menu-text');
  text.hidden = !jobMenuPhones.length;
  if (jobMenuPhones.length === 1) text.href = `sms:+1${jobMenuPhones[0].digits}`;
  else text.removeAttribute('href');
  const gcal = document.getElementById('job-menu-gcal');
  const ics = document.getElementById('job-menu-ics');
  const apple = isAppleMobile();
  // Phones say "Add to phone calendar"; a computer names Google Calendar. (v2026.12.09-1607)
  gcal.hidden = apple; ics.hidden = !apple;
  if (!apple) { gcal.href = googleCalendarUrl(j); gcal.textContent = isPhoneWidth() ? 'Add to phone calendar' : 'Add to Google Calendar'; }
  const dir = document.getElementById('job-menu-dir');
  dir.hidden = !j.address || j.noWork || isCustomerRole();   // their own place (v2026.12.12-1609)
  if (j.address) dir.href = mapsUrl(j.address);
  document.getElementById('job-menu-day').hidden = !opts.showDay;
  document.getElementById('job-menu-edit').hidden = !isAdminRole();
  { // Booking / Hours & notes (v2026.12.19-1046): the likelier one first — hours once the day has come.
    const hb = document.getElementById('job-menu-hours'), eb = document.getElementById('job-menu-edit');
    const role = Storage.getRole();
    hb.hidden = j.noWork || !(role === 'admin' || role === 'bookkeeper' || role === 'employee');
    if (j.date && j.date <= ymd(new Date())) eb.before(hb); else eb.after(hb);
    hb.innerHTML = 'Hours &amp; notes' + (jobNeedsHours(j) ? ' <span class="hrs-due"></span>' : '');
  }
  document.getElementById('job-menu-duplicate').hidden = !isAdminRole();
  document.getElementById('job-menu-delete').hidden = !isAdminRole();
  menu.hidden = false;
}
(() => {
  const menu = document.getElementById('job-menu');
  if (!menu) return;
  const close = () => { menu.hidden = true; };
  document.getElementById('job-menu-close').addEventListener('click', close);
  menu.addEventListener('click', (e) => { if (e.target === menu) close(); });
  document.getElementById('job-menu-gcal').addEventListener('click', () => setTimeout(close, 0));
  document.getElementById('job-menu-dir').addEventListener('click', () => setTimeout(close, 0));
  // One number dials at once (the href); several open a picker (v2026.11.09-1723).
  const callPick = document.getElementById('job-call');
  const closePick = () => { callPick.hidden = true; };
  document.getElementById('job-call-close').addEventListener('click', closePick);
  callPick.addEventListener('click', (e) => { if (e.target === callPick) closePick(); else if (e.target.closest('a')) setTimeout(closePick, 0); });
  const pickNumber = (title, hrefOf) => (e) => {
    if (jobMenuPhones.length === 1) { setTimeout(close, 0); return; }
    e.preventDefault();
    document.getElementById('job-call-title').textContent = title;
    document.getElementById('job-call-list').innerHTML = jobMenuPhones.map(p =>
      `<a class="secondary setting-wide-btn job-menu-link" href="${escapeHtml(hrefOf(p))}">${escapeHtml(p.display)}</a>`).join('');
    close();
    callPick.hidden = false;
  };
  document.getElementById('job-menu-call').addEventListener('click', pickNumber('Call', p => `tel:${p.tel}`));
  document.getElementById('job-menu-text').addEventListener('click', pickNumber('Text', p => `sms:+1${p.digits}`));
  document.getElementById('job-menu-ics').addEventListener('click', () => {
    const j = Storage.getJob(jobMenuId);
    if (!j) return;
    // Opening the file (not downloading it) is what makes iOS offer "Add to Calendar"
    const url = URL.createObjectURL(new Blob([jobIcs(j)], { type: 'text/calendar;charset=utf-8' }));
    close();
    window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  });
  document.getElementById('job-menu-day').addEventListener('click', () => {
    const j = Storage.getJob(jobMenuId);
    close();
    if (j) showCalendarDay(j.date);
  });
  document.getElementById('job-menu-edit').addEventListener('click', () => {
    const j = Storage.getJob(jobMenuId);
    close();
    if (j) openJobModal(j.id, j.date);
  });
  document.getElementById('job-menu-hours').addEventListener('click', () => {   // v2026.12.19-1046
    const id = jobMenuId;
    close();
    if (id) openJobHours(id);
  });
  // Same as the editor's Duplicate: opens the editor as an unsaved copy (v2026.11.07-0850).
  document.getElementById('job-menu-duplicate').addEventListener('click', () => {
    const j = Storage.getJob(jobMenuId);
    close();
    if (!j) return;
    openJobModal(j.id, j.date);
    const dup = document.getElementById('job-duplicate');
    if (dup && !jobModal.hidden) dup.click();
  });
  document.getElementById('job-menu-delete').addEventListener('click', () => {
    const id = jobMenuId;
    close();
    if (id) deleteJobWithUndo(id);
  });
})();

function openJobModal(jobId, dateStr, opts = {}) {
  if (!jobModal || !isAdminRole()) return;
  jobEditingId = jobId || null;
  jobTitlePrefix = '';
  jobOpenedFromHome = false;
  const job = jobId ? Storage.getJob(jobId) : null;
  document.getElementById('job-date').value = (job && job.date) || dateStr || ymd(new Date());
  document.getElementById('job-start').value = (job && job.start) || '';
  document.getElementById('job-end').value = (job && job.end) || '';
  // The Hours field used to be recomputed from start/end on EVERY open, which
  // silently replaced a number that had been typed by hand — the second half
  // of the night-shift bug. A saved duration now wins; a job without one is
  // still derived. (v2026.09.21-2226)
  const savedDur = job ? Number(job.duration) : NaN;
  if (Number.isFinite(savedDur) && savedDur > 0) setJobDuration(savedDur);
  else if (job) syncDurationFromTimes();
  else {
    // A NEW job starts at the default length (Settings → Jobs, v2026.12.03-2212; was an hour); the end
    // follows once a start is set. A tap on the day view's timeline passes the start it landed on.
    // v2026.12.19-1046: always timed — the tapped time, else after the day's last job, else Settings' default start.
    document.getElementById('job-start').value = opts.start || nextFreeStart(dateStr || ymd(new Date()));
    setJobDuration(defaultJobMinutes() / 60);
    syncEndFromDuration();
  }
  document.getElementById('job-desc').value = (job && job.description) || '';
  document.getElementById('job-address').value = (job && job.address) || '';
  jobChosenCustomer = job && job.customerId
    ? { id: job.customerId, name: job.customerName || customerCrumbLabel(job.customerId) }
    : null;
  renderJobEmployees(jobCrew(job));
  renderJobCustomer('');
  document.getElementById('job-address-wrap').hidden = !jobChosenCustomer && !(job && job.address);
  const delBtn = document.getElementById('job-delete');
  if (delBtn) delBtn.hidden = !job;
  // Duplicate only makes sense for a job that exists — a new one isn't saved yet.
  const dupBtn = document.getElementById('job-duplicate');
  if (dupBtn) dupBtn.hidden = !job;
  { const th = document.getElementById('job-to-hours'); if (th) th.hidden = !job || !!job.noWork; }   // v2026.12.19-1046
  const noWorkBox = document.getElementById('job-nowork');
  if (noWorkBox) noWorkBox.checked = !!(job && job.noWork);
  applyNoWorkState();
  updateJobTitle();
  jobSnapshot = jobFormState();
  jobModal.hidden = false;
  // Size the crew notes now that they can be measured (v2026.09.30-2250).
  requestAnimationFrame(() => {
    document.querySelectorAll('#job-employees [data-crew-note]').forEach(autoGrowNote);
    autoGrowNote(document.getElementById('job-desc'));   // v2026.09.30-2316
  });
}

// A no-work entry has no customer and no address, so those fields are disabled
// while the box is ticked. The TIMES stay live on purpose — a day off is often
// a half day, and leaving them usable is what lets it draw as a block on the
// clock instead of sitting in the "Any time" strip.
function applyNoWorkState() {
  const on = !!(document.getElementById('job-nowork') || {}).checked;
  // Hidden rather than greyed out (v2026.10.03-1734) — a day off has no customer, so the
  // section is just in the way. Save already drops customer and address.
  const section = document.getElementById('job-customer-section');
  if (section) section.hidden = on;
  ['job-customer-search', 'job-address'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.disabled = on;
  });
}
const jobNoWorkBox = document.getElementById('job-nowork');
if (jobNoWorkBox) jobNoWorkBox.addEventListener('change', () => { applyNoWorkState(); updateJobTitle(); });
const jobDateInput = document.getElementById('job-date');
if (jobDateInput) jobDateInput.addEventListener('change', updateJobTitle);

// The crew being edited in the modal, as a working array. Rebuilt from the job
// on open and read back on save — the DOM is never the source of truth, so
// adding the same person twice can't collide on an id or a name key.
let jobCrewDraft = [];

// Height follows content: reset first, because scrollHeight can only GROW while
// an explicit height is set — without the reset a note never shrinks back after
// text is deleted. Capped by .job-crew-note's max-height, past which it scrolls.
function autoGrowNote(el) {
  if (!el) return;
  el.style.height = 'auto';
  // + the border (v2026.09.30-2101): box-sizing is border-box, and scrollHeight leaves the
  // border out, so the box came out a couple of pixels short of its text.
  const border = el.offsetHeight - el.clientHeight;
  el.style.height = (el.scrollHeight + border) + 'px';
}

function renderJobEmployees(crew) {
  jobCrewDraft = crew.map(c => ({ ...c }));
  const ul = document.getElementById('job-employees');
  const addBtn = document.getElementById('job-crew-add-btn');
  if (!ul) return;
  const names = getEmployeeNames();
  if (addBtn) addBtn.hidden = !names.length;

  // Index of the line whose picker should be open. The + adds an UNNAMED line
  // and points this at it, so one tap gets you a row with the list already
  // open instead of a tap to reveal a picker and another to use it.
  let openPicker = -1;

  const draw = () => {
    ul.innerHTML = jobCrewDraft.length
      ? jobCrewDraft.map((c, i) => {
        const nameCell = (!c.name || openPicker === i)
          ? `<select class="signin-input job-crew-pick" data-crew-pick="${i}" aria-label="Choose an employee">
               <option value="">Choose an employee…</option>
               ${names.map(n => `<option value="${escapeHtml(n)}" ${n === c.name ? 'selected' : ''}>${escapeHtml(n)}</option>`).join('')}
             </select>`
          : `<button type="button" class="cal-chip job-crew-name" data-crew-rename="${i}" style="${chipStyle(c.name)}">${escapeHtml(c.name)}</button>`;
        return `<li class="member-item job-crew-row">
          <div class="job-crew-line">
            ${nameCell}
            <input type="number" class="job-emp-hours" data-crew-hours="${i}"
                   min="0" step="0.25" inputmode="decimal" placeholder="hrs"
                   value="${c.hours != null ? c.hours : ''}" aria-label="Hours for ${escapeHtml(c.name || 'this line')}" />
            ${hoursWereChanged(jobEditingId, i, c.name) ? '<span class="hours-dot hours-dot-inline" title="Changed — long-press the hours for history"></span>' : ''}
            <label class="job-crew-bill" title="Billable to the customer">
              <input type="checkbox" data-crew-bill="${i}" ${c.billable ? 'checked' : ''} />
              <span>Billable</span>
            </label>
            ${(c.note || c.showNote) ? '' : `<button type="button" class="job-crew-note-add" data-crew-note-add="${i}">+ note</button>`}
            <button type="button" class="job-crew-del" data-crew-del="${i}" aria-label="Remove this line">✕</button>
          </div>
          ${(c.note || c.showNote) ? `<textarea class="signin-input job-crew-note" data-crew-note="${i}" rows="1"
                 placeholder="Note — travel, warranty, shop…" autocomplete="off"
                 aria-label="Note for this line">${escapeHtml(c.note || '')}</textarea>` : ''}
        </li>`;
      }).join('')
      : `<li class="member-item job-crew-empty">${names.length
          ? 'Nobody on this job yet.'
          : 'Add employees in Settings → Crew first.'}</li>`;

    ul.querySelectorAll('[data-crew-pick]').forEach(sel => {
      sel.addEventListener('change', () => {
        const i = +sel.dataset.crewPick;
        jobCrewDraft[i].name = sel.value;
        openPicker = -1;
        draw();
      });
    });
    // Tapping the chip reopens the picker on that line — the only way back to
    // it once a name is chosen, short of deleting the line and starting again.
    ul.querySelectorAll('[data-crew-rename]').forEach(btn => {
      btn.addEventListener('click', () => { openPicker = +btn.dataset.crewRename; draw(); });
    });
    ul.querySelectorAll('[data-crew-hours]').forEach(inp => {
      // Long-press: this line's hours history, for a saved job (v2026.10.01-2326).
      onLongPress(inp, () => {
        if (!jobEditingId) return;
        const i = +inp.dataset.crewHours;
        inp.blur();
        openHoursHistory(jobEditingId, i, (jobCrewDraft[i] || {}).name);
      });
      inp.addEventListener('input', () => {
        const v = parseFloat(inp.value);
        jobCrewDraft[+inp.dataset.crewHours].hours = Number.isFinite(v) && v > 0 ? v : null;
      });
    });
    ul.querySelectorAll('[data-crew-bill]').forEach(box => {
      box.addEventListener('change', () => {
        jobCrewDraft[+box.dataset.crewBill].billable = box.checked;
      });
    });
    // A textarea since v2026.09.24-2219 — "travel, warranty, shop" is often a
    // sentence, and a one-line box hid everything past the first few words.
    // It starts at one row and grows with the text, capped by CSS max-height.
    ul.querySelectorAll('[data-crew-note]').forEach(inp => {
      autoGrowNote(inp);            // an existing note opens at full height
      inp.addEventListener('input', () => {
        jobCrewDraft[+inp.dataset.crewNote].note = inp.value;
        autoGrowNote(inp);
      });
    });
    // "+ note" (v2026.10.03-1734): the box only appears once wanted. showNote lives on the
    // draft only — saveJob keeps name/hours/billable/note and nothing else.
    ul.querySelectorAll('[data-crew-note-add]').forEach(btn => {
      btn.addEventListener('click', () => {
        const i = +btn.dataset.crewNoteAdd;
        jobCrewDraft[i].showNote = true;
        openPicker = -1;
        draw();
        const box = ul.querySelector(`[data-crew-note="${i}"]`);
        if (box) box.focus();
      });
    });
    ul.querySelectorAll('[data-crew-del]').forEach(btn => {
      btn.addEventListener('click', () => {
        jobCrewDraft.splice(+btn.dataset.crewDel, 1);
        if (openPicker >= jobCrewDraft.length) openPicker = -1;
        draw();   // indices shift, so redraw rather than patch
      });
    });

    // Focus the open picker and, where the browser allows it, drop the list
    // down as well. showPicker throws if the browser judges the call to be
    // outside a user gesture, which is exactly the case a redraw creates.
    if (openPicker >= 0) {
      const sel = ul.querySelector(`[data-crew-pick="${openPicker}"]`);
      if (sel) {
        sel.focus();
        try { sel.showPicker && sel.showPicker(); } catch {}
      }
    }
  };
  draw();

  if (addBtn && !addBtn.dataset.wired) {
    addBtn.dataset.wired = '1';
    addBtn.addEventListener('click', () => {
      // Billable by default: the exception is the exception.
      jobCrewDraft.push({ name: '', hours: null, billable: true, note: '' });
      openPicker = jobCrewDraft.length - 1;
      draw();
    });
  }
}

// How tall the match list can be: whatever is left between the bottom of the
// search field and the bottom of the VISIBLE viewport (visualViewport shrinks
// for the keyboard, innerHeight doesn't), less room for the panel's padding.
// Floor of 120px so it's never a useless sliver on a very short screen.
function customerListMaxHeight(inputRect) {
  const viewH = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
  // A row with an address wraps to two lines, so measure a real one rather
  // than guessing. Aim for five visible matches.
  const row = document.querySelector('#job-customer-list .member-item');
  const rowH = (row && row.getBoundingClientRect().height) || 58;
  const room = (viewH - inputRect.bottom) - 16;   // 16px of breathing room only
  // Five rows when there's space; never taller than the room available; and a
  // floor so a very short screen still shows something usable (it scrolls).
  return Math.max(120, Math.min(rowH * 5, room));
}

// Scroll the modal panel so the customer field sits just under the panel's top
// edge. This is what native pickers do: put the field at the top and let the
// results own the rest of the screen, instead of trying to guess whether there
// is more room above or below.
function liftCustomerField() {
  const input = document.getElementById('job-customer-search');
  const panel = input && input.closest('.modal-panel');
  if (!panel) return;
  const r = input.getBoundingClientRect(), p = panel.getBoundingClientRect();
  const viewH = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
  // Scroll the MINIMUM needed, not all the way to the top. Pinning the field
  // to the panel's edge threw away the context above it even when the matches
  // already had somewhere to go.
  const row = document.querySelector('#job-customer-list .member-item');
  const want = ((row && row.getBoundingClientRect().height) || 58) * 5 + 16;
  const have = (viewH - r.bottom);
  const shortfall = Math.max(0, want - have);
  // Never scroll the field past the panel's top edge.
  const ceiling = (r.top - p.top) - 8;
  const delta = Math.min(shortfall, Math.max(0, ceiling));
  if (delta > 0) {
    // Don't fight the panel: only ever scroll as far as it actually can.
    const max = panel.scrollHeight - panel.clientHeight;
    panel.scrollTop = Math.min(panel.scrollTop + delta, Math.max(0, max));
  }
  const ul = document.getElementById('job-customer-list');
  if (ul && ul.children.length) {
    ul.style.maxHeight = customerListMaxHeight(input.getBoundingClientRect()) + 'px';
  }
}

// ---------- create a customer from a search box ----------
// A customer's NAME is the title (first line) of its default note, so creating
// one "called X" is create + write the title. Used by the Create rows at the
// bottom of both customer search lists.
function createCustomerNamed(name) {
  const { customer, defaultNote } = Storage.createCustomer();
  const clean = (name || '').trim();
  if (clean) Storage.updateNote(defaultNote.id, clean);
  return { customer, defaultNote };
}
// The row itself, so both lists offer the same thing in the same words.
function createCustomerRowHtml(query) {
  const q = (query || '').trim();
  if (!q || !isAdminRole()) return '';
  return `<li class="member-item customer-create-row" data-create-customer="${escapeHtml(q)}">
    <span class="customer-create-plus">+</span>
    <span class="member-email">Create “${escapeHtml(q)}”${similarCustomersHtml(q)}</span>
  </li>`;
}

function renderJobCustomer(filter) {
  const ul = document.getElementById('job-customer-list');
  const chosen = document.getElementById('job-customer-chosen');
  if (!ul) return;
  // Chosen = a chip with ✕, and the search goes away (v2026.10.03-1734). ✕ brings the
  // search back; the address is left as it is until another customer is picked.
  const picker = document.getElementById('job-customer-picker');
  if (picker) picker.hidden = !!jobChosenCustomer;
  chosen.hidden = !jobChosenCustomer;
  chosen.innerHTML = jobChosenCustomer
    ? `<span class="job-cust-chip">${escapeHtml(jobChosenCustomer.name)}<button type="button" class="job-cust-chip-x" aria-label="Choose a different customer">✕</button></span>`
    : '';
  const chipX = chosen.querySelector('.job-cust-chip-x');
  if (chipX) chipX.addEventListener('click', () => {
    jobChosenCustomer = null;
    renderJobCustomer('');
    updateJobTitle();
    const input = document.getElementById('job-customer-search');
    if (input) input.focus();
  });
  updateJobTitle();
  const words = (filter || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  // Nothing typed yet: offer the customers you actually book, so the common
  // case needs no keyboard at all. Ranked by frequency-then-recency; a brand
  // new org has no job history, so fall back to the customer list (already
  // sorted most-recently-touched first). Skipped once a customer is chosen —
  // a live list under "Selected: …" just looks like it didn't take.
  let heading = '';
  let customers;
  if (!words.length) {
    if (jobChosenCustomer) customers = [];
    else {
      const ids = Storage.recentJobCustomerIds(5);
      customers = ids.map(id => Storage.getCustomer(id)).filter(Boolean);
      heading = customers.length ? 'Recent' : '';
      if (!customers.length) {
        customers = Storage.listCustomers().slice(0, 5);
        heading = customers.length ? 'Customers' : '';
      }
    }
  } else {
    customers = Storage.listCustomers().filter(c => {
      const def = Storage.getDefaultNoteForCustomer(c.id);
      const hay = (def ? def.body : '').toLowerCase();
      return words.every(w => hay.includes(w));
    }).slice(0, 8);
  }
  ul.innerHTML = (heading ? `<li class="member-item picker-heading">${heading}</li>` : '') +
    customers.map(c => {
      // Show the address too — two customers can share a surname, and the
      // address is what tells you which one you mean.
      const addr = addressCandidates(c.id)[0] || '';
      return `<li class="member-item job-customer-item" data-id="${escapeHtml(c.id)}">
        <span class="member-email">${escapeHtml(customerCrumbLabel(c.id))}${
          addr ? `<em class="setting-check-hint">${escapeHtml(addr)}</em>` : ''
        }</span>
      </li>`;
    }).join('')
    // Always LAST, and only while something is typed — not just when nothing
    // matched. You often know the customer is new before the list agrees.
    + createCustomerRowHtml(words.length ? (filter || '') : '');
  // The list always sits below the field; what makes it usable is that the
  // field gets lifted to the top of the panel on focus (see liftCustomerField),
  // so everything below it is free space. All that's left here is to stop the
  // list running off the bottom of the visible viewport.
  if (customers.length) {
    requestAnimationFrame(() => {
      const input = document.getElementById('job-customer-search');
      if (!input) return;
      // Lift once, when a result set first appears — re-lifting on every
      // keystroke would make the panel jump while you type.
      if (!ul.dataset.lifted) { ul.dataset.lifted = '1'; liftCustomerField(); }
      ul.style.maxHeight = customerListMaxHeight(input.getBoundingClientRect()) + 'px';
    });
  } else {
    delete ul.dataset.lifted;
  }
  ul.querySelectorAll('[data-create-customer]').forEach(li => {
    li.addEventListener('click', () => {
      const name = li.dataset.createCustomer;
      const { customer } = createCustomerNamed(name);
      // Select it on the job straight away — leaving the modal to go and make a
      // customer is the interruption this row exists to avoid.
      jobChosenCustomer = { id: customer.id, name };
      const input = document.getElementById('job-customer-search');
      if (input) input.value = '';
      renderJobCustomer('');
      const wrap = document.getElementById('job-address-wrap');
      if (wrap) wrap.hidden = false;
    });
  });
  ul.querySelectorAll('.job-customer-item').forEach(li => {
    li.addEventListener('click', () => {
      jobChosenCustomer = { id: li.dataset.id, name: customerCrumbLabel(li.dataset.id) };
      document.getElementById('job-customer-search').value = '';
      const cands = addressCandidates(li.dataset.id);
      const wrap = document.getElementById('job-address-wrap');
      const choices = document.getElementById('job-address-choices');
      const input = document.getElementById('job-address');
      wrap.hidden = false;
      // One candidate is filled in and done. Several need a choice, and none
      // needs saying so — the field is typeable either way, which was true
      // before and simply never announced. (v2026.09.24-2005)
      if (cands.length === 1) { input.value = cands[0]; choices.hidden = true; }
      else if (cands.length > 1) {
        input.value = '';
        choices.innerHTML = '<p class="muted setting-hint job-address-ask">Which address?</p>'
          + cands.map(a => `<button type="button" class="job-address-pick">${escapeHtml(a)}</button>`).join('')
          + '<button type="button" class="job-address-pick job-address-other">Type a different address…</button>';
        choices.hidden = false;
        choices.querySelectorAll('.job-address-pick').forEach(b => {
          b.addEventListener('click', () => {
            if (b.classList.contains('job-address-other')) {
              choices.hidden = true;
              input.value = '';
              input.focus();
              return;
            }
            input.value = b.textContent;
            choices.hidden = true;
          });
        });
        // Three pulses, then it settles. The question is easy to miss under a
        // list of buttons that look like the results you were just tapping.
        const ask = choices.querySelector('.job-address-ask');
        if (ask) { ask.classList.remove('pulse-attn'); void ask.offsetWidth; ask.classList.add('pulse-attn'); }
      } else {
        input.value = '';
        choices.innerHTML = '<p class="muted setting-hint">No address in this customer\u2019s notes \u2014 type one in.</p>';
        choices.hidden = false;
      }
      renderJobCustomer('');
    });
  });
}

// ---------- duration ⇄ start/end ----------
// Duration is NOT stored — it's derived from start and end. Trades think in
// hours ("2.5"), so that's the unit; everything is snapped to quarter hours to
// match the timeline's drag behaviour.
const jobStartEl = document.getElementById('job-start');
const jobEndEl = document.getElementById('job-end');
// The Hours field is a PAIR of selects since v2026.09.24-2121. These two
// functions are the whole interface to it, so everything else still talks in
// plain hours-as-a-number and nothing had to learn about the widget.
//
// Quarter hours only, which costs nothing: syncDurationFromTimes already
// rounded to `Math.round(h * 4) / 4` before this existed, and drag, resize and
// the timeline all snap the same way. A duration saved by an older build that
// is not a quarter is shown at the nearest one.
const jobDurH = document.getElementById('job-dur-h');
const jobDurM = document.getElementById('job-dur-m');
if (jobDurH) {
  // '' is the EMPTY state — "no duration set" — which 0h 00m cannot mean,
  // because 0:30 is a real half-hour job.
  jobDurH.innerHTML = '<option value="">\u2014</option>'
    + Array.from({ length: 24 }, (_, h) => `<option value="${h}">${h}</option>`).join('');
}
function getJobDuration() {
  if (!jobDurH || jobDurH.value === '') return null;
  const h = Number(jobDurH.value) || 0;
  const m = Number(jobDurM && jobDurM.value) || 0;
  const total = h + m / 60;
  return total > 0 ? Math.round(total * 100) / 100 : null;
}
function setJobDuration(hours) {
  if (!jobDurH || !jobDurM) return;
  if (!Number.isFinite(hours) || hours <= 0) { jobDurH.value = ''; jobDurM.value = '0'; return; }
  const quarters = Math.round(hours * 4);
  jobDurH.value = String(Math.min(23, Math.floor(quarters / 4)));
  jobDurM.value = String((quarters % 4) * 15);
}

// An end before the start is read as finishing after midnight rather than as
// an error, so 8:04 PM to 8:53 AM is 12.8 hours instead of nothing at all
// (v2026.09.21-2226). Equal times are still no length.
function durationFromTimes() {
  const DAY = 24 * 60;
  const s = minutesFromHHMM(jobStartEl.value);
  let e = minutesFromHHMM(jobEndEl.value);
  if (s == null || e == null || e === s) return null;
  if (e < s) e += DAY;
  return (e - s) / 60;
}
function syncDurationFromTimes() {
  setJobDuration(durationFromTimes());
}
function syncEndFromDuration() {
  const s = minutesFromHHMM(jobStartEl.value);
  const h = getJobDuration();
  if (s == null || !Number.isFinite(h) || h <= 0) return;
  jobEndEl.value = hhmmFromMinutes(s + snapMinutes(h * 60));
}
if (jobStartEl) jobStartEl.addEventListener('change', () => {
  // Moving the start keeps the length and shifts the end — same as dragging a
  // block on the timeline. With no duration set, just refresh it.
  if (getJobDuration() != null) syncEndFromDuration();
  else syncDurationFromTimes();
});
if (jobEndEl) jobEndEl.addEventListener('change', syncDurationFromTimes);
[jobDurH, jobDurM].forEach(sel => {
  if (sel) sel.addEventListener('change', syncEndFromDuration);
});

const jobCustomerSearch = document.getElementById('job-customer-search');
if (jobCustomerSearch) jobCustomerSearch.addEventListener('input', () => renderJobCustomer(jobCustomerSearch.value));
if (jobCustomerSearch) {
  // On iOS the focus event fires BEFORE the keyboard is up, so a focus-only
  // lift measures the full-height viewport and lands in the wrong place. The
  // visualViewport resize that follows is the one that gets it right, so we
  // listen to both — debounced, since it fires on every frame of the keyboard
  // animation.
  jobCustomerSearch.addEventListener('focus', () => {
    // Grow the sheet to the full visible viewport while you're picking, so the
    // matches have room. It shrinks back to fit its content on blur.
    const panel = jobCustomerSearch.closest('.modal-panel');
    if (panel) panel.classList.add('modal-panel-tall');
    requestAnimationFrame(liftCustomerField);
  });
  jobCustomerSearch.addEventListener('blur', () => {
    const panel = jobCustomerSearch.closest('.modal-panel');
    // Delayed: a tap on a result blurs the field before the click lands, and
    // resizing the panel mid-tap would move the row out from under the finger.
    setTimeout(() => {
      if (document.activeElement !== jobCustomerSearch && panel) {
        panel.classList.remove('modal-panel-tall');
      }
    }, 150);
  });
  if (window.visualViewport) {
    let liftTimer = null;
    window.visualViewport.addEventListener('resize', () => {
      if (document.activeElement !== jobCustomerSearch) return;
      clearTimeout(liftTimer);
      liftTimer = setTimeout(liftCustomerField, 100);
    });
  }
}
// Keyboard over a job field (v2026.10.28-2308). The sheet shrinks to the visible
// viewport a moment AFTER the keyboard opens (--app-vh follows visualViewport),
// so the browser's own scroll-into-view lands on the old, taller sheet and the
// field ends up behind the keyboard or the Save/Cancel bar. Re-check once the
// keyboard has settled and scroll the sheet just enough to show the field
// above the bar. The customer search has its own lift (liftCustomerField).
function keepJobFieldVisible() {
  const el = document.activeElement;
  const modal = document.getElementById('job-modal');
  if (!el || !modal || modal.hidden || !modal.contains(el)) return;
  if (el.id === 'job-customer-search' || !el.matches('input, textarea, select, [contenteditable]')) return;
  const panel = el.closest('.modal-panel');
  if (!panel) return;
  const vv = window.visualViewport;
  const viewBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  const bar = panel.querySelector('.job-action-bar');
  const barTop = bar ? bar.getBoundingClientRect().top : viewBottom;
  const bottom = Math.min(viewBottom, barTop) - 12;
  const top = panel.getBoundingClientRect().top + 8;
  const r = el.getBoundingClientRect();
  let delta = 0;
  if (r.bottom > bottom) delta = r.bottom - bottom;
  else if (r.top < top) delta = r.top - top;
  if (delta) panel.scrollTop += delta;
}
(() => {
  const modal = document.getElementById('job-modal');
  if (!modal) return;
  modal.addEventListener('focusin', () => {
    requestAnimationFrame(keepJobFieldVisible);
    setTimeout(keepJobFieldVisible, 350);    // keyboard open, sheet resized
    setTimeout(keepJobFieldVisible, 700);    // slow keyboards
  });
  if (window.visualViewport) {
    let t = null;
    window.visualViewport.addEventListener('resize', () => {
      if (modal.hidden) return;
      clearTimeout(t);
      t = setTimeout(keepJobFieldVisible, 100);
    });
  }
})();
const jobClose = document.getElementById('job-close');
if (jobClose) jobClose.addEventListener('click', requestCloseJobModal);
// Description grows with its text, capped by CSS (v2026.09.30-2316).
const jobDescEl = document.getElementById('job-desc');
if (jobDescEl) jobDescEl.addEventListener('input', () => autoGrowNote(jobDescEl));
const jobCancel = document.getElementById('job-cancel');
if (jobCancel) jobCancel.addEventListener('click', requestCloseJobModal);
if (jobModal) jobModal.addEventListener('click', (e) => { if (e.target === jobModal) requestCloseJobModal(); });

const jobSave = document.getElementById('job-save');
if (jobSave) jobSave.addEventListener('click', async () => {
  const date = document.getElementById('job-date').value;
  if (!date) { showAlert('A job needs a date.', 'Nothing saved'); return; }
  // jobCrewDraft is the live list; the derived fields follow from it.
  const crew = jobCrewDraft.filter(c => c && c.name);
  const { employeeNames: names, employeeHours } = crewLegacyFields(crew);
  const noWork = !!(document.getElementById('job-nowork') || {}).checked;
  await Storage.saveJob({
    employeeHours,
    id: jobEditingId,
    date,
    start: document.getElementById('job-start').value,
    end: document.getElementById('job-end').value,
    duration: getJobDuration(),
    description: document.getElementById('job-desc').value,
    employeeNames: names,
    crew,
    noWork,
    // Ticking the box after a customer was chosen would otherwise leave the
    // old one on the record, invisible but still there.
    customerId: noWork ? null : (jobChosenCustomer ? jobChosenCustomer.id : null),
    customerName: noWork ? '' : (jobChosenCustomer ? jobChosenCustomer.name : ''),
    address: noWork ? '' : document.getElementById('job-address').value,
  });
  jobModal.hidden = true;
  calCursor = parseYmd(date);
  if (calendarDayView.classList.contains('active')) { calSelectedDate = date; renderCalendarDay(); }
  else renderCalendar();
  // Made from Home: stay there, and offer the way to it rather than dragging
  // you off to the calendar (v2026.10.03-2008).
  if (jobOpenedFromHome) {
    jobOpenedFromHome = false;
    showActionToast('Job saved — tap to see it in the calendar', () => showCalendarDay(date));
  }
});
// Duplicate: keep everything on screen, drop the id so Save writes a NEW job,
// and move the date on a day. Nothing is written until Save, so the original is
// untouched and the date can still be changed first.
const jobDuplicate = document.getElementById('job-duplicate');
if (jobDuplicate) jobDuplicate.addEventListener('click', () => {
  if (!jobEditingId) return;
  jobEditingId = null;
  const dateEl = document.getElementById('job-date');
  if (dateEl && dateEl.value) dateEl.value = shiftYmd(dateEl.value, 1);
  jobTitlePrefix = 'Copy · ';
  updateJobTitle();
  // Hours are what someone actually WORKED on that day — a copy is a new day
  // nobody has worked yet. Crew, notes and billable carry over. (v2026.10.01-1646)
  renderJobEmployees(jobCrewDraft.map(c => ({ ...c, hours: null })));
  requestAnimationFrame(() => {
    document.querySelectorAll('#job-employees [data-crew-note]').forEach(autoGrowNote);
  });
  jobDuplicate.hidden = true;
  const delBtn = document.getElementById('job-delete');
  if (delBtn) delBtn.hidden = true;
  if (dateEl) { dateEl.focus(); }
});

const jobDelete = document.getElementById('job-delete');
if (jobDelete) jobDelete.addEventListener('click', async () => {
  if (!jobEditingId) return;
  // No "Delete this job?" (v2026.10.03-1749): it goes at once, and the bubble undoes it.
  // The whole record is kept, so undo puts back the same id, crew, hours and
  // hours history.
  jobModal.hidden = true;
  await deleteJobWithUndo(jobEditingId);
});
// Shared by the editor and the job menu (v2026.11.07-0850).
async function deleteJobWithUndo(jobId) {
  const gone = Storage.getJob(jobId);
  await Storage.deleteJob(jobId);
  const redraw = () => { if (calendarDayView.classList.contains('active')) renderCalendarDay(); else renderCalendar(); };
  redraw();
  if (gone) showActionToast('Job deleted — tap to undo', async () => {
    await Storage.saveJob({ ...gone, crew: (gone.crew || []).map(c => ({ ...c })) });
    redraw();
  });
}
// The calendar + (v2026.12.17-2120): an admin chooses New job or New bill; a bookkeeper's + is New bill.
[['cal-fab', 'cal-fab-menu', () => ymd(calCursor)], ['cal-day-fab', 'calday-fab-menu', () => calSelectedDate || ymd(new Date())]].forEach(([fabId, menuId, dateOf]) => {
  const fab = document.getElementById(fabId), menu = document.getElementById(menuId);
  if (!fab) return;
  fab.addEventListener('click', (e) => {
    if (!isAdminRole()) { if (isBookkeeperRole()) openBillModal(null, dateOf()); return; }
    e.stopPropagation();
    if (menu) menu.hidden = !menu.hidden; else openJobModal(null, dateOf());
  });
  if (menu) menu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-new]');
    if (!b) return;
    menu.hidden = true;
    if (b.dataset.new === 'bill') openBillModal(null, dateOf()); else openJobModal(null, dateOf());
  });
});
// ⋯ › Show bills (v2026.12.17-2120) — both calendar menus; shown to admins and bookkeepers as the menu opens.
[['cal-more-btn', 'cal-bills-btn'], ['calday-more-btn', 'calday-bills-btn']].forEach(([moreId, btnId]) => {
  const more = document.getElementById(moreId), b = document.getElementById(btnId);
  if (!more || !b) return;
  more.addEventListener('click', () => { b.hidden = !canBills(); b.textContent = (showBillsOn() ? '✓ ' : '') + 'Show bills'; });
  b.addEventListener('click', () => {
    try { localStorage.setItem('na-show-bills', showBillsOn() ? '0' : '1'); } catch (e) {}
    pushUserPrefs();
    if (calendarDayView && calendarDayView.classList.contains('active')) renderCalendarDay(); else renderCalendar();
  });
});
// The bill window (v2026.12.17-2120; repeats and Mark paid v2026.12.19-0922). ✕, a tap outside, Back and Save all
// keep what's typed. On a repeating bill a change applies to JUST THIS ONE or ALL OF THEM: Save
// asks (a small menu — a choice, not a confirm); ✕/outside/Back make it this one only and the
// bubble offers "all of them" instead. Mark paid acts at once, with its bubble.
var billOpen = false, billCtx = null;
const $b = (id) => document.getElementById(id);
function billRepeatForm() {
  const every = $b('bill-repeat').value;
  if (every === 'none') return { every: 'none' };
  const r = { every, until: $b('bill-until').value || '' };
  if (every === 'month') {
    r.rule = $b('bill-rule').value;
    r.day = Math.min(31, Math.max(1, parseInt($b('bill-day').value, 10) || parseYmd($b('bill-date').value || ymd(new Date())).getDate()));
    r.nth = Number($b('bill-nth').value) || 1;
    r.weekday = Number($b('bill-weekday').value) || 0;
  }
  return r;
}
function billReadForm() {
  const raw = $b('bill-amount').value.replace(/[$,\s]/g, '');
  return {
    supplier: $b('bill-supplier').value.trim(),
    amount: raw === '' ? '' : (Number.isFinite(parseFloat(raw)) ? Math.round(parseFloat(raw) * 100) / 100 : ''),
    date: $b('bill-date').value || ymd(new Date()),
    note: $b('bill-note').value.trim(),
    repeat: billRepeatForm(),
  };
}
function billSyncRepeatUI(prefill) {
  const every = $b('bill-repeat').value;
  const due = parseYmd($b('bill-date').value || ymd(new Date()));
  $b('bill-month-rule').hidden = every !== 'month';
  $b('bill-until-wrap').hidden = every === 'none';
  if (every === 'month' && prefill) {
    if (!$b('bill-day').value) $b('bill-day').value = due.getDate();
    $b('bill-weekday').value = String(due.getDay());
    $b('bill-nth').value = String(Math.min(5, Math.ceil(due.getDate() / 7)));
  }
  const rule = $b('bill-rule').value;
  $b('bill-day-wrap').hidden = every !== 'month' || !['day', 'dayBefore', 'dayAfter'].includes(rule);
  $b('bill-nth-wrap').hidden = every !== 'month' || rule !== 'nth';
  // The next few dates, so a rule can be checked at a glance.
  const next = $b('bill-next');
  if (every === 'none') { next.textContent = ''; return; }
  const start = $b('bill-date').value || ymd(new Date());
  const occ = billOccs({ date: start, repeat: billRepeatForm() }, start, shiftYmd(start, 800)).slice(0, 4);
  next.textContent = occ.length ? 'Next: ' + occ.map(o => parseYmd(o.date).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })).join(' · ') : '';
}
function openBillModal(id, date, key) {
  if (!canBills()) return;
  const m = $b('bill-modal');
  if (!m) return;
  const b = id ? Storage.getBill(id) : null;
  const k = b ? (key || (billRepeating(b) ? null : 'once')) : null;
  const v = b ? { ...b, ...((k && (b.over || {})[k]) || {}), date: date || b.date } : null;
  const rp = b && b.repeat ? b.repeat : { every: 'none' };
  $b('bill-modal-title').textContent = b ? (billRepeating(b) ? 'Bill (repeats)' : 'Bill') : 'New bill';
  $b('bill-supplier').value = v ? (v.supplier || '') : '';
  $b('bill-amount').value = v && v.amount !== '' && v.amount !== undefined && Number.isFinite(Number(v.amount)) ? String(v.amount) : '';
  $b('bill-date').value = v ? (v.date || '') : (date || ymd(new Date()));
  $b('bill-note').value = v ? (v.note || '') : '';
  $b('bill-repeat').value = rp.every || 'none';
  $b('bill-until').value = rp.until || '';
  $b('bill-rule').value = rp.rule || 'day';
  $b('bill-day').value = rp.day ? String(rp.day) : '';
  $b('bill-nth').value = String(rp.nth || 1);
  $b('bill-weekday').value = String(rp.weekday || 0);
  billSyncRepeatUI(!rp.rule);
  billCtx = b ? { id: b.id, key: k, orig: billReadForm() } : { id: null };
  $b('bill-delete').hidden = !b;
  $b('bill-paid').hidden = !b || !k;
  $b('bill-paid').textContent = b && k && (b.paid || {})[k] ? 'Mark unpaid' : 'Mark paid';
  billOpen = true;
  m.hidden = false;
  invGrowWatch(m);
  if (!b) setTimeout(() => $b('bill-supplier').focus(), 50);
}
// The two ways a change lands, worked out from the bill as it was (prev).
function billApplyOne(prev, f, ctx) {
  const o = {};
  ['supplier', 'amount', 'note', 'date'].forEach(x => { if (f[x] !== ctx.orig[x]) o[x] = f[x]; });
  const over = { ...(prev.over || {}) };
  over[ctx.key] = { ...(over[ctx.key] || {}), ...o };
  return { ...prev, over };
}
function billApplyAll(prev, f, ctx) {
  const next = { ...prev, supplier: f.supplier, amount: f.amount, note: f.note, repeat: f.repeat };
  if (f.date !== ctx.orig.date) next.date = shiftYmd(prev.date, Math.round((parseYmd(f.date) - parseYmd(ctx.orig.date)) / 864e5));
  // This one's own changes to the same boxes give way to the new values for all.
  const over = { ...(prev.over || {}) };
  if (over[ctx.key]) {
    const keep = { ...over[ctx.key] };
    ['supplier', 'amount', 'note', 'date'].forEach(x => { if (f[x] !== ctx.orig[x]) delete keep[x]; });
    if (Object.keys(keep).length) over[ctx.key] = keep; else delete over[ctx.key];
  }
  next.over = over;
  return next;
}
// A small choice menu by a button (a ONE MENU AT A TIME menu: a tap outside only closes it).
function showChoiceMenu(anchor, items) {
  let m = $b('choice-menu');
  if (!m) { m = document.createElement('div'); m.id = 'choice-menu'; m.className = 'editor-more-dropdown choice-menu'; m.hidden = true; document.body.appendChild(m); }
  m.innerHTML = items.map((it, i) => `<button type="button" class="editor-more-item${it.danger ? ' danger-item' : ''}" data-i="${i}">${escapeHtml(it.label)}</button>`).join('');
  const r = anchor.getBoundingClientRect();
  m.style.top = Math.max(8, r.top - 8 - 44 * items.length) + 'px';
  m.style.right = Math.max(8, window.innerWidth - r.right) + 'px';
  m.hidden = false;
  m.onclick = (e) => { const b = e.target.closest('[data-i]'); if (!b) return; m.hidden = true; items[+b.dataset.i].fn(); };
}
function billHide() { billOpen = false; const m = $b('bill-modal'); if (m) m.hidden = true; }
function billCloseSaving(via) {
  const m = $b('bill-modal');
  if (!m || !billOpen) return;
  const f = billReadForm(), ctx = billCtx || { id: null };
  if (!ctx.id) {
    billHide();
    if (!f.supplier && f.amount === '' && !f.note) return;   // nothing typed
    Storage.saveBill({ supplier: f.supplier, amount: f.amount, date: f.date, note: f.note, repeat: f.repeat });
    return;
  }
  const prev = Storage.getBill(ctx.id);
  if (!prev) { billHide(); return; }
  const changed = ['supplier', 'amount', 'note', 'date'].some(x => f[x] !== ctx.orig[x]) || JSON.stringify(f.repeat) !== JSON.stringify(ctx.orig.repeat);
  if (!changed) { billHide(); return; }
  const copy = JSON.parse(JSON.stringify(prev));
  if (!billRepeating(prev) || !ctx.key) {
    billHide();
    Storage.saveBill({ ...prev, supplier: f.supplier, amount: f.amount, date: f.date, note: f.note, repeat: f.repeat });
    return;
  }
  if (via === 'save') {
    showChoiceMenu($b('bill-save'), [
      { label: 'Just this one', fn: () => { billHide(); Storage.saveBill(billApplyOne(prev, f, ctx)); showActionToast('Changed this one — tap to undo', () => Storage.saveBill(copy)); } },
      { label: 'All of them', fn: () => { billHide(); Storage.saveBill(billApplyAll(prev, f, ctx)); showActionToast('Changed all of them — tap to undo', () => Storage.saveBill(copy)); } },
    ]);
    return;
  }
  billHide();
  Storage.saveBill(billApplyOne(prev, f, ctx));
  showActionToast('Changed this one only — tap to change all of them', () => Storage.saveBill(billApplyAll(copy, f, ctx)));
}
(() => {
  const m = $b('bill-modal');
  if (!m) return;
  $b('bill-close').addEventListener('click', () => billCloseSaving('close'));
  $b('bill-save').addEventListener('click', () => billCloseSaving('save'));
  m.addEventListener('click', (e) => { if (e.target === m) billCloseSaving('close'); });
  // Back closes the window too (the modal history handling) — keep what was typed then as well.
  new MutationObserver(() => { if (m.hidden && billOpen) billCloseSaving('close'); }).observe(m, { attributes: true, attributeFilter: ['hidden'] });
  ['bill-repeat', 'bill-rule', 'bill-day', 'bill-nth', 'bill-weekday', 'bill-until', 'bill-date'].forEach(id => {
    const el = $b(id);
    if (el) el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => billSyncRepeatUI(id === 'bill-repeat'));
  });
  $b('bill-paid').addEventListener('click', () => {
    const ctx = billCtx;
    const b = ctx && ctx.id ? Storage.getBill(ctx.id) : null;
    if (!b || !ctx.key) return;
    const copy = JSON.parse(JSON.stringify(b));
    const paid = { ...(b.paid || {}) };
    const nowPaid = !paid[ctx.key];
    if (nowPaid) paid[ctx.key] = ymd(new Date()); else delete paid[ctx.key];
    Storage.saveBill({ ...b, paid });
    $b('bill-paid').textContent = nowPaid ? 'Mark unpaid' : 'Mark paid';
    showActionToast(nowPaid ? 'Marked paid — tap to undo' : 'Marked unpaid — tap to undo', () => {
      Storage.saveBill(copy);
      if (billOpen && billCtx && billCtx.id === copy.id) $b('bill-paid').textContent = (copy.paid || {})[ctx.key] ? 'Mark unpaid' : 'Mark paid';
    });
  });
  $b('bill-delete').addEventListener('click', () => {
    const ctx = billCtx;
    const gone = ctx && ctx.id ? Storage.getBill(ctx.id) : null;
    if (!gone) { billHide(); return; }
    const copy = JSON.parse(JSON.stringify(gone));
    const all = () => { billHide(); Storage.deleteBill(gone.id); showActionToast('Bill deleted — tap to undo', () => Storage.saveBill(copy)); };
    if (!billRepeating(gone) || !ctx.key) { all(); return; }
    showChoiceMenu($b('bill-delete'), [
      { label: 'Just this one', danger: true, fn: () => {
        billHide();
        Storage.saveBill({ ...gone, skip: [...new Set([...(gone.skip || []), ctx.key])] });
        showActionToast('This one deleted — tap to undo', () => Storage.saveBill(copy));
      } },
      { label: 'All of them', danger: true, fn: all },
    ]);
  });
})();

// ---------- price table ----------
// Rows = items, columns = vendors. A cell shows the newest entry's price and
// an availability dot; tap to enter a new price inline, long-press for the
// full history. Data lives one doc per row (see storage.js).
const priceView = document.getElementById('price-view');
const priceTableEl = document.getElementById('price-table');
// "Jul 20", with the year only when it isn't this one — keeps the column narrow
function shortDate(iso) {
  if (!iso) return '';
  const d = parseYmd(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const opts = d.getFullYear() === new Date().getFullYear()
    ? { month: 'short', day: 'numeric' }
    : { month: 'short', day: 'numeric', year: '2-digit' };
  return d.toLocaleDateString([], opts);
}
const AVAIL_LABELS = { yes: 'Available', no: 'Not available', soon: 'Available in 2–3 days', later: 'Available in more than 3 days' };
let priceZoom = parseFloat(localStorage.getItem('na-price-zoom') || '1') || 1;
let openCellKey = null; // "itemId|vendorId" currently in edit mode

function showPriceTable() {
  if (!isFeatureOn('price')) { goHome(); return; }   // switched off in Features (v2026.10.02-1840)
  hideAllScreens();
  priceView.classList.add('active');
  renderCrumbs('crumbs-price', [{ label: 'Home', go: 'home' }, { label: 'Price Table' }]);
  Storage.ensurePriceItems();   // rows listener starts on first visit (v2026.10.12)
  renderPriceTable();
  restoreScroll('price');
  // Draw from cache first (instant), then make sure the live listeners are
  // really connected. A reconnect resumes from where they left off, so it costs
  // only the rows that changed — the old full re-read of the table on every
  // visit was dropped v2026.10.12. Throttled inside Storage.
  Storage.reconnect();
  checkDeployedVersion();   // not only the home screen (v2026.09.24-2031)
  if (!handlingPopstate) history.pushState({ screen: 'price' }, '');
}

// Lowest CURRENT price in a row, ignoring vendors whose latest entry says the
// item isn't available (a price you can't buy at isn't the best price) and
// entries with no figure at all. Returns null when nothing is comparable or
// when several vendors tie — a tie has no single "best", and marking them all
// would just be noise.
function cheapestVendorId(item, vendors) {
  let bestId = null, best = Infinity, ties = 0;
  for (const v of vendors) {
    const e = Storage.latestPriceEntry(item, v.id);
    if (!e || e.avail === 'no' || e.price == null || e.price === '') continue;
    const p = Number(e.price);
    if (!Number.isFinite(p)) continue;
    if (p < best) { best = p; bestId = v.id; ties = 1; }
    else if (p === best) ties++;
  }
  return ties === 1 ? bestId : null;
}

function priceCellHtml(item, vendor, canEdit, isCheapest) {
  const key = `${item.id}|${vendor.id}`;
  const latest = Storage.latestPriceEntry(item, vendor.id);
  if (openCellKey === key && canEdit) {
    // Opening a cell ADDS a price (v2026.10.03-1548). Price and availability are
    // prefilled from the newest entry (v2026.09.21-2226 — blank read as "tapping
    // wipes it"), but the DATE is today's and the button says Add price: with
    // the old date and a Save button it looked like editing the current price.
    // The newest entry is spelled out on a "Last:" line instead. A wrong entry
    // is fixed by deleting it in the long-press history.
    // ymd() is LOCAL — toISOString() gave tomorrow's date in a Pacific evening.
    const today = ymd(new Date());
    const curPrice = (latest && latest.price != null && latest.price !== '') ? String(latest.price) : '';
    const curDate = today;
    const curAvail = (latest && latest.avail) || 'yes';
    const AVAIL_WORD = { yes: 'Available', soon: '2–3 days', later: 'Longer', no: 'Not available' };
    const lastLine = latest
      ? `<div class="price-last">Last: ${escapeHtml(curPrice ? Number(latest.price).toFixed(2) : 'no price')} · ${escapeHtml(shortDate(latest.date))} · ${escapeHtml(AVAIL_WORD[latest.avail] || 'Available')}</div>`
      : '';
    const sel = (v) => curAvail === v ? ' selected' : '';
    return `<td class="price-cell price-cell-editing" data-key="${key}">
      ${lastLine}
      <input class="price-input" type="number" inputmode="decimal" step="0.01" placeholder="Price" value="${escapeHtml(curPrice)}" />
      <input class="price-date" type="date" value="${escapeHtml(curDate)}" />
      <select class="price-avail">
        <option value="yes"${sel('yes')}>Available</option>
        <option value="soon"${sel('soon')}>2–3 days</option>
        <option value="later"${sel('later')}>Longer</option>
        <option value="no"${sel('no')}>Not available</option>
      </select>
      <div class="price-cell-actions">
        <button class="price-save" type="button">Add price</button>
        <button class="price-cancel" type="button">Cancel</button>
      </div>
    </td>`;
  }
  let inner = '<span class="price-empty">–</span>';
  if (latest) {
    const noPrice = latest.price == null || latest.price === '';
    const priceTxt = noPrice ? '—' : Number(latest.price).toFixed(2);
    let cls = latest.avail === 'no' ? 'price-value price-unavailable' : 'price-value';
    if (isCheapest) cls += ' price-best';
    const badge = isCheapest ? '<span class="price-best-badge" title="Lowest price available">✓</span>' : '';
    // Price on top; availability and the date it was quoted underneath, so the
    // column stays narrow and the number is what you read first.
    inner = `<div class="price-top"><span class="${cls}">${escapeHtml(priceTxt)}</span>${badge}</div>`
      + `<div class="price-sub"><span class="avail-dot avail-${escapeHtml(latest.avail || 'yes')}" title="${escapeHtml(AVAIL_LABELS[latest.avail] || '')}"></span>`
      + `<span class="price-date">${escapeHtml(shortDate(latest.date))}</span></div>`;
  }
  return `<td class="price-cell" data-key="${key}">${inner}</td>`;
}

// Close the open price cell without saving — used by Cancel, Escape, and a tap
// outside the cell.
function cancelPriceEdit() {
  detachOutsidePriceTap();
  openCellKey = null;
  renderPriceTable();
}
// Firing on pointerDOWN made the table impossible to scroll with a cell open:
// the moment a finger touched, it counted as "tapped outside". Judge on
// RELEASE instead — a tap is a short press that barely moved; anything longer
// or further is a scroll and leaves the editor alone.
//
// Shared with the hours grid (v2026.08.01-0707): both are tables where one cell
// is open at a time, and getting "was that a tap or a scroll?" right on a phone
// took enough tuning that a second copy would only rot. The differences are
// passed in, not branched on.
const TAP_SLOP_PX = 8;
const TAP_MAX_MS = 500;
function makeOutsideTapWatcher({ isOpen, editingSelector, cellSelector, guard, onCell, onOutside }) {
  let start = null;
  const down = (e) => { start = { x: e.clientX, y: e.clientY, t: Date.now() }; };
  const up = (e) => {
    if (!isOpen()) { api.detach(); return; }
    if (guard && guard()) { start = null; return; }
    const s = start;
    start = null;
    if (!s) return;
    const moved = Math.hypot(e.clientX - s.x, e.clientY - s.y);
    if (moved > TAP_SLOP_PX || Date.now() - s.t > TAP_MAX_MS) return;   // a drag
    if (e.target.closest && e.target.closest(editingSelector)) return;  // inside the cell
    // Tapping a DIFFERENT cell should move there in one tap. Re-rendering
    // replaces the DOM, so the follow-up click would never land — open the new
    // cell here instead of waiting for it.
    const other = e.target.closest ? e.target.closest(cellSelector) : null;
    if (other && onCell && onCell(other)) { api.detach(); return; }
    onOutside();
  };
  const api = {
    attach() {
      document.addEventListener('pointerdown', down, true);
      document.addEventListener('pointerup', up, true);
    },
    detach() {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointerup', up, true);
      start = null;
    },
  };
  return api;
}
const priceOutsideTap = makeOutsideTapWatcher({
  isOpen: () => !!openCellKey,
  editingSelector: '.price-cell-editing',
  cellSelector: '.price-cell',
  guard: () => pinchJustHappened(),
  onCell: (other) => {
    if (!other.dataset.key || !Storage.canEditPriceTable()) return false;
    openCellKey = other.dataset.key;
    renderPriceTable();
    focusOpenPriceCell();
    return true;
  },
  onOutside: () => cancelPriceEdit(),
});
function attachOutsidePriceTap() { priceOutsideTap.attach(); }
function detachOutsidePriceTap() { priceOutsideTap.detach(); }

// --- A: bring the open cell (and its stacked fields) to the top, clear of the
// keyboard, instead of leaving it wherever it happened to be.
function focusOpenPriceCell() {
  const cell = priceTableEl ? priceTableEl.querySelector('.price-cell-editing') : null;
  const scroller = document.getElementById('price-scroll');
  if (!cell || !scroller) return;
  requestAnimationFrame(() => {
    const c = cell.getBoundingClientRect();
    const s = scroller.getBoundingClientRect();
    const headH = 34;  // roughly the sticky vendor row
    scroller.scrollTop += (c.top - s.top) - headH;
    // and nudge sideways if the column is half off the edge
    if (c.left < s.left) scroller.scrollLeft += (c.left - s.left) - 8;
    else if (c.right > s.right) scroller.scrollLeft += (c.right - s.right) + 8;
    const input = cell.querySelector('.price-input');
    // We have already scrolled it into place; don't let iOS scroll it again.
    if (input) input.focus({ preventScroll: true });
    // …and once the keyboard is up, the box AND its buttons stay above it (v2026.12.11-1625).
    const ensure = () => {
      if (!cell.isConnected) return;
      const cc = cell.getBoundingClientRect();
      const vv = window.visualViewport;
      const sb = scroller.getBoundingClientRect();
      const bottom = Math.min(vv ? vv.offsetTop + vv.height : window.innerHeight, sb.bottom);
      if (cc.bottom > bottom - 8) scroller.scrollTop += cc.bottom - bottom + 12;
    };
    setTimeout(ensure, 350);
    setTimeout(ensure, 800);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', ensure);
      setTimeout(() => window.visualViewport.removeEventListener('resize', ensure), 1600);
    }
  });
}

// Sort mode for the price rows. '' = the manual order you dragged them into;
// 'latest' = whatever was priced most recently at the top. Per DEVICE, like
// the zoom — a way of looking at the table, not a property of it.
// '' = Custom (the saved order), 'az' = by name, 'latest' = most recently priced.
// Both sorts are view-only and per device; neither touches the saved order.
let priceSort = ['latest', 'az'].includes(localStorage.getItem('na-price-sort')) ? localStorage.getItem('na-price-sort') : '';
// When a row was last given a price, across ALL vendors. `added` is the moment
// it was typed; `date` (the day the price is FOR) is the fallback for rows
// imported from CSV, which carry no `added`.
function priceItemLastTouched(item) {
  let best = '';
  const cells = (item && item.cells) || {};
  Object.keys(cells).forEach(vid => {
    (cells[vid] || []).forEach(e => {
      const t = e.added || (e.date ? e.date + 'T00:00:00' : '');
      if (t > best) best = t;
    });
  });
  return best;
}
// ---------- price table: pick-and-keep filter ----------
// Three states, because picking what to keep and looking at the result are
// different jobs and the same button cannot mean both:
//   'off'     — no filter; the header button reads "Filter" (v2026.11.19-2156)
//   'picking' — checkboxes on every row and column, everything still visible,
//               the header button reads "Apply filter" and applies the ticks
//               (nothing ticked = no filter, like a cancel)
//   'on'      — only the ticked rows/columns; the button reads "Edit filter"
//               (back to picking with the ticks kept) and "Turn filter off" sits beside it
// Remembered across sessions: a filtered table is a deliberate working set, so
// it should survive closing the app and stay until switched off.
let priceFilterMode = localStorage.getItem('na-price-filter-mode') === 'on' ? 'on' : 'off';
const pricePickItems = new Set(readFilterSet('na-price-filter-items'));
const pricePickVendors = new Set(readFilterSet('na-price-filter-vendors'));
// Editing a filter that was on (v2026.11.19-2156) still counts as on if the app is
// closed mid-edit, so the working set isn't lost.
let priceFilterWasOn = false;
// Search with a filter on looks inside it first; "show" adds the matches
// outside it, each with a + Filter tag (v2026.11.19-2156). Reset whenever the search
// text or the filter changes.
let priceShowOutside = false;
function readFilterSet(key) {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(raw) ? raw.filter(v => typeof v === 'string') : [];
  } catch { return []; }
}
function savePriceFilter() {
  try {
    const on = priceFilterMode === 'on' || (priceFilterMode === 'picking' && priceFilterWasOn);
    localStorage.setItem('na-price-filter-mode', on ? 'on' : 'off');
    localStorage.setItem('na-price-filter-items', JSON.stringify([...pricePickItems]));
    localStorage.setItem('na-price-filter-vendors', JSON.stringify([...pricePickVendors]));
  } catch {}
}
// The search box and the filter answer different questions, and leaving a
// search term running while the filter changes makes the result look wrong —
// you tick six rows, apply, and see two. Cleared at both transitions.
function clearPriceSearchBox() {
  priceFilter = '';
  priceShowOutside = false;
  const input = document.getElementById('price-search');
  if (input) input.value = '';
  if (typeof refreshSearchClears === 'function') refreshSearchClears();
}
function clearPriceFilter() {
  priceFilterMode = 'off';
  pricePickItems.clear();
  pricePickVendors.clear();
  priceShowOutside = false;
  savePriceFilter();
}
// Something added while a filter is on (or being edited) joins it, so it shows
// up at once (v2026.11.19-2156). An empty set already means "everything", and adding
// one id to it would hide all the rest, so that case is left alone.
function joinPriceFilter(set, id) {
  if (!id || priceFilterMode === 'off' || !set.size) return;
  set.add(id);
  savePriceFilter();
}
// An empty pick set means "everything", NOT "nothing". Applying a filter that
// hides an entire axis leaves a table you cannot read or get out of, so a
// filter on rows alone still shows every column and vice versa.
function applyPriceFilter(list, picks) {
  if (priceFilterMode !== 'on' || !picks.size) return list;
  return list.filter(x => picks.has(x.id));
}

const PRICE_SORT_LABEL = { '': 'Sorted: Custom', az: 'Sorted: A–Z', latest: 'Sorted: Latest' };
function sortPriceItems(items) {
  if (priceSort === 'az') {
    // Natural order, so "2G" sorts before "10G" and case doesn't matter
    return items.slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { numeric: true, sensitivity: 'base' }));
  }
  if (priceSort !== 'latest') return items;
  // Rows with no price at all sink: "latest first" has nothing to say about
  // them, and they'd otherwise sit at the top on an empty-string comparison.
  return items.slice().sort((a, b) => {
    const ta = priceItemLastTouched(a), tb = priceItemLastTouched(b);
    if (ta === tb) return (a.order ?? 0) - (b.order ?? 0);
    if (!ta) return 1;
    if (!tb) return -1;
    return tb.localeCompare(ta);
  });
}
function renderPriceTable() {
  if (!priceTableEl) return;
  const cfg = Storage.getPriceConfig();
  const allItems = sortPriceItems(Storage.listPriceItems());
  // Rows only: vendors are few and always visible, and filtering columns too
  // would leave you comparing prices you can't see the context for.
  const words = priceFilter.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const nameMatches = (name) => words.every(w => (name || '').toLowerCase().includes(w));
  const searched = words.length ? allItems.filter(i => nameMatches(i.name)) : allItems;
  // The kept-set filter sits on TOP of the search box: search narrows what you
  // are looking at now, the filter is the working set you chose to keep.
  let items = applyPriceFilter(searched, pricePickItems);
  // Filter on + a search (v2026.11.19-2156): matches the filter hides are counted
  // and, once "show" is tapped, drawn too, tagged + Filter. Vendor names are
  // searched only for this — they never narrow the rows.
  const sortedVendors = cfg.vendors.slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const searchingFilter = priceFilterMode === 'on' && words.length > 0;
  const outsideItems = searchingFilter && pricePickItems.size
    ? searched.filter(i => !pricePickItems.has(i.id)) : [];
  const outsideVendors = searchingFilter && pricePickVendors.size
    ? sortedVendors.filter(v => !pricePickVendors.has(v.id) && nameMatches(v.name)) : [];
  const hasOutside = outsideItems.length + outsideVendors.length > 0;
  if (!hasOutside) priceShowOutside = false;
  const outsideItemIds = new Set(outsideItems.map(i => i.id));
  const outsideVendorIds = new Set(outsideVendors.map(v => v.id));
  if (priceShowOutside) items = searched.filter(i => !pricePickItems.size || pricePickItems.has(i.id) || outsideItemIds.has(i.id));
  const filterCount = document.getElementById('price-filter-count');
  if (filterCount) filterCount.textContent = words.length
    ? `showing ${items.length} of ${allItems.length} items`
    : '';
  const canEdit = Storage.canEditPriceTable();
  // Action buttons are admin/shared-employee only; Share is admin only
  const shareBtn = document.getElementById('price-share');
  // Both add actions live in the FAB menu now, so one control carries them.
  // It also goes away while a cell is open: it floats over the bottom-right of
  // the table, which is where the keyboard pushes the open cell.
  const priceFabEl = document.getElementById('price-fab');
  const fabAllowed = canEdit && !openCellKey;
  if (priceFabEl) priceFabEl.hidden = !fabAllowed;
  if (!fabAllowed) { const m = document.getElementById('price-fab-menu'); if (m) m.hidden = true; }
  if (shareBtn) shareBtn.hidden = !isAdminRole();
  if (shareBtn && !shareBtn.hidden) shareBtn.textContent = shareMenuLabel(Storage.getPriceConfig().sharedWith);
  const resetBtn = document.getElementById('price-reset');
  if (resetBtn) resetBtn.hidden = !isAdminRole();
  const reorderBtn = document.getElementById('price-reorder');
  const importBtn = document.getElementById('price-import');
  const exportBtn = document.getElementById('price-export');
  if (reorderBtn) reorderBtn.hidden = !canEdit || !priceReorderMode;   // only as Finish layout (v2026.12.11-2233)
  const layoutItem = document.getElementById('price-layout-item');
  if (layoutItem) layoutItem.hidden = !canEdit || priceReorderMode;
  // One item per order; the current one is pressed (bold). (v2026.11.10-2054)
  document.querySelectorAll('[data-price-sort]').forEach(b => {
    b.hidden = !Storage.canViewPriceTable();
    b.setAttribute('aria-pressed', String((b.dataset.priceSort || '') === priceSort));
  });
  if (importBtn) importBtn.hidden = !canEdit;
  if (exportBtn) exportBtn.hidden = !Storage.canViewPriceTable();
  // Layout's checkboxes and the filter's look alike but mean different things,
  // so only one set is ever on screen — entering Layout leaves picking.
  const picking = priceFilterMode === 'picking';
  const priceViewEl = document.getElementById('price-view');
  if (priceViewEl) priceViewEl.classList.toggle('price-view-picking', picking);
  const filterBtn = document.getElementById('price-filter-btn');
  if (filterBtn) {
    filterBtn.hidden = !Storage.canViewPriceTable();
    filterBtn.textContent = priceFilterMode === 'on' ? 'Edit filter'
      : priceFilterMode === 'picking' ? 'Apply filter' : 'Filter';
    filterBtn.classList.toggle('active', priceFilterMode === 'on');
  }
  const filterOffBtn = document.getElementById('price-filter-off');   // beside Filter again (v2026.12.11-2253)
  if (filterOffBtn) filterOffBtn.hidden = priceFilterMode !== 'on';
  const presetsBtn = document.getElementById('price-presets-btn');   // v2026.12.12-1609
  if (presetsBtn) presetsBtn.hidden = !Storage.canViewPriceTable() || picking;
  // Say so when the search only looks inside the filter (v2026.12.09-1607).
  const pSearch = document.getElementById('price-search');
  if (pSearch) pSearch.placeholder = priceFilterMode === 'on' ? 'Search filtered items only…' : 'Search items…';
  // Hide the ⋯ button when every item inside it is hidden
  const moreWrap = priceMoreBtn ? priceMoreBtn.closest('.editor-more-wrap') : null;
  if (moreWrap) {
    const anyVisible = [importBtn, exportBtn, shareBtn, ...document.querySelectorAll('[data-price-sort]')].some(b => b && !b.hidden);
    moreWrap.style.display = anyVisible ? '' : 'none';
  }

  const outsideLine = (colspan) => {
    if (!hasOutside) return '';
    const n = (k, one, many) => k ? `${k} ${k === 1 ? one : many}` : '';
    const what = [n(outsideItems.length, 'item', 'items'), n(outsideVendors.length, 'vendor', 'vendors')].filter(Boolean).join(' and ');
    const label = priceShowOutside ? 'Hide matches outside your filter' : `${what} outside your filter — show`;
    return `<tr class="price-outside-row"><td colspan="${colspan}"><button type="button" class="price-outside-btn">${escapeHtml(label)}</button></td></tr>`;
  };
  if (words.length && !items.length) {
    const msg = hasOutside ? `Nothing in your filter matches “${escapeHtml(priceFilter)}”.` : `No items match “${escapeHtml(priceFilter)}”.`;
    priceTableEl.innerHTML = `<tbody><tr><td class="price-empty-state">${msg}</td></tr>${outsideLine(1)}</tbody>`;
    wirePriceOutside();
    return;
  }
  if (!cfg.vendors.length && !allItems.length) {
    priceTableEl.innerHTML = `<tbody><tr><td class="price-empty-state">${canEdit
      ? 'Add a vendor and an item to start your price table.'
      : 'The price table is empty.'}</td></tr></tbody>`;
    return;
  }
  const vendors = priceShowOutside
    ? sortedVendors.filter(v => !pricePickVendors.size || pricePickVendors.has(v.id) || outsideVendorIds.has(v.id))
    : applyPriceFilter(sortedVendors, pricePickVendors);
  const addTag = (attr, id) => `<button type="button" class="price-addfilter" ${attr}="${escapeHtml(id)}" aria-label="Add to filter">+ Filter</button>`;
  const reorder = priceReorderMode && canEdit;
  const head = `<thead><tr><th class="price-corner">Item</th>${
    vendors.map((v, i) => `<th class="price-vendor${outsideVendorIds.has(v.id) ? ' price-outside' : ''}" data-vendor="${escapeHtml(v.id)}">${
      reorder ? `<input type="checkbox" class="price-pick" data-pick-vendor="${escapeHtml(v.id)}" ${priceSelVendors.has(v.id) ? 'checked' : ''} aria-label="Select ${escapeHtml(v.name)}" />` : ''
    }${
      picking ? `<input type="checkbox" class="price-pick price-keep" data-keep-vendor="${escapeHtml(v.id)}" ${pricePickVendors.has(v.id) ? 'checked' : ''} aria-label="Keep ${escapeHtml(v.name)}" />` : ''
    }${escapeHtml(v.name)}${priceShowOutside && outsideVendorIds.has(v.id) ? addTag('data-addfilter-vendor', v.id) : ''}</th>`).join('')
  }</tr></thead>`;
  const body = `<tbody>${items.map((item, i) => `<tr>
      <th class="price-item${priceShowOutside && outsideItemIds.has(item.id) ? ' price-outside' : ''}" data-item="${escapeHtml(item.id)}">${
        reorder ? `<input type="checkbox" class="price-pick" data-pick-item="${escapeHtml(item.id)}" ${priceSelItems.has(item.id) ? 'checked' : ''} aria-label="Select ${escapeHtml(item.name)}" />` : ''
      }${
        picking ? `<input type="checkbox" class="price-pick price-keep" data-keep-item="${escapeHtml(item.id)}" ${pricePickItems.has(item.id) ? 'checked' : ''} aria-label="Keep ${escapeHtml(item.name)}" />` : ''
      }<span class="price-item-name">${escapeHtml(item.name)}</span>${priceShowOutside && outsideItemIds.has(item.id) ? addTag('data-addfilter-item', item.id) : ''}</th>
      ${(() => { const best = cheapestVendorId(item, vendors); return vendors.map(v => priceCellHtml(item, v, canEdit, v.id === best)).join(''); })()}
    </tr>`).join('')}${outsideLine(vendors.length + 1)}</tbody>`;
  priceTableEl.innerHTML = head + body;
  wirePriceOutside();
  renderPriceSelectBar();
  applyPriceZoomVar();
  wirePriceTable(canEdit);
}

// "N outside your filter — show" and the + Filter tags (v2026.11.19-2156).
function wirePriceOutside() {
  const btn = priceTableEl.querySelector('.price-outside-btn');
  if (btn) btn.addEventListener('click', () => { priceShowOutside = !priceShowOutside; renderPriceTable(); });
  priceTableEl.querySelectorAll('.price-addfilter').forEach(tag => {
    tag.addEventListener('pointerdown', (e) => e.stopPropagation());   // not a long-press drag
    tag.addEventListener('click', (e) => {
      e.stopPropagation();                                            // not a rename
      const isItem = !!tag.dataset.addfilterItem;
      const set = isItem ? pricePickItems : pricePickVendors;
      const id = tag.dataset.addfilterItem || tag.dataset.addfilterVendor;
      set.add(id);
      savePriceFilter();
      renderPriceTable();
      const it = isItem ? Storage.listPriceItems().find(x => x.id === id) : Storage.getPriceConfig().vendors.find(x => x.id === id);
      showActionToast(`“${(it && it.name) || 'It'}” added to your filter — tap to undo`, () => {
        set.delete(id);
        savePriceFilter();
        renderPriceTable();
      });
    });
  });
}

// ---------- price table: long-press to drag a row or column ----------
// Long-press a row or column header to pick it up, drag, release to drop.
// A drop indicator shows where it will land; nothing is reordered live,
// because moving a COLUMN live means touching a cell in every row. One code
// path serves both axes.
let priceDrag = null;
function blockPriceDragScroll(e) {
  if (priceDrag && e.cancelable) e.preventDefault();
}
function priceDropLine() {
  let el = document.getElementById('price-drop-line');
  if (!el) {
    el = document.createElement('div');
    el.id = 'price-drop-line';
    el.className = 'price-drop-line';
    (priceScrollEl || document.body).appendChild(el);
  }
  return el;
}
function clearPriceDrag() {
  if (priceDrag && priceDrag.el) priceDrag.el.classList.remove('price-dragging');
  document.removeEventListener('touchmove', blockPriceDragScroll, { passive: false });
  const line = document.getElementById('price-drop-line');
  if (line) line.remove();
  priceDrag = null;
}
// Which row/column is under the pointer, and do we drop before or after it?
function priceDragTarget(x, y) {
  if (!priceDrag) return null;
  const el = document.elementFromPoint(x, y);
  if (!el) return null;
  if (priceDrag.axis === 'y') {
    const tr = el.closest('tr');
    const th = tr && tr.querySelector('.price-item');
    if (!th || !priceTableEl.contains(tr)) return null;
    const r = tr.getBoundingClientRect();
    return { id: th.dataset.item, after: y > r.top + r.height / 2, rect: r };
  }
  const cell = el.closest('th[data-vendor], td[data-key]');
  if (!cell || !priceTableEl.contains(cell)) return null;
  const id = cell.dataset.vendor || (cell.dataset.key || '').split('|')[1];
  if (!id) return null;
  const head = priceTableEl.querySelector(`th[data-vendor="${id}"]`);
  if (!head) return null;
  const r = head.getBoundingClientRect();
  return { id, after: x > r.left + r.width / 2, rect: r };
}
function drawPriceDropLine(t) {
  if (!priceScrollEl || !t) return;
  const line = priceDropLine();
  const box = priceScrollEl.getBoundingClientRect();
  if (priceDrag.axis === 'y') {
    line.className = 'price-drop-line price-drop-h';
    line.style.top = (t.rect[t.after ? 'bottom' : 'top'] - box.top + priceScrollEl.scrollTop) + 'px';
    line.style.left = priceScrollEl.scrollLeft + 'px';
    line.style.width = box.width + 'px';
    line.style.height = '';
  } else {
    line.className = 'price-drop-line price-drop-v';
    line.style.left = (t.rect[t.after ? 'right' : 'left'] - box.left + priceScrollEl.scrollLeft) + 'px';
    line.style.top = priceScrollEl.scrollTop + 'px';
    line.style.height = box.height + 'px';
    line.style.width = '';
  }
}
// The table is bigger than the screen, so drag near an edge to keep moving.
function priceDragAutoScroll(x, y) {
  if (!priceScrollEl) return;
  const b = priceScrollEl.getBoundingClientRect(), EDGE = 40, STEP = 12;
  if (priceDrag.axis === 'y') {
    if (y < b.top + EDGE) priceScrollEl.scrollTop -= STEP;
    else if (y > b.bottom - EDGE) priceScrollEl.scrollTop += STEP;
  } else {
    if (x < b.left + EDGE) priceScrollEl.scrollLeft -= STEP;
    else if (x > b.right - EDGE) priceScrollEl.scrollLeft += STEP;
  }
}
async function finishPriceDrag() {
  if (!priceDrag) return;
  const { axis, id, target } = priceDrag;
  clearPriceDrag();
  if (!target || target.id === id) return;          // dropped where it started
  if (axis === 'y') {
    const items = Storage.listPriceItems();
    const at = items.findIndex(i => i.id === target.id);
    const beforeIdx = target.after ? at + 1 : at;
    const before = items[beforeIdx] && items[beforeIdx].id === id
      ? (items[beforeIdx + 1] || null) : (items[beforeIdx] || null);
    await Storage.reorderPriceItem(id, before ? before.id : null);
  } else {
    const vendors = Storage.getPriceConfig().vendors.slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const from = vendors.findIndex(v => v.id === id);
    if (from === -1) return;
    const [moved] = vendors.splice(from, 1);
    let at = vendors.findIndex(v => v.id === target.id);
    if (at === -1) return;
    vendors.splice(target.after ? at + 1 : at, 0, moved);
    await Storage.savePriceConfig({ vendors: vendors.map((v, i) => ({ ...v, order: i })) });
  }
  renderPriceTable();
}
// Long-press wiring shared by both header types.
function wirePriceHeaderDrag(el, axis, id) {
  let timer = null, down = null, dragged = false;
  const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };
  priceLongPressCancels.add(cancel);
  // Belt and braces with the CSS: Android can start a selection before the
  // user-select rule takes effect, and this also kills the compatibility mouse
  // events that seed a desktop selection. Scrolling is unaffected — that's
  // touch-action, which isn't touched until the drag actually starts.
  el.addEventListener('selectstart', (e) => { if (down || priceDrag) e.preventDefault(); });
  el.addEventListener('pointerdown', (e) => {
    if (pricePointerCount > 1 || pinchJustHappened()) return;
    e.preventDefault();
    down = { x: e.clientX, y: e.clientY, id: e.pointerId };
    dragged = false;
    timer = setTimeout(() => {
      timer = null;
      // ROWS only. The sort reorders rows on top of the saved order, so a drag
      // in Latest would move the row somewhere you can't see; flipping to
      // Custom first makes the drag move what is on screen. Vendor columns
      // keep their own order and are never re-sorted, so a column drag (axis
      // 'x') needs none of this.
      if (axis === 'y' && priceSort) {
        priceSort = '';
        localStorage.removeItem('na-price-sort');
        // Same buzz a real drag gives, so the press doesn't feel ignored — the
        // rows visibly resort, then a second press picks one up.
        if (navigator.vibrate) navigator.vibrate(10);
        renderPriceTable();
        // The table was just rebuilt, so this element is gone — the press ends
        // here and the drag starts on the next one.
        return;
      }
      priceDrag = { el, axis, id, target: null };
      el.classList.add('price-dragging');
      // Second line of defence: the axis is already reserved in CSS, but where
      // the browser still allows it, cancel the scroll outright.
      document.addEventListener('touchmove', blockPriceDragScroll, { passive: false });
      try { el.setPointerCapture(down.id); } catch (err) {}
      if (navigator.vibrate) navigator.vibrate(10);
    }, 500);
  });
  el.addEventListener('pointermove', (e) => {
    if (!down) return;
    if (!priceDrag) {
      // Moved before the hold completed — that was a scroll, not a press.
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) { cancel(); down = null; }
      return;
    }
    dragged = true;
    e.preventDefault();
    priceDragAutoScroll(e.clientX, e.clientY);
    const t = priceDragTarget(e.clientX, e.clientY);
    if (t) { priceDrag.target = t; drawPriceDropLine(t); }
  });
  const end = () => {
    cancel();
    down = null;
    if (priceDrag) finishPriceDrag();
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', () => { cancel(); down = null; clearPriceDrag(); });
  // Without this every drag would end in the rename prompt.
  el.addEventListener('click', (e) => {
    if (dragged) { dragged = false; e.stopPropagation(); e.preventDefault(); }
  }, true);
}

function wirePriceTable(canEdit) {
  priceLongPressCancels.clear();   // stale closures from the previous render
  clearPriceDrag();                // a re-render orphans any in-flight drag
  // Long-press (or right-click) opens history; a plain tap opens inline entry
  priceTableEl.querySelectorAll('.price-cell').forEach(cell => {
    let pressTimer = null;
    let longPressed = false;
    let pressing = false;
    const key = cell.dataset.key;
    const startPress = (e) => {
      if (pricePointerCount > 1 || pinchJustHappened()) return;   // pinching
      pressing = true;
      longPressed = false;      // reset HERE — the only correct place; see below
      pressTimer = setTimeout(() => {
        longPressed = true;
        suppressPriceTap();     // and belt-and-braces for the click that follows
        openPriceHistory(key);
      }, 500);
    };
    // Deliberately does NOT clear longPressed. It used to, and that was the bug:
    // cancelPress runs on POINTERUP, and the click event fires after it — so by
    // the time the click handler asked "was that a long press?" the answer had
    // already been wiped, and it opened the cell editor. Which focused the price
    // input, which raised the keyboard, on top of the history sheet you'd just
    // opened. Intermittent, because some browsers suppress the synthetic click
    // after a long press and some don't. startPress resets the flag for the next
    // gesture, which is all that's needed.
    const cancelPress = () => {
      if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
      pressing = false;
    };
    priceLongPressCancels.add(cancelPress);
    cell.addEventListener('selectstart', (e) => { if (pressing) e.preventDefault(); });
    cell.addEventListener('pointerdown', startPress);
    cell.addEventListener('pointerup', cancelPress);
    cell.addEventListener('pointerleave', cancelPress);
    cell.addEventListener('pointercancel', cancelPress);
    cell.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      cancelPress();
      suppressPriceTap();
      openPriceHistory(key);
    });
    cell.addEventListener('click', (e) => {
      if (longPressed) { longPressed = false; return; }
      if (priceTapSuppressed()) return;  // the click a long-press left behind
      if (pinchJustHappened()) return;   // that was a zoom, not a tap
      if (!canEdit) return;
      if (e.target.closest('.price-cell-editing')) return; // already editing
      openCellKey = key;
      renderPriceTable();
      focusOpenPriceCell();
    });
  });
  const editing = priceTableEl.querySelector('.price-cell-editing');
  if (editing) {
    const [itemId, vendorId] = editing.dataset.key.split('|');
    const save = async () => {
      detachOutsidePriceTap();
      const price = editing.querySelector('.price-input').value;
      const date = editing.querySelector('.price-date').value;
      const avail = editing.querySelector('.price-avail').value;
      openCellKey = null;
      await Storage.addPriceEntry(itemId, vendorId, { price, date, avail });
      renderPriceTable();
      // A BACK-DATED entry is saved, but the cell goes on showing the newest
      // one by date — which reads as "it didn't save". Say so rather than
      // leaving the table looking untouched. (v2026.09.21-2226)
      const savedItem = Storage.listPriceItems().find(i => i.id === itemId);
      const shown = savedItem ? Storage.latestPriceEntry(savedItem, vendorId) : null;
      if (shown && date && shown.date && shown.date > date) {
        showEditorToast(`Saved. A newer price from ${shortDate(shown.date)} is still showing.`);
      }
    };
    editing.querySelector('.price-save').addEventListener('click', save);
    editing.querySelector('.price-cancel').addEventListener('click', cancelPriceEdit);
    // Tapping anywhere outside the open cell is the same as Cancel. Registered
    // on the NEXT tick so the tap that opened the cell doesn't close it, and
    // ignored during a pinch so zooming doesn't discard what you typed.
    setTimeout(attachOutsidePriceTap, 0);
    focusOpenPriceCell();
    editing.querySelector('.price-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); save(); }
      if (e.key === 'Escape') { cancelPriceEdit(); }
    });
  }
  // Filter picking: the boxes are the only interactive thing on the headers —
  // a tap must not also open the rename dialog underneath.
  if (priceFilterMode === 'picking') {
    priceTableEl.querySelectorAll('.price-keep').forEach(cb => {
      cb.addEventListener('click', (e) => e.stopPropagation());
      cb.addEventListener('change', () => {
        const set = cb.dataset.keepItem ? pricePickItems : pricePickVendors;
        const id = cb.dataset.keepItem || cb.dataset.keepVendor;
        if (cb.checked) set.add(id); else set.delete(id);
        savePriceFilter();
      });
    });
    // Tapping the header itself while picking toggles its box, so the whole
    // row label is a target rather than a 20px checkbox on a phone.
    priceTableEl.querySelectorAll('.price-item, .price-vendor').forEach(th => {
      th.addEventListener('click', () => {
        const cb = th.querySelector('.price-keep');
        if (!cb) return;
        cb.checked = !cb.checked;
        cb.dispatchEvent(new Event('change'));
      });
    });
    return;
  }
  // Reorder mode: arrows move rows/columns; taps don't rename
  if (priceReorderMode && canEdit) {
    priceTableEl.querySelectorAll('.price-pick').forEach(cb => {
      cb.addEventListener('click', (e) => e.stopPropagation());  // not a rename
      cb.addEventListener('change', () => {
        const set = cb.dataset.pickItem ? priceSelItems : priceSelVendors;
        const id = cb.dataset.pickItem || cb.dataset.pickVendor;
        if (cb.checked) set.add(id); else set.delete(id);
        renderPriceSelectBar();
      });
    });
    // The one-step arrows went in v2026.11.19-2203: tick, then Move to top/bottom
    // (far left/right for columns). Fine moves are a long-press drag outside Layout.
    renderPriceSelectBar();
    return;
  }
  // Rename / remove a row or column (edit rights only), plus long-press to move
  if (canEdit) {
    priceTableEl.querySelectorAll('.price-item').forEach(th => wirePriceHeaderDrag(th, 'y', th.dataset.item));
    priceTableEl.querySelectorAll('.price-vendor').forEach(th => wirePriceHeaderDrag(th, 'x', th.dataset.vendor));
    priceTableEl.querySelectorAll('.price-item').forEach(th => {
      th.addEventListener('click', () => {
        const item = Storage.listPriceItems().find(i => i.id === th.dataset.item);
        if (!item) return;
        askForName({
          title: 'Item name', value: item.name, deletable: true,
          similar: Storage.listPriceItems().map(i => i.name),
        }).then(async name => {
          if (name === null) return;
          if (!name) {
            // No question (v2026.10.03-1909) — gone at once, and the bubble puts it back.
            const kept = JSON.parse(JSON.stringify(item));
            await Storage.removePriceItem(item.id);
            notePriceDelete(`“${kept.name}”`, `“${kept.name}” deleted — tap to undo`, async () => {
              await Storage.restorePriceItem(kept);
              renderPriceTable();
            });
          } else {
            await Storage.savePriceItem(item.id, { name });
          }
          renderPriceTable();
        });
      });
    });
    priceTableEl.querySelectorAll('.price-vendor').forEach(th => {
      th.addEventListener('click', () => {
        const v = Storage.getPriceConfig().vendors.find(x => x.id === th.dataset.vendor);
        if (!v) return;
        askForName({
          title: 'Vendor', value: v.name, deletable: true,
          similar: Storage.getPriceConfig().vendors.map(x => x.name),
          phone: v.phone || '',                         // v2026.11.28-1224
        }).then(async ans => {
          if (ans === null) return;
          if (!ans) {
            const keptVendor = { ...v };
            const keptCells = {};
            Storage.listPriceItems().forEach(it => {
              const arr = it.cells && it.cells[v.id];
              if (arr && arr.length) keptCells[it.id] = JSON.parse(JSON.stringify(arr));
            });
            await Storage.removePriceVendor(v.id);
            notePriceDelete(`“${keptVendor.name}”`, `“${keptVendor.name}” deleted — tap to undo`, async () => {
              await Storage.restorePriceVendor(keptVendor, keptCells);
              renderPriceTable();
            });
          } else {
            await Storage.updatePriceVendor(v.id, ans);
          }
          renderPriceTable();
        });
      });
    });
  } else {
    // View-only (v2026.11.28-1224): tap a vendor to see its number and call it.
    priceTableEl.querySelectorAll('.price-vendor').forEach(th => {
      th.addEventListener('click', () => {
        const v = Storage.getPriceConfig().vendors.find(x => x.id === th.dataset.vendor);
        if (!v) return;
        askForName({ title: v.name, value: v.name, phone: v.phone || '', readOnly: true });
      });
    });
  }
}

// ---------- price history sheet ----------
const priceHistoryModal = document.getElementById('price-history-modal');
const priceHistoryTitle = document.getElementById('price-history-title');
const priceHistorySub = document.getElementById('price-history-sub');
const priceHistoryList = document.getElementById('price-history-list');

function openPriceHistory(key) {
  clearHoldSelection();   // v2026.12.09-1630
  if (!priceHistoryModal || !key) return;
  const [itemId, vendorId] = key.split('|');
  const item = Storage.listPriceItems().find(i => i.id === itemId);
  const vendor = Storage.getPriceConfig().vendors.find(v => v.id === vendorId);
  if (!item || !vendor) return;
  const canEdit = Storage.canEditPriceTable();
  priceHistoryTitle.textContent = item.name;
  priceHistorySub.textContent = vendor.name;
  const entries = Storage.priceHistory(item, vendorId);
  priceHistoryList.innerHTML = entries.length
    ? entries.map(e => `<li class="price-history-item">
        <span class="price-history-price">${e.price == null ? '—' : escapeHtml(Number(e.price).toFixed(2))}</span>
        <span class="price-history-date">${escapeHtml(e.date || '')}</span>
        <span class="avail-dot avail-${escapeHtml(e.avail || 'yes')}"></span>
        <span class="price-history-avail">${escapeHtml(AVAIL_LABELS[e.avail] || '')}</span>
        ${canEdit ? `<button class="price-history-del" data-added="${escapeHtml(e.added || '')}" aria-label="Delete entry">✕</button>` : ''}
      </li>`).join('')
    : '<li class="price-history-item">No prices recorded yet.</li>';
  priceHistoryList.querySelectorAll('.price-history-del').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (priceHistoryJustOpened()) return;   // the long-press release
      const it = Storage.listPriceItems().find(i => i.id === itemId);
      const entry = ((it && it.cells && it.cells[vendorId]) || []).find(e => (e.added || '') === btn.dataset.added);
      await Storage.removePriceEntry(itemId, vendorId, btn.dataset.added);
      openPriceHistory(key);
      renderPriceTable();
      // It never asked, but it had no way back either (v2026.10.03-1909).
      if (entry) notePriceDelete(`price (${item.name}, ${vendor.name})`, 'Price deleted — tap to undo', async () => {
        await Storage.restorePriceEntry(itemId, vendorId, entry);
        if (priceHistoryModal && !priceHistoryModal.hidden) openPriceHistory(key);
        renderPriceTable();
      });
    });
  });
  // The sheet appears WHILE the finger is still down — the 500ms timer fires
  // mid-gesture. The cell itself is user-select:none, so the browser carries
  // the selection it was starting into whatever appears under the finger, and
  // the sheet came up with its own text highlighted. Dropping the range here
  // (and the CSS on the sheet) leaves it nothing to select.
  try { window.getSelection()?.removeAllRanges(); } catch {}
  priceHistoryModal.hidden = false;
  // The sheet opens UNDER a finger that is still down — the long-press timer
  // fires at 500ms, mid-gesture. Lifting then dispatches a click wherever the
  // finger happens to be, which is usually the backdrop, and the sheet closed
  // again the instant it appeared. Same family of bug as the price cell's
  // priceTapSuppressed, and the reason a historical price could not be erased
  // on a phone: the sheet was gone before the ✕ could be aimed at.
  // (v2026.09.24-2044)
  priceHistoryOpenedAt = Date.now();
}
// ---------- hours history (v2026.10.01-2326) ----------
// Same sheet as the price history. The log lives on the job's crew line —
// see Storage._crewWithHoursLog.
// ---------- HOURS & NOTES (v2026.12.19-1046) ----------
// The job editor split in two: Booking (customer, when, who's going — openJobModal) and this
// page for what was worked. Admins change everyone's hours (−/+ by half an hour; a past job
// starts each empty line at the job's length), billable, notes, the job description and
// Confirm. An employee changes only their own hours and note (their slot) until confirmed.
// Closing — ✕, Done, a tap outside, Back, or Enter after the last box — saves.
var jhState = null, jhOpen = false;
function jobLenHours(j) {
  const d = Number(j && j.duration);
  if (Number.isFinite(d) && d > 0) return d;
  const sp = j ? jobSpan(j) : null;
  return Math.round(((sp ? sp.trueEnd - sp.start : defaultJobMinutes()) / 60) * 4) / 4;
}
function jobDayHasCome(j) {
  if (!j || !j.date) return false;
  const today = ymd(new Date());
  if (j.date < today) return true;
  if (j.date > today) return false;
  const sp = jobSpan(j);
  const now = new Date().getHours() * 60 + new Date().getMinutes();
  return !sp || sp.trueEnd <= now;
}
// Red dot (v2026.12.19-1046): a past job still missing hours, or (for admins) with hours not confirmed.
function jobNeedsHours(j) {
  if (!j || j.noWork || !jobDayHasCome(j)) return false;
  const role = Storage.getRole();
  if (role === 'employee') {
    const uid = Storage.getUid();
    if ((j.confirmedUids || []).includes(uid)) return false;
    const sl = (j.empHours || {})[uid];
    return !(sl && Number(sl.hours) > 0);
  }
  if (role !== 'admin' && role !== 'bookkeeper') return false;
  const crew = jobCrew(j);
  const conf = j.confirmed || {};
  return crew.length > 0 && crew.some(c => !c.hours || !conf[c.name]);
}
function jhFmt(h) { return h == null ? '' : String(Math.round(Number(h) * 100) / 100); }
function jhStepper(h, dis, i) {
  const d = dis ? 'disabled' : '';
  return `<span class="jh-step"><button type="button" class="jh-stepbtn" data-step="-0.5" ${d} aria-label="Half an hour less">−</button>`
    + `<input class="inv-input jh-h" data-h="${i}" inputmode="decimal" autocomplete="off" value="${jhFmt(h)}" placeholder="hrs" ${d} />`
    + `<button type="button" class="jh-stepbtn" data-step="0.5" ${d} aria-label="Half an hour more">+</button></span>`;
}
function myMemberName() { const me = Storage.getMember(Storage.getUid()); return (me && me.name) || ''; }
function openJobHours(jobId) {
  const j = Storage.getJob(jobId);
  const m = document.getElementById('job-hours-modal');
  if (!j || !m || j.noWork) return;
  const role = Storage.getRole();
  if (!['admin', 'bookkeeper', 'employee'].includes(role)) return;
  const sp = jobSpan(j);
  document.getElementById('jh-title').textContent = calHeadLabel(j) || 'Job';
  document.getElementById('jh-sub').textContent = [
    shortDate(j.date) + (sp ? ` · ${fmtClock(sp.start)}–${fmtClock(sp.trueEnd % 1440)}` : ''),
    calAddrFirst(j) ? jobTitle(j) : (j.address || ''),
  ].filter(Boolean).join(' · ');
  document.getElementById('jh-booking').hidden = role !== 'admin';
  const len = jobLenHours(j), come = jobDayHasCome(j) || (j.date && j.date <= ymd(new Date()));
  if (role === 'employee') {
    const uid = Storage.getUid();
    const sl = (j.empHours || {})[uid] || {};
    const locked = (j.confirmedUids || []).includes(uid);
    const has = sl.hours != null;
    jhState = { id: j.id, mode: 'emp', locked, snap: JSON.stringify([has ? sl.hours : null, sl.note || '']),
      hours: has ? sl.hours : (come && !locked ? len : null), suggested: !has && come && !locked, note: sl.note || '' };
  } else {
    const links = Storage.getSettings().employeeLinks || {};
    const conf = { ...(j.confirmed || {}) };
    const src = Array.isArray(j.crew) ? j.crew.filter(c => c && c.name) : [];
    const draft = jobCrew(j).map((c, i) => ({ ...c, src: src[i] || null, uid: links[c.name] || null }));
    const snap = JSON.stringify({ c: draft.map(l => [l.name, l.hours, l.billable, l.note]), d: j.description || '', k: Object.keys(conf).sort() });
    const admin = role === 'admin';
    if (admin && come) draft.forEach(l => { if (l.hours == null) { l.hours = len; l.suggested = true; } });
    jhState = { id: j.id, mode: admin ? 'admin' : 'view', draft, snap, conf, confAtOpen: { ...conf } };
  }
  jhRender();
  jhOpen = true;
  m.hidden = false;
  invGrowWatch(m);
}
function jhRender() {
  const st = jhState;
  const j = st ? Storage.getJob(st.id) : null;
  if (!j) return;
  const box = document.getElementById('jh-crew');
  const desc = document.getElementById('jh-desc');
  const notes = document.getElementById('jh-emp-notes');
  const same = document.getElementById('jh-same'), all = document.getElementById('jh-confirm-all');
  if (st.mode === 'emp') {
    box.innerHTML = `<div class="jh-line">
      <div class="jh-row"><span class="jh-name">Your hours</span>${jhStepper(st.hours, st.locked, 'me')}
        <button type="button" class="jh-hist" data-hist="me" title="History" aria-label="History">🕘</button></div>
      <p class="jh-meta">${st.locked ? '✓ Confirmed — only the office can change these now.'
        : (st.suggested ? 'Filled in from the job’s length — change it if you worked more or less. Not confirmed yet.' : 'Not confirmed yet.')}</p>
      <textarea class="inv-input inv-grow jh-note" data-note="me" rows="1" placeholder="Your note for the day" ${st.locked ? 'disabled' : ''}>${escapeHtml(st.note)}</textarea>
    </div>
    <p class="jh-meta">On this job: ${escapeHtml(crewNames(jobCrew(j)).join(', ') || '—')}</p>`;
    desc.value = j.description || '';
    desc.disabled = true;
    desc.closest('.jh-desc-wrap').hidden = !(j.description || '').trim();
    notes.innerHTML = '';
    same.hidden = all.hidden = true;
    return;
  }
  const ro = st.mode === 'view';
  box.innerHTML = st.draft.length ? st.draft.map((l, i) => {
    const c = st.conf[l.name];
    const log = l.src && Array.isArray(l.src.hoursLog) ? l.src.hoursLog : [];
    const last = log.length ? log[log.length - 1] : null;
    const meta = [];
    if (l.suggested) meta.push('filled in from the job’s length');
    else if (last && last.by && !last.confirmed && !last.unconfirmed) meta.push('entered by ' + last.by);
    meta.push(c ? 'confirmed by ' + (c.by || '—') : 'not confirmed');
    return `<div class="jh-line" data-i="${i}">
      <div class="jh-row"><span class="cal-chip jh-chip" style="${chipStyle(l.name)}">${escapeHtml(l.name)}</span>
        ${jhStepper(l.hours, ro, i)}
        <button type="button" class="jh-hist" data-hist="${i}" title="History" aria-label="History">🕘</button></div>
      <div class="jh-row jh-row2">
        <label class="job-crew-bill"><input type="checkbox" data-bill="${i}" ${l.billable ? 'checked' : ''} ${ro ? 'disabled' : ''} /><span>Billable</span></label>
        ${ro ? '' : `<button type="button" class="jh-confirm${c ? ' on' : ''}" data-confirm="${i}">${c ? '✓ Confirmed' : 'Confirm'}</button>`}
        <span class="jh-meta">${escapeHtml(meta.join(' · '))}</span></div>
      <textarea class="inv-input inv-grow jh-note" data-note="${i}" rows="1" placeholder="Note — travel, warranty, shop…" ${ro ? 'disabled' : ''}>${escapeHtml(l.note || '')}</textarea>
    </div>`;
  }).join('') : `<p class="muted setting-hint">Nobody on this job yet${st.mode === 'admin' ? ' — add people in Booking.' : '.'}</p>`;
  desc.value = j.description || '';
  desc.disabled = ro;
  desc.closest('.jh-desc-wrap').hidden = false;
  // Employees' own notes for the day, under their names.
  const links = Storage.getSettings().employeeLinks || {};
  const byUid = {};
  Object.keys(links).forEach(n => { byUid[links[n]] = n; });
  const en = Object.entries(j.empHours || {}).filter(([, sl]) => sl && (sl.note || '').trim());
  notes.innerHTML = en.length ? '<h4 class="setting-sub-title job-sec">Employees’ notes</h4>'
    + en.map(([u, sl]) => `<p class="jh-empnote"><b>${escapeHtml(byUid[u] || sl.by || 'Employee')}:</b> ${escapeHtml(sl.note)}</p>`).join('') : '';
  same.hidden = ro || st.draft.length < 2;
  all.hidden = ro || !st.draft.length;
  invGrowWatch(box);
}
function jhSet(i, h) {
  const st = jhState;
  if (!st) return;
  const v = h == null || !Number.isFinite(Number(h)) || Number(h) <= 0 ? null : Math.round(Number(h) * 100) / 100;
  if (i === 'me') { st.hours = v; st.suggested = false; }
  else if (st.draft[+i]) { st.draft[+i].hours = v; st.draft[+i].suggested = false; }
}
function jhClose() {
  if (!jhOpen) return;
  jhOpen = false;
  const m = document.getElementById('job-hours-modal');
  if (m) m.hidden = true;
  const st = jhState;
  jhState = null;
  const j = st ? Storage.getJob(st.id) : null;
  if (!j) return;
  if (st.mode === 'emp') {
    if (st.locked || JSON.stringify([st.hours, st.note || '']) === st.snap) return;
    Storage.saveMyHours(st.id, st.hours, st.note);
    return;
  }
  if (st.mode !== 'admin') return;
  const desc = document.getElementById('jh-desc').value;
  if (JSON.stringify({ c: st.draft.map(l => [l.name, l.hours, l.billable, l.note]), d: desc, k: Object.keys(st.conf).sort() }) === st.snap) return;
  const links = Storage.getSettings().employeeLinks || {};
  const crew = st.draft.map(l => ({
    name: l.name, hours: l.hours, billable: l.billable, note: l.note || '',
    ...(st.conf[l.name] && !st.confAtOpen[l.name] ? { confirmNow: true } : {}),
    ...(!st.conf[l.name] && st.confAtOpen[l.name] ? { unconfirmNow: true } : {}),
  }));
  const { employeeNames, employeeHours } = crewLegacyFields(crew);
  const confirmedUids = [...new Set(Object.keys(st.conf).map(n => links[n]).filter(Boolean))];
  Storage.saveJob({ ...j, crew, employeeNames, employeeHours, description: desc, confirmed: st.conf, confirmedUids });
}
function openMyHoursHistory(jobId) {
  if (!priceHistoryModal) return;
  const j = Storage.getJob(jobId);
  const sl = j ? (j.empHours || {})[Storage.getUid()] : null;
  priceHistoryTitle.textContent = 'Your hours';
  priceHistorySub.textContent = `${(j && calHeadLabel(j)) || ''} · ${j && j.date ? prettyDate(j.date) : ''}`;
  const fmtH = (h) => (h == null ? 'cleared' : formatDuration(h));
  const chron = sl && Array.isArray(sl.log) ? sl.log : [];
  priceHistoryList.innerHTML = chron.length ? chron.map((e, i) => {
    const what = i ? `${fmtH(chron[i - 1].hours)} → ${fmtH(e.hours)}` : fmtH(e.hours);
    return `<li class="price-history-item"><span class="price-history-price">${escapeHtml(what)}</span>
      <span class="price-history-date">${e.at ? escapeHtml(new Date(e.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })) : ''}</span></li>`;
  }).reverse().join('') : '<li class="price-history-item">No hours entered yet.</li>';
  priceHistoryModal.hidden = false;
  priceHistoryOpenedAt = Date.now();
}
(() => {
  const m = document.getElementById('job-hours-modal');
  if (!m) return;
  const box = document.getElementById('jh-crew');
  document.getElementById('jh-close').addEventListener('click', jhClose);
  document.getElementById('jh-done').addEventListener('click', jhClose);
  m.addEventListener('click', (e) => { if (e.target === m) jhClose(); });
  new MutationObserver(() => { if (m.hidden && jhOpen) jhClose(); }).observe(m, { attributes: true, attributeFilter: ['hidden'] });
  document.getElementById('jh-booking').addEventListener('click', () => {
    const id = jhState && jhState.id;
    jhClose();
    const j = id ? Storage.getJob(id) : null;
    if (j) openJobModal(j.id, j.date);
  });
  box.addEventListener('click', (e) => {
    const st = jhState;
    if (!st) return;
    const step = e.target.closest('[data-step]');
    if (step) {
      const inp = step.parentElement.querySelector('.jh-h');
      const k = inp.dataset.h;
      const cur = parseFloat(inp.value);
      const base = Number.isFinite(cur) ? cur : 0;
      const next = Math.max(0, Math.round((base + Number(step.dataset.step)) * 2) / 2);
      jhSet(k, next);
      inp.value = jhFmt(next || null);
      return;
    }
    const hist = e.target.closest('[data-hist]');
    if (hist) {
      if (hist.dataset.hist === 'me') openMyHoursHistory(st.id);
      else { const l = st.draft[+hist.dataset.hist]; if (l) openHoursHistory(st.id, +hist.dataset.hist, l.name); }
      return;
    }
    const cf = e.target.closest('[data-confirm]');
    if (cf && st.mode === 'admin') {
      const l = st.draft[+cf.dataset.confirm];
      if (!l) return;
      if (st.conf[l.name]) delete st.conf[l.name]; else st.conf[l.name] = { by: myMemberName(), at: new Date().toISOString() };
      jhKeepTyping(jhRender);
    }
  });
  box.addEventListener('input', (e) => {
    const st = jhState;
    if (!st) return;
    const t = e.target;
    if (t.matches('.jh-h')) jhSet(t.dataset.h, parseFloat(t.value.replace(',', '.')));
    else if (t.matches('[data-note]')) { if (t.dataset.note === 'me') st.note = t.value; else if (st.draft[+t.dataset.note]) st.draft[+t.dataset.note].note = t.value; }
  });
  box.addEventListener('change', (e) => {
    const b = e.target.closest('[data-bill]');
    if (b && jhState && jhState.draft[+b.dataset.bill]) jhState.draft[+b.dataset.bill].billable = b.checked;
  });
  // Enter moves to the next person's hours; after the last, it closes (saving).
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.matches('.jh-h')) return;
    e.preventDefault();
    const all = [...box.querySelectorAll('.jh-h:not([disabled])')];
    const nx = all[all.indexOf(e.target) + 1];
    if (nx) { nx.focus(); try { nx.select(); } catch (err) {} } else jhClose();
  });
  document.getElementById('jh-same').addEventListener('click', () => {
    const st = jhState;
    if (!st || st.mode !== 'admin' || !st.draft.length) return;
    const h = st.draft[0].hours;
    st.draft.forEach((l, i) => jhSet(i, h));
    jhKeepTyping(jhRender);
  });
  document.getElementById('jh-confirm-all').addEventListener('click', () => {
    const st = jhState;
    if (!st || st.mode !== 'admin') return;
    const by = myMemberName(), at = new Date().toISOString();
    st.draft.forEach(l => { if (l.hours && !st.conf[l.name]) st.conf[l.name] = { by, at }; });
    jhKeepTyping(jhRender);
  });
})();
// Redraw the lines without losing what's typed in the description.
function jhKeepTyping(fn) { const d = document.getElementById('jh-desc'); const v = d ? d.value : null; fn(); if (d && v !== null) d.value = v; }
// From Booking to Hours & notes (v2026.12.19-1046): saves the booking first, the same as Save.
{ const b = document.getElementById('job-to-hours');
  if (b) b.addEventListener('click', () => {
    const id = jobEditingId;
    const save = document.getElementById('job-save');
    if (!id || !save) return;
    save.click();
    setTimeout(() => { if (jobModal.hidden) openJobHours(id); }, 60);
  });
}
function openHoursHistory(jobId, crewIndex, crewName) {
  if (!priceHistoryModal) return;
  const job = Storage.getJob(jobId);
  if (!job || !Array.isArray(job.crew)) return;
  let line = job.crew[crewIndex];
  if (!line || (crewName && line.name !== crewName)) line = job.crew.find(c => c.name === crewName) || line;
  if (!line) return;
  priceHistoryTitle.textContent = `${line.name} — hours`;
  priceHistorySub.textContent = `${jobTitle(job) || 'No customer'} · ${job.date ? prettyDate(job.date) : ''}`;
  const fmtH = (h) => (h == null ? 'cleared' : formatDuration(h));
  // From what, to what (v2026.12.19-1046); confirmations show as their own entries.
  const chron = Array.isArray(line.hoursLog) ? line.hoursLog : [];
  const log = chron.map((e, i) => {
    const prev = i > 0 ? chron[i - 1].hours : undefined;
    const what = e.confirmed ? `Confirmed at ${fmtH(e.hours)}` : e.unconfirmed ? 'Confirmation taken off'
      : (e.at === null || prev === undefined ? fmtH(e.hours) : `${fmtH(prev)} → ${fmtH(e.hours)}`);
    return { ...e, what };
  }).reverse();
  priceHistoryList.innerHTML = log.length
    ? log.map(e => `<li class="price-history-item">
        <span class="price-history-price">${escapeHtml(e.what)}</span>
        <span class="price-history-date">${e.at ? escapeHtml(new Date(e.at).toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })) : 'before history'}</span>
        <span class="price-history-avail">${escapeHtml(e.by || '')}</span>
      </li>`).join('')
    : `<li class="price-history-item">${line.hours != null ? `${escapeHtml(fmtH(line.hours))} — no changes recorded yet.` : 'No hours entered yet.'}</li>`;
  try { window.getSelection()?.removeAllRanges(); } catch {}
  priceHistoryModal.hidden = false;
  priceHistoryOpenedAt = Date.now();
}
// Dot rule (v2026.10.02-1817): the line's hours were CHANGED — two or more log entries.
// Entered once and left alone is not worth a dot.
function hoursWereChanged(jobId, crewIndex, name) {
  const job = jobId ? Storage.getJob(jobId) : null;
  if (!job || !Array.isArray(job.crew)) return false;
  let line = job.crew[crewIndex];
  if (!line || (name && line.name !== name)) line = job.crew.find(c => c.name === name);
  return !!(line && Array.isArray(line.hoursLog) && line.hoursLog.length >= 2);
}
// Long-press helper: 500ms, cancelled by 8px of movement. Returns a function
// that says whether a click right now is the long-press's own release.
function onLongPress(el, fire) {
  let t = null, x = 0, y = 0, firedAt = 0;
  const clear = () => { if (t) { clearTimeout(t); t = null; } };
  el.addEventListener('pointerdown', (e) => {
    x = e.clientX; y = e.clientY; clear();
    t = setTimeout(() => { t = null; firedAt = Date.now(); fire(); }, 500);
  });
  el.addEventListener('pointermove', (e) => { if (Math.hypot(e.clientX - x, e.clientY - y) > 8) clear(); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => el.addEventListener(ev, clear));
  el.addEventListener('contextmenu', (e) => { if (Date.now() - firedAt < 1000) e.preventDefault(); });
  return () => Date.now() - firedAt < 700;
}
// Clicks landing within this window of the sheet opening are the long-press
// release, not a decision.
let priceHistoryOpenedAt = 0;
function priceHistoryJustOpened() { return Date.now() - priceHistoryOpenedAt < 500; }
const priceHistoryClose = document.getElementById('price-history-close');
if (priceHistoryClose) priceHistoryClose.addEventListener('click', () => {
  if (priceHistoryJustOpened()) return;
  priceHistoryModal.hidden = true;
});
if (priceHistoryModal) priceHistoryModal.addEventListener('click', (e) => {
  if (priceHistoryJustOpened()) return;
  if (e.target === priceHistoryModal) priceHistoryModal.hidden = true;
});

// ---------- price table header actions ----------
// The + and its two-item menu, same shape as the home screen's.
const priceFab = document.getElementById('price-fab');
const priceFabMenu = document.getElementById('price-fab-menu');
function closePriceFabMenu() { if (priceFabMenu) priceFabMenu.hidden = true; }
if (priceFab) priceFab.addEventListener('click', (e) => {
  e.stopPropagation();
  if (priceFabMenu) priceFabMenu.hidden = !priceFabMenu.hidden;
});
if (priceFabMenu) priceFabMenu.addEventListener('click', () => closePriceFabMenu());
document.addEventListener('click', (e) => {
  if (priceFabMenu && !priceFabMenu.hidden
      && !priceFabMenu.contains(e.target) && e.target !== priceFab) closePriceFabMenu();
});
const priceAddItemBtn = document.getElementById('price-add-item');
const priceAddVendorBtn = document.getElementById('price-add-vendor');
const priceShareBtn = document.getElementById('price-share');
const priceShareModal = document.getElementById('price-share-modal');
const priceShareList = document.getElementById('price-share-list');
const priceShareClose = document.getElementById('price-share-close');
const priceZoomIn = document.getElementById('price-zoom-in');
const priceZoomOut = document.getElementById('price-zoom-out');

if (priceAddItemBtn) priceAddItemBtn.addEventListener('click', () => {
  // askForName FIRST, with nothing awaited before it — that is what keeps the
  // focus inside the tap and the keyboard up.
  askForName({
    title: 'New item', saveLabel: 'Add item',
    similar: Storage.listPriceItems().map(i => i.name),
  }).then(async name => {
    if (!name) return;
    // The new row is in the cache before the write's first await, so it can join
    // the filter at once — even offline, where the write itself never settles.
    const before = new Set(Storage.listPriceItems().map(i => i.id));
    const saving = Storage.addPriceItem(name);
    const added = Storage.listPriceItems().find(i => !before.has(i.id));
    if (added) joinPriceFilter(pricePickItems, added.id);
    renderPriceTable();
    await saving;
  });
});
if (priceAddVendorBtn) priceAddVendorBtn.addEventListener('click', () => {
  askForName({
    title: 'New vendor', saveLabel: 'Add vendor',
    similar: Storage.getPriceConfig().vendors.map(v => v.name),
  }).then(async name => {
    if (!name) return;
    const before = new Set(Storage.getPriceConfig().vendors.map(v => v.id));
    const saving = Storage.addPriceVendor(name);
    const added = Storage.getPriceConfig().vendors.find(v => !before.has(v.id));
    if (added) joinPriceFilter(pricePickVendors, added.id);
    renderPriceTable();
    await saving;
  });
});
// Zoom by scaling type and spacing rather than transforming the table: a
// CSS transform on an ancestor establishes a containing block, which stops
// `position: sticky` working — that's what made the item column drift while
// scrolling sideways. Scaling the layout keeps sticky intact and the text
// crisp at every level.
function applyPriceZoomVar() {
  const view = document.getElementById('price-view');
  if (view) view.style.setProperty('--price-scale', String(priceZoom));
}

function setPriceZoom(z) {
  priceZoom = Math.max(0.5, Math.min(2, Math.round(z * 10) / 10));
  localStorage.setItem('na-price-zoom', String(priceZoom));
  applyPriceZoomVar();
}
if (priceZoomIn) priceZoomIn.addEventListener('click', () => setPriceZoom(priceZoom + 0.1));
// Ctrl + wheel / trackpad pinch (v2026.12.11-2233) — the A−/A+ buttons are gone.
(() => {
  const el = document.getElementById('price-scroll');
  if (!el) return;
  let wz = null, wt = 0;
  el.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const now = Date.now();
    if (wz === null || now - wt > 400) wz = priceZoom;
    wt = now;
    wz = Math.max(0.5, Math.min(2, wz * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025))));
    const oldZ = priceZoom;
    setPriceZoom(wz);
    if (priceZoom === oldZ) return;
    const r = el.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top, k = priceZoom / oldZ;
    el.scrollLeft = (el.scrollLeft + mx) * k - mx;
    el.scrollTop = (el.scrollTop + my) * k - my;
  }, { passive: false });
})();
if (priceZoomOut) priceZoomOut.addEventListener('click', () => setPriceZoom(priceZoom - 0.1));

if (priceShareBtn) priceShareBtn.addEventListener('click', () => {
  if (!priceShareModal || !isAdminRole()) return;
  const shared = Storage.getPriceConfig().sharedWith;
  const employees = Storage.listMembers().filter(m => m.role === 'employee');
  priceShareList.innerHTML = employees.length
    ? employees.map(m => `<li class="member-item">
        <label style="display:flex;align-items:center;gap:8px;flex:1;min-width:0;cursor:pointer;">
          <input type="checkbox" data-uid="${escapeHtml(m.uid)}" ${shared.includes(m.uid) ? 'checked' : ''} />
          <span class="member-email">${escapeHtml(m.name || m.email || m.uid)}</span>
        </label>
      </li>`).join('')
    : '<li class="member-item">No employees to share with yet.</li>';
  priceShareList.querySelectorAll('input[data-uid]').forEach(cb => {
    cb.addEventListener('change', async () => {
      const cur = Storage.getPriceConfig().sharedWith;
      const next = cb.checked ? [...new Set([...cur, cb.dataset.uid])] : cur.filter(u => u !== cb.dataset.uid);
      await Storage.savePriceConfig({ sharedWith: next });
      priceShareBtn.textContent = shareMenuLabel(next);
    });
  });
  priceShareModal.hidden = false;
});
if (priceShareClose) priceShareClose.addEventListener('click', () => { priceShareModal.hidden = true; });
if (priceShareModal) priceShareModal.addEventListener('click', (e) => { if (e.target === priceShareModal) priceShareModal.hidden = true; });

// ---------- viewport height ----------
// iOS changes the visible height as the address bar shows/hides, and 100dvh
// doesn't always keep up — the editor could end up taller than the screen on
// first load, letting its toolbar scroll out of view. Track the real height.
function editableFocused() {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable === true;
}
function keyboardInset(vv) {
  if (!vv || !editableFocused()) return 0;
  const gap = window.innerHeight - (vv.height + vv.offsetTop);
  if (!(gap > 120)) return 0;                       // browser chrome, not a keyboard
  return Math.min(gap, window.innerHeight * 0.6);   // never more than 60% of the screen
}

// Is the on-screen keyboard ACTUALLY up right now?
//
// Not the same question as "is a field focused". Dismissing the keyboard with
// Android's back button, iOS's Done key or a swipe-down leaves the field
// focused with the keyboard gone, so focus over-reports. keyboardInset already
// encodes the app's hard-won test for real keyboard occupancy (focus AND a gap
// bigger than browser chrome), so this just asks it.
//
// The grace window covers the open animation: the gap grows from zero, so a
// tap landing while the keyboard is sliding in would measure 0 and read as
// "down". If it measured up a moment ago and focus hasn't left, it's up.
// Cost: dismissing the keyboard and tapping a checkbox within 600ms still
// reads as "up", since a dismissal and an opening look the same from one
// sample. Shorten it before removing it — open animations run about 250ms.
let kbLastUpAt = 0;
// Android with interactive-widget=resizes-content (v2026.09.30-2137): the keyboard shrinks
// the LAYOUT viewport, so keyboardInset's gap is 0 and it never reports. The
// tell there is innerHeight dropping well below the tallest seen at this width.
let tallestInner = window.innerHeight, tallestAtWidth = window.innerWidth;
function keyboardShrunkLayout() {
  if (window.innerWidth !== tallestAtWidth) {        // rotated: start over
    tallestAtWidth = window.innerWidth;
    tallestInner = window.innerHeight;
  }
  tallestInner = Math.max(tallestInner, window.innerHeight);
  return editableFocused() && (tallestInner - window.innerHeight) > 120;
}
function keyboardIsUp() {
  if (keyboardInset(window.visualViewport) > 0 || keyboardShrunkLayout()) return true;
  return editableFocused() && (Date.now() - kbLastUpAt) < 600;
}
// How far the page is pinch-zoomed. `vv.scale` is the direct answer but Android
// Chrome does not always update it, so the WIDTH RATIO is the fallback: the
// visual viewport is the layout viewport divided by the zoom, so
// innerWidth / vv.width recovers it. Take whichever is larger — a missed zoom
// is the failure that shows, an over-reported one only hides the +.
function viewportZoom() {
  const vv = window.visualViewport;
  if (!vv) return 1;
  const byWidth = vv.width > 0 ? (window.innerWidth / vv.width) : 1;
  return Math.max(vv.scale || 1, byWidth || 1);
}
function updateAppVh() {
  // visualViewport shrinks when the on-screen keyboard appears; innerHeight
  // does not. Modals sized in vh therefore ran under the keyboard, hiding
  // whatever sat at the bottom (e.g. customer search results).
  //
  // It ALSO shrinks when you pinch-zoom, and that is not the same thing at all.
  // #calendar-view is sized from --app-vh, so zooming into the month grid
  // shrank the whole box and squashed every row to the same height — the bug
  // this multiply fixes. Dividing the visible height BACK by the zoom recovers
  // the layout height, leaving --app-vh responding to the keyboard alone.
  const vv = window.visualViewport;
  const zoom = viewportZoom();
  const h = vv ? vv.height * (zoom > 1.01 ? zoom : 1) : window.innerHeight;
  document.documentElement.style.setProperty('--app-vh', Math.round(h) + 'px');
  // How much of the layout viewport the KEYBOARD covers. `position: fixed`
  // anchors to the layout viewport, so a bottom-anchored button would sit
  // behind the keyboard without this offset.
  //
  // The raw gap is NOT trustworthy on its own: browser chrome (the URL bar)
  // produces one too, and treating that as a keyboard pushed every FAB up the
  // screen — mid-screen on one list, off the top on another. So require a
  // focused text field, ignore anything small enough to be chrome, and cap it
  // so a bad reading can never launch a control off-screen.
  const kb = keyboardInset(vv);
  if (kb > 0 || keyboardShrunkLayout()) kbLastUpAt = Date.now();   // feeds keyboardIsUp's grace window
  document.documentElement.style.setProperty('--kb-inset', kb + 'px');
  // PINCH ZOOM. A `position: fixed` control is laid out against the layout
  // viewport, so the browser magnifies it with everything else: the calendar's
  // + grew into a blue slab across the bottom of the grid. Counter-scaling was
  // rejected — a fixed element also drifts as you pan, so it would end up the
  // right size in the wrong place. Zoomed in, you are reading, not adding.
  // Threshold lowered from 1.05 to 1.01 (v2026.09.18-2259): a gentle pinch or a
  // double-tap zoom lands just under 1.05 on some browsers, and at 1.04 the +
  // is already a noticeably bigger blue disc.
  //
  // The KEYBOARD hides it too. It is bottom-anchored and lifted by --kb-inset,
  // which puts it right where the keyboard's top edge is — and a keyboard that
  // opens at the same moment as a zoom was the case the scale check alone kept
  // missing. Nothing is lost: the + adds a new record, which is not what you
  // are doing while typing in an existing one.
  const zoomed = zoom > 1.01;
  document.body.classList.toggle('vv-zoomed', zoomed || keyboardIsUp());
  document.body.classList.toggle('kb-up', !!keyboardIsUp());   // hides the + (v2026.12.04-2336)
  // Two classes, because they hide different things: Cancel/Save on a new
  // record must survive the keyboard (you are typing into that record), but
  // not a zoom.
  document.body.classList.toggle('vv-zoomed-pinch', zoomed);
}
// A pinch reports its scale through `scroll`/`resize` only as the gesture
// settles, and some browsers coalesce those — so the class could lag a whole
// gesture behind, which is exactly when the slab was visible. While a touch is
// in progress, poll instead of waiting to be told.
let vvPollTimer = null;
function startViewportPoll() {
  if (vvPollTimer) return;
  vvPollTimer = setInterval(updateAppVh, 100);
}
function stopViewportPoll() {
  if (!vvPollTimer) return;
  clearInterval(vvPollTimer);
  vvPollTimer = null;
  updateAppVh();            // one last reading once the gesture has settled
}
document.addEventListener('touchstart', startViewportPoll, { passive: true });
document.addEventListener('touchend', () => setTimeout(stopViewportPoll, 400), { passive: true });
document.addEventListener('touchcancel', () => setTimeout(stopViewportPoll, 400), { passive: true });
updateAppVh();
window.addEventListener('resize', updateAppVh);
window.addEventListener('orientationchange', updateAppVh);
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', updateAppVh);
  // A pinch fires `scroll` too, and on some browsers ONLY scroll once the
  // gesture settles — without it the class lags a zoom by a whole gesture.
  window.visualViewport.addEventListener('scroll', updateAppVh);
}
// The keyboard announces itself through focus, not only through resize.
window.addEventListener('focusin', updateAppVh);
window.addEventListener('focusout', () => setTimeout(updateAppVh, 50));

// ---------- price table: pinch zoom ----------
// Two-finger pinch adjusts the same zoom the −/+ buttons use. One finger is
// left alone so normal scrolling/panning still works.
const priceScrollEl = document.getElementById('price-scroll');
// Lifting a pinch used to land as a tap on whatever cell was under the finger,
// opening its editor. Any multi-touch gesture now suppresses cell taps briefly
// after the last finger leaves.
// Multi-touch is tracked for the WHOLE price view, not per cell. Per-cell
// guards weren't enough: the first finger lands on a cell (starting its
// long-press) before the second arrives, and the second finger only cancelled
// the timer on the cell IT touched. Clicks are also swallowed in the capture
// phase during and just after a gesture, so nothing downstream sees them.
let pinchSuppressUntil = 0;
let pricePointerCount = 0;
const priceLongPressCancels = new Set();   // cancel callbacks for open timers
// priceMulti (v2026.11.25-2357): stays on from the second finger until EVERY finger is up,
// so the finger left after a pinch can't long-press a cell or a header.
let priceMulti = false;
function pinchJustHappened() { return priceMulti || pricePointerCount >= 2 || Date.now() < pinchSuppressUntil; }
// A long press (or right-click) has just opened the history sheet. The click
// that a long press leaves behind must not also open the cell editor.
let priceTapSuppressUntil = 0;
function suppressPriceTap(ms = 700) { priceTapSuppressUntil = Date.now() + ms; }
function priceTapSuppressed() { return Date.now() < priceTapSuppressUntil; }
function cancelAllPriceLongPress() {
  priceLongPressCancels.forEach(fn => { try { fn(); } catch (e) {} });
}
const priceViewEl = document.getElementById('price-view');
if (priceViewEl) {
  const bump = () => { pinchSuppressUntil = Date.now() + 500; };
  priceViewEl.addEventListener('pointerdown', (e) => {
    if (e.isPrimary) { pricePointerCount = 0; priceMulti = false; }
    pricePointerCount++;
    if (pricePointerCount >= 2) { priceMulti = true; bump(); cancelAllPriceLongPress(); }
  }, true);
  const release = () => {
    if (pricePointerCount >= 2 || priceMulti) bump();       // keep suppressing past the release
    pricePointerCount = Math.max(0, pricePointerCount - 1);
    if (!pricePointerCount) priceMulti = false;
  };
  priceViewEl.addEventListener('pointerup', release, true);
  priceViewEl.addEventListener('pointercancel', release, true);
  // Swallow the click a pinch leaves behind, before any cell/button sees it
  priceViewEl.addEventListener('click', (e) => {
    if (!pinchJustHappened()) return;
    e.stopPropagation();
    e.preventDefault();
  }, true);
}
if (priceScrollEl) {
  const pts = new Map();
  let startDist = 0, startZoom = 1;
  const dist = () => {
    const [a, b] = [...pts.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  priceScrollEl.addEventListener('pointerdown', (e) => {
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) {
      startDist = dist();
      startZoom = priceZoom;
      pinchSuppressUntil = Date.now() + 400;   // a pinch has begun
    }
  });
  let carry = null;   // (v2026.11.25-2357) the finger left after a pinch: { id, x, y }
  priceScrollEl.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    const prev = pts.get(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2 && startDist > 0) {
      e.preventDefault();
      pinchSuppressUntil = Date.now() + 400;
      // Centred on the fingers (v2026.11.25-2357): keep the point between them still while
      // the table grows or shrinks — it used to zoom from the top-left corner.
      const oldZ = priceZoom;
      setPriceZoom(startZoom * (dist() / startDist));
      if (priceZoom !== oldZ) {
        const [a, b] = [...pts.values()];
        const r = priceScrollEl.getBoundingClientRect();
        const mx = (a.x + b.x) / 2 - r.left, my = (a.y + b.y) / 2 - r.top;
        const k = priceZoom / oldZ;
        priceScrollEl.scrollLeft = (priceScrollEl.scrollLeft + mx) * k - mx;
        priceScrollEl.scrollTop = (priceScrollEl.scrollTop + my) * k - my;
      }
    } else if (pts.size === 1 && carry && carry.id === e.pointerId && prev) {
      // One finger lifted mid-pinch: the other carries on scrolling the table.
      priceScrollEl.scrollLeft -= e.clientX - prev.x;
      priceScrollEl.scrollTop -= e.clientY - prev.y;
    }
  });
  const dropPt = (e) => {
    const wasPinch = pts.size >= 2;
    if (wasPinch) pinchSuppressUntil = Date.now() + 400;  // keep it live past the release
    pts.delete(e.pointerId);
    if (pts.size < 2) startDist = 0;
    if (wasPinch && pts.size === 1) carry = { id: [...pts.keys()][0] };
    if (!pts.size) carry = null;
  };
  priceScrollEl.addEventListener('pointerup', dropPt);
  priceScrollEl.addEventListener('pointercancel', dropPt);
  priceScrollEl.addEventListener('pointerleave', dropPt);
}

// ---------- price table: ⋯ menu ----------
const priceMoreBtn = document.getElementById('price-more-btn');
const priceMoreDropdown = document.getElementById('price-more-dropdown');
function closePriceMenu() { if (priceMoreDropdown) priceMoreDropdown.hidden = true; }
if (priceMoreBtn) priceMoreBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (priceMoreDropdown) priceMoreDropdown.hidden = !priceMoreDropdown.hidden;
});
if (priceMoreDropdown) priceMoreDropdown.addEventListener('click', () => closePriceMenu());
// UNDO DELETE in the ⋯ menu (v2026.11.30-2325): the bubble only lasts a few seconds, so the
// last price-table delete stays undoable from here until the next delete replaces it.
// Kept in memory only — a reload forgets it.
let priceLastDelete = null;   // { label, undo, done }
function updatePriceUndoItem() {
  const b = document.getElementById('price-undo-delete');
  if (!b) return;
  b.hidden = !priceLastDelete || !Storage.canEditPriceTable();
  b.textContent = priceLastDelete ? `Undo delete: ${priceLastDelete.label}` : 'Undo delete';
}
function notePriceDelete(label, toastMsg, undo) {
  const rec = { label, undo, done: false };
  priceLastDelete = rec;
  updatePriceUndoItem();
  showActionToast(toastMsg, () => runPriceUndo(rec));
}
async function runPriceUndo(rec) {
  if (!rec || rec.done) return;   // never restore twice (bubble, then menu)
  rec.done = true;
  if (priceLastDelete === rec) priceLastDelete = null;
  updatePriceUndoItem();
  await rec.undo();
}
const priceUndoBtn = document.getElementById('price-undo-delete');
if (priceUndoBtn) priceUndoBtn.addEventListener('click', () => runPriceUndo(priceLastDelete));
// The legend used to be a permanent strip under the table. It only needs
// reading once, and it sat exactly where the keyboard wants to be while a
// price is being typed — so it moved in here.
const priceLegendBtn = document.getElementById('price-legend-btn');
const priceLegendModal = document.getElementById('price-legend-modal');
const priceLegendClose = document.getElementById('price-legend-close');
if (priceLegendBtn && priceLegendModal) {
  priceLegendBtn.addEventListener('click', () => { priceLegendModal.hidden = false; });
}
if (priceLegendClose && priceLegendModal) {
  priceLegendClose.addEventListener('click', () => { priceLegendModal.hidden = true; });
}
if (priceLegendModal) {
  priceLegendModal.addEventListener('click', (e) => {
    if (e.target === priceLegendModal) priceLegendModal.hidden = true;
  });
}
document.addEventListener('click', (e) => {
  if (priceMoreDropdown && !priceMoreDropdown.hidden
      && !priceMoreDropdown.contains(e.target) && e.target !== priceMoreBtn) closePriceMenu();
});

// ---------- calendar and hours: ⋯ menus ----------
// Same shape as the price menu above. Dropdowns are NOT .modal-overlay, so the
// MutationObserver that gives modals a back press doesn't cover them — closing
// on navigation and on an outside tap has to be wired by hand.
const moreMenus = [
  ['cal-more-btn', 'cal-more-dropdown'],
  ['calday-more-btn', 'calday-more-dropdown'],   // v2026.11.10-2054
  ['hours-more-btn', 'hours-more-dropdown'],
  // v2026.09.21-2300: the customers list (sort) and one customer (delete).
  ['customers-more-btn', 'customers-more-dropdown'],
  ['home-more-btn', 'home-more-dropdown'],   // v2026.10.01-1904: Refresh, Layout
  ['customer-more-btn', 'customer-more-dropdown'],
  ['invoice-more-btn', 'invoice-more-dropdown'],   // v2026.12.07-0415
  ['invoices-more-btn', 'invoices-more-dropdown'],   // the list's ⋯ (tour entry)
  ['orphan-more-btn', 'orphan-more-dropdown'],   // v2026.09.21-2331 (sort)
].map(([btnId, dropId]) => ({
  btn: document.getElementById(btnId),
  drop: document.getElementById(dropId),
})).filter(m => m.btn && m.drop);

moreMenus.forEach(({ btn, drop }) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    drop.hidden = !drop.hidden;
  });
  drop.addEventListener('click', () => { drop.hidden = true; });
  document.addEventListener('click', (e) => {
    if (!drop.hidden && !drop.contains(e.target) && e.target !== btn) drop.hidden = true;
  });
});

// ONE MENU AT A TIME (v2026.12.12-0659). With a ⋯ or + menu open, a tap anywhere outside it only closes it:
// nothing under the tap reacts — another menu's button included — and the next tap works.
// Capture phase on the document, so it runs before every other handler.
(() => {
  const openMenus = () => Array.from(document.querySelectorAll('.editor-more-dropdown, .fab-menu')).filter(m => !m.hidden);
  let swallowUntil = 0;
  document.addEventListener('pointerdown', (e) => {
    const open = openMenus();
    if (!open.length || open.some(m => m.contains(e.target))) return;
    open.forEach(m => { m.hidden = true; });
    swallowUntil = Date.now() + 700;
    e.stopPropagation();   // no preventDefault: a scroll may start here
  }, true);
  const swallow = (e) => {
    if (Date.now() >= swallowUntil) return;
    if (e.type === 'click') swallowUntil = 0;
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();
  };
  document.addEventListener('mousedown', swallow, true);   // also keeps a box from taking focus
  document.addEventListener('click', swallow, true);
})();

// Every ⋯ dropdown in the app, closed in one call — used on navigation and
// before a tutorial starts, since an open menu would sit over the very thing
// the first bubble points at.
function closeAllMoreMenus() {
  closePriceMenu();
  moreMenus.forEach(({ drop }) => { drop.hidden = true; });
  const editorDrop = document.getElementById('editor-more-dropdown');
  if (editorDrop) editorDrop.hidden = true;
}

// ---------- price table: reorder mode ----------
let priceFilter = '';
let priceReorderMode = false;
// Rows/columns ticked in layout mode, to be moved to the top/front in one go
const priceSelItems = new Set();
const priceSelVendors = new Set();
document.querySelectorAll('[data-price-sort]').forEach(b => b.addEventListener('click', () => {
  priceSort = b.dataset.priceSort || '';
  if (priceSort) localStorage.setItem('na-price-sort', priceSort);
  else localStorage.removeItem('na-price-sort');
  // Leaving Layout mode on while the rows resort would show drag handles for
  // an order that isn't the one being displayed.
  if (priceSort && priceReorderMode) exitPriceReorderMode();
  renderPriceTable();
}));
// Shared by the Layout button and the sort toggle, so the button's label,
// pressed state and the mode flag can't drift apart.
function exitPriceReorderMode() {
  priceReorderMode = false;
  priceSelItems.clear(); priceSelVendors.clear();
  if (priceReorderBtn) {
    priceReorderBtn.setAttribute('aria-pressed', 'false');
    priceReorderBtn.textContent = 'Layout';
    priceReorderBtn.classList.remove('active');
  }
}
// Filter (v2026.11.19-2156): one header button. Off → picking (fresh ticks); picking →
// apply, or no filter if nothing is ticked; on → picking again with the ticks kept.
function startPriceFilterPicking(keepTicks) {
  if (!keepTicks) { pricePickItems.clear(); pricePickVendors.clear(); }
  priceFilterWasOn = keepTicks;
  priceFilterMode = 'picking';
  // You cannot tick a row a search has hidden, so the box goes on the way in.
  clearPriceSearchBox();
  // Layout's checkboxes mean "move these to the top" and the filter's mean
  // "keep these" — two sets of identical boxes on one table is unreadable.
  if (priceReorderMode) exitPriceReorderMode();
  savePriceFilter();
  openCellKey = null;
  renderPriceTable();
}
const priceFilterBtn = document.getElementById('price-filter-btn');
if (priceFilterBtn) priceFilterBtn.addEventListener('click', () => {
  if (priceFilterMode === 'off') { startPriceFilterPicking(false); return; }
  if (priceFilterMode === 'on') { startPriceFilterPicking(true); return; }
  // Applying with nothing ticked is a cancel: no filter, no message (v2026.11.19-2156).
  if (!pricePickItems.size && !pricePickVendors.size) clearPriceFilter();
  else priceFilterMode = 'on';
  clearPriceSearchBox();
  savePriceFilter();
  openCellKey = null;
  renderPriceTable();
});
const priceFilterOffBtn = document.getElementById('price-filter-off');
if (priceFilterOffBtn) priceFilterOffBtn.addEventListener('click', () => {
  clearPriceFilter();
  clearPriceSearchBox();
  openCellKey = null;
  renderPriceTable();
});

// FILTER PRESETS (v2026.12.12-1609). A preset is a named set of ticked items and vendors, kept per person in the
// synced pref na-price-presets (like pinned notes), so it follows you to your other devices; the
// filter that is ON stays per device. Applying one skips any item or vendor that is no longer in the
// table — renamed ones keep their id, so only deleted ones drop out.
function getPricePresets() {
  try { const a = JSON.parse(localStorage.getItem('na-price-presets') || '[]'); return Array.isArray(a) ? a.filter(p => p && p.name) : []; }
  catch (e) { return []; }
}
function setPricePresets(list) {
  try { localStorage.setItem('na-price-presets', JSON.stringify(list)); } catch (e) {}
  pushUserPrefs();
}
function renderPricePresets() {
  const list = getPricePresets();
  const on = priceFilterMode === 'on' && (pricePickItems.size || pricePickVendors.size);
  const save = document.getElementById('price-presets-save');
  if (save) save.hidden = !on;
  const hint = document.getElementById('price-presets-hint');
  if (hint) hint.textContent = on ? '' : 'Turn a filter on, then come back here to save it.';
  const ul = document.getElementById('price-presets-list');
  if (!ul) return;
  const n = (a) => (Array.isArray(a) ? a.length : 0);
  ul.innerHTML = list.length ? list.map((p, i) => `<li class="member-item price-preset-row" data-i="${i}">
      <button type="button" class="price-preset-apply"><span>${escapeHtml(p.name)}</span>
        <span class="muted">${n(p.items)} item${n(p.items) === 1 ? '' : 's'} · ${n(p.vendors)} vendor${n(p.vendors) === 1 ? '' : 's'}</span></button>
      <button type="button" class="employee-remove" data-del aria-label="Remove ${escapeHtml(p.name)}">×</button>
    </li>`).join('') : '<li class="keyword-empty">No presets yet.</li>';
}
function applyPricePreset(p) {
  const itemIds = new Set(Storage.listPriceItems().map(i => i.id));
  const vendorIds = new Set((Storage.getPriceConfig().vendors || []).map(v => v.id));
  const items = (p.items || []).filter(id => itemIds.has(id));
  const vendors = (p.vendors || []).filter(id => vendorIds.has(id));
  if (!items.length && !vendors.length) { showActionToast(`None of “${p.name}”’s items or vendors are in the table any more`); return false; }
  pricePickItems.clear(); items.forEach(id => pricePickItems.add(id));
  pricePickVendors.clear(); vendors.forEach(id => pricePickVendors.add(id));
  priceFilterMode = 'on'; priceFilterWasOn = false;
  clearPriceSearchBox();
  savePriceFilter();
  openCellKey = null;
  renderPriceTable();
  return true;
}
(() => {
  const m = document.getElementById('price-presets-modal');
  const btn = document.getElementById('price-presets-btn');
  if (!m || !btn) return;
  btn.addEventListener('click', () => { renderPricePresets(); m.hidden = false; });
  m.addEventListener('click', (e) => {
    if (e.target === m || e.target.closest('#price-presets-close')) { m.hidden = true; return; }
    const row = e.target.closest('[data-i]');
    if (!row) return;
    const list = getPricePresets();
    const i = Number(row.dataset.i);
    const p = list[i];
    if (!p) return;
    if (e.target.closest('[data-del]')) {
      setPricePresets(list.filter((_, k) => k !== i));
      renderPricePresets();
      showActionToast(`Preset “${p.name}” removed — tap to undo`, () => {
        const now = getPricePresets(); now.splice(Math.min(i, now.length), 0, p); setPricePresets(now); renderPricePresets();
      });
      return;
    }
    if (e.target.closest('.price-preset-apply') && applyPricePreset(p)) m.hidden = true;
  });
  const name = document.getElementById('price-presets-name');
  const save = () => {
    const nm = (name.value || '').trim();
    if (!nm) { name.focus(); return; }
    const p = { name: nm, items: [...pricePickItems], vendors: [...pricePickVendors], at: new Date().toISOString() };
    const list = getPricePresets();
    const i = list.findIndex(x => String(x.name).toLowerCase() === nm.toLowerCase());
    if (i >= 0) list[i] = p; else list.push(p);
    setPricePresets(list);
    name.value = '';
    renderPricePresets();
    showActionToast(i >= 0 ? `Preset “${nm}” updated` : `Saved as “${nm}”`, null, 2500);
  };
  document.getElementById('price-presets-save-btn').addEventListener('click', save);
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
})();

const priceReorderBtn = document.getElementById('price-reorder');
{ const li = document.getElementById('price-layout-item'); if (li && priceReorderBtn) li.addEventListener('click', () => { closePriceMenu(); priceReorderBtn.click(); }); }   // v2026.12.11-2233
if (priceReorderBtn) priceReorderBtn.addEventListener('click', () => {
  // Dragging edits the MANUAL order, so entering Layout puts the table back
  // into it — otherwise you'd be rearranging rows you aren't looking at.
  if (!priceReorderMode && priceSort) {
    priceSort = '';
    localStorage.removeItem('na-price-sort');
  }
  // A filter that is ON stays on (v2026.11.19-2203): Layout works on what you can
  // see, and top/bottom mean the whole table. Half-picked ticks are dropped.
  if (!priceReorderMode && priceFilterMode === 'picking') {
    if (priceFilterWasOn) priceFilterMode = 'on'; else clearPriceFilter();
    savePriceFilter();
  }
  priceReorderMode = !priceReorderMode;
  priceReorderBtn.setAttribute('aria-pressed', String(priceReorderMode));
  // "Finish layout", not "Done": coming back to it later, Done says nothing
  // about what is being finished (v2026.11.19-2156). Each move already saved.
  priceReorderBtn.textContent = priceReorderMode ? 'Finish layout' : 'Layout';
  priceReorderBtn.classList.toggle('active', priceReorderMode);
  if (priceReorderMode && priceFilter) {
    // Reordering a filtered view would move rows relative to ones you can't
    // see — clear the filter on the way in.
    priceFilter = '';
    if (priceSearchInput) priceSearchInput.value = '';
    refreshSearchClears();
  }
  if (!priceReorderMode) { priceSelItems.clear(); priceSelVendors.clear(); }
  openCellKey = null;
  renderPriceTable();
});

function renderPriceSelectBar() {
  const bar = document.getElementById('price-select-bar');
  const count = document.getElementById('price-select-count');
  if (!bar) return;
  const n = priceSelItems.size + priceSelVendors.size;
  bar.hidden = !(priceReorderMode && n > 0);
  if (count) {
    const parts = [];
    if (priceSelItems.size) parts.push(`${priceSelItems.size} item${priceSelItems.size === 1 ? '' : 's'}`);
    if (priceSelVendors.size) parts.push(`${priceSelVendors.size} vendor${priceSelVendors.size === 1 ? '' : 's'}`);
    count.textContent = `${parts.join(' · ')} selected`;
  }
  // Top/bottom only make sense for rows (v2026.11.19-2203).
  const rows = priceSelItems.size > 0, cols = priceSelVendors.size > 0;
  const first = document.getElementById('price-move-top');
  const last = document.getElementById('price-move-bottom');
  if (first) first.textContent = rows && cols ? 'Move to start' : cols ? 'Move to far left' : 'Move to top';
  if (last) last.textContent = rows && cols ? 'Move to end' : cols ? 'Move to far right' : 'Move to bottom';
}
// Selected rows go to the top / selected columns to the front, keeping their
// relative order; everything else follows. Then every order value is
// renumbered so the result is stable.
// toEnd (v2026.11.19-2203): to the bottom / far right instead. Always the WHOLE
// table, filter or not — rows the filter hides keep their order around them.
async function movePriceSelection(toEnd) {
  const movedRows = priceSelItems.size > 0, movedCols = priceSelVendors.size > 0;
  if (movedRows) {
    // Only the ticked rows get new orders, just past either end of the rest (v2026.11.22-0950).
    // It used to renumber the whole table one awaited write at a time, redrawing
    // after each — the rows visibly crept up a spot at a time.
    const items = Storage.listPriceItems();
    const picked = items.filter(i => priceSelItems.has(i.id));
    const rest = items.filter(i => !priceSelItems.has(i.id));
    if (picked.length && rest.length) {
      const orders = {};
      const ords = rest.map(i => i.order ?? 0);
      const base = toEnd ? Math.max(...ords) + 1 : Math.min(...ords) - picked.length;
      picked.forEach((it, k) => { orders[it.id] = base + k; });
      Storage.setPriceItemOrders(orders);
    }
  }
  if (priceSelVendors.size) {
    const vendors = Storage.getPriceConfig().vendors.slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const picked = vendors.filter(v => priceSelVendors.has(v.id));
    const rest = vendors.filter(v => !priceSelVendors.has(v.id));
    await Storage.savePriceConfig({ vendors: (toEnd ? [...rest, ...picked] : [...picked, ...rest]).map((v, i) => ({ ...v, order: i })) });
  }
  priceSelItems.clear();
  priceSelVendors.clear();
  renderPriceTable();
  // Show where they landed (v2026.11.22-0950).
  if (priceScrollEl) {
    if (movedRows) priceScrollEl.scrollTop = toEnd ? priceScrollEl.scrollHeight : 0;
    if (movedCols) priceScrollEl.scrollLeft = toEnd ? priceScrollEl.scrollWidth : 0;
  }
}
const priceSearchInput = document.getElementById('price-search');
if (priceSearchInput) priceSearchInput.addEventListener('input', () => {
  priceFilter = priceSearchInput.value;
  priceShowOutside = false;
  openCellKey = null;
  renderPriceTable();
});

const priceMoveTopBtn = document.getElementById('price-move-top');
if (priceMoveTopBtn) priceMoveTopBtn.addEventListener('click', () => movePriceSelection(false));
const priceMoveBottomBtn = document.getElementById('price-move-bottom');
if (priceMoveBottomBtn) priceMoveBottomBtn.addEventListener('click', () => movePriceSelection(true));
const priceSelClearBtn = document.getElementById('price-select-clear');
if (priceSelClearBtn) priceSelClearBtn.addEventListener('click', () => {
  priceSelItems.clear(); priceSelVendors.clear(); renderPriceTable();
});
// ---------- price table: CSV export / import ----------
function priceCsvCell(entry) {
  if (!entry) return '';
  const price = entry.price == null ? '' : Number(entry.price).toFixed(2);
  return `${price}|${entry.avail || 'yes'}|${entry.date || ''}`;
}
function csvEscape(v) {
  let s = String(v == null ? '' : v);
  // A leading = + - @ makes Excel run the cell as a formula (v2026.11.10-2015). An
  // apostrophe makes it text; plain numbers such as -5 are left alone.
  if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?\d+(\.\d+)?$/.test(s)) s = "'" + s;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function downloadCsv(rows, filename) {
  const csv = rows.map(r => r.map(csvEscape).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function priceExportVendors() {
  return Storage.getPriceConfig().vendors.slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}
// Latest prices: the grid, newest entry per cell
function exportPriceCsv() {
  const vendors = priceExportVendors();
  const rows = [['Item', ...vendors.map(v => v.name)]];
  for (const item of Storage.listPriceItems()) {
    rows.push([item.name, ...vendors.map(v => priceCsvCell(Storage.latestPriceEntry(item, v.id)))]);
  }
  downloadCsv(rows, `price-table-${new Date().toISOString().slice(0, 10)}.csv`);
}
// Full history: one row per entry, in the LIST layout the import reads
// (Item,Vendor,Price,Date,Availability), so it round-trips without loss.
// Oldest first within each cell, which is the order they happened in.
function exportPriceHistoryCsv() {
  const vendors = priceExportVendors();
  const rows = [['Item', 'Vendor', 'Price', 'Date', 'Availability']];
  for (const item of Storage.listPriceItems()) {
    for (const v of vendors) {
      for (const e of Storage.priceHistory(item, v.id).slice().reverse()) {
        rows.push([item.name, v.name, e.price == null ? '' : Number(e.price).toFixed(2), e.date || '', e.avail || 'yes']);
      }
    }
  }
  downloadCsv(rows, `price-history-${new Date().toISOString().slice(0, 10)}.csv`);
}
const priceExportBtn = document.getElementById('price-export');
const priceExportModal = document.getElementById('price-export-modal');
const closePriceExport = () => { if (priceExportModal) priceExportModal.hidden = true; };
if (priceExportBtn) priceExportBtn.addEventListener('click', () => {
  if (priceExportModal) priceExportModal.hidden = false; else exportPriceCsv();
});
if (priceExportModal) {
  document.getElementById('price-export-latest').addEventListener('click', () => { closePriceExport(); exportPriceCsv(); });
  document.getElementById('price-export-history').addEventListener('click', () => { closePriceExport(); exportPriceHistoryCsv(); });
  document.getElementById('price-export-close').addEventListener('click', closePriceExport);
  priceExportModal.addEventListener('click', (e) => { if (e.target === priceExportModal) closePriceExport(); });
}
// Reset: wipe every item AND every vendor column, admin only. The modal leads
// with a full-history backup so a wipe is never one tap from losing data; the
// final confirm states the exact counts. Sharing (priceMeta.sharedWith) stays.
const priceResetBtn = document.getElementById('price-reset');
const priceResetModal = document.getElementById('price-reset-modal');
const priceResetStatus = document.getElementById('price-reset-status');
const closePriceReset = () => { if (priceResetModal) priceResetModal.hidden = true; };
async function resetPriceTable() {
  const items = Storage.listPriceItems();
  const vendors = Storage.getPriceConfig().vendors;
  if (!items.length && !vendors.length) { priceResetStatus.textContent = 'The price table is already empty.'; return; }
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const ok = await askConfirm(
    `Delete all ${plural(items.length, 'item', 'items')} and ${plural(vendors.length, 'vendor', 'vendors')}, with every price in them? This can't be undone.`,
    { title: 'Reset price table', okLabel: 'Delete everything' });
  if (!ok) return;
  const delBtn = document.getElementById('price-reset-delete');
  delBtn.disabled = true;
  let done = 0;
  for (const item of items) {
    await Storage.removePriceItem(item.id);
    done++;
    if (done % 10 === 0) priceResetStatus.textContent = `Deleting… ${done} of ${items.length} items`;
  }
  // One write for every column — removePriceVendor would also rewrite each row
  await Storage.savePriceConfig({ vendors: [] });
  priceLastDelete = null;   // nothing left to put one row back into
  updatePriceUndoItem();
  delBtn.disabled = false;
  exitPriceReorderMode();
  clearPriceFilter();
  clearPriceSearchBox();
  closePriceReset();
  renderPriceTable();
}
if (priceResetBtn && priceResetModal) {
  priceResetBtn.addEventListener('click', () => {
    priceResetStatus.textContent = '';
    priceResetModal.hidden = false;
  });
  document.getElementById('price-reset-backup').addEventListener('click', () => {
    exportPriceHistoryCsv();
    priceResetStatus.textContent = 'Backup saved to your downloads.';
  });
  document.getElementById('price-reset-delete').addEventListener('click', resetPriceTable);
  document.getElementById('price-reset-close').addEventListener('click', closePriceReset);
  priceResetModal.addEventListener('click', (e) => { if (e.target === priceResetModal) closePriceReset(); });
}

// Split a pasted table: real CSV (quoted commas) or tab-separated from a sheet
function parseDelimited(text) {
  const useTab = text.includes('\t');
  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
      continue;
    }
    if (c === '"') { inQuotes = true; continue; }
    if (c === (useTab ? '\t' : ',')) { row.push(field.trim()); field = ''; continue; }
    if (c === '\n') { row.push(field.trim()); rows.push(row); row = []; field = ''; continue; }
    if (c === '\r') continue;
    field += c;
  }
  row.push(field.trim());
  if (row.length > 1 || row[0] !== '') rows.push(row);
  return rows.filter(r => r.some(v => v !== ''));
}
// A cell is "12.99", "12.99|soon", or "12.99|no|2026-07-22"; empty = skip
function parsePriceCell(raw) {
  const s = (raw || '').trim();
  if (!s) return null;
  const [p, a, d] = s.split('|').map(x => (x || '').trim());
  // Strip currency symbols/spaces, but text with NO digits must not become 0:
  // Number('') === 0, so "abc" would silently import as 0.00.
  const cleaned = p.replace(/[^0-9.\-]/g, '');
  const priceNum = p === '' ? null : (cleaned === '' ? NaN : Number(cleaned));
  if (p !== '' && Number.isNaN(priceNum)) return null;
  return {
    price: priceNum,
    avail: ['yes', 'no', 'soon', 'later'].includes(a) ? a : 'yes',
    date: /^\d{4}-\d{2}-\d{2}$/.test(d || '') ? d : new Date().toISOString().slice(0, 10),
  };
}
// Two layouts are accepted, told apart by the header row:
//   GRID  — Item,Vendor A,Vendor B…  one row per item, a cell per vendor
//   LIST  — Item,Vendor,Price,Date[,Availability]  one row per price entry
// The same item may appear on many rows in either; every row adds history.
function isPriceListHeader(header) {
  const h = header.map(x => (x || '').trim().toLowerCase());
  return h[0] === 'item' && (h[1] === 'vendor' || h[1] === 'supplier') && h[2] === 'price';
}
function analysePriceImport(text) {
  const rows = parseDelimited(text);
  if (rows.length < 2) return { error: 'Need a header row and at least one item row.' };
  const cfg = Storage.getPriceConfig();
  const existingVendors = cfg.vendors;
  const existingItems = Storage.listPriceItems();
  const vendorIdByName = new Map(existingVendors.map(v => [v.name.toLowerCase(), v.id]));
  const itemByName = new Map(existingItems.map(i => [i.name.toLowerCase(), i]));
  // Flatten either layout to { itemName, vendorName, entry }
  const flat = [];
  let skipped = 0;
  const list = isPriceListHeader(rows[0]);
  if (list) {
    for (const r of rows.slice(1)) {
      const name = (r[0] || '').trim(), vName = (r[1] || '').trim();
      if (!name || !vName) { skipped++; continue; }
      const cell = [r[2] || '', (r[4] || '').trim().toLowerCase(), (r[3] || '').trim()].join('|');
      const parsed = (r[2] || '').trim() || (r[3] || '').trim() ? parsePriceCell(cell) : null;
      if (parsed) flat.push({ itemName: name, vendorName: vName, entry: parsed });
      else skipped++;
    }
  } else {
    const header = rows[0].slice(1);
    for (const r of rows.slice(1)) {
      const name = (r[0] || '').trim();
      if (!name) continue;
      header.forEach((vName, idx) => {
        if (!vName) return;
        const parsed = parsePriceCell(r[idx + 1]);
        if (parsed) flat.push({ itemName: name, vendorName: vName.trim(), entry: parsed });
        else if ((r[idx + 1] || '').trim()) skipped++;
      });
      // An item row with no prices still creates the item
      if (!header.some((v, idx) => v && (r[idx + 1] || '').trim())) flat.push({ itemName: name });
    }
  }
  // Skip entries already in the table, or repeated in this file: same item,
  // vendor, date and price. Importing the same file twice adds nothing.
  const seen = new Set();
  const keyOf = (itemName, vendorName, e) =>
    [itemName.toLowerCase(), vendorName.toLowerCase(), e.date, e.price == null ? '' : Number(e.price).toFixed(2)].join('\u0001');
  for (const item of existingItems) {
    for (const v of existingVendors) {
      for (const e of ((item.cells || {})[v.id] || [])) seen.add(keyOf(item.name, v.name, e));
    }
  }
  const planByItem = new Map();
  const newVendors = new Map();
  let entries = 0, duplicates = 0;
  for (const f of flat) {
    const k = f.itemName.toLowerCase();
    if (!planByItem.has(k)) planByItem.set(k, { itemName: f.itemName, cells: [] });
    if (!f.entry) continue;
    const key = keyOf(f.itemName, f.vendorName, f.entry);
    if (seen.has(key)) { duplicates++; continue; }
    seen.add(key);
    if (!vendorIdByName.has(f.vendorName.toLowerCase()) && !newVendors.has(f.vendorName.toLowerCase())) {
      newVendors.set(f.vendorName.toLowerCase(), f.vendorName);
    }
    planByItem.get(k).cells.push({ vendorName: f.vendorName, entry: f.entry });
    entries++;
  }
  const plan = [...planByItem.values()];
  // Counted once per item, however many rows it appears on
  const newItemNames = plan.filter(p => !itemByName.has(p.itemName.toLowerCase())).map(p => p.itemName);
  return { plan, list, newVendors: [...newVendors.values()], newItems: newItemNames.length, newItemNames, entries, duplicates, skipped };
}
async function applyPriceImport(analysis, onProgress) {
  // Create any missing vendors first, then rows, then entries — ONE write per
  // item rather than one per entry, so a few thousand entries stay quick.
  for (const name of analysis.newVendors) await Storage.addPriceVendor(name);
  const vendors = Storage.getPriceConfig().vendors;
  const vendorByName = new Map(vendors.map(v => [v.name.toLowerCase(), v]));
  // `added` must be unique per entry: deleting from the history sheet matches on it
  let stamp = Date.now();
  let done = 0;
  // Reversed because each new item lands at the TOP, so the file's order is kept
  for (const row of [...analysis.plan].reverse()) {
    let item = Storage.listPriceItems().find(i => i.name.toLowerCase() === row.itemName.toLowerCase());
    if (!item) item = await Storage.addPriceItem(row.itemName);
    if (!item) continue;
    if (row.cells.length) {
      const cells = { ...(item.cells || {}) };
      for (const c of row.cells) {
        const v = vendorByName.get(c.vendorName.toLowerCase());
        if (!v) continue;
        const e = c.entry;
        cells[v.id] = [...(cells[v.id] || []), {
          price: (e.price === '' || e.price == null) ? null : Number(e.price),
          date: e.date,
          avail: e.avail,
          added: new Date(stamp++).toISOString(),
        }];
      }
      await Storage.savePriceItem(item.id, { cells });
    }
    done++;
    if (onProgress) onProgress(done, analysis.plan.length);
  }
}
const priceImportBtn = document.getElementById('price-import');
const priceImportModal = document.getElementById('price-import-modal');
const priceImportText = document.getElementById('price-import-text');
const priceImportPreview = document.getElementById('price-import-preview');
const priceImportCheck = document.getElementById('price-import-check');
const priceImportApply = document.getElementById('price-import-apply');
const priceImportClose = document.getElementById('price-import-close');
let pendingPriceImport = null;

if (priceImportBtn) priceImportBtn.addEventListener('click', () => {
  if (!priceImportModal) return;
  priceImportText.value = '';
  priceImportPreview.textContent = '';
  priceImportApply.disabled = true;
  pendingPriceImport = null;
  priceImportModal.hidden = false;
});
if (priceImportCheck) priceImportCheck.addEventListener('click', () => {
  const res = analysePriceImport(priceImportText.value || '');
  if (res.error) {
    priceImportPreview.textContent = res.error;
    priceImportApply.disabled = true;
    pendingPriceImport = null;
    return;
  }
  pendingPriceImport = res;
  priceImportApply.disabled = res.entries === 0 && res.newItems === 0 && res.newVendors.length === 0;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  priceImportPreview.textContent =
    `Will add ${plural(res.newVendors.length, 'vendor', 'vendors')}, `
    + `${plural(res.newItems, 'item', 'items')} and ${plural(res.entries, 'price entry', 'price entries')}.`
    + (res.duplicates ? ` ${plural(res.duplicates, 'entry is', 'entries are')} already in the table and will be skipped.` : '')
    + (res.skipped ? ` ${plural(res.skipped, 'cell', 'cells')} couldn't be read and will be skipped.` : '')
    + ' Nothing is overwritten — entries are added to each cell\'s history.';
});
if (priceImportApply) priceImportApply.addEventListener('click', async () => {
  if (!pendingPriceImport) return;
  priceImportApply.disabled = true;
  priceImportPreview.textContent = 'Importing…';
  await applyPriceImport(pendingPriceImport, (done, total) => {
    priceImportPreview.textContent = `Importing… ${done} of ${total} items`;
  });
  priceImportModal.hidden = true;
  pendingPriceImport = null;
  renderPriceTable();
});
if (priceImportClose) priceImportClose.addEventListener('click', () => { priceImportModal.hidden = true; });
// Choose a .csv/.tsv instead of pasting: the text lands in the box and the
// preview runs at once, so a long file never has to be scrolled through.
const priceImportFile = document.getElementById('price-import-file');
const priceImportFileBtn = document.getElementById('price-import-file-btn');
if (priceImportFileBtn && priceImportFile) {
  priceImportFileBtn.addEventListener('click', () => { priceImportFile.value = ''; priceImportFile.click(); });
  priceImportFile.addEventListener('change', async () => {
    const f = priceImportFile.files && priceImportFile.files[0];
    if (!f) return;
    priceImportText.value = (await f.text()).replace(/^\uFEFF/, '');
    priceImportCheck.click();
  });
}
if (priceImportModal) priceImportModal.addEventListener('click', (e) => { if (e.target === priceImportModal) priceImportModal.hidden = true; });

// ---------- breadcrumbs ----------
// Every screen's sticky header carries a trail: Home › Customers › John Canuck.
// Earlier crumbs are tappable shortcuts; the last one is the current screen
// (bold, not tappable) so you still know where you are after scrolling.
// These replace the per-screen Home buttons and the editor's "Go to:" button.
function renderCrumbs(containerId, crumbs) {
  const el = document.getElementById(containerId);
  if (!el) return;
  // PLAIN TITLE (v2026.12.12-0704): only where you are — Back and the nav buttons do the getting around.
  const last = crumbs[crumbs.length - 1];
  // A title that is somewhere you can go (a customer's name on their note, v2026.12.12-1108) is a link.
  el.innerHTML = !last ? '' : last.go
    ? `<button type="button" class="crumb crumb-link crumb-current crumb-title-link" data-go="${escapeHtml(last.go)}"${last.id ? ` data-id="${escapeHtml(last.id)}"` : ''}>${escapeHtml(last.label)}</button>`
    : `<span class="crumb crumb-current" aria-current="page">${escapeHtml(last.label)}</span>`;
  el.querySelectorAll('.crumb-link').forEach(btn => {
    btn.addEventListener('click', () => {
      // Leaving the editor must flush saves, exactly like the old Home button
      if (editorView.classList.contains('active')) commitAndCleanupEditor();
      const go = btn.dataset.go;
      if (go === 'home') goHome();
      else if (go === 'customers') showCustomers();
      else if (go === 'customer' && btn.dataset.id) showCustomerNotes(btn.dataset.id);
      else if (go === 'section' && btn.dataset.id) showSection(btn.dataset.id);
      else if (go === 'calendar') showCalendar();
      else if (go === 'invoices') showInvoices();
    });
  });
}
function customerCrumbLabel(customerId) {
  const def = customerId ? Storage.getDefaultNoteForCustomer(customerId) : null;
  const name = def ? (splitTitleAndBody(def.body).title || '').trim() : '';
  return name || 'Unnamed customer';
}

// ---------- scroll memory ----------
// Leaving a list screen remembers where you were; coming back restores it, so
// the back button doesn't dump you at the top. Home buttons clear the memory
// (goHome), so tapping Home always lands at the top.
const screenScroll = {};
let activeSectionKey = null;
function activeScreenKey() {
  if (listView.classList.contains('active')) return 'home';
  if (customersView.classList.contains('active')) return 'customers';
  // Per customer / per section, so a different one starts at the top
  if (customerNotesView.classList.contains('active')) return 'customer-notes:' + activeCustomerId;
  if (sectionView && sectionView.classList.contains('active')) return 'section:' + activeSectionKey;
  if (orphanView && orphanView.classList.contains('active')) return 'orphans';
  if (priceView && priceView.classList.contains('active')) return 'price';
  if (hoursView && hoursView.classList.contains('active')) return 'hours';
  if (calendarView && calendarView.classList.contains('active')) return 'calendar';
  if (calendarDayView && calendarDayView.classList.contains('active')) return 'calendar-day:' + calSelectedDate;
  return null;
}
function rememberScroll() {
  const key = activeScreenKey();
  if (key) screenScroll[key] = window.scrollY || 0;
}
function resetScrollMemory() { Object.keys(screenScroll).forEach(k => delete screenScroll[k]); }
// Restore after the list has rendered, so the page is tall enough to scroll to.
//
// CLAMPED, and re-clamped a frame later (v2026.09.21-2242). `window.scrollTo`
// is not bounded the way a user scroll is, and the screen being restored can
// be SHORTER than the one the offset was taken from: a list that renders in
// two passes, a body that was `position: fixed` a moment ago and has not been
// re-measured, a filtered list. Overshooting leaves the DOCUMENT scrolled past
// its content, and because the header is `position: sticky` and the FAB is
// `position: fixed`, both stay put while everything between them is empty.
// That is what a "blank screen" report looks like from the outside.
//
// SPECULATIVE: this is the leading explanation for the blank home screen after
// backing out of a note, not a confirmed one. See FEATURES.md §8.
function restoreScroll(key) {
  const y = screenScroll[key] || 0;
  if (!y) { window.scrollTo(0, 0); return; }
  const apply = () => {
    const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    window.scrollTo(0, Math.min(y, max));
  };
  // Twice: once now that the list is in the DOM, once after the browser has
  // measured it, since the first reading can still be the old page's height.
  requestAnimationFrame(() => { apply(); requestAnimationFrame(apply); });
}

// (v2026.11.27-0546) Leftover PAGE zoom — from month view, which still uses it — can't be
// pinched back out on the screens that block page zoom. Any navigation resets it:
// briefly capping the viewport at 1× is what makes phone browsers let go of a
// zoom. Best effort: a browser set to always allow zoom may ignore it.
function resetPageZoom() {
  if (viewportZoom() <= 1.01) return;
  const m = document.querySelector('meta[name="viewport"]');
  if (!m) return;
  const orig = m.getAttribute('content') || '';
  m.setAttribute('content', orig.replace(/,\s*maximum-scale=[^,]*/g, '') + ', maximum-scale=1');
  setTimeout(() => { m.setAttribute('content', orig); }, 400);
}
// iPhone: block page pinch over the screens that zoom their own area.
['list-view', 'customers-view', 'price-view', 'hours-view'].forEach(id => {
  const el = document.getElementById(id);
  if (el) el.addEventListener('gesturestart', (e) => e.preventDefault());
});
function hideAllScreens() {
  resetPageZoom();
  saveNavMemory();     // where you were, per nav button (v2026.12.11-2308)
  saveInvMemory();     // before the zoom is reset (v2026.12.11-2253)
  resetMagnifiers();   // v2026.12.04-2355
  saveCalMemory();   // v2026.11.25-2104
  rememberScroll();
  // Don't come back to a home screen full of layout controls
  if (homeLayoutMode && listView.classList.contains('active')) {
    homeLayoutMode = false;
    applyLayoutMode();
  }
  flushSettings(); // don't leave a debounced setting unwritten on navigation
  const fm = document.getElementById('fab-menu');
  if (fm) fm.hidden = true;
  const pm = document.getElementById('price-more-dropdown');
  if (pm) pm.hidden = true;
  const pfm = document.getElementById('price-fab-menu');
  if (pfm) pfm.hidden = true;
  // The calendar and hours ⋯ menus, same reason — a dropdown left open would
  // reappear over whatever screen you came back to.
  ['cal-more-dropdown', 'calday-more-dropdown', 'hours-more-dropdown',
   'customers-more-dropdown', 'customer-more-dropdown',
   'orphan-more-dropdown', 'invoice-more-dropdown', 'invoices-more-dropdown'].forEach(id => {
    const d = document.getElementById(id);
    if (d) d.hidden = true;
  });
  detachOutsidePriceTap();
  listView.classList.remove('active');
  customersView.classList.remove('active');
  customerNotesView.classList.remove('active');
  settingsView.classList.remove('active');
  if (sectionView) sectionView.classList.remove('active');
  if (orphanView) orphanView.classList.remove('active');
  if (priceView) priceView.classList.remove('active');
  if (hoursView) {
    // Only when it was actually up: closeIifCell reaches into state declared
    // further down the file, and the guard also keeps it off the hot path.
    // Same reasoning as detachOutsidePriceTap above — leaving with a cell open
    // would strand its document-level pointer listener.
    if (hoursView.classList.contains('active')) closeIifCell(false);
    hoursView.classList.remove('active');
  }
  if (calendarView) calendarView.classList.remove('active');
  if (calendarDayView) calendarDayView.classList.remove('active');
  const myhV = document.getElementById('myhours-view');
  if (myhV) myhV.classList.remove('active');
  // Invoices (v2026.12.07-0415): leaving the editor saves it (and drops a new one never started).
  invLeave();
  ['invoices-view', 'invoice-view'].forEach(id => { const v = document.getElementById(id); if (v) v.classList.remove('active'); });
  const jm = document.getElementById('job-modal');
  if (jm) jm.hidden = true;
  editorView.classList.remove('active');
  if (signinView) signinView.classList.remove('active');
  if (bootView) bootView.classList.remove('active');
  // Body class controls page-level scroll lock for the editor and hours screens
  document.body.classList.remove('editor-open');
  document.body.classList.remove('hours-open');
  // Screens reset search inputs programmatically (no input event) — keep the
  // ✕ clear buttons in sync on every navigation
  refreshSearchClears();
}

// ---------- compiled aggregator editor ----------
// Clicking a keyword opens ONE editable note compiled from every matching
// paragraph, with a ━━ Client Name ━━ header above each. Sections map back to
// their source notes BY POSITION (order of ━━ lines); the header name is only
// a sanity check. Name mismatches hold that section from saving; a changed
// header COUNT pauses all write-back. Both surface a tappable warning banner
// with a resolve dialog.
const COMPILED_ID = '__compiled__';
const compiledHeaderRe = /^━━ (.*) ━━\s*$/;
let compiledSections = null; // [{ noteId, expectedName, originalParagraph }]
let compiledKeyword = null;
let compiledIssues = { count: null, names: [], notFound: [] };

const compiledWarning = document.getElementById('compiled-warning');
const compiledModal = document.getElementById('compiled-modal');
const compiledModalBody = document.getElementById('compiled-modal-body');
const compiledModalClose = document.getElementById('compiled-modal-close');
if (compiledWarning) compiledWarning.addEventListener('click', () => openCompiledModal());
if (compiledModalClose) compiledModalClose.addEventListener('click', () => closeCompiledModal());

function compiledHeaderLine(name) { return `━━ ${name} ━━`; }

// Label for one aggregator match: the customer's name for customer notes; for
// general notes the note's own title, plus the owner's name when the note
// belongs to someone else (so you can see whose note you're editing).
function aggregateMatchLabel(match) {
  if (match.customerId) {
    const def = Storage.getDefaultNoteForCustomer(match.customerId);
    const name = def ? (splitTitleAndBody(def.body).title || '').trim() : '';
    return name || 'Unnamed customer';
  }
  const note = Storage.getNote(match.noteId);
  const title = note ? (splitTitleAndBody(note.body).title || '').trim() : '';
  let label = title || 'General note';
  const owners = (note && Array.isArray(note.assignedTo) ? note.assignedTo : [])
    .filter(uid => uid !== Storage.getUid())
    .map(uid => {
      const m = Storage.getMember(uid);
      return m ? (m.name || m.email || '') : '';
    })
    .filter(Boolean);
  if (owners.length) label += ' — ' + owners.join(', ');
  return label;
}

function buildCompiledSections(keyword) {
  const matches = Storage.aggregateParagraphsByKeyword(keyword);
  compiledSections = matches.map(m => ({
    noteId: m.noteId,
    expectedName: aggregateMatchLabel(m),
    originalParagraph: m.paragraph,
  }));
  return compiledSections.map(s => compiledHeaderLine(s.expectedName) + '\n' + s.originalParagraph).join('\n\n');
}

function showAggregator(keyword) {
  const fromSection = sectionView && sectionView.classList.contains('active');
  activeKeyword = keyword;
  compiledKeyword = keyword;
  currentId = COMPILED_ID;
  currentType = 'compiled';
  currentIsDefault = false;
  returnScreen = fromSection ? 'aggregator-section' : 'notes';

  const body = buildCompiledSections(keyword);
  titleInput.value = keyword;
  titleInput.readOnly = true;
  titleInput.placeholder = 'Keyword';
  bodyInput.value = body;
  const empty = compiledSections.length === 0;
  bodyInput.readOnly = isReadOnlyRole() || empty;
  bodyInput.placeholder = empty ? `No paragraphs starting with “${keyword}” yet.` : '';

  resetNoteSearch();
  const aggSearchWrap = noteSearchInput.closest('.search-wrap');
  if (aggSearchWrap) aggSearchWrap.style.display = '';
  noteSearchCount.style.display = '';
  searchPrevBtn.style.display = 'none';
  searchNextBtn.style.display = 'none';
  if (editorMoreBtn) editorMoreBtn.closest('.editor-more-wrap').style.display = 'none';
  closeMoreDropdown();
  if (checkboxBtn) checkboxBtn.style.display = bodyInput.readOnly ? 'none' : '';
  resetUndo();
  lastKnownRemoteBody = null; // compiled editor has its own conflict handling
  if (undoBtn) undoBtn.style.display = bodyInput.readOnly ? 'none' : '';
  if (redoBtn) redoBtn.style.display = bodyInput.readOnly ? 'none' : '';
  deleteBtn.style.display = 'none';
  const editorSharedBadge = document.getElementById('editor-shared-badge');
  if (editorSharedBadge) editorSharedBadge.hidden = true;

  renderCrumbs('crumbs-editor', [
    { label: 'Home', go: 'home' },
    { label: keyword },
  ]);
  compiledIssues = { count: null, names: [], notFound: [] };
  renderCompiledWarning();

  hideAllScreens();
  window.scrollTo(0, 0);
  editorView.classList.add('active');
  document.body.classList.add('editor-open');
  if (!handlingPopstate) history.pushState({ screen: 'aggregator', keyword }, '');
}

// Split the textarea into header/content segments. Content is trimmed of
// leading/trailing blank lines; internal blank lines are kept.
function parseCompiledBody() {
  const lines = bodyInput.value.split('\n');
  const headers = [];
  lines.forEach((ln, i) => {
    const m = ln.match(compiledHeaderRe);
    if (m) headers.push({ name: m[1].trim(), line: i });
  });
  const segments = headers.map((h, i) => {
    let a = h.line + 1;
    let b = i + 1 < headers.length ? headers[i + 1].line : lines.length;
    while (a < b && lines[a].trim() === '') a++;
    while (b > a && lines[b - 1].trim() === '') b--;
    return { name: h.name, headerLine: h.line, contentEnd: b, content: lines.slice(a, b).join('\n') };
  });
  return { lines, segments };
}

function saveCompiledEdits() {
  if (currentType !== 'compiled' || !compiledSections || compiledSections.length === 0) return;
  if (isReadOnlyRole()) return;
  const { segments } = parseCompiledBody();
  if (segments.length !== compiledSections.length) {
    compiledIssues = { count: { found: segments.length, expected: compiledSections.length }, names: [], notFound: [] };
    renderCompiledWarning();
    return; // nothing saves until the ━━ markers line up again
  }
  const names = [];
  const notFound = [];
  // Group sections by source note and walk each note's body once, in section
  // order, so duplicate paragraphs map to the right occurrence.
  const byNote = new Map();
  segments.forEach((seg, i) => {
    const sec = compiledSections[i];
    if (!byNote.has(sec.noteId)) byNote.set(sec.noteId, []);
    byNote.get(sec.noteId).push({ seg, sec, index: i });
  });
  for (const [noteId, entries] of byNote) {
    const note = Storage.getNote(noteId);
    let body = note ? (note.body || '') : null;
    let searchFrom = 0;
    let changed = false;
    for (const { seg, sec, index } of entries) {
      const nameMismatch = seg.name !== sec.expectedName;
      const contentChanged = seg.content !== sec.originalParagraph;
      if (nameMismatch) names.push({ index, found: seg.name, expected: sec.expectedName });
      if (body === null) {
        if (contentChanged && !nameMismatch) notFound.push({ index, name: sec.expectedName });
        continue;
      }
      const at = body.indexOf(sec.originalParagraph, searchFrom);
      if (at === -1) {
        if (contentChanged && !nameMismatch) notFound.push({ index, name: sec.expectedName });
        continue;
      }
      if (nameMismatch || !contentChanged) {
        searchFrom = at + sec.originalParagraph.length;
        continue;
      }
      body = body.substring(0, at) + seg.content + body.substring(at + sec.originalParagraph.length);
      searchFrom = at + seg.content.length;
      sec.originalParagraph = seg.content;
      changed = true;
    }
    if (changed) {
      // A deleted section leaves stacked blank lines behind — collapse them.
      Storage.updateNote(noteId, body.replace(/\n{3,}/g, '\n\n').replace(/^\n+/, ''));
    }
  }
  compiledIssues = { count: null, names, notFound };
  renderCompiledWarning();
}

function compiledIssueCount() {
  if (compiledIssues.count) return 1;
  return compiledIssues.names.length + compiledIssues.notFound.length;
}

function renderCompiledWarning() {
  if (!compiledWarning) return;
  const show = currentType === 'compiled' && compiledIssueCount() > 0;
  compiledWarning.hidden = !show;
  if (!show) { closeCompiledModal(); return; }
  const n = compiledIssueCount();
  compiledWarning.textContent = compiledIssues.count
    ? "⚠ Section markers changed — edits aren't saving. Tap to resolve."
    : `⚠ ${n} section${n === 1 ? '' : 's'} need${n === 1 ? 's' : ''} attention — tap to resolve.`;
}

// Rebuild the whole compiled view from the source notes (unsaved edits lost).
function compiledRebuild() {
  bodyInput.value = buildCompiledSections(compiledKeyword);
  bodyInput.readOnly = isReadOnlyRole() || compiledSections.length === 0;
  compiledIssues = { count: null, names: [], notFound: [] };
  renderCompiledWarning();
  closeCompiledModal();
}

function compiledResolveName(index, action) {
  const { lines, segments } = parseCompiledBody();
  if (segments.length !== compiledSections.length || !segments[index]) { saveCompiledEdits(); openCompiledModal(); return; }
  const seg = segments[index];
  const sec = compiledSections[index];
  if (action === 'trust') {
    // Position wins — accept the renamed header from here on.
    sec.expectedName = seg.name;
  } else if (action === 'restore') {
    lines[seg.headerLine] = compiledHeaderLine(sec.expectedName);
    bodyInput.value = lines.join('\n');
  } else if (action === 'discard') {
    // Put the header AND content back to the last saved version.
    const replaced = [compiledHeaderLine(sec.expectedName)]
      .concat(sec.originalParagraph ? sec.originalParagraph.split('\n') : []);
    bodyInput.value = lines.slice(0, seg.headerLine).concat(replaced, lines.slice(seg.contentEnd)).join('\n');
  }
  saveCompiledEdits();
  openCompiledModal();
}

function compiledResolveNotFound(index, action) {
  if (action === 'reload') { compiledRebuild(); return; }
  // 'append' — the original paragraph is gone from the source note; add this
  // version to the end of that note instead.
  const { segments } = parseCompiledBody();
  if (segments.length !== compiledSections.length || !segments[index]) { saveCompiledEdits(); openCompiledModal(); return; }
  const seg = segments[index];
  const sec = compiledSections[index];
  const note = Storage.getNote(sec.noteId);
  if (note && seg.content) {
    const base = (note.body || '').replace(/\n+$/, '');
    Storage.updateNote(sec.noteId, base + (base ? '\n\n' : '') + seg.content);
    sec.originalParagraph = seg.content;
  }
  saveCompiledEdits();
  openCompiledModal();
}

function openCompiledModal() {
  if (!compiledModal || !compiledModalBody) return;
  if (compiledIssueCount() === 0) { closeCompiledModal(); return; }
  let html = '';
  if (compiledIssues.count) {
    const { found, expected } = compiledIssues.count;
    html += `
      <p class="modal-hint">This view had ${expected} ━━ section marker${expected === 1 ? '' : 's'} but now has ${found}. Nothing is saving, so edits can't land in the wrong customer's note.</p>
      <div class="compiled-resolve-actions">
        <button class="compiled-action" data-act="close">Keep editing — I'll restore the ━━ lines</button>
        <button class="compiled-action danger-soft" data-act="rebuild">Rebuild view (discard unsaved edits)</button>
      </div>`;
  } else {
    compiledIssues.names.forEach(n => {
      html += `
        <div class="compiled-resolve-item">
          <p>Section ${n.index + 1}: expected header <strong>${escapeHtml(n.expected)}</strong> but found <strong>${escapeHtml(n.found || '(blank)')}</strong>. This section is not saving.</p>
          <div class="compiled-resolve-actions">
            <button class="compiled-action" data-act="name-trust" data-index="${n.index}">Save anyway</button>
            <button class="compiled-action" data-act="name-restore" data-index="${n.index}">Restore header name</button>
            <button class="compiled-action danger-soft" data-act="name-discard" data-index="${n.index}">Discard my edits here</button>
          </div>
        </div>`;
    });
    compiledIssues.notFound.forEach(n => {
      html += `
        <div class="compiled-resolve-item">
          <p><strong>${escapeHtml(n.name)}</strong>: the original paragraph changed elsewhere (maybe another device), so this edit couldn't be saved.</p>
          <div class="compiled-resolve-actions">
            <button class="compiled-action" data-act="nf-append" data-index="${n.index}">Save mine (add to their note)</button>
            <button class="compiled-action danger-soft" data-act="nf-reload" data-index="${n.index}">Discard mine and reload</button>
          </div>
        </div>`;
    });
  }
  compiledModalBody.innerHTML = html;
  compiledModalBody.querySelectorAll('button[data-act]').forEach(btn => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.act;
      const index = parseInt(btn.dataset.index || '-1', 10);
      if (act === 'rebuild') compiledRebuild();
      else if (act === 'close') closeCompiledModal();
      else if (act === 'name-trust') compiledResolveName(index, 'trust');
      else if (act === 'name-restore') compiledResolveName(index, 'restore');
      else if (act === 'name-discard') compiledResolveName(index, 'discard');
      else if (act === 'nf-append') compiledResolveNotFound(index, 'append');
      else if (act === 'nf-reload') compiledResolveNotFound(index, 'reload');
    });
  });
  compiledModal.hidden = false;
}
function closeCompiledModal() { if (compiledModal) compiledModal.hidden = true; }

function clearCompiledState() {
  compiledSections = null;
  compiledKeyword = null;
  compiledIssues = { count: null, names: [], notFound: [] };
  if (compiledWarning) compiledWarning.hidden = true;
  closeCompiledModal();
  titleInput.readOnly = false;
}

function showSection(key) {
  // A hidden feature has no section screen — back/forward history could still
  // land on one, so send that home instead of showing an orphaned list.
  if (key === 'aggregator' && !isFeatureOn('aggregator')) { goHome(); return; }
  hideAllScreens();
  activeSectionKey = key;
  const titles = { aggregator: 'Aggregators', recent: "Recent Customer's Notes", notes: 'General Notes' };
  renderCrumbs('crumbs-section', [{ label: 'Home', go: 'home' }, { label: titles[key] || key }]);
  renderSectionView(key);
  sectionView.classList.add('active');
  restoreScroll('section:' + key);
  if (!handlingPopstate) history.pushState({ screen: 'section', key }, '');
}

function renderSectionView(key) {
  if (!sectionViewList) return;
  // Show/hide count control for recent section
  if (sectionViewControls) {
    if (key === 'recent') {
      sectionViewControls.hidden = false;
      sectionViewControls.innerHTML = `
        <span style="font-size:13px;color:var(--ink-soft);margin-right:8px;">Showing:</span>
        <div class="stepper" style="flex-shrink:0;">
          <button class="stepper-btn" id="section-recent-down">−</button>
          <input id="section-recent-input" type="number" min="1" value="${sectionRecentLimit}" style="width:56px;text-align:center;" />
          <button class="stepper-btn" id="section-recent-up">+</button>
        </div>`;
      setTimeout(() => {
        const inp = document.getElementById('section-recent-input');
        const dn = document.getElementById('section-recent-down');
        const up = document.getElementById('section-recent-up');
        if (inp) inp.addEventListener('change', () => {
          const n = parseInt(inp.value, 10);
          if (!Number.isNaN(n) && n > 0) { sectionRecentLimit = n; renderSectionView('recent'); }
        });
        if (dn) dn.addEventListener('click', () => {
          sectionRecentLimit = Math.max(1, sectionRecentLimit - 10);
          if (inp) inp.value = sectionRecentLimit;
          renderSectionView('recent');
        });
        if (up) up.addEventListener('click', () => {
          sectionRecentLimit += 10;
          if (inp) inp.value = sectionRecentLimit;
          renderSectionView('recent');
        });
      }, 0);
    } else {
      sectionViewControls.hidden = true;
    }
  }

  if (key === 'aggregator') {
    const keywords = getKeywords();
    if (!keywords.length) {
      sectionViewList.innerHTML = '<p class="empty-state">No aggregator keywords configured.</p>';
      return;
    }
    const html = keywords.map(kw => {
      const matches = Storage.aggregateParagraphsByKeyword(kw);
      const count = matches.length;
      let previewHtml = '';
      if (count > 0) {
        const m = matches[0];
        const label = aggregateMatchLabel(m);
        const list = stripKeywordToList(m.paragraph, kw);
        const note = Storage.getNote(m.noteId);
        const noteTitle = (m.customerId && note) ? (splitTitleAndBody(note.body).title || '').trim() : '';
        const notePart = noteTitle ? ` - ${escapeHtml(noteTitle)}` : '';
        previewHtml = `<span class="match-customer">${escapeHtml(label)}</span>${notePart} - ${escapeHtml(list || '(empty)')}`;
      }
      return `
        <article class="note-card keyword-card" data-keyword="${escapeHtml(kw)}">
          <div class="note-head">
            <p class="note-title">${escapeHtml(kw)}</p>
            <span class="note-date">${count} ${count === 1 ? 'match' : 'matches'}</span>
          </div>
          ${previewHtml ? `<p class="note-preview">${previewHtml}</p>` : ''}
        </article>`;
    }).join('');
    sectionViewList.innerHTML = html;
    sectionViewList.querySelectorAll('.note-card[data-keyword]').forEach(card => {
      card.addEventListener('click', () => showAggregator(card.dataset.keyword));
    });
    return;
  }

  if (key === 'recent') {
    if (!Storage.isReady()) {
      sectionViewList.innerHTML = '<p class="empty-state" style="font-style:normal"><span class="nav-spinner" style="width:20px;height:20px;border-width:3px;"></span></p>';
      return;
    }
    const all = Storage.listRecentCustomerNotes(sectionRecentLimit);
    if (!all.length) { sectionViewList.innerHTML = notesEmptyState('No customer notes yet.'); return; }
    sectionViewList.innerHTML = all.map(n => {
      const def = Storage.getDefaultNoteForCustomer(n.customerId);
      const name = def ? (splitTitleAndBody(def.body).title || '').trim() : '';
      const { title, body } = splitTitleAndBody(n.body);
      const safeTitle = title.trim() ? escapeHtml(title) : '<span style="color:var(--ink-soft);font-style:italic">Untitled</span>';
      const preview = (body.split('\n').find(l => l.trim()) || '').trim();
      return `
        <article class="note-card home-pinned" data-id="${escapeHtml(n.id)}">
          <span class="customer-tag">${escapeHtml(name || 'Unnamed customer')}</span>
          <div class="note-head"><p class="note-title">${safeTitle}</p><span class="note-date">${formatDateTime(n.updated)}</span></div>
          ${preview ? `<p class="note-preview">${escapeHtml(preview)}</p>` : ''}
        </article>`;
    }).join('');
    sectionViewList.querySelectorAll('.note-card').forEach(card => {
      card.addEventListener('click', () => {
        const note = Storage.getNote(card.dataset.id);
        if (note) { returnScreen = 'customer-notes'; activeCustomerId = note.customerId; showEditor(note, 'note'); }
      });
    });
    return;
  }

  if (key === 'notes') {
    if (!Storage.isReady()) {
      sectionViewList.innerHTML = '<p class="empty-state" style="font-style:normal"><span class="nav-spinner" style="width:20px;height:20px;border-width:3px;"></span></p>';
      return;
    }
    const all = Storage.listNotes();
    if (!all.length) { sectionViewList.innerHTML = notesEmptyState('No general notes yet.'); return; }
    sectionViewList.innerHTML = all.map(n => renderNoteCard(n)).join('');
    sectionViewList.querySelectorAll('.note-card').forEach(card => {
      card.addEventListener('click', () => {
        const note = Storage.getNote(card.dataset.id);
        if (note) { returnScreen = 'notes'; showEditor(note, 'note'); }
      });
    });
  }
}

// ---------- collapsible Settings sections (v2026.09.30-2105) ----------
// Every .setting-list-row's heading toggles it. All closed each time Settings
// opens. What's new keeps its own toggle (it builds its list lazily) and is
// driven through it.
const settingsFoldRows = Array.from(document.querySelectorAll('.settings-main > .setting-list-row'))
  .filter(r => r.querySelector(':scope > h3.setting-list-title'));
function setSettingFold(row, open) {
  row.classList.toggle('setting-collapsed', !open);
  const h = row.querySelector(':scope > h3.setting-list-title');
  if (h) {
    h.setAttribute('aria-expanded', String(open));
    const caret = h.querySelector('.setting-list-caret');
    if (caret) caret.textContent = open ? '▾' : '▸';
  }
}
function setChangelogFold(open) {
  const t = document.getElementById('changelog-toggle');
  if (t && (t.getAttribute('aria-expanded') === 'true') !== open) t.click();
}
// Settings search (v2026.10.02-1913). Matching sections show, opened; the rest hide.
// The fold state from before the search is put back when it is cleared.
let settingsFoldBeforeSearch = null;
function applySettingsSearch(term) {
  const q = String(term || '').trim().toLowerCase();
  const rows = [...document.querySelectorAll('.settings-main > .setting-list-row')];
  if (!q) {
    rows.forEach(r => r.classList.remove('settings-search-miss'));
    if (settingsFoldBeforeSearch) {
      settingsFoldRows.forEach(r => setSettingFold(r, settingsFoldBeforeSearch.has(r)));
      settingsFoldBeforeSearch = null;
    }
    return;
  }
  if (!settingsFoldBeforeSearch) {
    settingsFoldBeforeSearch = new Set(settingsFoldRows.filter(r => !r.classList.contains('setting-collapsed')));
  }
  rows.forEach(r => {
    const hit = r.textContent.toLowerCase().includes(q)
      || [...r.querySelectorAll('input, select, button')].some(el =>
        String(el.placeholder || el.value || el.getAttribute('aria-label') || '').toLowerCase().includes(q));
    r.classList.toggle('settings-search-miss', !hit);
    if (hit && settingsFoldRows.includes(r)) setSettingFold(r, true);
    if (hit && r.querySelector('#changelog-toggle')) setChangelogFold(true);
  });
}
(() => {
  const inp = document.getElementById('settings-search');
  if (inp) inp.addEventListener('input', () => applySettingsSearch(inp.value));
})();
function setAllSettingFolds(open) {
  settingsFoldRows.forEach(r => setSettingFold(r, open));
  setChangelogFold(open);
}
settingsFoldRows.forEach(row => {
  const h = row.querySelector(':scope > h3.setting-list-title');
  h.classList.add('setting-fold-title');
  h.setAttribute('role', 'button');
  h.tabIndex = 0;
  h.insertAdjacentHTML('beforeend', ' <span class="setting-list-caret" aria-hidden="true">▸</span>');
  const toggle = () => setSettingFold(row, row.classList.contains('setting-collapsed'));
  h.addEventListener('click', toggle);
  h.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
  });
});
(() => {
  const ex = document.getElementById('settings-expand-all');
  const co = document.getElementById('settings-collapse-all');
  if (ex) ex.addEventListener('click', () => setAllSettingFolds(true));
  if (co) co.addEventListener('click', () => setAllSettingFolds(false));
})();
// The tour points INTO sections; open the one holding its target.
function openSettingFoldFor(el) {
  const row = el && el.closest ? el.closest('.setting-row.setting-collapsed') : null;
  if (row) setSettingFold(row, true);
}

function showSettings() {
  hideAllScreens();
  renderStartupTimes();   // v2026.12.14-2152
  const sInp = document.getElementById('settings-search');   // v2026.10.02-1913
  if (sInp && sInp.value) { sInp.value = ''; applySettingsSearch(''); }
  setAllSettingFolds(false);
  renderCrumbs('crumbs-settings', [{ label: 'Home', go: 'home' }, { label: 'Settings' }]);
  window.scrollTo(0, 0);
  renderKeywordList();
  renderEmployeeList();
  renderIifItemFields();
  wireIifItemFields();
  renderCustomerLinks();
  if (accountEmailEl && auth.currentUser) accountEmailEl.textContent = auth.currentUser.email || '';
  // The company name only exists on orgs created from a founder invite; the
  // original org predates names, so the line hides rather than showing blank.
  if (accountOrgEl) {
    const orgName = Storage.getOrgName();
    accountOrgEl.textContent = orgName;
    accountOrgEl.hidden = !orgName;
  }
  refreshNewOrgUi();
  refreshOrgNameUi();
  refreshSeedButtons();
  refreshTrashUi();
  applyClockButton();
  const moveCheckedInput = document.getElementById('setting-move-checked');
  if (moveCheckedInput) moveCheckedInput.checked = getMoveCheckedToBottom();
  const collapseSearchInput = document.getElementById('setting-collapse-search');
  if (collapseSearchInput) collapseSearchInput.checked = getCollapseSearch();
  { const r = document.getElementById('setting-resume-mins'); if (r) r.value = String(resumeMins()); }   // v2026.12.11-2308
  [['setting-keep-note-zoom', 'na-keep-note-zoom'], ['setting-keep-cal-zoom', 'na-keep-cal-zoom'], ['setting-keep-inv-zoom', 'na-keep-inv-zoom']].forEach(([id, key]) => {
    const box = document.getElementById(id);
    if (box) box.checked = localStorage.getItem(key) === '1';
  });
  renderFeatureToggles();
  applyFeatureVisibility();
  renderDefaultJobLen();
  renderBusyHideDays();   // v2026.12.16-0304
  renderInvLookSettings();
  renderInvRateSettings();   // v2026.12.07-0437
  { const r = document.getElementById('tidy-addr-row'); if (r) r.hidden = !isAdminRole(); }   // v2026.12.12-1921
  settingsView.classList.add('active');
  if (!handlingPopstate) history.pushState({ screen: 'settings' }, '');
  applyTheme();
  renderMembersList();
}

function showNotes() {
  returnScreen = 'notes';
  activeCustomerId = null;
  hideAllScreens();
  listView.classList.add('active');
  renderNotesList();
  history.replaceState({ screen: 'home' }, '');
  restoreScroll('home');
  if (swReg) swReg.update().catch(() => {});
  checkDeployedVersion();          // ask GitHub what's actually deployed
}

const isDesktop = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

function showCustomers() {
  if (!isFeatureOn('customers')) { goHome(); return; }   // switched off in Features (v2026.10.02-1840)
  returnScreen = 'customers';
  activeCustomerId = null;
  hideAllScreens();
  customersView.classList.add('active');
  renderCrumbs('crumbs-customers', [{ label: 'Home', go: 'home' }, { label: 'Customers' }]);
  renderCustomersList();
  restoreScroll('customers');
  if (isDesktop) setTimeout(() => customerSearchInput.focus(), 50);
  if (!handlingPopstate) history.pushState({ screen: 'customers' }, '');
}

function showCustomerNotes(customerId, returnTo) {
  if (!isFeatureOn('customers')) { goHome(); return; }   // switched off in Features (v2026.10.02-1840)
  customerNotesSearchTerm = '';
  if (customerNotesSearchInput) customerNotesSearchInput.value = '';
  const customer = Storage.getCustomer(customerId);
  if (!customer) {
    showAlert('This customer no longer exists — it may have been deleted.', 'Not found');
    showCustomers();
    return;
  }
  const def = Storage.ensureDefaultNoteForCustomer(customerId);
  const { title } = splitTitleAndBody(def.body);
  if (activeCustomerId !== customerId) closeFileGallery();
  activeCustomerId = customerId;
  returnScreen = 'customer-notes';
  customerNotesReturnTo = returnTo || { screen: 'customers' };
  renderCustomerFiles(customerId);
  renderContactStrip(customerId);
  renderCrumbs('crumbs-customer-notes', [
    { label: 'Home', go: 'home' },
    { label: 'Customers', go: 'customers' },
    { label: title.trim() || 'Unnamed customer' },
  ]);
  hideAllScreens();
  customerNotesView.classList.add('active');
  renderCustomerNotesList(customerId);
  restoreScroll('customer-notes:' + customerId);
  if (!handlingPopstate) history.pushState({ screen: 'customer-notes', customerId, returnTo: customerNotesReturnTo }, '');
}

// Breadcrumb: Home › Customers › <name> › Note. Only roles that can READ the
// customers collection get the customer crumbs (employees/customers can't).
//
// Its own function since v2026.09.21-2308: assigning a note to a customer now
// stays in the editor, so the trail has to be rebuilt WITHOUT reopening it.
function renderEditorCrumbs(type, customerId) {
  const crumbs = [{ label: 'Home', go: 'home' }];
  if (type === 'note' && customerId && canViewAllRole()) {
    crumbs.push({ label: 'Customers', go: 'customers' });
    crumbs.push({ label: customerCrumbLabel(customerId), go: 'customer', id: customerId });
  }
  // A customer's note is titled with the customer's name (v2026.12.12-0704).
  const rec = type === 'note' && currentId ? Storage.getNote(currentId) : null;
  const custName = type === 'note' && customerId
    ? (canViewAllRole() ? customerCrumbLabel(customerId) : ((rec && rec.customerName) || '').trim())
    : '';
  crumbs.push(custName && canViewAllRole() ? { label: custName, go: 'customer', id: customerId } : { label: custName || (type === 'note' ? 'Note' : 'Customer') });
  renderCrumbs('crumbs-editor', crumbs);
}

function showEditor(record, type, cursorHint) {
  clearCompiledState();
  // Any editor open other than the one right after a + button clears Cancel;
  // the creating handler re-sets it immediately afterwards.
  pendingNewRecord = null;
  updateCancelBtn();
  currentId = record.id;
  currentType = type;
  currentIsDefault = !!record.isDefault;
  if (type === 'note') Storage.markNoteSeen(record.id);   // for the shared-with pills (v2026.12.12-0659)
  { // Employees: the job address at the top (v2026.12.11-2320)
    const al = document.getElementById('editor-addr-line');
    const addr = type === 'note' ? employeeNoteAddress(record) : '';
    if (al) {
      al.hidden = !addr;
      al.innerHTML = addr ? `<span class="editor-addr">${escapeHtml(addr)}</span>${record.customerName ? `<span class="editor-addr-cust">${escapeHtml(record.customerName)}</span>` : ''}` : '';
    }
  }
  // Hand back the stack if this is the note we just left and nothing has
  // changed it since; otherwise start clean.
  if (!restoreUndoForNote(record, type)) resetUndo();
  lastKnownRemoteBody = type === 'note' ? (record.body || '') : null;

  if (type === 'note') {
    const { title, body } = splitTitleAndBody(record.body);
    // Placeholders spell out what each kind of note expects — the default
    // note's title IS the customer's name, which isn't obvious otherwise.
    if (currentIsDefault) {
      titleInput.placeholder = 'Customer name (e.g. John Canuck)';
      bodyInput.placeholder = 'Address, phone, email, notes… (optional)';
    } else {
      titleInput.placeholder = record.customerId ? 'Note title' : 'General note title';
      bodyInput.placeholder = 'Start typing…';
    }
    titleInput.value = title;
    bodyInput.value = body;
  } else {
    titleInput.placeholder = 'Customer name';
    bodyInput.placeholder = 'Address';
    titleInput.value = record.name || '';
    bodyInput.value = record.address || '';
  }

  resetNoteSearch();
  const showNoteOnly = (type === 'note');
  // Hide the whole search wrap (incl. the collapsed 🔍) for customer records
  const noteSearchWrap = noteSearchInput.closest('.search-wrap');
  if (noteSearchWrap) noteSearchWrap.style.display = showNoteOnly ? '' : 'none';
  noteSearchCount.style.display = showNoteOnly ? '' : 'none';
  // Arrows appear only with an active search and 2+ hits (updateSearchCount)
  searchPrevBtn.style.display = 'none';
  searchNextBtn.style.display = 'none';
  if (editorMoreBtn) editorMoreBtn.closest('.editor-more-wrap').style.display = (showNoteOnly && !isReadOnlyRole()) ? '' : 'none';
  closeMoreDropdown();

  // Customer/bookkeeper roles: view-only editor.
  const readOnly = isReadOnlyRole();
  titleInput.readOnly = readOnly;
  bodyInput.readOnly = readOnly;
  // Checkbox toolbar button mutates the note — hide it for read-only roles
  if (checkboxBtn) checkboxBtn.style.display = readOnly ? 'none' : '';
  if (undoBtn) undoBtn.style.display = (showNoteOnly && !readOnly) ? '' : 'none';
  if (redoBtn) redoBtn.style.display = (showNoteOnly && !readOnly) ? '' : 'none';
  // Shared badge in the editor header
  const editorSharedBadge = document.getElementById('editor-shared-badge');
  if (editorSharedBadge) {
    const isShared = type === 'note' && isSharedWithLimitedUsers(record);
    editorSharedBadge.hidden = !(isAdminRole() && isShared);
    editorSharedBadge.innerHTML = editorSharedBadge.hidden ? '' : sharedPillsInner(record);
    fitSharedPillsSoon();
  }

  renderEditorCrumbs(type, record.customerId);

  // Delete is admin-only (and never on default notes)
  deleteBtn.style.display = (isAdminRole() && !(type === 'note' && currentIsDefault)) ? '' : 'none';
  const assignBtnEl = document.getElementById('assign-btn');
  if (assignBtnEl) assignBtnEl.hidden = (Storage.getRole() !== 'admin' || type !== 'note');
  if (assignBtnEl && !assignBtnEl.hidden) refreshNoteShareLabel();
  const assignCustomerBtnEl = document.getElementById('assign-customer-btn');
  if (assignCustomerBtnEl) {
    // Admins can assign any note to a customer — or move it to a different
    // one — except a customer's default note (it defines the customer).
    const canAssign = isAdminRole() && type === 'note' && !currentIsDefault;
    assignCustomerBtnEl.hidden = !canAssign;
    if (canAssign) {
      const hasCustomer = !!record.customerId && !!Storage.getCustomer(record.customerId);
      assignCustomerBtnEl.textContent = hasCustomer ? 'Assign note to different customer' : 'Assign note to customer';
    }
  }
  const duplicateBtnEl = document.getElementById('duplicate-note-btn');
  // Most job notes start out like the last one — duplicating is the cheap 90%
  // of "templates". Never on a customer's default note: that note IS the
  // customer, and a copy would look like a second customer record.
  if (duplicateBtnEl) duplicateBtnEl.hidden = !(type === 'note' && !currentIsDefault && !isReadOnlyRole());
  // The Hours shortcut used to appear on a note titled "hours", because that
  // note was the chart's input. The chart reads calendar jobs now, so no note
  // is special and the shortcut stays hidden. (v2026.08.18-2325)
  const editorIifBtnEl = document.getElementById('editor-iif-btn');
  if (editorIifBtnEl) editorIifBtnEl.hidden = true;

  hideAllScreens();
  editorView.classList.add('active');
  document.body.classList.add('editor-open');
  // Ensure page-level scroll is reset so the toolbar is at the top
  window.scrollTo(0, 0);
  if (!handlingPopstate) history.pushState({ screen: 'editor' }, '');

  setTimeout(() => {
    // If a cursor hint was passed (e.g. came from an aggregator match), scroll
    // to the matching paragraph but do NOT focus (avoids triggering keyboard).
    if (cursorHint && cursorHint.paragraph && type === 'note') {
      const bodyVal = bodyInput.value;
      const lines = cursorHint.paragraph.split('\n');
      for (let start = 0; start < lines.length; start++) {
        const candidate = lines.slice(start).join('\n');
        if (!candidate) continue;
        const idx = bodyVal.indexOf(candidate);
        if (idx !== -1) {
          bodyInput.setSelectionRange(idx, idx);
          const before = bodyVal.substring(0, idx);
          const lineHeight = parseFloat(getComputedStyle(bodyInput).lineHeight) || 22;
          const lineCount = (before.match(/\n/g) || []).length;
          const target = lineCount * lineHeight - bodyInput.clientHeight / 2 + lineHeight;
          bodyInput.scrollTop = Math.max(0, target);
          return;
        }
      }
    }
    // Do not auto-focus — keyboard should only appear when user taps the text
  }, 50);
  requestAnimationFrame(() => { if (editorMagnify) editorMagnify.restore(); });   // Keep note zoom (v2026.12.05-0014)
}

// Note ⇄ other screen (v2026.10.28-0044). Leaving a note with a top nav button
// (Calendar, Price, Hours, Customers) saves it and stamps its history entry
// with which note it was, plus cursor and scroll. Back then lands on that entry
// and the popstate handler reopens the same note where you were, so you can
// flip between a note and another screen with the nav button and Back.
function rememberNoteForBack() {
  if (currentType !== 'note' || !currentId) return;
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  commitSave();
  history.replaceState({
    screen: 'editor', noteId: currentId, returnScreen, customerId: activeCustomerId,
    selStart: bodyInput.selectionStart, selEnd: bodyInput.selectionEnd,
    bodyScroll: bodyInput.scrollTop,
  }, '');
}
function reopenRememberedNote(st) {
  const note = st && st.noteId ? Storage.getNote(st.noteId) : null;
  if (!note) return false;
  returnScreen = st.returnScreen || (note.customerId ? 'customer-notes' : 'notes');
  activeCustomerId = st.customerId !== undefined ? st.customerId : (note.customerId || null);
  showEditor(note, 'note');
  // After showEditor's own 50ms pass. Selection without focus, so no keyboard.
  setTimeout(() => {
    const len = bodyInput.value.length;
    if (typeof st.selStart === 'number') {
      try { bodyInput.setSelectionRange(Math.min(st.selStart, len), Math.min(st.selEnd ?? st.selStart, len)); } catch (e) {}
    }
    if (typeof st.bodyScroll === 'number') bodyInput.scrollTop = st.bodyScroll;
  }, 80);
  return true;
}
function returnFromEditor() {
  if (returnScreen === 'aggregator-section') {
    // Leaving the compiled aggregator editor that was opened from the
    // "Aggregators" section screen.
    showSection('aggregator');
    if (handlingPopstate && currentPopstateTarget !== 'section') {
      history.pushState({ screen: 'section', key: 'aggregator' }, '');
    }
  } else if (returnScreen === 'customer-notes' && activeCustomerId) {
    showCustomerNotes(activeCustomerId);
    // Rebuild history if we didn't pop to the customer-notes entry
    if (handlingPopstate && currentPopstateTarget !== 'customer-notes') {
      history.pushState({ screen: 'customers' }, '');
      history.pushState({ screen: 'customer-notes', customerId: activeCustomerId, returnTo: customerNotesReturnTo }, '');
    }
  } else if (returnScreen === 'customers') {
    showCustomers();
    if (handlingPopstate && currentPopstateTarget !== 'customers') {
      history.pushState({ screen: 'customers' }, '');
    }
  } else if (returnScreen === 'orphans') {
    showOrphanNotes();
    if (handlingPopstate && currentPopstateTarget !== 'orphans') {
      history.pushState({ screen: 'orphans' }, '');
    }
  } else {
    showNotes();
  }
}

// ---------- home search ----------
function noteMatchesSearch(note, words) {
  const haystack = (note.body || '').toLowerCase();
  return words.every(w => haystack.includes(w));
}

// One dashed row at the end of the home search results, holding BOTH creates.
// Two separate rows was the first shape; one row reads as "or make one" rather
// than two more results. Read-only roles get nothing; an employee can make a
// note but not a customer, so the row can come back with a single button.
function homeCreateRowHtml(query) {
  const q = (query || '').trim();
  if (!q || isReadOnlyRole()) return '';
  const cust = isAdminRole()
    ? `<button type="button" class="home-create-btn" data-create-customer-home="${escapeHtml(q)}"><span class="customer-create-plus">+</span> Customer</button>`
    : '';
  const note = `<button type="button" class="home-create-btn" data-create-note-home="${escapeHtml(q)}"><span class="customer-create-plus">+</span> Note</button>`;
  // Only admins see the Customer button, so only they get the customer hint.
  const similar = isAdminRole() ? similarCustomersHtml(q) : '';
  return `<div class="customer-create-row home-create-row">
    <span class="home-create-label">Create “${escapeHtml(q)}” as a${similar}</span>
    <span class="home-create-btns">${cust}${note}</span>
  </div>`;
}
function wireHomeCreateRow() {
  if (!notesList) return;
  const done = () => {
    homeSearchTerm = '';
    if (homeSearchInput) homeSearchInput.value = '';
    refreshSearchClears();
  };
  notesList.querySelectorAll('[data-create-customer-home]').forEach(btn => {
    btn.addEventListener('click', () => {
      const name = btn.dataset.createCustomerHome;
      const { customer, defaultNote } = createCustomerNamed(name);
      done();
      activeCustomerId = customer.id;
      returnScreen = 'customer-notes';
      showEditor(Storage.getNote(defaultNote.id) || defaultNote, 'note');
      // origin 'home': Back lands where you actually were.
      pendingNewRecord = { kind: 'customer', id: customer.id, noteId: defaultNote.id, origin: 'home' };
      updateCancelBtn();
    });
  });
  notesList.querySelectorAll('[data-create-note-home]').forEach(btn => {
    btn.addEventListener('click', () => {
      const title = btn.dataset.createNoteHome;
      const note = Storage.createNote();
      Storage.updateNote(note.id, title);
      done();
      returnScreen = 'notes';
      showEditor(Storage.getNote(note.id) || note, 'note');
      pendingNewRecord = { kind: 'note', id: note.id, noteId: note.id };
      updateCancelBtn();
    });
  });
}

function renderHomeSearchResults(term) {
  const words = term.trim().toLowerCase().split(/\s+/).filter(w => w.length > 0);
  if (words.length === 0) { renderNotesList(); return; }

  // Collect all notes (general + customer)
  const allNotes = Storage.listAllNotes ? Storage.listAllNotes() : [
    ...Storage.listNotes(),
    ...Storage.listCustomers().flatMap(c => Storage.listNotesByCustomer(c.id)),
  ];

  // Customers first — when you search a name you almost always want the
  // person, not one of their notes. Matched on their DEFAULT note, so the
  // address counts too, exactly like the Customers screen's own search.
  // Employees and customers never have this collection in cache, so the group
  // is naturally empty for them without a role check.
  const lowerTerm = term.trim().toLowerCase();
  const custLook = lowerTerm ? customerLookup() : null;
  const customerHits = Storage.listCustomers().filter(c => customerMatchesSearch(c, lowerTerm, custLook));
  const customerIds = new Set(customerHits.map(c => c.id));

  // A customer's default note IS that customer, so it matches whenever they
  // do. Showing both would double every name you search for.
  const results = allNotes.filter(n =>
    noteMatchesSearch(n, words) && !(n.isDefault && customerIds.has(n.customerId)));

  if (results.length === 0 && customerHits.length === 0) {
    notesList.innerHTML = `<p class="empty-state">Nothing matches "${escapeHtml(term)}".</p>`
      + homeCreateRowHtml(term);
    wireHomeCreateRow();
    return;
  }

  const customerHtml = customerHits.length ? '<p class="section-label">Customers:</p>' + customerHits.map(c => {
    const def = Storage.getDefaultNoteForCustomer(c.id);
    const { title, body } = splitTitleAndBody(def ? def.body : '');
    const safeTitle = title.trim()
      ? escapeHtml(title)
      : '<span style="color:var(--ink-soft);font-style:italic">Untitled</span>';
    const firstBodyLine = (body.split('\n').find(l => l.trim() !== '') || '').trim();
    return `
      <article class="note-card pinned" data-id="${escapeHtml(c.id)}" data-kind="customer">
        <div class="note-head">
          <p class="note-title">${safeTitle}</p>
          <span class="note-date">${formatDateTime(c.updated)}</span>
        </div>
        ${firstBodyLine ? `<p class="note-preview">${escapeHtml(firstBodyLine)}</p>` : ''}
      </article>
    `;
  }).join('') : '';

  const notesHtml = results.length
    ? (customerHits.length ? '<p class="section-label">Notes:</p>' : '') + results.map(n => {
    const { title, body } = splitTitleAndBody(n.body);
    const safeTitle = title.trim()
      ? escapeHtml(title)
      : '<span style="color:var(--ink-soft);font-style:italic">Untitled</span>';
    const firstBodyLine = (body.split('\n').find(l => l.trim() !== '') || '').trim();
    const safePreview = firstBodyLine ? escapeHtml(firstBodyLine) : '';
    let customerTag = '';
    if (n.customerId) {
      const def = Storage.getDefaultNoteForCustomer(n.customerId);
      const name = def ? (splitTitleAndBody(def.body).title || '').trim() : '';
      customerTag = `<span class="customer-tag">${escapeHtml(name || 'Unnamed customer')}</span>`;
    }
    return `
      <article class="note-card" data-id="${escapeHtml(n.id)}" data-kind="note">
        ${customerTag}
        <div class="note-head">
          <p class="note-title">${safeTitle}</p>
          <span class="note-date">${formatDateTime(n.updated)}</span>
        </div>
        ${safePreview ? `<p class="note-preview">${safePreview}</p>` : ''}
      </article>
    `;
  }).join('') : '';

  notesList.innerHTML = customerHtml + notesHtml + homeCreateRowHtml(term);
  wireHomeCreateRow();

  notesList.querySelectorAll('.note-card').forEach(card => {
    card.addEventListener('click', () => {
      // A customer row goes to their note list, the same as tapping them on
      // the Customers screen — not into an editor.
      if (card.dataset.kind === 'customer') { showCustomerNotes(card.dataset.id, { screen: 'home' }); return; }   // Back returns Home (v2026.12.12-0006)
      const note = Storage.getNote(card.dataset.id);
      if (note) {
        returnScreen = note.customerId ? 'customer-notes' : 'notes';
        if (note.customerId) activeCustomerId = note.customerId;
        showEditor(note, 'note');
        // Carry the home search into the note: pre-fill the in-note search and
        // highlight the first instance. Home search matches words scattered
        // anywhere, in-note search is a phrase — if the full phrase isn't in
        // this note, fall back to the first word.
        const phrase = term.trim();
        const haystack = (note.body || '').toLowerCase();
        const query = haystack.includes(phrase.toLowerCase()) ? phrase : words[0];
        noteSearchInput.value = query;
        findMatches(query);
        // gotoMatch scrolls via the highlight overlay — wait for layout
        // (showEditor's own cursor-hint timer is skipped: no hint passed).
        if (searchMatches.length > 0) setTimeout(() => gotoMatch(0), 80);
        else { updateSearchCount(); renderHighlights(); }
      }
    });
  });
}

// ---------- INVOICES (v2026.12.07-0415, stage 1) ----------
// An invoice is ONE document: number, date, customer, and its lines in order. A line is
// an item { kind:'item', desc, qty, price, markup } or a group { kind:'group', desc,
// markup, total, items:[items] }. Price is per unit; markup is a percent on top. A
// group's markup (v2026.12.09-1707) is FILLED INTO its lines rather than added on top: a line whose
// markup was typed by hand (mkOwn) keeps it; erasing it rejoins the group. Groups from
// before that (no mkV: 2) still stack until the invoice is opened and converted. A
// group's total is its items' amounts (plus a legacy group markup), unless a total has
// been typed — then that is used, and flagged while it no longer matches. The
// customer's copy (the PDF) shows a group as one line. GST 5% on the subtotal.
// Admins edit; bookkeepers look. Customers get a safe copy in a later stage.
// `var` throughout: hideAllScreens can run (showBoot) before this part of the file has.
var invEdit = null;        // { id, data, isNew, dirty } — the open invoice, a working copy
var invSaveTimer = null;
var invDrag = null;
var invDragEndedAt = 0;
var invSearch = '';
const INV_GST_RATE = 0.05;
const invRound = (n) => Math.round((Number(n) || 0) * 100) / 100;
const invVal = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const invMoney = (n) => invRound(n).toLocaleString('en-CA', { style: 'currency', currency: 'CAD' });
const invNewId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
function invItemUnitSell(it) { return invVal(it.price) * (1 + invVal(it.markup) / 100); }
function invItemAmount(it) { return invRound(invVal(it.qty) * invItemUnitSell(it)); }
function invGroupAuto(g) {
  return invRound((g.items || []).reduce((t, it) => t + invItemAmount(it), 0) * (1 + (g.mkV === 2 ? 0 : invVal(g.markup)) / 100));
}
function invGroupHasTotal(g) { return g.total !== null && g.total !== undefined && g.total !== ''; }
function invGroupTotal(g) { return invGroupHasTotal(g) ? invRound(g.total) : invGroupAuto(g); }
function invGroupOff(g) { return invGroupHasTotal(g) && Math.abs(invRound(g.total) - invGroupAuto(g)) >= 0.005; }
// MEMO (v2026.12.12-0659): an item with no quantity or no price is a note on the invoice — description only.
function invIsMemo(it) { return !!it && it.kind !== 'group' && !it.hrs && !it.blank && (!invVal(it.qty) || !invVal(it.price)); }
function invNumStr0(v) { return Number(v) === 0 ? '' : invNumStr(v); }
function invLineAmount(l) { return l.kind === 'group' ? invGroupTotal(l) : invItemAmount(l); }
function invTotals(inv) {
  const subtotal = invRound((inv.lines || []).reduce((t, l) => t + invLineAmount(l), 0));
  const gst = invRound(subtotal * INV_GST_RATE);
  const total = invRound(subtotal + gst);
  // Deposit (v2026.12.12-0006): what was paid ahead, GST included — it comes off the total.
  const deposit = inv.est ? 0 : invRound(Math.max(0, invVal(inv.deposit)));   // none on an estimate (v2026.12.12-2219)
  return { subtotal, gst, total, deposit, balance: invRound(total - deposit) };
}
function invCardAmount(i) {   // with a deposit, the list shows what's still owed (v2026.12.12-0006)
  const t = invTotals(i);
  return t.deposit ? invMoney(t.balance) + ' due' : invMoney(t.total);
}
function invDateLabel(s) {
  const d = parseYmd(s);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}
// Next number: one past the highest number used so far (digits only), else 1001.
function invNextNumber() {
  const nums = Storage.listInvoices().filter(i => !i.est)   // estimates have their own numbers (v2026.12.12-2219)
    .map(i => parseInt(String(i.number || '').replace(/\D+/g, ''), 10))
    .filter(Number.isFinite);
  // Settings → Invoices → Next invoice number (v2026.12.07-0450): continue from QuickBooks.
  const start = parseInt(String(Storage.getSettings().invStartNumber || '').replace(/\D+/g, ''), 10);
  const used = nums.length ? Math.max(...nums) + 1 : null;
  if (Number.isFinite(start)) return String(used === null ? start : Math.max(start, used));
  return String(used === null ? 1001 : used);
}
function invCanEdit() { return isAdminRole(); }
// LOCKED INVOICES (v2026.12.12-1224). Sent (and so Past 14 days), Paid and Void can't have what they bill
// changed — only their status, History, Invoice visible to customer, Preview, PDF, Email and
// Duplicate still work. A sent one changes through Revise: a copy numbered "1042 Rev1", dated
// today, while the original becomes Void and stays as it was. invCanEdit() stays the role check
// (status, saving); invCanEditLines() is what editing the bill itself asks.
function invLocked(d) { return !!d && ['sent', 'paid', 'void'].includes(d.status || ''); }
function invCanEditLines() { return invCanEdit() && !(invEdit && invLocked(invEdit.data)); }
// The number as shown and printed: the base number, plus "RevN" on a revision.
function invNo(d) { if (!d) return ''; const n = (d.est ? 'E-' : '') + String(d.number || ''); return d.rev ? `${n} Rev${d.rev}` : n; }
// ESTIMATES (v2026.12.12-2219) are invoice records with est: true — same lines, Preview, PDF, Email, lock and
// Revise — but their own E- numbers, only Draft and Sent, typed labour only (no calendar hours), no
// deposit, and visible to the customer from the start. "Estimate E-1001" / "INV 1042" in messages.
function invRef(d) { return `${d && d.est ? 'Estimate' : 'INV'} ${invNo(d) || '—'}`; }
function invEstNextNumber() {
  const nums = Storage.listInvoices().filter(i => i.est).map(i => parseInt(String(i.number || '').replace(/\D+/g, ''), 10)).filter(Number.isFinite);
  return String(nums.length ? Math.max(...nums) + 1 : 1001);
}
function invLockBarHtml(d) {
  const st = invStatus(d);
  if (st === 'void') {
    const r = d.replacedBy ? Storage.getInvoice(d.replacedBy) : null;
    return `<div class="inv-lock-bar inv-lock-void">Void${r ? ` — replaced by ${escapeHtml(invRef(r))} <button type="button" class="inv-link" data-open-inv="${escapeHtml(r.id)}">Open</button>` : ''}</div>`;
  }
  if (!invLocked(d)) return d.rev ? `<div class="inv-lock-bar inv-lock-rev">Revision ${d.rev} of ${escapeHtml(invRef({ ...d, rev: 0 }))} — the earlier one is void</div>` : '';
  return `<div class="inv-lock-bar">${escapeHtml(INV_STATUS_LABEL[st] || '')}${d.est ? ' estimate' : ''} — locked${st !== 'paid' && invCanEdit() ? ' <button type="button" class="primary inv-revise-btn" id="inv-revise-btn">Revise</button>' : ''}</div>`;
}
// The status picker: a sent or paid invoice can't go back to Not sent (that's what Revise is for);
// a void one shows Void and nothing else.
function invStatusOptions(d) {
  const cur = invStatus(d);
  if (cur === 'void') return '<option value="void" selected>Void</option>';
  if (d.est) return (d.status === 'sent' ? '' : `<option value="notsent"${cur === 'notsent' ? ' selected' : ''}>Draft</option>`)
    + `<option value="sent"${cur === 'sent' ? ' selected' : ''}>Sent</option>`;   // estimates: Draft or Sent (v2026.12.12-2219)
  const sentBefore = ['sent', 'paid'].includes(d.status || '');
  return INV_STATUS.filter(([k]) => !(sentBefore && k === 'notsent'))
    .map(([k, l]) => `<option value="${k}"${cur === k ? ' selected' : ''}>${l}</option>`).join('');
}
function invRevise() {
  if (!invEdit || !invCanEdit() || !['sent'].includes(invEdit.data.status || '')) return;
  invFlush();
  const now = new Date().toISOString();
  const orig = JSON.parse(JSON.stringify(invEdit.data));
  const base = String(orig.number || '');
  const rev = Math.max(0, ...Storage.listInvoices().filter(i => String(i.number || '') === base && !!i.est === !!orig.est).map(i => Number(i.rev) || 0)) + 1;
  const copy = JSON.parse(JSON.stringify(orig));
  copy.id = invNewId(); copy.rev = rev; copy.revOf = orig.id; copy.date = ymd(new Date());
  copy.status = 'notsent'; copy.shared = false; copy.custCopy = false; copy.revDraft = true;
  delete copy.sentAt; delete copy.created; delete copy.updated;
  copy.statusLog = [{ st: 'notsent', at: now, how: 'revised' }];
  orig.voidPrev = orig.status; orig.status = 'void'; orig.voidedAt = now; orig.replacedBy = copy.id;
  orig.statusLog = (Array.isArray(orig.statusLog) ? orig.statusLog : []).concat({ st: 'void', at: now, how: 'revised' }).slice(-50);
  invEdit.data = orig; invEdit.dirty = false;   // so leaving it saves the void, not the old copy
  Storage.saveInvoice(orig);
  Storage.saveInvoice(copy);
  navReplaceNext = true;   // the revision takes the original's Back step
  try { openInvoice(copy.id); } finally { navReplaceNext = false; }
  showActionToast(`Now ${invRef(copy)} — ${invRef({ ...orig, rev: orig.rev })} is void. Tap to undo`, () => invUndoRevise(copy.id), 8000);
}
// Undo a revision, or drop one left untouched: the copy goes, the original comes back as it was.
function invUndoRevise(copyId, quiet = false) {
  const copy = Storage.getInvoice(copyId);
  if (!copy || !copy.revOf) return;
  const o = Storage.getInvoice(copy.revOf);
  const openHere = invEdit && invEdit.id === copyId;
  if (openHere) invEdit = null;   // leaving must not save it back
  Storage.deleteInvoice(copyId);
  if (o && o.status === 'void') {
    const back = JSON.parse(JSON.stringify(o));
    back.status = back.voidPrev || 'sent';
    delete back.voidPrev; delete back.voidedAt; delete back.replacedBy;
    if (Array.isArray(back.statusLog) && back.statusLog.length && back.statusLog[back.statusLog.length - 1].st === 'void') back.statusLog.pop();
    Storage.saveInvoice(back);
    if (openHere) { navReplaceNext = true; try { openInvoice(back.id); } finally { navReplaceNext = false; } }
  } else if (openHere) showInvoices();
  const lv = document.getElementById('invoices-view');
  if (lv && lv.classList.contains('active')) renderInvoicesList();
  if (quiet) showActionToast(`No changes — ${o ? invRef(o) : ''} is back as it was`, null, 3500);
}
// Earlier versions a revision replaced, newest first.
function invRevChain(d) {
  const out = [];
  let id = d && d.revOf;
  while (id && out.length < 50) { const p = Storage.getInvoice(id); if (!p) break; out.push(p); id = p.revOf; }
  return out;
}
// When a revision goes out, the versions it replaced leave the customer's app.
function invRetirePrev(d) {
  invRevChain(d).forEach(p => {
    if (!p.custCopy && !p.shared) return;
    Storage.deleteCustInvoice(p.id);
    Storage.saveInvoice({ ...JSON.parse(JSON.stringify(p)), custCopy: false, shared: false });
  });
}
function invBlankItem() { return { id: invNewId(), kind: 'item', desc: '', qty: 1, price: null, markup: null }; }
function invBlankGroup() { return { id: invNewId(), kind: 'group', desc: '', markup: null, total: null, items: [], mkV: 2 }; }
// GROUP MARKUP FILLS IN (v2026.12.09-1707).
const invHasVal = (v) => v !== null && v !== undefined && v !== '';
// A line arriving in a group takes the group's markup, unless its own was typed.
// Labour takes no markup (v2026.12.12-1108): a group's markup never fills into an hours line.
function invIsLabourGroup(g) { const its = (g && g.items) || []; return !!(g && (g.hrsGroup || (its.length && its.every(it => it.hrs)))); }
function invJoinGroup(g, it) { if (g && it && !it.mkOwn && !it.hrs && invHasVal(g.markup)) it.markup = g.markup; }
// The group's markup typed: every line still following it gets it (blank clears them).
function invGroupFill(g) { (g.items || []).forEach(it => { if (!it.mkOwn && !it.hrs) it.markup = invHasVal(g.markup) ? g.markup : null; }); }
// Older invoices: markups already on lines were typed, so they're the lines' own; the rest
// take the group's; the group stops stacking. True when anything changed.
function invMigrateMarkup(data) {
  let changed = false;
  (data.lines || []).forEach(g => {
    if (g.kind !== 'group' || g.mkV === 2) return;
    (g.items || []).forEach(it => { if (invHasVal(it.markup)) it.mkOwn = true; else invJoinGroup(g, it); });
    g.mkV = 2; changed = true;
  });
  return changed;
}

// ---- the list ----
function showInvoices() {
  const view = document.getElementById('invoices-view');
  if (!view || !(canViewAllRole() || isCustomerRole())) { goHome(); return; }
  hideAllScreens();
  view.classList.add('active');
  renderCrumbs('crumbs-invoices', [{ label: 'Home', go: 'home' }, { label: 'Invoices' }]);
  forgetInvMemory();   // went to the list: no going back to the last invoice (v2026.12.11-2253)
  const fab = document.getElementById('invoices-fab');
  if (fab) fab.style.display = invCanEdit() ? '' : 'none';
  renderInvoicesList();
  window.scrollTo(0, 0);
  if (!handlingPopstate) history.pushState({ screen: 'invoices' }, '');
}
function renderInvoicesList() {
  const box = document.getElementById('invoices-list');
  if (!box) return;
  const q = invSearch.trim().toLowerCase();
  invRenderStatusFilterBtns();   // hidden for customers (v2026.12.11-2308)
  // A customer (v2026.12.07-0450): the copies shared with them; a tap makes the PDF.
  if (isCustomerRole()) {
    const mine = Storage.listCustInvoices().filter(i => !q || [i.number, i.date, i.project].join(' ').toLowerCase().includes(q));
    box.innerHTML = mine.length ? mine.map(i => `<article class="note-card inv-card" data-cinv="${escapeHtml(i.id)}">
        <div class="inv-card-top"><span>${i.kind === 'estimate' ? 'Estimate' : 'INV'} ${escapeHtml(i.number || '—')}</span><span>${escapeHtml(i.balance ? i.balance + ' due' : (i.total || ''))}</span></div>
        <div class="inv-card-sub">${i.paid ? invStatusTag('paid') + ' ' : ''}${escapeHtml(invDateLabel(i.date))}${i.project ? ' · ' + escapeHtml(i.project) : ''} · tap to see it</div>
      </article>`).join('') : '<p class="empty-state">No invoices yet.</p>';
    box.querySelectorAll('[data-cinv]').forEach(c => c.addEventListener('click', () => {
      const m = Storage.listCustInvoices().find(i => i.id === c.dataset.cinv);
      if (m) invPreview(m, null);   // the Preview, with its Create PDF (v2026.12.11-2233)
    }));
    return;
  }
  // A name in quotes is one customer exactly (v2026.12.11-2233) — what See invoices types in.
  const exact = (q.match(/^"(.+)"$/) || [])[1];
  const exactIds = exact ? new Set(Storage.listCustomers().filter(c => customerCrumbLabel(c.id).toLowerCase() === exact.trim()).map(c => c.id)) : null;
  const sf = invStatusFilter();   // v2026.12.11-2308
  const list = Storage.listInvoices().filter(i => exact
    ? (exactIds.has(i.customerId) || String(i.customerName || '').toLowerCase() === exact.trim())
    : (!q || [invNo(i), i.customerName, invDateLabel(i.date)].join(' ').toLowerCase().includes(q)))
    .filter(i => {
      const kinds = [...sf].filter(k => k.startsWith('k-')), sts = [...sf].filter(k => !k.startsWith('k-'));
      if (kinds.length && !kinds.includes(i.est ? 'k-est' : 'k-inv')) return false;
      return sts.length ? sts.includes(invStatus(i)) : invStatus(i) !== 'void';
    });   // Void hidden unless asked for (v2026.12.12-1224)
  if (!list.length) {
    box.innerHTML = `<p class="empty-state">${q ? 'No invoices match.'
      : (invCanEdit() ? 'No invoices yet. Tap <strong>+</strong> to make one.' : 'No invoices yet.')}</p>`;
    return;
  }
  box.innerHTML = list.map(i => `<article class="note-card inv-card${i.status === 'void' ? ' inv-card-void' : ''}" data-inv="${escapeHtml(i.id)}">
      <div class="inv-card-top"><span>${escapeHtml(invRef(i))}</span><span>${escapeHtml(invCardAmount(i))}</span></div>
      <div class="inv-card-sub">${i.est ? '<span class="inv-status inv-st-est">Estimate</span> ' : ''}${invStatusTag(invStatus(i), i.est)} ${escapeHtml(i.customerName || 'No customer')}${i.date ? ' · ' + escapeHtml(invDateLabel(i.date)) : ''}</div>
    </article>`).join('');
  box.querySelectorAll('.inv-card').forEach(c => {
    c.addEventListener('click', () => { if (Date.now() - invHoldAt < 600) return; openInvoice(c.dataset.inv); });
    invWireHold(c, () => invOpenCardMenu(c.dataset.inv));
  });
}
// HOLD MENU on an invoice in the list (v2026.12.07-0526): press and hold, or right-click.
var invHoldAt = 0;
var invMenuId = null;
function invWireHold(el, fn) {
  let timer = null, sx = 0, sy = 0;
  const stop = () => { clearTimeout(timer); timer = null; };
  el.addEventListener('pointerdown', (e) => {
    if (e.button && e.button > 0) return;
    sx = e.clientX; sy = e.clientY;
    stop();
    timer = setTimeout(() => { timer = null; invHoldAt = Date.now(); try { if (navigator.vibrate) navigator.vibrate(10); } catch (err) {} clearHoldSelection(); fn(); }, 500);
  });
  el.addEventListener('pointermove', (e) => { if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 8) stop(); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => el.addEventListener(t, stop));
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); if (Date.now() - invHoldAt > 600) { invHoldAt = Date.now(); fn(); } });
}
// STATUS (v2026.12.11-2308): notsent | sent | paid | late. A Sent invoice reads Past 14 days
// once 14 days have gone by since sentAt; Paid always stands. Any of them can be set by hand.
const INV_STATUS = [['notsent', 'Not sent'], ['sent', 'Sent'], ['paid', 'Paid'], ['late', 'Past 14 days']];
const INV_STATUS_LABEL = Object.fromEntries([...INV_STATUS, ['void', 'Void']]);   // Void (v2026.12.12-1224) is never picked by hand
function invStatus(inv) {
  const s = (inv && inv.status) || 'notsent';
  if (s === 'sent' && !inv.est && inv.sentAt && Date.now() - Date.parse(inv.sentAt) >= 14 * 86400000) return 'late';   // an estimate is never late
  return INV_STATUS_LABEL[s] ? s : 'notsent';
}
function invStatusTag(st, est) { return `<span class="inv-status inv-st-${st}">${escapeHtml(est && st === 'notsent' ? 'Draft' : (INV_STATUS_LABEL[st] || ''))}</span>`; }
function invApplyStatus(d, st, how = 'manual', extra = null) {
  const at = new Date().toISOString();
  // Becoming Sent makes it Visible to customer (v2026.12.12-0006) — once, on the change; untick it after if you like.
  if (st === 'sent' && (d.status || 'notsent') !== 'sent') {
    d.shared = true;
    if (d.revOf) setTimeout(() => invRetirePrev(d), 0);   // the replaced versions leave the customer's app (v2026.12.12-1224)
    delete d.revDraft;
    const box = document.getElementById('inv-shared');
    if (box && invEdit && invEdit.data === d) box.checked = true;
  }
  d.status = st;
  if (st === 'sent') d.sentAt = at;
  // History (v2026.12.11-2320): every change, newest last; how = manual | emailed | shared.
  // extra (v2026.12.12-1108): { to, cc } — the addresses a send offered.
  d.statusLog = (Array.isArray(d.statusLog) ? d.statusLog : []).concat({ st, at, how, ...(extra || {}) }).slice(-50);
}
// EVERY SEND IS LOGGED (v2026.12.12-1108): the first one makes it Sent; later ones are logged as sends and leave the
// status (and the 14-day clock) alone. how: 'emailed' = opened in the email app; 'shared' = the phone's
// share sheet — the app can't see which app was picked or whether it went, so it records the addresses
// it offered.
function invLogSend(id, how, to, cc) {
  if (!id || !invCanEdit()) return;
  const extra = { to: to || '', cc: Array.isArray(cc) ? cc : [] };
  const apply = (d) => {
    if (invStatus(d) === 'notsent') invApplyStatus(d, 'sent', how, extra);
    else d.statusLog = (Array.isArray(d.statusLog) ? d.statusLog : []).concat({ st: 'sent', at: new Date().toISOString(), how, ...extra }).slice(-50);
  };
  if (invEdit && invEdit.id === id) {
    const wasLocked = invLocked(invEdit.data);
    apply(invEdit.data);
    if (wasLocked !== invLocked(invEdit.data)) setTimeout(() => { if (invEdit && invEdit.id === id) renderInvoiceEditor(); }, 0);
    const sel = document.getElementById('inv-status');
    if (sel) sel.value = invStatus(invEdit.data);
    const hb = document.getElementById('inv-status-hist');
    if (hb) hb.innerHTML = invStatusHistoryHtml(invEdit.data);
    invChanged();
  } else {
    const src = Storage.getInvoice(id);
    if (!src) return;
    const copy = JSON.parse(JSON.stringify(src));
    apply(copy);
    invSyncCustCopy(copy);
    Storage.saveInvoice(copy);
  }
  const lv = document.getElementById('invoices-view');
  if (lv && lv.classList.contains('active')) renderInvoicesList();
}
function invStatusHistoryHtml(d) {
  const rows = (Array.isArray(d.statusLog) ? d.statusLog : []).slice().reverse()
    .map(e => {
      const who = e.to ? ` — to ${e.to}` + (Array.isArray(e.cc) && e.cc.length ? `, CC ${e.cc.join(', ')}` : '') : '';
      const note = e.how === 'shared' ? 'shared from the phone' + who
        : e.how === 'emailed' ? (e.to !== undefined ? 'opened in the email app' + who : 'emailed')
        : e.how === 'revised' ? (e.st === 'void' ? 'replaced by a revision' : 'revision started')
        : e.how === 'voided' ? 'voided instead of deleted'
        : 'by hand';
      return { st: e.st, at: e.at, note };
    });
  if ((d.status || '') === 'sent' && invStatus(d) === 'late' && d.sentAt)
    rows.unshift({ st: 'late', at: new Date(Date.parse(d.sentAt) + 14 * 86400000).toISOString(), note: '14 days after it was sent' });
  const chain = invRevChain(d);   // v2026.12.12-1224
  const prevHtml = chain.length ? `<div class="inv-label inv-hist-gap">Replaces</div>` + chain.map(p =>
    `<div class="inv-hist-row">${invStatusTag(invStatus(p), p.est)}<span>${escapeHtml(invRef(p))}</span><span class="muted">${escapeHtml(invDateLabel(p.date))}</span><button type="button" class="inv-link" data-view-inv="${escapeHtml(p.id)}">View</button></div>`).join('') : '';
  if (!rows.length) return '<p class="muted setting-hint">No changes yet.</p>' + prevHtml;
  return rows.map(r => `<div class="inv-hist-row">${invStatusTag(r.st, d.est)}<span>${escapeHtml(formatDateTime(r.at))}</span><span class="muted">${escapeHtml(r.note)}</span></div>`).join('') + prevHtml;
}
// From anywhere: the open invoice, or a saved one (its customer copy kept in step).
function invSetStatusById(id, st, how = 'manual') {
  if (!id || !invCanEdit() || !INV_STATUS_LABEL[st] || st === 'void') return;
  { const cur = (invEdit && invEdit.id === id) ? invEdit.data : Storage.getInvoice(id);   // v2026.12.12-1224
    if (cur && cur.est && ['paid', 'late'].includes(st)) return;   // an estimate is Draft or Sent (v2026.12.12-2219)
    if (cur && (cur.status === 'void' || (st === 'notsent' && ['sent', 'paid'].includes(cur.status || '')))) { showActionToast(cur.status === 'void' ? 'A void invoice stays void' : 'Use Revise to change a sent invoice'); return; } }
  if (invEdit && invEdit.id === id) {
    const wasLocked = invLocked(invEdit.data);
    invApplyStatus(invEdit.data, st, how);
    if (wasLocked !== invLocked(invEdit.data)) setTimeout(() => { if (invEdit && invEdit.id === id) renderInvoiceEditor(); }, 0);
    const sel = document.getElementById('inv-status');
    if (sel) sel.value = invStatus(invEdit.data);
    const hb = document.getElementById('inv-status-hist');
    if (hb) hb.innerHTML = invStatusHistoryHtml(invEdit.data);
    invChanged();
  } else {
    const src = Storage.getInvoice(id);
    if (!src) return;
    const copy = JSON.parse(JSON.stringify(src));
    invApplyStatus(copy, st, how);
    invSyncCustCopy(copy);
    Storage.saveInvoice(copy);
  }
  const lv = document.getElementById('invoices-view');
  if (lv && lv.classList.contains('active')) renderInvoicesList();
}
// A status filter on the list (v2026.12.11-2308) — this device.
function invStatusFilter() { try { return new Set(JSON.parse(localStorage.getItem('na-inv-status-filter') || '[]')); } catch (e) { return new Set(); } }
function invRenderStatusFilterBtns() {
  const f = invStatusFilter();
  const b = document.getElementById('inv-filter-btn');
  if (b) { b.textContent = f.size ? `Filter (${f.size})` : 'Filter'; b.classList.toggle('active', !!f.size); b.hidden = isCustomerRole(); }
  const off = document.getElementById('inv-filter-off');
  if (off) off.hidden = !f.size || isCustomerRole();
}
function invOpenStatusFilter() {
  const f = invStatusFilter();
  invPickOpen('Filter invoices', 'Show', '<p class="muted setting-hint">Show only invoices that are:</p>'
    + `<p class="muted setting-hint">Estimates or invoices:</p>`   // v2026.12.12-2219
    + [['k-est', 'Estimates'], ['k-inv', 'Invoices']].map(([k, l]) => `<label class="cal-filter-row"><input type="checkbox" data-st="${k}"${f.has(k) ? ' checked' : ''} /><span>${l}</span></label>`).join('')
    + `<p class="muted setting-hint">Status:</p>`
    + [...INV_STATUS, ['void', 'Void']].map(([k, l]) => `<label class="cal-filter-row"><input type="checkbox" data-st="${k}"${f.has(k) ? ' checked' : ''} /><span>${k === 'notsent' ? '<span class="inv-status inv-st-notsent">Not sent / Draft</span>' : invStatusTag(k)}</span></label>`).join(''), null);
  invPickOk = () => {
    const picked = [...document.querySelectorAll('#inv-pick-body input[data-st]:checked')].map(cb => cb.dataset.st);
    try { localStorage.setItem('na-inv-status-filter', JSON.stringify(picked)); } catch (e) {}
    invRenderStatusFilterBtns();
    renderInvoicesList();
  };
}
var invCardOpenedAt = 0;   // the long-press release must not tap a button in the menu it opened (v2026.12.12-1609)
function invOpenCardMenu(id) {
  const inv = Storage.getInvoice(id);
  const m = document.getElementById('inv-card-modal');
  if (!inv || !m) return;
  invCardOpenedAt = Date.now();
  try { window.getSelection()?.removeAllRanges(); } catch (e) {}
  invMenuId = id;
  document.getElementById('inv-card-title').textContent = `${invRef(inv)}${inv.customerName ? ' · ' + inv.customerName : ''}`;
  document.getElementById('inv-card-dup').hidden = !invCanEdit();
  { const cv = document.getElementById('inv-card-convert'); if (cv) cv.hidden = !inv.est || !invCanEdit() || inv.status === 'void'; }   // v2026.12.12-2219
  document.getElementById('inv-card-del').hidden = !invCanEdit();
  const stBox = document.getElementById('inv-card-status');   // v2026.12.11-2308
  if (stBox) {
    stBox.hidden = !invCanEdit();
    const cur = invStatus(inv);
    stBox.querySelectorAll('[data-st]').forEach(b => {
      b.classList.toggle('active', b.dataset.st === cur);
      b.hidden = !!inv.est && ['paid', 'late'].includes(b.dataset.st);   // an estimate: Draft or Sent
      if (b.dataset.st === 'notsent') b.textContent = inv.est ? 'Draft' : 'Not sent';
    });
  }
  m.hidden = false;
}
function invCloseCardMenu() { const m = document.getElementById('inv-card-modal'); if (m) m.hidden = true; invMenuId = null; }
// A copy for a repeat job: same customer and lines, the next number and today's date.
// Hours come across as ordinary lines — they are this time's, not that time's.
function invDuplicate(id) {
  const src = Storage.getInvoice(id);
  if (!src || !invCanEdit()) return;
  const lines = JSON.parse(JSON.stringify(src.lines || [])).map(l => {
    l.id = invNewId();
    if (l.kind === 'group') { delete l.hrsGroup; l.items = (l.items || []).map(it => { it.id = invNewId(); delete it.hrs; return it; }); }
    else delete l.hrs;
    return l;
  });
  const inv = { id: invNewId(), number: src.est ? invEstNextNumber() : invNextNumber(), ...(src.est ? { est: true } : {}), date: ymd(new Date()), customerId: src.customerId || '',
    customerName: src.customerName || '', po: '', project: src.project || '', shared: false, lines };
  Storage.saveInvoice(inv);
  openInvoice(inv.id);
}
// Gone at once, with the bubble to put it back (same id, every field) — the editor's
// Delete invoice and the hold menu's both come here.
function invDeleteWithUndo(id) {
  const src = Storage.getInvoice(id);
  if (!src || !invCanEdit()) return;
  // A sent invoice is never simply gone (v2026.12.12-1224): it becomes Void, still there to look at.
  if (src.status === 'void') { showActionToast('A void invoice stays, so every number you sent can be seen'); return; }
  if (['sent', 'paid'].includes(src.status || '')) {
    const kept = JSON.parse(JSON.stringify(src));
    const v = JSON.parse(JSON.stringify(src));
    v.voidPrev = v.status; v.status = 'void'; v.voidedAt = new Date().toISOString();
    v.statusLog = (Array.isArray(v.statusLog) ? v.statusLog : []).concat({ st: 'void', at: v.voidedAt, how: 'voided' }).slice(-50);
    if (v.custCopy) { Storage.deleteCustInvoice(v.id); v.custCopy = false; }
    Storage.saveInvoice(v);
    const lv0 = document.getElementById('invoices-view');
    if (lv0 && lv0.classList.contains('active')) renderInvoicesList();
    showActionToast(`${invRef(kept)} is void — tap to undo`, () => {
      Storage.restoreInvoice(kept);
      if (kept.custCopy && kept.shared && kept.customerId) Storage.saveCustInvoice(kept.id, invCustCopy(kept));
      const lv = document.getElementById('invoices-view');
      if (lv && lv.classList.contains('active')) renderInvoicesList();
    });
    return;
  }
  const kept = JSON.parse(JSON.stringify(src));
  Storage.deleteInvoice(kept.id);
  if (kept.custCopy) Storage.deleteCustInvoice(kept.id);
  const v = document.getElementById('invoices-view');
  if (v && v.classList.contains('active')) renderInvoicesList();
  showActionToast(`${invRef(kept)} deleted — tap to undo`, () => {
    Storage.restoreInvoice(kept);
    if (kept.custCopy && kept.shared && kept.customerId) Storage.saveCustInvoice(kept.id, invCustCopy(kept));
    const lv = document.getElementById('invoices-view');
    if (lv && lv.classList.contains('active')) renderInvoicesList();
  });
}
(() => {
  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
  on('inv-card-close', invCloseCardMenu);
  on('inv-card-pdf', () => { const id = invMenuId; invCloseCardMenu(); const inv = Storage.getInvoice(id); if (inv) invPreview(invPrintModel(inv), inv); });   // Preview (v2026.12.11-2233)
  on('inv-card-dup', () => { const id = invMenuId; invCloseCardMenu(); invDuplicate(id); });
  on('inv-card-convert', () => { const id = invMenuId; invCloseCardMenu(); invConvert(id); });   // v2026.12.12-2219
  const stBox = document.getElementById('inv-card-status');   // v2026.12.11-2308
  if (stBox) stBox.addEventListener('click', (e) => {
    const b = e.target.closest('[data-st]');
    if (!b) return;
    const id = invMenuId;
    invCloseCardMenu();
    invSetStatusById(id, b.dataset.st);
  });
  on('inv-filter-btn', invOpenStatusFilter);
  on('inv-filter-off', () => {
    try { localStorage.removeItem('na-inv-status-filter'); } catch (e) {}
    invRenderStatusFilterBtns();
    renderInvoicesList();
  });
  on('inv-card-del', () => { const id = invMenuId; invCloseCardMenu(); invDeleteWithUndo(id); });
  const m = document.getElementById('inv-card-modal');
  if (m) m.addEventListener('click', (e) => { if (Date.now() - invCardOpenedAt < 500) { e.stopPropagation(); e.preventDefault(); } }, true);   // v2026.12.12-1609
  if (m) m.addEventListener('click', (e) => { if (e.target === m) invCloseCardMenu(); });
})();
// opts (v2026.12.12-2219): est — an estimate; customerId — already chosen (from a customer's ⋯ menu).
function newInvoice(opts = {}) {
  if (!invCanEdit()) return;
  const cid = opts.customerId || '';
  const inv = { id: invNewId(), number: opts.est ? invEstNextNumber() : invNextNumber(), date: ymd(new Date()),
    customerId: cid, customerName: cid ? customerCrumbLabel(cid) : '', lines: [] };
  if (opts.est) inv.est = true;   // visible to the customer once Sent, like an invoice (v2026.12.12-2229)
  Storage.saveInvoice(inv);
  openInvoice(inv.id, true);
  if (invEdit && cid) invEdit.prefilled = true;   // still dropped if left with no lines
}
// Convert to invoice (v2026.12.12-2219): everything copied into a NEW invoice — next invoice number, today,
// Not sent, not visible. The estimate stays as it was; no link is kept.
function invConvert(id) {
  if (!invCanEdit()) return;
  if (invEdit && invEdit.id === id) invFlush();
  const src = Storage.getInvoice(id);
  if (!src || !src.est) return;
  const lines = JSON.parse(JSON.stringify(src.lines || [])).map(l => {
    l.id = invNewId();
    if (l.kind === 'group') l.items = (l.items || []).map(it => ({ ...it, id: invNewId() }));
    return l;
  });
  const inv = { id: invNewId(), number: invNextNumber(), date: ymd(new Date()), customerId: src.customerId || '',
    customerName: src.customerName || '', po: src.po || '', project: src.project || '', shared: false, lines };
  Storage.saveInvoice(inv);
  openInvoice(inv.id);
  showActionToast(`${invRef(src)} copied into ${invRef(inv)}`, null, 4000);
}

// ---- the editor ----
function openInvoice(id, isNew = false) {
  const view = document.getElementById('invoice-view');
  const src = Storage.getInvoice(id);
  if (!view || !src || !canViewAllRole()) { showInvoices(); return; }
  hideAllScreens();   // leaves (and saves) any other open invoice first
  invEdit = { id, data: JSON.parse(JSON.stringify(src)), isNew, dirty: false };
  if (!Array.isArray(invEdit.data.lines)) invEdit.data.lines = [];
  const converted = invMigrateMarkup(invEdit.data);   // v2026.12.09-1707
  try { const pr = Storage.ensurePriceItems(); if (pr && pr.catch) pr.catch(() => {}); } catch (e) {}   // for suggestions (v2026.12.11-2150)
  view.classList.add('active');
  renderInvoiceEditor();
  if (converted) invChanged();
  const pan = document.getElementById('invoice-zoom-pan');
  if (pan) pan.scrollTop = 0;
  // Back within 10 minutes: the same zoom and spot (v2026.12.11-2253); otherwise Keep invoice zoom.
  const mem = invMemory();
  requestAnimationFrame(() => {
    if (mem && mem.id === id && pan) {
      if (invMagnify && mem.z && mem.z !== 1) invMagnify.set(mem.z);
      pan.scrollTop = mem.top || 0;
      pan.scrollLeft = mem.left || 0;
    } else if (invMagnify) invMagnify.restore();   // Keep invoice zoom (v2026.12.09-1345)
  });
  if (!handlingPopstate) history.pushState({ screen: 'invoice', id }, '');
}
// THE OPEN INVOICE IS REMEMBERED FOR 10 MINUTES (v2026.12.11-2253), like the calendar: the
// Invoices button brings you back to it — same zoom, same spot — until then. Going to
// the list on purpose forgets it.
function saveInvMemory() {
  const v = document.getElementById('invoice-view');
  if (!invEdit || !v || !v.classList.contains('active')) return;
  const pan = document.getElementById('invoice-zoom-pan');
  try {
    localStorage.setItem('na-inv-memory', JSON.stringify({ id: invEdit.id, at: Date.now(),
      z: invMagnify && invMagnify.level ? invMagnify.level() : 1, top: pan ? pan.scrollTop : 0, left: pan ? pan.scrollLeft : 0 }));
  } catch (e) {}
}
function invMemory() {
  try {
    const m = JSON.parse(localStorage.getItem('na-inv-memory') || 'null');
    return m && m.id && Date.now() - (Number(m.at) || 0) < resumeMs() ? m : null;
  } catch (e) { return null; }
}
function forgetInvMemory() { try { localStorage.removeItem('na-inv-memory'); } catch (e) {} }
// EVERY NAV BUTTON REMEMBERS (v2026.12.11-2308). Leaving a screen notes where you were in its
// section — the customer, or the note (a customer's note belongs to Customers, a general
// one to Home). The calendar, invoices and price table keep their own memories. A tap on
// the button of the section you're IN gives its starting view instead.
function navMemAll() { try { return JSON.parse(localStorage.getItem('na-nav-memory') || '{}') || {}; } catch (e) { return {}; } }
function navMemSet(section, data) {
  const all = navMemAll();
  all[section] = data ? { ...data, at: Date.now() } : null;
  try { localStorage.setItem('na-nav-memory', JSON.stringify(all)); } catch (e) {}
}
function navMemGet(section) {
  const m = navMemAll()[section];
  return m && Date.now() - (Number(m.at) || 0) < resumeMs() ? m : null;
}
function saveNavMemory() {
  const cur = document.querySelector('.screen.active');
  if (!cur) return;
  if (cur.id === 'customer-notes-view' && activeCustomerId) navMemSet('customers', { kind: 'customer', id: activeCustomerId });
  else if (cur.id === 'customers-view') navMemSet('customers', null);
  else if (cur.id === 'list-view') navMemSet('home', null);
  else if (cur.id === 'editor-view' && currentType === 'note' && currentId) {
    const note = Storage.getNote(currentId);
    if (note) navMemSet(note.customerId ? 'customers' : 'home', { kind: 'note', noteId: currentId, returnScreen, customerId: activeCustomerId,
      selStart: bodyInput.selectionStart, selEnd: bodyInput.selectionEnd, bodyScroll: bodyInput.scrollTop });
  }
}
document.addEventListener('visibilitychange', () => { if (document.hidden) saveNavMemory(); });
function navSectionNow() {
  const cur = document.querySelector('.screen.active');
  const id = cur ? cur.id : '';
  if (id === 'editor-view') {
    if (currentType === 'compiled') return 'home';   // a keyword's compiled note (v2026.12.17-2120)
    const note = currentType === 'note' && currentId ? Storage.getNote(currentId) : null;
    return note ? (note.customerId ? 'customers' : 'home') : '';
  }
  return ({ 'hours-view': 'calendar', 'section-view': 'home', 'orphan-view': 'home',   // v2026.12.17-2120
    'list-view': 'home', 'customers-view': 'customers', 'customer-notes-view': 'customers',
    'calendar-view': 'calendar', 'calendar-day-view': 'calendar', 'price-view': 'price',
    'invoices-view': 'invoices', 'invoice-view': 'invoices', 'myhours-view': 'myhours' })[id] || '';
}
function navTo(key) {
  const here = navSectionNow() === key;
  saveNavMemory();   // before the editor is tidied away
  if (editorView.classList.contains('active')) { if (key === 'home' || here) commitAndCleanupEditor(); else rememberNoteForBack(); }
  if (here) {
    // Second tap: the starting view — at the top, search cleared (v2026.12.12-0659). On the section's own
    // screen it takes no extra Back step; from a screen inside it, it's an ordinary move.
    const curEl = document.querySelector('.screen.active');
    const onMain = !!curEl && NAV_MAIN_SCREENS.has(curEl.id);
    const same = (fn) => { navReplaceNext = onMain; try { fn(); } finally { navReplaceNext = false; } };
    clearAllSearches();
    const invQ = document.getElementById('invoices-search');
    if (invQ && invQ.value) invQ.value = '';
    resetScrollMemory();
    if (key === 'home') { navMemSet('home', null); goHome(); window.scrollTo(0, 0); }
    else if (key === 'customers') { navMemSet('customers', null); setTimeout(() => { same(showCustomers); window.scrollTo(0, 0); }, 0); }
    else if (key === 'calendar') {
      // THE CALENDAR BUTTON SWITCHES VIEWS (v2026.12.12-0720), as it did in v2026.12.10-2046: from another
      // month to this one; from this month to today's day; from a day to its month.
      try { localStorage.removeItem('na-cal-memory'); } catch (e) {}
      const now = new Date();
      if (calendarDayView && calendarDayView.classList.contains('active')) {
        const d = parseYmd(calSelectedDate);
        const day = Number.isNaN(d.getTime()) ? now : d;
        calCursor = new Date(day.getFullYear(), day.getMonth(), 1); calScrollAnchor = null;
        same(showCalendar);
        if (calScrollOn()) calScrollJumpTo(day);
      } else if (calCursor.getFullYear() !== now.getFullYear() || calCursor.getMonth() !== now.getMonth()) {
        calCursor = new Date(); calScrollAnchor = null;
        same(showCalendar); calBackToToday();
      } else same(() => showCalendarDay(ymd(now)));
    } else if (key === 'price') {
      same(showPriceTable);
      if (priceScrollEl) requestAnimationFrame(() => { priceScrollEl.scrollTop = 0; priceScrollEl.scrollLeft = 0; });
    } else if (key === 'invoices') { forgetInvMemory(); same(showInvoices); window.scrollTo(0, 0); }
    else if (key === 'myhours') { same(showMyHours); window.scrollTo(0, 0); }
    return;
  }
  const m = navMemGet(key);
  if (key === 'home') { if (m && m.kind === 'note' && reopenRememberedNote(m)) return; goHome(); }
  else if (key === 'customers') {
    if (m && m.kind === 'note' && reopenRememberedNote(m)) return;
    if (m && m.kind === 'customer' && Storage.getCustomer(m.id)) { showCustomerNotes(m.id); return; }
    setTimeout(showCustomers, 0);
  } else if (key === 'calendar') openCalendar();
  else if (key === 'price') showPriceTable();
  else if (key === 'myhours') showMyHours();
  else if (key === 'invoices') openInvoicesNav();
}
function openInvoicesNav() {
  const iv = document.getElementById('invoice-view');
  if (iv && iv.classList.contains('active')) { showInvoices(); return; }
  const mem = invMemory();
  if (mem && canViewAllRole() && Storage.getInvoice(mem.id)) { openInvoice(mem.id); return; }
  showInvoices();
}
// Called on every screen change (hideAllScreens). A brand-new invoice left with no
// customer and no lines was never really started, so it goes without asking.
function invLeave() {
  invPreviewClose();   // v2026.12.11-1625
  invSuggestClose();   // v2026.12.11-2150
  invOpenRows.clear();
  { const m = document.getElementById('inv-fab-menu'); if (m) m.hidden = true; }
  invPickClose();
  invCloseCardMenu();
  if (!invEdit) return;
  invFlush();
  const d = invEdit.data;
  if (invEdit.isNew && invCanEdit() && (!d.customerId || invEdit.prefilled) && !(d.lines || []).length) Storage.deleteInvoice(invEdit.id);
  // A revision left without a single change uses up no number (v2026.12.12-1224).
  if (d.revDraft && d.revOf && invCanEdit()) { const cid = invEdit.id; invEdit = null; invUndoRevise(cid, true); return; }
  invEdit = null;
}
function invChanged() {
  if (!invEdit || !invCanEdit()) return;
  invEdit.dirty = true;
  if (invEdit.data.revDraft) delete invEdit.data.revDraft;   // a real revision now (v2026.12.12-1224)
  refreshInvComputed();
  clearTimeout(invSaveTimer);
  invSaveTimer = setTimeout(invFlush, 600);
}
function invFlush() {
  clearTimeout(invSaveTimer);
  invSaveTimer = null;
  if (!invEdit || !invEdit.dirty || !invCanEdit()) return;
  invEdit.dirty = false;
  invSyncCustCopy(invEdit.data);   // v2026.12.07-0450
  Storage.saveInvoice(JSON.parse(JSON.stringify(invEdit.data)));
}
window.addEventListener('pagehide', () => invFlush());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') invFlush(); });

// Paths: "3" is the fourth line; "3.1" the second item of the group that is line 3.
function invGet(path) {
  if (!invEdit) return null;
  const [i, j] = String(path).split('.').map(Number);
  const l = invEdit.data.lines[i];
  if (!l) return null;
  return j === undefined || Number.isNaN(j) ? l : (l.items || [])[j] || null;
}
function invFindContainer(d, obj) {
  if (d.lines.includes(obj)) return d.lines;
  for (const l of d.lines) if (l.kind === 'group' && l.items.includes(obj)) return l.items;
  return null;
}

function renderInvoiceEditor() {
  if (!invEdit) return;
  const d = invEdit.data;
  const ro = !invCanEditLines();
  const roMeta = !invCanEdit() || d.status === 'void';   // status and visibility still change on a locked one (v2026.12.12-1224)
  renderCrumbs('crumbs-invoice', [{ label: 'Home', go: 'home' }, { label: 'Invoices', go: 'invoices' },
    { label: `INV ${d.number || '—'}` }]);
  const delBtn = document.getElementById('inv-delete-btn');
  if (delBtn) delBtn.hidden = !invCanEdit() || d.status === 'void';
  applyLabourColours(); renderInvKey();   // v2026.12.12-0801
  { const cb = document.getElementById('inv-desc-box-btn'); if (cb) cb.hidden = ro; }
  { const cv = document.getElementById('inv-convert-btn'); if (cv) cv.hidden = !d.est || !invCanEdit() || d.status === 'void'; }   // v2026.12.12-2219   // v2026.12.12-0659   // the ⋯ menu stays for the view switch (v2026.12.07-0516)
  const dis = ro ? 'disabled' : '';
  document.getElementById('inv-fields').innerHTML = `${invLockBarHtml(d)}
    <div class="inv-field">
      <span class="inv-label">Customer</span>
      <button type="button" id="inv-cust-btn" class="secondary inv-cust-btn" ${dis}>${escapeHtml(d.customerName || 'Choose a customer…')}</button>
      <div id="inv-cust-pick" hidden>
        <input id="inv-cust-search" class="inv-input" type="search" placeholder="Search customers…" autocomplete="off" />
        <div id="inv-cust-results" class="inv-cust-results"></div>
      </div>
    </div>
    <div class="inv-field">
      <span class="inv-label">Status</span>
      <div class="inv-status-line">
        <select id="inv-status" class="inv-input inv-status-sel" ${roMeta ? 'disabled' : ''}>${invStatusOptions(d)}</select>
        <button type="button" class="inv-link" id="inv-status-hist-btn">History</button>
        <label class="inv-share-inline"><input type="checkbox" id="inv-shared" ${d.shared ? 'checked' : ''} ${roMeta ? 'disabled' : ''} /><span>${d.est ? 'Estimate' : 'Invoice'} visible to customer</span></label>
      </div>
    </div>
    <div class="inv-field-row">
      <label class="inv-field"><span class="inv-label">Invoice #</span>
        <input id="inv-number" class="inv-input" inputmode="text" autocomplete="off" value="${escapeHtml(invNo(d))}" ${dis || (d.rev ? 'disabled' : '')} /></label>
      <label class="inv-field"><span class="inv-label">Date</span>
        <input id="inv-date" class="inv-input" type="date" value="${escapeHtml(d.date || '')}" ${dis} /></label>
    </div>
    <p id="inv-number-warn" class="inv-warn" hidden></p>
    <div id="inv-prev" class="inv-prev" hidden></div>
    <div class="inv-field-row">
      <label class="inv-field"><span class="inv-label">P.O. No.</span>
        <textarea id="inv-po" class="inv-input inv-grow inv-oneline" rows="1" autocomplete="off" ${dis}>${escapeHtml(d.po || '')}</textarea></label>
      <label class="inv-field"><span class="inv-label">Project</span>
        <textarea id="inv-project" class="inv-input inv-grow inv-oneline" rows="1" autocomplete="off" ${dis}>${escapeHtml(d.project || '')}</textarea></label>
    </div>`;
  const depIn = document.getElementById('inv-deposit');   // v2026.12.12-0006
  if (depIn) {
    depIn.value = d.deposit === null || d.deposit === undefined || d.deposit === '' ? '' : String(d.deposit);
    depIn.disabled = ro;
    const row = depIn.closest('.inv-deposit-row');
    if (row) row.hidden = !!d.est || (ro && !invVal(d.deposit));
  }
  [['inv-po', 'po'], ['inv-project', 'project']].forEach(([id, k]) => {
    const el = document.getElementById(id);
    el.addEventListener('input', () => { d[k] = el.value; invChanged(); });
  });
  invGrowWatch(document.getElementById('inv-fields'));   // v2026.12.14-1930
  const shared = document.getElementById('inv-shared');
  shared.addEventListener('change', () => { d.shared = shared.checked; invChanged(); });
  { const rb = document.getElementById('inv-revise-btn'); if (rb) rb.addEventListener('click', invRevise); }   // v2026.12.12-1224
  document.querySelectorAll('#inv-fields [data-open-inv]').forEach(b => b.addEventListener('click', () => openInvoice(b.dataset.openInv)));
  const stSel = document.getElementById('inv-status');   // v2026.12.11-2308
  if (stSel) stSel.addEventListener('change', () => {
    if (stSel.value === 'notsent' && ['sent', 'paid'].includes(d.status || '')) { stSel.value = invStatus(d); return; }
    const wasLocked = invLocked(d);
    invApplyStatus(d, stSel.value);
    if (wasLocked !== invLocked(d)) setTimeout(() => { renderInvoiceEditor(); }, 0);
    const hb = document.getElementById('inv-status-hist');
    if (hb) hb.innerHTML = invStatusHistoryHtml(d);
    invChanged();
  });
  const hBtn = document.getElementById('inv-status-hist-btn');   // v2026.12.11-2320
  if (hBtn) hBtn.addEventListener('click', () => {   // a window of its own (v2026.12.12-1108)
    const hb = document.getElementById('inv-status-hist');
    const m = document.getElementById('inv-hist-modal');
    if (!hb || !m) return;
    hb.innerHTML = invStatusHistoryHtml(d);
    m.hidden = false;
  });
  const custBtn = document.getElementById('inv-cust-btn');
  const pick = document.getElementById('inv-cust-pick');
  const search = document.getElementById('inv-cust-search');
  custBtn.addEventListener('click', () => {
    pick.hidden = !pick.hidden;
    if (!pick.hidden) { search.value = ''; renderInvCustResults(''); search.focus(); }
  });
  search.addEventListener('input', () => renderInvCustResults(search.value));
  const num = document.getElementById('inv-number');
  // Earlier invoices show while you're in the number box (v2026.12.11-2320).
  num.addEventListener('focus', () => { const b = document.getElementById('inv-prev'); if (b) { b.hidden = false; renderInvPrev(); } });
  num.addEventListener('blur', () => setTimeout(() => {
    const b = document.getElementById('inv-prev');
    if (b && document.activeElement !== num) b.hidden = true;
  }, 150));
  num.addEventListener('input', () => {
    d.number = d.est ? num.value.trim().replace(/^E\s*-?\s*/i, '') : num.value.trim();
    renderCrumbs('crumbs-invoice', [{ label: 'Home', go: 'home' }, { label: 'Invoices', go: 'invoices' },
      { label: `INV ${d.number || '—'}` }]);
    renderInvPrev();
    invChanged();
  });
  const date = document.getElementById('inv-date');
  date.addEventListener('change', () => { d.date = date.value; invChanged(); });
  { const f = document.getElementById('inv-fab'); if (f) f.hidden = ro; }   // the + (v2026.12.11-2200)
  renderInvPrev();
  renderInvLines();
  refreshInvComputed();
}
function renderInvCustResults(term) {
  const box = document.getElementById('inv-cust-results');
  if (!box || !invEdit) return;
  const q = term.trim().toLowerCase();
  const all = Storage.listCustomers()
    .map(c => ({ id: c.id, name: customerCrumbLabel(c.id) }))
    .filter(c => !q || c.name.toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 40);
  box.innerHTML = all.length
    ? all.map(c => `<button type="button" data-cust="${escapeHtml(c.id)}">${escapeHtml(c.name)}</button>`).join('')
    : '<p class="muted setting-hint" style="padding:8px 12px;margin:0;">No customers match.</p>';
  box.querySelectorAll('[data-cust]').forEach(b => b.addEventListener('click', () => {
    invEdit.data.customerId = b.dataset.cust;
    invEdit.data.customerName = customerCrumbLabel(b.dataset.cust);
    document.getElementById('inv-cust-btn').textContent = invEdit.data.customerName;
    document.getElementById('inv-cust-pick').hidden = true;
    invChanged();
  }));
}
// Earlier invoices under the number, newest first, and a warning on a number in use.
function renderInvPrev() {
  if (!invEdit) return;
  const d = invEdit.data;
  const others = Storage.listInvoices().filter(i => i.id !== invEdit.id && !!i.est === !!d.est);   // invoices and estimates number apart (v2026.12.12-2219)
  const warn = document.getElementById('inv-number-warn');
  const dupe = d.number && !d.rev ? others.find(i => String(i.number) === String(d.number)) : null;   // a revision shares its base number (v2026.12.12-1224)
  warn.hidden = !dupe;
  if (dupe) warn.textContent = `${invRef({ ...dupe, rev: 0 })} is already used (${dupe.customerName || 'no customer'}, ${invDateLabel(dupe.date)}).`;
  const box = document.getElementById('inv-prev');
  if (!others.length) { box.innerHTML = ''; return; }
  // Highest number first (v2026.12.11-2320), so the next free one is plain to see.
  const numOf = (i) => { const v = parseInt(String(i.number || '').replace(/\D+/g, ''), 10); return Number.isFinite(v) ? v : -1; };
  others.sort((a, b) => numOf(b) - numOf(a));
  const showAll = box.dataset.all === '1';
  const rows = (showAll ? others : others.slice(0, 5)).map(i =>
    `<div class="inv-prev-row"><span>${escapeHtml(invNo(i) || '—')}</span><span>${escapeHtml(invDateLabel(i.date))}</span><span>${escapeHtml(i.customerName || '')}</span></div>`).join('');
  box.innerHTML = `<div class="inv-label">Earlier ${d.est ? 'estimates' : 'invoices'}</div>${rows}`
    + (others.length > 5 ? `<button type="button" class="inv-link" id="inv-prev-more">${showAll ? 'Show fewer' : `Show all ${others.length}`}</button>` : '');
  const more = document.getElementById('inv-prev-more');
  if (more) {
    more.addEventListener('pointerdown', (e) => e.preventDefault());   // keeps the number box focused
    more.addEventListener('click', () => { box.dataset.all = showAll ? '' : '1'; renderInvPrev(); });
  }
}

function invNumStr(v) { return v === null || v === undefined || v === '' ? '' : escapeHtml(String(v)); }
// One markup for both views (v2026.12.07-0516): every cell has a c-* class (its table column) and
// label text sits in .inv-lab, which table view hides in favour of a header row.
function invItemHtml(it, path, ro) {
  const dis = ro ? 'disabled' : '';
  // A BLANK LINE (v2026.12.11-1625): an empty row on the PDF, for spacing.
  if (it.blank) return `<div class="inv-line inv-item inv-blank" data-path="${path}">
    ${ro ? '<span class="c-grip"></span>' : '<span class="inv-grip c-grip" title="Hold and drag to move" aria-hidden="true">⠿</span>'}
    <span class="inv-blank-label c-desc">Blank line</span>
    ${ro ? '' : '<button type="button" class="inv-del c-del" aria-label="Delete line">✕</button>'}
  </div>`;
  const kind = it.hrs ? ` inv-k-labour inv-t-${it.hrs.type || 'journeyman'}` : (it.src === 'material' ? ' inv-k-material' : '');   // shade per labour type (v2026.12.09-1630)
  // Hours lines (v2026.12.09-2220): Type, Name and Date as three fields instead of one long
  // description. Name and Date come from the calendar and can't be changed here.
  // Labour added by hand (v2026.12.11-2150): no calendar link, so a type and the description.
  const typeSel = (extra) => `<label class="c-type"><span class="inv-lab">Type</span><select class="inv-input" data-f="hrsType" ${dis}>${invTypeOptions(it.hrs.type).map(t =>
          `<option value="${t.key}"${it.hrs.type === t.key ? ' selected' : ''}>${escapeHtml(t.label)}</option>`).join('')}${extra}</select></label>`;
  const descBox = `<textarea class="inv-input inv-desc c-desc" data-f="desc" rows="1" placeholder="Description" ${dis}>${escapeHtml(it.desc || '')}</textarea>`;
  const top = it.hrs && !it.hrs.jobId
    ? `<div class="inv-hrs inv-hrs-manual">${descBox}${typeSel('<option value="item">Not labour</option>')}</div>`
    : it.hrs
    ? `<div class="inv-hrs">
        <label class="c-type"><span class="inv-lab">Type</span><select class="inv-input" data-f="hrsType" ${dis}>${invTypeOptions(it.hrs.type).map(t =>
          `<option value="${t.key}"${it.hrs.type === t.key ? ' selected' : ''}>${escapeHtml(t.label)}</option>`).join('')}</select></label>
        <label class="c-name"><span class="inv-lab">Name</span><span class="inv-input inv-ro">${escapeHtml(it.hrs.name || '')}</span></label>
        <label class="c-date"><span class="inv-lab">Date</span><span class="inv-input inv-ro">${escapeHtml(invDateLabel(it.hrs.date))}</span></label>
      </div>`
    : `<textarea class="inv-input inv-desc c-desc" data-f="desc" rows="1" placeholder="Description" ${dis}>${escapeHtml(it.desc || '')}</textarea>`;   // grows with its text (v2026.12.11-1625)
  // LEAN LINES (v2026.12.11-2150): in card view U/M, markup and type only show when tapped open,
  // or when they hold something unusual.
  const umShow = it.um && !['ea', 'hr', ''].includes(String(it.um).toLowerCase().trim());
  const mkShow = invHasVal(it.markup) && Number(it.markup) !== 0 && (!String(path).includes('.') || it.mkOwn);
  const open = invOpenRows.has(it.id) ? ' inv-open' : '';
  return `<div class="inv-line inv-item${kind}${it.hrs ? ' inv-hrs-line' : ''}${it.hrs && !it.hrs.jobId ? ' inv-hrs-manual-line' : ''}${open}" data-path="${path}">
    ${ro ? '<span class="c-grip"></span>' : '<span class="inv-grip c-grip" title="Hold and drag to move" aria-hidden="true">⠿</span>'}
    <div class="inv-item-body">
      ${top}
      <div class="inv-nums">
        <label class="c-qty"><span class="inv-lab">${it.hrs ? 'Hours' : 'Qty'}</span><input class="inv-input" data-f="qty" inputmode="decimal" value="${invNumStr0(it.qty)}" ${dis} /></label>
        <label class="c-price"><span class="inv-lab">${it.hrs ? 'Rate' : 'Price'}</span><input class="inv-input" data-f="price" inputmode="decimal" value="${invNumStr0(it.price)}" ${dis} /></label>
        <label class="inv-um c-um${umShow ? ' inv-show' : ''}"><span class="inv-lab">U/M</span><input class="inv-input" data-f="um" autocomplete="off" value="${escapeHtml(it.um || '')}" ${dis} /></label>
        ${it.hrs ? '' : `<label class="c-mk${mkShow ? ' inv-show' : ''}"><span class="inv-lab">Markup %</span><input class="inv-input${it.mkOwn && String(path).includes('.') ? ' inv-mk-own' : ''}" data-f="markup" inputmode="decimal" placeholder="0" value="${invNumStr(it.markup)}" ${dis} /></label>`}
        <span class="inv-amount c-amt" data-amount></span>
        <button type="button" class="inv-more-btn" aria-label="More boxes">⋯</button>
      </div>
    </div>
    ${ro ? '' : '<button type="button" class="inv-del c-del" aria-label="Delete line">✕</button>'}
  </div>`;
}
// DESCRIPTIONS FOLLOW THE NOTE RULES (v2026.12.12-0659): Enter after "- " or "☐ " starts the next one (an
// empty one ends the list), a tap on a box ticks it, and ☐ Checkbox in description (⋯) boxes
// the lines of the last description you were in.
var invLastDesc = null;   // { path, start, end }
function invDescAt(path) {
  const row = document.querySelector(`#inv-lines .inv-item[data-path="${path}"]`);
  return row ? row.querySelector('textarea.inv-desc') : null;
}
function invDescChanged(t) { t.dispatchEvent(new Event('input', { bubbles: true })); }
(() => {
  const box = document.getElementById('inv-lines');
  if (!box) return;
  const isDesc = (t) => t && t.matches && t.matches('textarea.inv-desc:not(.inv-group-desc)') && !t.disabled;   // a group name is a plain line (v2026.12.14-1930)
  box.addEventListener('keydown', (e) => {
    const t = e.target;
    if (e.key !== 'Enter' || e.shiftKey || !isDesc(t) || t.selectionStart !== t.selectionEnd) return;
    const val = t.value, pos = t.selectionStart;
    const ls = lineStartAt(val, pos);
    const cur = val.substring(ls, pos);
    const m = cur.match(/^([-–]\s|☐\s|☑\s)/);
    if (!m) return;
    e.preventDefault();
    if (cur === m[0]) {
      t.value = val.substring(0, ls) + val.substring(pos);
      t.setSelectionRange(ls, ls);
    } else {
      const ins = '\n' + (m[0].startsWith('☑') ? '☐ ' : m[0]);
      t.value = val.substring(0, pos) + ins + val.substring(pos);
      t.setSelectionRange(pos + ins.length, pos + ins.length);
    }
    invDescChanged(t);
  });
  // A tap on a box must not open the keyboard: read-only for the tap, like a note.
  let roTimer = null;
  const unRo = (t) => { clearTimeout(roTimer); if (t) t.readOnly = false; };
  box.addEventListener('pointerdown', (e) => {
    const t = e.target;
    if (!isDesc(t) || e.pointerType === 'mouse' || document.activeElement === t || !/[☐☑]/.test(t.value)) return;
    t.readOnly = true;
    clearTimeout(roTimer);
    const free = () => { if (holdBusy(t)) { roTimer = setTimeout(free, 250); return; } t.readOnly = false; };   // v2026.12.16-0251
    roTimer = setTimeout(free, 700);
  }, { passive: true });
  box.addEventListener('click', (e) => {
    const t = e.target;
    if (!isDesc(t)) return;
    const wasRo = t.readOnly;
    const val = t.value, pos = t.selectionStart;
    let done = false;
    if (pos != null && pos === t.selectionEnd) {
      const ls = lineStartAt(val, pos);
      const head = val.substring(ls, ls + 2);
      let le = val.indexOf('\n', ls);
      if (le === -1) le = val.length;
      if (pos - ls <= 2 && (head === '☐ ' || head === '☑ ') && val.substring(ls + 2, le).trim()) {
        t.value = val.substring(0, ls) + (head === '☐ ' ? '☑ ' : '☐ ') + val.substring(ls + 2);
        t.setSelectionRange(pos, pos);
        invDescChanged(t);
        done = true;
      }
    }
    unRo(t);
    if (wasRo && !done) { t.blur(); t.focus(); if (pos != null) t.setSelectionRange(pos, pos); }
    else if (done && wasRo) t.blur();
  });
  box.addEventListener('focusout', (e) => {
    const t = e.target;
    if (!isDesc(t)) return;
    const row = t.closest('[data-path]');
    if (row) invLastDesc = { path: row.dataset.path, start: t.selectionStart, end: t.selectionEnd };
  });
})();
function invCheckboxInDesc() {
  const t = invLastDesc && invDescAt(invLastDesc.path);
  if (!t || t.disabled) { showActionToast('Tap into a description first, then choose this.'); return; }
  const val = t.value;
  const s0 = Math.min(invLastDesc.start || 0, val.length), s1 = Math.min(invLastDesc.end || 0, val.length);
  const ls = lineStartAt(val, s0);
  let probe = s1;
  if (s1 > s0 && val[s1 - 1] !== '\n') probe = s1 - 1;
  let le = val.indexOf('\n', probe);
  if (le === -1) le = val.length;
  const re = /^[☐☑] /;
  const lines = val.substring(ls, le).split('\n');
  const all = lines.every(l => re.test(l));
  const block = (all ? lines.map(l => l.replace(re, '')) : lines.map(l => re.test(l) ? l : '☐ ' + l)).join('\n');
  t.value = val.substring(0, ls) + block + val.substring(le);
  invLastDesc.start = invLastDesc.end = ls + block.length;
  invDescChanged(t);
}
var invOpenRows = new Set();   // lines tapped open (v2026.12.11-2150) — this visit only
// A labour group takes its type's shade: the hours group's type, or the one type all its
// lines share (v2026.12.09-1630).
function invGroupKind(g) {
  const its = g.items || [];
  const allHrs = its.length && its.every(it => it.hrs);
  if (!g.hrsGroup && !allHrs) return '';
  const types = new Set(its.filter(it => it.hrs).map(it => it.hrs.type || 'journeyman'));
  const t = g.hrsGroup || (types.size === 1 ? [...types][0] : '');
  return ' inv-k-labour' + (t ? ' inv-t-' + t : '');
}
function invGroupHtml(g, path, ro) {
  const dis = ro ? 'disabled' : '';
  const gk = invGroupKind(g);
  // v2026.12.09-2220: a fold arrow (collapse / expand, kept on the group) and, for editors, a
  // corner handle that takes in or lets go of the lines below.
  return `<div class="inv-group${gk}${g.collapsed ? ' inv-collapsed' : ''}" data-path="${path}">
    <div class="inv-line inv-group-head${gk}" data-path="${path}">
      ${ro ? '<span class="c-grip"></span>' : '<span class="inv-grip c-grip" title="Hold and drag to move" aria-hidden="true">⠿</span>'}
      <div class="inv-item-body">
        <span class="inv-gdesc c-desc">
          <button type="button" class="inv-fold" aria-label="${g.collapsed ? 'Expand group' : 'Collapse group'}"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="${g.collapsed ? 'M8 4l8 8-8 8' : 'M4 8l8 8 8-8'}"/></svg></button>
          <textarea class="inv-input inv-desc inv-group-desc inv-oneline" data-f="desc" rows="1" placeholder="Group name" ${dis}>${escapeHtml(g.desc || '')}</textarea>
          ${g.collapsed ? `<span class="inv-fold-count">${(g.items || []).length}</span>` : ''}
        </span>
        <div class="inv-nums">
          ${invIsLabourGroup(g) ? '' : `<label class="c-mk"><span class="inv-lab">Markup %</span><input class="inv-input" data-f="markup" inputmode="decimal" placeholder="0" value="${invNumStr(g.markup)}" ${dis} /></label>`}
          <label class="inv-total-label c-amt"><span class="inv-lab">Total</span><input class="inv-input" data-f="total" inputmode="decimal" value="${invNumStr(g.total)}" ${dis} /></label>
        </div>
        <p class="inv-warn c-warn" data-off hidden></p>
      </div>
      ${ro ? '' : '<button type="button" class="inv-del c-del" aria-label="Delete group">✕</button>'}
    </div>
    <div class="inv-group-items">${(g.items || []).map((it, j) => invItemHtml(it, `${path}.${j}`, ro)).join('')}</div>
    <div class="inv-group-foot"><span>Group total</span><span data-gfoot>${invMoney(invGroupTotal(g))}</span></div>
    ${ro ? '' : `<button type="button" class="inv-link inv-add-sub" data-addto="${path}">+ Item in this group</button>
    <span class="inv-resize" title="Drag to take in or let go of lines" aria-hidden="true">◢</span>`}
  </div>`;
}
// TABLE VIEW (v2026.12.07-0516): the same rows laid out as a grid (CSS, .inv-table) under a header
// row. Chosen in the ⋯ menu and remembered on this device.
function invTableView() { try { return localStorage.getItem('na-inv-view') === 'table'; } catch (e) { return false; } }
// Two-line rows in table view (v2026.12.09-2220), or one long line — this device.
function invTwoRows() { try { return localStorage.getItem('na-inv-rows') !== 'one'; } catch (e) { return true; } }
function invApplyView() {
  const box = document.getElementById('inv-lines');
  const table = invTableView(), two = invTwoRows();
  if (box) {
    box.classList.toggle('inv-table', table);
    box.classList.toggle('inv-two', table && two);
    box.classList.toggle('inv-one', table && !two);
  }
  const t = document.getElementById('inv-view-toggle');
  if (t) t.textContent = table ? 'Card view' : 'Table view';
  const r = document.getElementById('inv-rows-toggle');
  if (r) { r.hidden = !table; r.textContent = two ? 'One-line rows' : 'Two-line rows'; }
}
function renderInvLines() {
  const box = document.getElementById('inv-lines');
  if (!box || !invEdit) return;
  const ro = !invCanEditLines();
  const lines = invEdit.data.lines;
  invApplyView();
  const head = invTableView() && lines.length
    ? `<div class="inv-thead"><span class="c-grip"></span><span class="c-desc">Description</span><span class="c-name">Name</span><span class="c-date">Date</span><span class="c-type">Type</span>
        <span class="c-qty">Qty</span><span class="c-price">Price</span><span class="c-um">U/M</span><span class="c-mk">Markup %</span>
        <span class="c-amt">Amount</span><span class="c-del"></span></div>` : '';
  box.innerHTML = lines.length
    ? head + lines.map((l, i) => l.kind === 'group' ? invGroupHtml(l, String(i), ro) : invItemHtml(l, String(i), ro)).join('')
    : `<p class="empty-state">${ro ? 'No lines.' : 'No lines yet — add an item or a group below.'}</p>`;
  requestAnimationFrame(() => box.querySelectorAll('textarea.inv-desc').forEach(invGrow));
}
// A description box as tall as its text (v2026.12.11-1625).
function invGrow(el) {
  if (!el || !el.isConnected || !el.offsetWidth) return;   // a hidden box measures 0 (v2026.12.14-1930)
  el.style.height = 'auto';
  el.style.height = (el.scrollHeight + 2) + 'px';
}
// GROWING BOXES (v2026.12.14-1930): textareas marked .inv-grow fit their text — as you type, and whenever
// they come into view, since a hidden box can't be measured. .inv-oneline boxes (group name,
// PO, Project) wrap to show all their text but stay ONE line: Enter does nothing and a pasted
// line break becomes a space, so the PDF gets what it always got.
var invGrowIO = window.IntersectionObserver ? new IntersectionObserver(es => es.forEach(en => { if (en.isIntersecting) invGrow(en.target); })) : null;
function invGrowWatch(root) {
  if (!root) return;
  root.querySelectorAll('textarea.inv-grow').forEach(t => { if (invGrowIO) invGrowIO.observe(t); invGrow(t); });
}
document.addEventListener('input', (e) => {
  const t = e.target;
  if (!t || !t.matches) return;
  if (t.matches('textarea.inv-oneline') && /[\r\n]/.test(t.value)) {
    const p = t.selectionStart;
    t.value = t.value.replace(/\r?\n/g, ' ');
    try { t.setSelectionRange(p, p); } catch (err) {}
  }
  if (t.matches('textarea.inv-grow')) invGrow(t);
}, true);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target && e.target.matches && e.target.matches('textarea.inv-oneline')) e.preventDefault();
}, true);
// Amounts, group totals, the out-of-sync note and the totals, from the model — without
// redrawing the inputs, so typing is never interrupted.
function refreshInvComputed() {
  if (!invEdit) return;
  document.querySelectorAll('#inv-lines .inv-item').forEach(row => {
    const it = invGet(row.dataset.path);
    const a = row.querySelector('[data-amount]');
    if (it && a) a.textContent = invIsMemo(it) ? '' : invMoney(invItemAmount(it));
  });
  document.querySelectorAll('#inv-lines .inv-group').forEach(el => {
    const g = invGet(el.dataset.path);
    if (!g) return;
    const tot = el.querySelector('.inv-group-head [data-f="total"]');
    if (tot) tot.placeholder = invMoney(invGroupAuto(g));
    const foot = el.querySelector(':scope > .inv-group-foot [data-gfoot]');   // v2026.12.17-2120
    if (foot) foot.textContent = invMoney(invGroupTotal(g));
    const warn = el.querySelector('[data-off]');
    if (!warn) return;
    const off = invGroupOff(g);
    warn.hidden = !off;
    if (off) warn.innerHTML = `Items add up to ${escapeHtml(invMoney(invGroupAuto(g)))}`
      + (invCanEditLines() ? ' — <button type="button" class="inv-link inv-sync-fix">use that</button>' : '');
  });
  const t = invTotals(invEdit.data);
  const box = document.getElementById('inv-totals');
  if (box) box.innerHTML = `<div><span>Subtotal</span><span>${invMoney(t.subtotal)}</span></div>
    <div><span>GST 5%</span><span>${invMoney(t.gst)}</span></div>
    <div class="inv-grand"><span>Total</span><span>${invMoney(t.total)}</span></div>`;
  const bal = document.getElementById('inv-balance');   // v2026.12.12-0006
  if (bal) bal.hidden = !t.deposit;
  const balAmt = document.getElementById('inv-balance-amt');
  if (balAmt) balAmt.textContent = invMoney(t.balance);
}
{ const dep = document.getElementById('inv-deposit');   // v2026.12.12-0006
  if (dep) dep.addEventListener('input', () => {
    if (!invEdit || !invCanEditLines()) return;
    const raw = dep.value.trim().replace(/[$,\s]/g, '');
    if (raw === '') invEdit.data.deposit = null;
    else if (Number.isFinite(Number(raw)) && Number(raw) >= 0) invEdit.data.deposit = Number(raw);
    else return;   // half-typed — keep the last good value
    invChanged();
  }); }
// A markup typed (v2026.12.09-1707): on a group, it fills into the lines following it (their boxes
// updated in place, so typing isn't interrupted); on a line in a group, the line keeps it.
function invMarkupTyped(obj, inp) {
  const row = inp.closest('[data-path]');
  const path = String(row.dataset.path);
  if (obj.kind === 'group') {
    invGroupFill(obj);
    const gEl = row.closest('.inv-group');
    if (gEl) gEl.querySelectorAll(':scope > .inv-group-items > .inv-item').forEach(r => {
      const it = invGet(r.dataset.path), box = r.querySelector('[data-f="markup"]');
      if (it && box && !it.mkOwn) box.value = invNumStr(it.markup);
    });
  } else if (path.includes('.') && invHasVal(obj.markup)) {
    obj.mkOwn = true;
    inp.classList.add('inv-mk-own');
  }
}
function invAddLine(group) {
  if (!invEdit || !invCanEditLines()) return;
  const it = invBlankItem();
  if (group) { invJoinGroup(group, it); group.items.push(it); } else invEdit.data.lines.push(it);
  renderInvLines();
  invChanged();
  const d = invEdit.data;
  const i = group ? d.lines.indexOf(group) : d.lines.length - 1;
  const path = group ? `${i}.${group.items.length - 1}` : String(i);
  const inp = document.querySelector(`#inv-lines [data-path="${path}"] .inv-desc`);
  if (inp) inp.focus();
}
function invAddBlank() {   // v2026.12.11-1625
  if (!invEdit || !invCanEditLines()) return;
  invEdit.data.lines.push({ id: invNewId(), kind: 'item', blank: true, desc: '', qty: null, price: null, markup: null });
  renderInvLines();
  invChanged();
}
function invAddGroup() {
  if (!invEdit || !invCanEditLines()) return;
  invEdit.data.lines.push(invBlankGroup());
  renderInvLines();
  invChanged();
  const inp = document.querySelector(`#inv-lines .inv-group[data-path="${invEdit.data.lines.length - 1}"] .inv-group-desc`);
  if (inp) inp.focus();
}
// No question: gone at once, and the bubble puts it back where it was — even if the
// invoice has been left by then (the stored copy is changed instead).
// DELETING A GROUP (v2026.12.17-2120): a group with lines in it asks — delete the lines too, or keep them
// where the group was. A small menu by the ✕ (one of the ONE MENU AT A TIME menus, so a tap
// outside only closes it and Back closes it). Either way the bubble undoes it. An empty group
// just goes.
function invDeleteClick(btn) {
  const path = btn.closest('[data-path]').dataset.path;
  const obj = invGet(path);
  if (!obj || obj.kind !== 'group' || !(obj.items || []).length) { invDeleteLine(path); return; }
  let m = document.getElementById('inv-del-menu');
  if (!m) {
    m = document.createElement('div');
    m.id = 'inv-del-menu';
    m.className = 'editor-more-dropdown inv-del-menu';
    m.hidden = true;
    document.body.appendChild(m);
  }
  m.innerHTML = `<button type="button" class="editor-more-item danger-item inv-del-all">Delete group and its lines</button>
    <button type="button" class="editor-more-item" data-keep>Delete group, keep its lines</button>`;
  const r = btn.getBoundingClientRect();
  m.style.top = Math.min(window.innerHeight - 110, r.bottom + 4) + 'px';
  m.style.right = Math.max(8, window.innerWidth - r.right) + 'px';
  m.hidden = false;
  m.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    m.hidden = true;
    if (b.hasAttribute('data-keep')) invUngroup(path); else invDeleteLine(path);
  };
}
function invUngroup(path) {
  if (!invEdit || !invCanEditLines()) return;
  const d = invEdit.data;
  const g = invGet(path);
  const idx = d.lines.indexOf(g);
  if (!g || idx === -1) return;
  const items = g.items || [];
  d.lines.splice(idx, 1, ...items);
  renderInvLines();
  invChanged();
  const invId = invEdit.id;
  const kept = JSON.parse(JSON.stringify(g));
  const ids = new Set(items.map(it => it.id));
  showActionToast('Group deleted, lines kept — tap to undo', () => {
    const editing = invEdit && invEdit.id === invId;
    const data = editing ? invEdit.data : JSON.parse(JSON.stringify(Storage.getInvoice(invId) || null));
    if (!data) return;
    const at = data.lines.findIndex(l => ids.has(l.id));
    data.lines = data.lines.filter(l => !ids.has(l.id));
    data.lines.splice(at === -1 ? Math.min(idx, data.lines.length) : at, 0, kept);
    if (editing) { renderInvLines(); invChanged(); } else Storage.saveInvoice(data);
  });
}
function invDeleteLine(path) {
  if (!invEdit || !invCanEditLines()) return;
  const d = invEdit.data;
  const obj = invGet(path);
  const cont = obj && invFindContainer(d, obj);
  if (!cont) return;
  const idx = cont.indexOf(obj);
  const groupId = cont === d.lines ? null : d.lines.find(l => l.kind === 'group' && l.items === cont).id;
  cont.splice(idx, 1);
  renderInvLines();
  invChanged();
  const invId = invEdit.id;
  const kept = JSON.parse(JSON.stringify(obj));
  showActionToast(`${obj.kind === 'group' ? 'Group' : 'Line'} deleted — tap to undo`, () => {
    const editing = invEdit && invEdit.id === invId;
    const data = editing ? invEdit.data : JSON.parse(JSON.stringify(Storage.getInvoice(invId) || null));
    if (!data) return;
    const into = groupId ? (data.lines.find(l => l.id === groupId) || {}).items : data.lines;
    if (!into) return;
    into.splice(Math.min(idx, into.length), 0, kept);
    if (editing) { renderInvLines(); invChanged(); } else Storage.saveInvoice(data);
  });
}

// ---- drag to reorder ----
// Hold a line (anywhere but its boxes) or press its ⠿, and move it. An item can go
// between any two lines, into a group or out of one; a group moves among the
// top-level lines. While dragging, the page doesn't scroll under the finger
// (touchmove is cancelled), but nears the top or bottom edge to scroll on purpose.
document.addEventListener('touchmove', (e) => { if (invDrag && e.cancelable) e.preventDefault(); }, { passive: false });
function invSlots() {
  const box = document.getElementById('inv-lines');
  const d = invEdit.data;
  const slots = [];
  const tops = [...box.children].filter(c => c.matches('.inv-item, .inv-group'));
  tops.forEach((el, i) => {
    slots.push({ y: el.getBoundingClientRect().top - 4, cont: d.lines, index: i, inGroup: false });
    if (invDrag.isGroup || !el.classList.contains('inv-group') || el.classList.contains('inv-collapsed')) return;
    const g = d.lines[i];
    slots.push({ y: el.querySelector('.inv-group-head').getBoundingClientRect().bottom, cont: g.items, index: 0, inGroup: true });
    el.querySelectorAll(':scope > .inv-group-items > .inv-item').forEach((it, j) =>
      slots.push({ y: it.getBoundingClientRect().bottom, cont: g.items, index: j + 1, inGroup: true }));
  });
  if (tops.length) slots.push({ y: tops[tops.length - 1].getBoundingClientRect().bottom + 4, cont: d.lines, index: d.lines.length, inGroup: false });
  return slots;
}
function invDragTo(y) {
  const slots = invSlots();
  let best = null;
  for (const s of slots) if (!best || Math.abs(s.y - y) < Math.abs(best.y - y)) best = s;
  invDrag.slot = best;
  const box = document.getElementById('inv-lines');
  if (!best) { invDrag.mark.hidden = true; return; }
  invDrag.mark.hidden = false;
  // Slots are screen positions; the line sits in the list's own (possibly zoomed) space,
  // so the distance is divided by the zoom (v2026.12.09-1607).
  const r = box.getBoundingClientRect();
  const scale = box.offsetHeight ? r.height / box.offsetHeight : 1;
  invDrag.mark.style.top = ((best.y - r.top) / (scale || 1) - 1) + 'px';
  invDrag.mark.style.left = best.inGroup ? (box.classList.contains('inv-table') ? '50px' : '28px') : '0';
}
function invStartDrag(row, x, y, pointerId) {
  const isGroup = row.classList.contains('inv-group-head');
  const obj = invGet(row.dataset.path);
  if (!obj) return;
  const el = isGroup ? row.closest('.inv-group') : row;
  el.classList.add('inv-dragging');
  const mark = document.createElement('div');
  mark.className = 'inv-drop-mark';
  document.getElementById('inv-lines').appendChild(mark);
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  try { if (navigator.vibrate) navigator.vibrate(10); } catch (e) {}
  invDrag = { obj, isGroup, el, mark, slot: null, pointerId };
  const onMove = (ev) => {
    if (!invDrag || ev.pointerId !== pointerId) return;
    // The invoice scrolls in its own pane now (v2026.12.09-1345).
    const sp = document.getElementById('invoice-zoom-pan') || document.scrollingElement;
    if (ev.clientY < 70) sp.scrollBy(0, -12);
    else if (ev.clientY > window.innerHeight - 70) sp.scrollBy(0, 12);
    invDragTo(ev.clientY);
  };
  const onUp = (ev) => {
    if (ev.pointerId !== pointerId) return;
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
    document.removeEventListener('pointercancel', onUp);
    invEndDrag(ev.type === 'pointerup');
  };
  document.addEventListener('pointermove', onMove);
  document.addEventListener('pointerup', onUp);
  document.addEventListener('pointercancel', onUp);
  invDragTo(y);
}
// GROUP CORNER HANDLE (v2026.12.09-2220). Drag it down: the lines it passes over join the group,
// even out of another group (that group's heading is passed by and moves below, kept even
// if empty). Drag it up: lines left below the edge become single lines under the group.
// The insides of a folded group are never taken.
function invStartResize(groupEl, pointerId) {
  const g = groupEl && invGet(groupEl.dataset.path);
  const box = document.getElementById('inv-lines');
  if (!g || !box) return;
  const rows = [...box.querySelectorAll('.inv-group-head, .inv-item')].map(el => ({
    el, obj: invGet(el.dataset.path), head: el.classList.contains('inv-group-head'), hidden: el.getClientRects().length === 0 }));
  const h = rows.findIndex(r => r.head && r.obj === g);
  if (h < 0) return;
  const member = new Set(g.items || []);
  // Like resizing a job in the day view (v2026.12.11-2253): the group's outline itself stretches
  // live, lifted, and everything else fades.
  const frame = document.createElement('div');
  frame.className = 'inv-resize-frame';
  box.appendChild(frame);
  groupEl.classList.add('inv-resizing');
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  try { if (navigator.vibrate) navigator.vibrate(10); } catch (e) {}
  invDrag = { resize: true };   // keeps the line drag and the card hold out of the way
  let k = h;
  rows.forEach((r, i) => { if (i > h && member.has(r.obj)) k = i; });
  const show = () => {
    const r = box.getBoundingClientRect();
    const scale = box.offsetHeight ? r.height / box.offsetHeight : 1;
    const gr = groupEl.getBoundingClientRect();
    const bottom = rows[k].el.getBoundingClientRect().bottom + 8;
    frame.style.top = ((gr.top - r.top) / scale) + 'px';
    frame.style.left = ((gr.left - r.left) / scale) + 'px';
    frame.style.width = (gr.width / scale) + 'px';
    frame.style.height = (Math.max(24, bottom - gr.top) / scale) + 'px';
    rows.forEach((row, i) => {
      const covered = i > h && i <= k && !row.hidden && !row.head;
      const isMember = member.has(row.obj);
      row.el.classList.toggle('inv-resize-in', covered && !isMember);
      row.el.classList.toggle('inv-resize-out', !covered && isMember);
      row.el.classList.toggle('inv-resize-dim', i !== h && !covered && !isMember);
    });
  };
  const pick = (y) => {
    let n = h;
    rows.forEach((row, i) => {
      if (i <= h || row.hidden) return;
      const rc = row.el.getBoundingClientRect();
      if (rc.top + rc.height / 2 < y) n = i;
    });
    return n;
  };
  const onMove = (ev) => {
    if (ev.pointerId !== pointerId) return;
    const sp = document.getElementById('invoice-zoom-pan') || document.scrollingElement;
    if (ev.clientY < 70) sp.scrollBy(0, -12);
    else if (ev.clientY > window.innerHeight - 70) sp.scrollBy(0, 12);
    k = pick(ev.clientY);
    show();
  };
  const onUp = (ev) => {
    if (ev.pointerId !== pointerId) return;
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
    document.removeEventListener('pointercancel', onUp);
    invDrag = null;
    invDragEndedAt = Date.now();
    frame.remove();
    groupEl.classList.remove('inv-resizing');
    rows.forEach(row => row.el.classList.remove('inv-resize-in', 'inv-resize-out', 'inv-resize-dim'));
    if (ev.type === 'pointerup') invApplyResize(g, rows, h, k);
  };
  document.addEventListener('pointermove', onMove);
  document.addEventListener('pointerup', onUp);
  document.addEventListener('pointercancel', onUp);
  show();
}
function invApplyResize(g, rows, h, k) {
  if (!invEdit) return;
  const d = invEdit.data;
  const covered = new Set(), heads = [], items = [];
  rows.forEach((r, i) => {
    if (i <= h || i > k || r.hidden) return;
    if (r.head) heads.push(r.obj); else { covered.add(r.obj); items.push(r.obj); }
  });
  const was = g.items || [];
  if (!heads.length && items.length === was.length && items.every((it, i) => it === was[i])) return;
  const released = was.filter(it => !covered.has(it));
  d.lines.forEach(l => { if (l.kind === 'group' && l !== g) l.items = (l.items || []).filter(it => !covered.has(it)); });
  const out = [];
  d.lines.forEach(l => {
    if (l === g) { out.push(g, ...released, ...heads); return; }
    if (heads.includes(l)) return;
    if (l.kind === 'group' || !covered.has(l)) out.push(l);
  });
  const before = new Set(was);
  g.items = items;
  items.forEach(it => { if (!before.has(it)) invJoinGroup(g, it); });
  d.lines.splice(0, d.lines.length, ...out);
  renderInvLines();
  invChanged();
}
function invEndDrag(drop) {
  const dr = invDrag;
  invDrag = null;
  invDragEndedAt = Date.now();
  if (!dr) return;
  dr.el.classList.remove('inv-dragging');
  dr.mark.remove();
  if (!drop || !dr.slot || !invEdit) return;
  const d = invEdit.data;
  const from = invFindContainer(d, dr.obj);
  if (!from) return;
  const k = from.indexOf(dr.obj);
  let idx = dr.slot.index;
  if (from === dr.slot.cont && k < idx) idx--;
  if (from === dr.slot.cont && k === idx) return;
  from.splice(k, 1);
  dr.slot.cont.splice(idx, 0, dr.obj);
  if (dr.slot.inGroup && dr.obj.kind === 'item') invJoinGroup(d.lines.find(l => l.items === dr.slot.cont), dr.obj);
  renderInvLines();
  invChanged();
}

// Wired once — the boxes inside are redrawn, the containers stay.
(() => {
  const lines = document.getElementById('inv-lines');
  if (!lines) return;
  lines.addEventListener('input', (e) => {
    if (e.target.matches && e.target.matches('textarea.inv-desc')) { invGrow(e.target); if (!e.target.classList.contains('inv-group-desc')) invSuggestFor(e.target); }   // v2026.12.11-1625; suggestions v2026.12.11-2150
    const inp = e.target.closest('[data-f]');
    if (!inp || !invEdit || !invCanEditLines()) return;
    const obj = invGet(inp.closest('[data-path]').dataset.path);
    if (!obj) return;
    const f = inp.dataset.f;
    if (f === 'hrsType') return;   // a select: handled on change (stage 2)
    if (f === 'desc' || f === 'um') obj[f] = inp.value;
    else {
      const raw = inp.value.trim().replace(/[$,\s%]/g, '');
      if (raw === '') obj[f] = null;
      else if (Number.isFinite(Number(raw))) obj[f] = Number(raw);
      else return;   // half-typed ("-") — keep the last good value
    }
    if (f === 'markup') invMarkupTyped(obj, inp);   // v2026.12.09-1707
    invChanged();
  });
  // Erasing a line's own markup and leaving the box rejoins the group (v2026.12.09-1707).
  lines.addEventListener('focusout', (e) => {
    const inp = e.target.closest('[data-f="markup"]');
    if (!inp || !invEdit || !invCanEditLines() || inp.value.trim() !== '') return;
    const row = inp.closest('.inv-item');
    if (!row) return;
    const it = invGet(row.dataset.path);
    if (!it || !it.mkOwn) return;
    it.mkOwn = false;
    const path = String(row.dataset.path);
    if (path.includes('.')) {
      const g = invGet(path.split('.')[0]);
      it.markup = g && invHasVal(g.markup) ? g.markup : null;
    }
    inp.value = invNumStr(it.markup);
    inp.classList.remove('inv-mk-own');
    invChanged();
  });
  lines.addEventListener('click', (e) => {
    if (Date.now() - invDragEndedAt < 350) { e.stopPropagation(); e.preventDefault(); return; }
    if (!invEdit || !invCanEditLines()) return;
    const del = e.target.closest('.inv-del');
    if (del) { invDeleteClick(del); return; }   // a group with lines asks first (v2026.12.17-2120)
    const add = e.target.closest('.inv-add-sub');
    if (add) { invAddLine(invGet(add.dataset.addto)); return; }
    const fix = e.target.closest('.inv-sync-fix');
    if (fix) {
      const gEl = fix.closest('.inv-group');
      const g = invGet(gEl.dataset.path);
      if (!g) return;
      g.total = null;
      const tot = gEl.querySelector('.inv-group-head [data-f="total"]');
      if (tot) tot.value = '';
      invChanged();
    }
  }, true);
  // Text boxes keep the browser's select/copy menu (v2026.12.16-0251 — descriptions became textareas and lost it).
  lines.addEventListener('contextmenu', (e) => { if (!e.target.closest('input, textarea')) e.preventDefault(); });
  // Suggestions (v2026.12.11-2150): shown as you type a description; a tap on one keeps focus.
  lines.addEventListener('focusout', (e) => { if (e.target.matches && e.target.matches('textarea.inv-desc')) setTimeout(() => { if (!document.activeElement || !document.activeElement.matches('textarea.inv-desc')) invSuggestClose(); }, 150); });
  lines.addEventListener('keydown', (e) => { if (e.key === 'Escape') invSuggestClose(); });
  lines.addEventListener('pointerdown', (e) => { if (e.target.closest('.inv-sug')) e.preventDefault(); });
  lines.addEventListener('click', (e) => {
    const sg = e.target.closest('.inv-sug');
    if (sg) { e.preventDefault(); invSuggestPick(+sg.dataset.i); return; }
    // Lean lines: tap a line (or its ⋯) to show U/M, markup and type — card view.
    if (!invEdit || document.getElementById('inv-lines').classList.contains('inv-table')) return;
    if (Date.now() - invDragEndedAt < 350) return;
    const row = e.target.closest('.inv-item');
    if (!row || row.classList.contains('inv-blank')) return;
    const more = e.target.closest('.inv-more-btn');
    if (!more && e.target.closest('input, textarea, select, button, label, a')) return;
    const it = invGet(row.dataset.path);
    if (!it) return;
    if (invOpenRows.has(it.id)) invOpenRows.delete(it.id); else invOpenRows.add(it.id);
    row.classList.toggle('inv-open', invOpenRows.has(it.id));
  });
  // Fold arrow (v2026.12.09-2220) — anyone looking can fold; editors' choice is kept on the group.
  lines.addEventListener('click', (e) => {
    const f = e.target.closest('.inv-fold');
    if (!f || !invEdit) return;
    e.preventDefault();
    const g = invGet(f.closest('.inv-group').dataset.path);
    if (!g) return;
    g.collapsed = !g.collapsed;
    renderInvLines();
    refreshInvComputed();
    invChanged();
  });
  // Corner handle (v2026.12.09-2220).
  lines.addEventListener('pointerdown', (e) => {
    const h = e.target.closest('.inv-resize');
    if (!h || !invEdit || !invCanEditLines() || invDrag || (e.button && e.button > 0)) return;
    e.preventDefault();
    invStartResize(h.closest('.inv-group'), e.pointerId);
  });
  lines.addEventListener('pointerdown', (e) => {
    if (!invEdit || !invCanEditLines() || invDrag || (e.button && e.button > 0)) return;
    const row = e.target.closest('.inv-line');
    if (!row) return;
    const onGrip = !!e.target.closest('.inv-grip');
    if (!onGrip && e.target.closest('input, textarea, select, button, label')) return;
    const sx = e.clientX, sy = e.clientY, pid = e.pointerId;
    if (onGrip) { e.preventDefault(); invStartDrag(row, sx, sy, pid); return; }
    const done = () => {
      clearTimeout(timer);
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', done);
      document.removeEventListener('pointercancel', done);
    };
    const move = (ev) => { if (ev.pointerId === pid && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 8) done(); };
    const timer = setTimeout(() => { done(); invStartDrag(row, sx, sy, pid); }, 450);
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', done);
    document.addEventListener('pointercancel', done);
  });
  const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };
  on('inv-add-item', 'click', () => invAddLine(null));
  on('inv-add-group', 'click', () => invAddGroup());
  on('inv-add-blank', 'click', () => invAddBlank());   // v2026.12.11-1625
  on('inv-add-several', 'click', () => invOpenSeveral());   // v2026.12.11-2150
  // The standard round + (v2026.12.11-2200), outside the zooming part, with its menu above it.
  on('inv-fab', 'click', (e) => {
    e.stopPropagation();
    const m = document.getElementById('inv-fab-menu');
    if (m) m.hidden = !m.hidden;
  });
  on('inv-fab-menu', 'click', (e) => {
    if (!e.target.closest('.fab-menu-item')) return;
    const m = document.getElementById('inv-fab-menu');
    if (m) m.hidden = true;
  });
  document.addEventListener('click', (e) => {
    const m = document.getElementById('inv-fab-menu');
    if (m && !m.hidden && !e.target.closest('#inv-fab, #inv-fab-menu')) m.hidden = true;
  });
  on('inv-preview-btn', 'click', () => invPreview());
  on('inv-preview-close', 'click', () => invPreviewClose());
  on('inv-preview-pdf', 'click', () => { if (invPreviewCtx) invMakePdf(invPreviewCtx.m); });   // v2026.12.11-2233
  on('inv-preview-email', 'click', () => { if (invPreviewCtx && invPreviewCtx.d) invEmail(invPreviewCtx.d); });
  on('inv-desc-box-btn', 'click', () => invCheckboxInDesc());
  { const m = document.getElementById('inv-hist-modal');   // v2026.12.12-1108
    if (m) m.addEventListener('click', (e) => {
      if (e.target === m || e.target.closest('#inv-hist-close')) { m.hidden = true; return; }
      const v = e.target.closest('[data-view-inv]');   // an earlier version (v2026.12.12-1224)
      if (v) { const p = Storage.getInvoice(v.dataset.viewInv); if (p) { m.hidden = true; invPreview(invPrintModel(p), null); } }
    }); }
  // The + is above the keyboard while typing (v2026.12.12-1108): keep the box focused so the keyboard
  // doesn't drop and move the + out from under the finger.
  { const f = document.getElementById('inv-fab'); if (f) f.addEventListener('pointerdown', (e) => { if (document.body.classList.contains('kb-up')) e.preventDefault(); }); }   // v2026.12.12-0659
  on('inv-email-btn', 'click', () => {
    const dd = document.getElementById('invoice-more-dropdown');
    if (dd) dd.hidden = true;
    invEmail(null);
  });
  // The list's + (v2026.12.12-2219): New invoice or New estimate.
  on('invoices-fab', 'click', (e) => { e.stopPropagation(); const m = document.getElementById('invoices-fab-menu'); if (m) m.hidden = !m.hidden; });
  on('invoices-fab-menu', 'click', (e) => {
    const b = e.target.closest('[data-new]'); if (!b) return;
    document.getElementById('invoices-fab-menu').hidden = true;
    newInvoice({ est: b.dataset.new === 'est' });
  });
  on('inv-convert-btn', 'click', () => { if (invEdit) invConvert(invEdit.id); });
  on('invoices-search', 'input', (e) => { invSearch = e.target.value; renderInvoicesList(); });
  on('inv-pdf-btn', 'click', () => invCreatePdf());
  on('inv-rows-toggle', 'click', () => {   // v2026.12.09-2220
    try { localStorage.setItem('na-inv-rows', invTwoRows() ? 'one' : 'two'); } catch (e) {}
    const dd = document.getElementById('invoice-more-dropdown');
    if (dd) dd.hidden = true;
    renderInvLines();
    refreshInvComputed();
  });
  on('inv-view-toggle', 'click', () => {
    try { localStorage.setItem('na-inv-view', invTableView() ? 'cards' : 'table'); } catch (e) {}
    renderInvLines();
    refreshInvComputed();
  });
  on('inv-delete-btn', 'click', () => {
    if (!invEdit || !invCanEdit()) return;
    invFlush();
    const id = invEdit.id;
    invEdit = null;   // so leaving neither saves nor tidies it
    showInvoices();
    invDeleteWithUndo(id);
  });
})();

// ---- Create PDF ---- (v2026.12.07-0450: from the print model, in the company's own layout)
// EMAIL INVOICE (v2026.12.11-1625). A phone can't attach a file AND fill in the To line, so:
// phone — the share sheet with the PDF and the message, the customer's email copied
// to paste in To; computer — the PDF downloads and the mail app opens with To,
// Subject and Message filled in.
async function invEmail(d) {
  if (!d) {
    if (!invEdit) return;
    invFlush();
    d = invEdit.data;
  }
  const raw = await Storage.loadInvoiceLook();
  const look = await invLoadLook();
  const who = d.customerId ? customerCrumbLabel(d.customerId) : (d.customerName || '');
  const fill = (t) => String(t || '').replace(/\{name\}/gi, who).replace(/\{number\}/gi, invNo(d));
  const subject = fill(d.est ? (raw.estEmailSubject === undefined ? EST_EMAIL_SUBJECT : raw.estEmailSubject) : (raw.emailSubject === undefined ? INV_EMAIL_SUBJECT : raw.emailSubject));
  const body = fill(d.est ? (raw.estEmailBody === undefined ? EST_EMAIL_BODY : raw.estEmailBody) : (raw.emailBody === undefined ? INV_EMAIL_BODY : raw.emailBody));
  const all = invCustomerEmails(d);
  const to = all[0] || '';
  const always = String(raw.emailCc || '').split(/[\s,;]+/).filter(x => /@/.test(x));
  const cc = [...all.slice(1), ...always].filter((x, i, arr) => x && x !== to && arr.indexOf(x) === i);   // v2026.12.11-2253
  const { file, name } = invPdfFile(invPrintModel(d), look);
  const touch = window.matchMedia('(pointer: coarse)').matches;
  if (touch && navigator.canShare && navigator.canShare({ files: [file] })) {
    let copied = false;
    if (to) { try { await navigator.clipboard.writeText(to); copied = true; } catch (e) {} }
    try { await navigator.share({ files: [file], title: subject, text: body }); }
    catch (e) { if (e && e.name === 'AbortError') return; }
    if (d.id) invLogSend(d.id, 'shared', to, cc);   // v2026.12.12-1108
    const ccNote = cc.length ? ` · CC ${cc.join(', ')}` : '';
    showActionToast((copied ? `${to} copied — paste it in To` : (to ? `Send it to ${to}` : 'No email in this customer’s note')) + ccNote, null, cc.length ? 9000 : 5000);
    return;
  }
  invDownload(file, name);
  const a = document.createElement('a');
  a.href = `mailto:${to}?${cc.length ? 'cc=' + encodeURIComponent(cc.join(',')) + '&' : ''}subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  if (d.id) invLogSend(d.id, 'emailed', to, cc);   // v2026.12.12-1108
  showActionToast(`Downloaded ${name} — attach it to the email`, null, 5000);
}
// PREVIEW (v2026.12.11-1625): the invoice drawn from the same layout as the PDF, in the app.
// m: a print model (else the open invoice's); d: the invoice it came from, for Email
// (null for a customer's copy). (v2026.12.11-2233)
var invPreviewCtx = null;
async function invPreview(m, d) {
  if (!m) {
    if (!invEdit) return;
    invFlush();
    m = invPrintModel(invEdit.data);
    d = invEdit.data;
  }
  invPreviewCtx = { m, d: d || null };
  const em = document.getElementById('inv-preview-email');
  if (em) em.hidden = !(d && invCanEdit());
  // Says what it does (v2026.12.12-1114): a phone shares (the share sheet), a computer downloads — see invMakePdf.
  const pb = document.getElementById('inv-preview-pdf');
  if (pb) pb.textContent = window.matchMedia('(pointer: coarse)').matches && navigator.share ? 'Share PDF' : 'Download PDF';
  const look = await invLoadLook();
  const doc = invoiceDoc(m, look);
  const urls = [];
  const imgs = await Promise.all(doc.images.map(im => new Promise(res => {
    const u = URL.createObjectURL(new Blob([im.bytes], { type: 'image/jpeg' }));
    urls.push(u);
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => res(null);
    i.src = u;
  })));
  const box = document.getElementById('inv-preview-pages');
  const ov = document.getElementById('inv-preview');
  if (!box || !ov) return;
  box.innerHTML = '';
  const S = 2.5, H = 792;
  const g = (v) => { const n = Math.round((v || 0) * 255); return `rgb(${n},${n},${n})`; };
  doc.drawPages.forEach(cmds => {
    const c = document.createElement('canvas');
    c.width = 612 * S; c.height = H * S;
    c.className = 'inv-preview-page';
    const ctx = c.getContext('2d');
    ctx.scale(S, S);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 612, H);
    cmds.forEach(o => {
      if (o.k === 't') {
        ctx.font = `${o.bold ? 'bold ' : ''}${o.size}px Helvetica, Arial, sans-serif`;
        ctx.fillStyle = g(o.gray);
        ctx.fillText(o.s, o.x, H - o.y);
      } else if (o.k === 'l') {
        ctx.strokeStyle = g(o.gray); ctx.lineWidth = o.width;
        ctx.beginPath(); ctx.moveTo(o.x1, H - o.y1); ctx.lineTo(o.x2, H - o.y2); ctx.stroke();
      } else if (o.k === 'r') {
        ctx.fillStyle = g(o.gray); ctx.fillRect(o.x, H - o.y - o.h, o.w, o.h);
      } else if (o.k === 'b') {
        ctx.strokeStyle = g(o.gray); ctx.lineWidth = o.width; ctx.strokeRect(o.x, H - o.y - o.h, o.w, o.h);
      } else if (o.k === 'i') {
        const im = imgs[Number(String(o.name).slice(2)) - 1];
        if (im) ctx.drawImage(im, o.x, H - o.y - o.h, o.w, o.h);
      }
    });
    box.appendChild(c);
  });
  urls.forEach(u => URL.revokeObjectURL(u));
  ov.hidden = false;
  const pan = document.getElementById('inv-preview-pan');
  if (pan) pan.scrollTop = 0;
}
// Closing the preview retires its history entry with history.back(), which lands a moment
// later — navigating before then would have that back undo the navigation. (v2026.12.16-0251)
function invPreviewThenNav(key) {
  let done = false;
  const go = () => { if (done) return; done = true; window.removeEventListener('popstate', go); setTimeout(() => navTo(key), 0); };
  window.addEventListener('popstate', go);
  invPreviewClose();
  setTimeout(go, 400);
}
function invPreviewClose() {
  invPreviewCtx = null;
  const ov = document.getElementById('inv-preview');
  if (ov) ov.hidden = true;
  const box = document.getElementById('inv-preview-pages');
  if (box) box.innerHTML = '';
}
async function invCreatePdf() {
  if (!invEdit) return;
  invFlush();
  await invMakePdf(invPrintModel(invEdit.data));
}

// ---------- INVOICES stage 2 (v2026.12.07-0437): rates, hours, material, paste ----------
// Rates live in Settings → Invoices (settings/private: staff only — customers can read
// the public settings doc). An hours line carries hrs: { jobId, ci, name, date, type }:
// which crew line of which job it bills (ci = index into jobCrew(job)), and its rate
// type. "Already invoiced" is worked out from the invoices themselves, so jobs are
// never written to.
// Labour types (v2026.12.12-0801): the positions, then other labour. all = removed ones too, for old invoices.
const INV_TYPE_NAMES = { journeyman: 'Standard Labour', apprentice: 'Apprentice Labour', service: 'Service Call' };
function invRateTypes(all = false) {
  return [
    ...getPositions(all).map(p => ({ key: p.id, label: p.name, name: INV_TYPE_NAMES[p.id] || `${p.name} Labour`, removed: !!p.removed })),
    ...getOtherLabour(all).map(p => ({ key: p.id, label: p.name, name: INV_TYPE_NAMES[p.id] || p.name, removed: !!p.removed, other: true })),
  ];
}
// The pickers on a line: the live types, plus the line's own if it has since been removed.
function invTypeOptions(cur) {
  const live = invRateTypes();
  const own = cur && !live.some(t => t.key === cur) ? invRateTypes(true).find(t => t.key === cur) : null;
  return own ? [...live, own] : live;
}
function invRates() {
  const s = Storage.getSettings().invRates || {};
  const out = {};
  invRateTypes(true).forEach(t => {
    const v = s[t.key] || {};
    const r = Number(v.rate);
    out[t.key] = {
      name: String(v.name || '').trim() || t.name,
      rate: v.rate !== null && v.rate !== undefined && v.rate !== '' && Number.isFinite(r) ? r : null,
    };
  });
  return out;
}
function renderInvRateSettings() {
  const box = document.getElementById('inv-rate-list');
  if (!box) return;
  const s = Storage.getSettings().invRates || {};
  const r = invRates();
  renderOtherLabourList();   // v2026.12.12-0801
  if (box.contains(document.activeElement)) return;
  box.innerHTML = invRateTypes().map(t => `<div class="inv-rate-row" data-type="${t.key}">
      <span class="inv-rate-type">${escapeHtml(t.label)}</span>
      <input class="inv-input" data-k="name" placeholder="${escapeHtml(t.name)}" value="${escapeHtml((s[t.key] || {}).name || '')}" aria-label="${escapeHtml(t.label)} name on the invoice" />
      <input class="inv-input" data-k="rate" inputmode="decimal" placeholder="$/hr" value="${r[t.key].rate == null ? '' : r[t.key].rate}" aria-label="${escapeHtml(t.label)} hourly rate" />
    </div>`).join('');
  if (box.dataset.wired) return;
  box.dataset.wired = '1';
  box.addEventListener('change', (e) => {
    const inp = e.target.closest('input'); if (!inp) return;
    const cur = JSON.parse(JSON.stringify(Storage.getSettings().invRates || {}));
    const type = inp.closest('[data-type]').dataset.type;
    cur[type] = cur[type] || {};
    if (inp.dataset.k === 'name') cur[type].name = inp.value.trim();
    else {
      const v = inp.value.trim().replace(/[$,\s]/g, '');
      if (v === '') cur[type].rate = null;
      else if (Number.isFinite(Number(v))) cur[type].rate = Number(v);
      else { inp.value = cur[type].rate == null ? '' : cur[type].rate; return; }
    }
    Storage.setSetting('invRates', cur);
  });
}
function invEmpType(name) {   // the person's position (v2026.12.12-0801)
  const e = getEmployees().find(x => x.name === name);
  return e && getPositions(true).some(p => p.id === e.type) ? e.type : getPositions()[0].id;
}
const invShortName = (n) => String(n || '').replace(/\s*\([^)]*\)\s*/g, ' ').trim();
function invAllItems(inv) {
  const out = [];
  (inv.lines || []).forEach(l => { if (l.kind === 'group') out.push(...(l.items || [])); else out.push(l); });
  return out;
}
// The rate last charged this customer for this type, else the Settings rate.
function invDefaultRate(type, customerId, exceptId) {
  if (customerId) {
    const prev = Storage.listInvoices()
      .filter(i => i.customerId === customerId && i.id !== exceptId && i.status !== 'void' && !i.est)
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    for (const inv of prev) {
      const hit = invAllItems(inv).find(l => l.hrs && l.hrs.type === type && l.price !== null && l.price !== undefined && l.price !== '');
      if (hit) return Number(hit.price);
    }
  }
  return invRates()[type] ? invRates()[type].rate : null;
}
// "jobId|ci" → the invoice number it is already on ('this invoice' for the open one).
function invBilledHours() {
  const map = new Map();
  const add = (inv, label) => invAllItems(inv).forEach(it => { if (it.hrs && it.hrs.jobId) map.set(`${it.hrs.jobId}|${it.hrs.ci}`, label); });
  Storage.listInvoices().forEach(inv => { if (inv.status !== 'void' && !inv.est && (!invEdit || inv.id !== invEdit.id)) add(inv, invRef(inv)); });   // void never counts (v2026.12.12-1224)
  if (invEdit) add(invEdit.data, 'this invoice');
  return map;
}
// Cheapest of each vendor's LATEST price (vendors with no price skipped).
function invBestPrice(item) {
  let best = null;
  (Storage.getPriceConfig().vendors || []).forEach(v => {
    const latest = Storage.priceHistory(item, v.id)[0];
    if (!latest || latest.price === null || latest.price === undefined || latest.price === '') return;
    const p = Number(latest.price);
    if (Number.isFinite(p) && (best === null || p < best)) best = p;
  });
  return best;
}
function invMatchPriceItem(name) {
  const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const n = norm(name);
  if (!n) return null;
  const items = Storage.listPriceItems();
  return items.find(i => norm(i.name) === n)
    || items.find(i => norm(i.name).startsWith(n) || n.startsWith(norm(i.name)))
    || items.find(i => norm(i.name).length >= 5 && (norm(i.name).includes(n) || n.includes(norm(i.name))))
    || null;
}
// "3x 15A breaker", "15A breaker x3", "3 15A breaker"; anything else is one of it.
function invParseLine(line) {
  let s = String(line || '').replace(/^\s*(?:[-•*·]|\d+[.)])\s+/, '').trim();
  if (!s) return null;
  // A "$12.50" anywhere is the line's TOTAL (v2026.12.11-1625); the price each is worked out.
  let total = null;
  const tm = s.match(/\$\s*(\d[\d,]*(?:\.\d+)?)/);
  if (tm) {
    total = Number(tm[1].replace(/,/g, ''));
    s = (s.slice(0, tm.index) + ' ' + s.slice(tm.index + tm[0].length)).replace(/\s+/g, ' ').replace(/\s*[-–—@:=,]\s*$/, '').replace(/^\s*[-–—@:=,]\s*/, '').trim();
    if (!s) return null;
  }
  let m;
  if ((m = s.match(/^(\d+(?:\.\d+)?)\s*[x×*]\s+(.+)$/i))) return { qty: Number(m[1]), name: m[2].trim(), total };
  if ((m = s.match(/^(.+?)\s+[x×*]\s*(\d+(?:\.\d+)?)$/i))) return { qty: Number(m[2]), name: m[1].trim(), total };
  if ((m = s.match(/^(\d+(?:\.\d+)?)\s+(.+)$/))) return { qty: Number(m[1]), name: m[2].trim(), total };
  return { qty: 1, name: s, total };
}

// ---- the picker sheet (hours / material / paste) ----
var invPickOk = null;
function invPickOpen(title, okLabel, html, onOk) {
  const m = document.getElementById('inv-pick-modal');
  if (!m) return null;
  document.getElementById('inv-pick-title').textContent = title;
  const ok = document.getElementById('inv-pick-ok');
  ok.textContent = okLabel;
  ok.disabled = false;
  const body = document.getElementById('inv-pick-body');
  body.innerHTML = html;
  invPickOk = onOk;
  m.hidden = false;
  return body;
}
function invPickClose() {
  const m = document.getElementById('inv-pick-modal');
  if (m) m.hidden = true;
  invPickOk = null;
}
function invPickIsOpen() { const m = document.getElementById('inv-pick-modal'); return !!(m && !m.hidden); }
function invAppend(newLines) {
  if (!invEdit || !newLines.length) return;
  invEdit.data.lines.push(...newLines);
  renderInvLines();
  invChanged();
}

// The open invoice's group for one hours type (hrsGroup: type), made if missing — in
// type order, so Standard Labour sits above Apprentice Labour above Service Call. (v2026.12.07-0526)
function invHoursGroup(type) {
  const lines = invEdit.data.lines;
  let g = lines.find(l => l.kind === 'group' && l.hrsGroup === type);
  if (g) return g;
  g = { id: invNewId(), kind: 'group', desc: invRates()[type].name, markup: null, total: null, items: [], hrsGroup: type, mkV: 2 };
  const order = invRateTypes(true).map(t => t.key);
  const after = lines.map((l, i) => (l.kind === 'group' && l.hrsGroup && order.indexOf(l.hrsGroup) < order.indexOf(type)) ? i : -1)
    .filter(i => i >= 0).pop();
  const before = lines.findIndex(l => l.kind === 'group' && l.hrsGroup && order.indexOf(l.hrsGroup) > order.indexOf(type));
  if (after !== undefined) lines.splice(after + 1, 0, g);
  else if (before >= 0) lines.splice(before, 0, g);
  else lines.push(g);
  return g;
}
// LABOUR (v2026.12.11-2150): one sheet — hours not in the calendar at the top, the customer's
// calendar hours to tick below.
async function invOpenHours() {
  if (!invEdit || !invCanEditLines()) return;
  const d = invEdit.data;
  const rates = invRates();
  const body = invPickOpen('Add labour', 'Add', `<div class="inv-man">
      <span class="inv-label">Hours not in the calendar</span>
      <div class="inv-man-row">
        <select id="inv-man-type" class="inv-input">${invRateTypes().map(t => `<option value="${t.key}">${escapeHtml(t.label)}</option>`).join('')}</select>
        <input id="inv-man-hrs" class="inv-input" inputmode="decimal" placeholder="Hours" autocomplete="off" />
      </div>
    </div>${d.est ? '<p class="muted setting-hint">An estimate takes typed hours — calendar hours are for invoices.</p>' : `
    <span class="inv-label inv-set-gap">From the calendar</span>
    <div id="inv-hrs-cal"><p class="muted setting-hint">${d.customerId ? 'Loading the last 12 months…' : 'Choose a customer to see their calendar hours.'}</p></div>`}`, null);
  let rows = [];
  const calBox = document.getElementById('inv-hrs-cal');
  invPickOk = () => {
    const ty = document.getElementById('inv-man-type').value;
    const h = Number(String(document.getElementById('inv-man-hrs').value || '').replace(/[^\d.]/g, ''));
    const picked = (calBox ? [...calBox.querySelectorAll('input[data-i]:checked')] : []).map(cb => rows[+cb.dataset.i])
      .sort((a, b) => a.j.date.localeCompare(b.j.date) || a.c.name.localeCompare(b.c.name));
    if (!(h > 0) && !picked.length) return false;
    const rt = invRates();
    if (h > 0 && rt[ty]) {
      const price = invDefaultRate(ty, d.customerId, invEdit.id);
      const hg = invHoursGroup(ty);
      hg.items.push({ id: invNewId(), kind: 'item', desc: rt[ty].name, qty: h, price: price === undefined ? null : price, markup: null, um: 'hr', hrs: { type: ty, manual: true } });
      invJoinGroup(hg, hg.items[hg.items.length - 1]);
    }
    // One group per type (v2026.12.07-0526), made the first time and reused after.
    picked.forEach(r => {
      const type = invEmpType(r.c.name);
      const price = invDefaultRate(type, d.customerId, invEdit.id);
      invHoursGroup(type).items.push({ id: invNewId(), kind: 'item', desc: `${rt[type].name} - ${invShortName(r.c.name)} - ${invDateLabel(r.j.date)}`,
        qty: r.c.hours, price: price === undefined ? null : price, markup: null, um: 'hr',
        hrs: { jobId: r.j.id, ci: r.ci, name: r.c.name, date: r.j.date, type } });
      const hg = invHoursGroup(type);
      invJoinGroup(hg, hg.items[hg.items.length - 1]);
    });
    renderInvLines();
    invChanged();
  };
  if (!d.customerId || d.est) return;
  const now = new Date();
  await ensureJobsForRange({ from: new Date(now.getFullYear(), now.getMonth() - 11, 1), to: now });
  if (!invPickIsOpen() || !invEdit) return;
  const billed = invBilledHours();
  Storage.listJobs().filter(j => j.customerId === d.customerId && !j.noWork && j.date).forEach(j => {
    jobCrew(j).forEach((c, ci) => { if (c.hours && c.billable) rows.push({ j, c, ci, key: `${j.id}|${ci}` }); });
  });
  rows.sort((a, b) => b.j.date.localeCompare(a.j.date) || a.c.name.localeCompare(b.c.name));
  if (!rows.length) {
    calBox.innerHTML = '<p class="muted setting-hint">No billable hours for this customer in the last 12 months.</p>';
    return;
  }
  calBox.innerHTML = '<div class="inv-pick-links"><button type="button" class="inv-link" id="inv-hrs-all">Tick everything not yet invoiced</button>'
    + '<button type="button" class="inv-link" id="inv-hrs-none">Clear all ticks</button></div>'
    + rows.map((r, i) => {
      const on = billed.get(r.key);
      const type = invEmpType(r.c.name);
      return `<label class="inv-pick-row">
        <input type="checkbox" data-i="${i}" ${on ? '' : 'checked'} />
        <span class="inv-pick-main">${escapeHtml(invDateLabel(r.j.date))} · <span class="cal-chip" style="${chipStyle(r.c.name)}">${escapeHtml(invShortName(r.c.name))}</span> · ${escapeHtml(String(r.c.hours))} h
          <span class="inv-pick-sub">${escapeHtml(rates[type].name)}${r.j.description ? ' · ' + escapeHtml(String(r.j.description).split('\n')[0].slice(0, 80)) : ''}${on ? ` · <strong>on ${escapeHtml(on)}</strong>` : ''}</span></span>
      </label>`;
    }).join('');
  document.getElementById('inv-hrs-all').addEventListener('click', () => {
    calBox.querySelectorAll('input[data-i]').forEach(cb => { cb.checked = !billed.get(rows[+cb.dataset.i].key); });
  });
  document.getElementById('inv-hrs-none').addEventListener('click', () => {
    calBox.querySelectorAll('input[data-i]').forEach(cb => { cb.checked = false; });
  });
}

// SEVERAL ITEMS (v2026.12.11-2150): one sheet, two tabs — tick from the price table, or paste a list.
async function invOpenSeveral() {
  if (!invEdit || !invCanEditLines()) return;
  let tab = 'pt';
  try { if (localStorage.getItem('na-inv-several-tab') === 'paste') tab = 'paste'; } catch (e) {}
  const body = invPickOpen('Add several items', 'Add', `<div class="inv-tabs">
      <button type="button" class="inv-tab" data-tab="pt">Price table</button>
      <button type="button" class="inv-tab" data-tab="paste">Paste list</button>
    </div>
    <div class="inv-tab-pane" data-pane="pt">
      <input id="inv-mat-search" class="inv-input" type="search" placeholder="Search the price table…" autocomplete="off" />
      <div id="inv-mat-list" class="inv-pick-list"><p class="muted setting-hint">Loading…</p></div>
    </div>
    <div class="inv-tab-pane" data-pane="paste">
      <p class="muted setting-hint">One item per line — “3x 15A breaker”, “15A breaker x3” or “3 15A breaker”. A “$” amount is the line’s total (“5x wire nuts $12.50” is 5 at $2.50); otherwise a name that matches the price table gets its price.</p>
      <textarea id="inv-paste-text" class="inv-input inv-paste" rows="8"></textarea>
    </div>`, null);
  const showTab = () => {
    body.querySelectorAll('.inv-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    body.querySelectorAll('.inv-tab-pane').forEach(p => { p.hidden = p.dataset.pane !== tab; });
    try { localStorage.setItem('na-inv-several-tab', tab); } catch (e) {}
    if (tab === 'paste') { const ta = document.getElementById('inv-paste-text'); if (ta) ta.focus(); }
  };
  body.querySelectorAll('.inv-tab').forEach(b => b.addEventListener('click', () => {
    // Paste list tapped again while on it (v2026.12.17-2120): Add — the Add button is below the keyboard.
    if (b.dataset.tab === 'paste' && tab === 'paste') {
      const ta = document.getElementById('inv-paste-text');
      if (ta && ta.value.trim()) { const ok = document.getElementById('inv-pick-ok'); if (ok) ok.click(); } else if (ta) ta.focus();
      return;
    }
    tab = b.dataset.tab; showTab();
  }));
  showTab();
  const chosen = new Set();
  invPickOk = async () => {
    if (tab === 'paste') {
      const ta = document.getElementById('inv-paste-text');
      const parsed = String(ta.value || '').split(/\r?\n/).map(invParseLine).filter(Boolean);
      if (!parsed.length) return false;
      await Storage.ensurePriceItems();
      let priced = 0;
      const lines = parsed.map(p => {
        let price = null;
        if (p.total !== null && p.total !== undefined && p.qty) price = Math.round(p.total / p.qty * 10000) / 10000;
        else {
          const hit = invMatchPriceItem(p.name);
          price = hit ? invBestPrice(hit) : null;
          if (price !== null) priced++;
        }
        return { id: invNewId(), kind: 'item', desc: p.name, qty: p.qty, price, markup: null, um: 'ea', src: 'material' };
      });
      invAppend(lines);
      showActionToast(`Added ${lines.length} line${lines.length === 1 ? '' : 's'}${priced ? ` — ${priced} priced from the price table` : ''}`, null, 3500);
      return;
    }
    const items = Storage.listPriceItems().filter(i => chosen.has(i.id));
    if (!items.length) return false;
    invAppend(items.map(i => ({ id: invNewId(), kind: 'item', desc: i.name || '', qty: 1, price: invBestPrice(i), markup: null, um: 'ea', src: 'material' })));
  };
  const search = document.getElementById('inv-mat-search');
  const list = document.getElementById('inv-mat-list');
  await Storage.ensurePriceItems();
  if (!invPickIsOpen()) return;
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const items = Storage.listPriceItems().filter(i => !q || String(i.name || '').toLowerCase().includes(q)).slice(0, 100);
    list.innerHTML = items.length ? items.map(i => {
      const p = invBestPrice(i);
      return `<label class="inv-pick-row"><input type="checkbox" data-item="${escapeHtml(i.id)}" ${chosen.has(i.id) ? 'checked' : ''} />
        <span class="inv-pick-main">${escapeHtml(i.name || '')}</span><span class="inv-pick-price">${p === null ? 'no price' : escapeHtml(invMoney(p))}</span></label>`;
    }).join('') : '<p class="muted setting-hint">No items match.</p>';
    list.querySelectorAll('input[data-item]').forEach(cb => cb.addEventListener('change', () => {
      if (cb.checked) chosen.add(cb.dataset.item); else chosen.delete(cb.dataset.item);
    }));
  };
  search.addEventListener('input', draw);
  draw();
}

// SUGGESTIONS while typing a description (v2026.12.11-2150): the labour types and matching price
// table items. Picking labour makes the line labour; picking an item fills name and price.
var invSug = null;
function invSuggestClose() {
  const s = document.getElementById('inv-suggest');
  if (s) s.remove();
  invSug = null;
}
function invSuggestFor(ta) {
  const row = ta && ta.closest('.inv-item');
  if (!row || !invEdit || !invCanEditLines()) { invSuggestClose(); return; }
  const it = invGet(row.dataset.path);
  const q = String(ta.value || '').trim().toLowerCase();
  if (!it || it.blank || (it.hrs && it.hrs.jobId) || q.length < 2) { invSuggestClose(); return; }
  const words = q.split(/\s+/).filter(Boolean);
  const rates = invRates();
  const opts = [];
  if (!it.hrs) invRateTypes().forEach(t => {
    const hay = `${t.label} ${rates[t.key].name} labour labor hours`.toLowerCase();
    if (!words.every(w => hay.includes(w))) return;
    const r = invDefaultRate(t.key, invEdit.data.customerId, invEdit.id);
    opts.push({ kind: 'labour', type: t.key, label: rates[t.key].name, sub: r === null || r === undefined ? t.label : `${t.label} · ${invMoney(r)}/hr` });
  });
  Storage.listPriceItems().filter(i => { const n = String(i.name || '').toLowerCase(); return words.every(w => n.includes(w)); })
    .slice(0, 6).forEach(i => { const p = invBestPrice(i); opts.push({ kind: 'item', item: i, label: i.name || '', sub: p === null ? 'no price' : invMoney(p) }); });
  if (!opts.length) { invSuggestClose(); return; }
  const box = document.getElementById('inv-lines');
  let s = document.getElementById('inv-suggest');
  if (!s) { s = document.createElement('div'); s.id = 'inv-suggest'; s.className = 'inv-suggest'; box.appendChild(s); }
  invSug = { path: row.dataset.path, opts };
  s.innerHTML = opts.map((o, i) => `<button type="button" class="inv-sug" data-i="${i}"><span class="inv-sug-main">${o.kind === 'labour' ? '<span class="inv-sug-tag">Labour</span>' : ''}${escapeHtml(o.label)}</span><span class="inv-sug-sub">${escapeHtml(o.sub)}</span></button>`).join('');
  const r = box.getBoundingClientRect();
  const scale = box.offsetHeight ? r.height / box.offsetHeight : 1;
  const t = ta.getBoundingClientRect();
  s.style.top = ((t.bottom - r.top) / scale + 2) + 'px';
  s.style.left = Math.max(0, (t.left - r.left) / scale) + 'px';
  s.style.width = Math.max(240, t.width / scale) + 'px';
}
function invSuggestPick(i) {
  if (!invSug || !invEdit) return;
  const o = invSug.opts[i];
  const path = invSug.path;
  invSuggestClose();
  const it = invGet(path);
  if (!it || !o) return;
  if (o.kind === 'labour') {
    it.hrs = { type: o.type, manual: true };
    it.um = 'hr';
    it.desc = invRates()[o.type].name;
    delete it.src;
    const p = invDefaultRate(o.type, invEdit.data.customerId, invEdit.id);
    if (!invHasVal(it.price) && p !== null && p !== undefined) it.price = p;
  } else {
    it.desc = o.item.name || '';
    const p = invBestPrice(o.item);
    if (p !== null) it.price = p;
    it.src = 'material';
    if (!it.um) it.um = 'ea';
  }
  renderInvLines();
  invChanged();
  requestAnimationFrame(() => {
    const q = document.querySelector(`#inv-lines .inv-item[data-path="${path}"] [data-f="qty"]`);
    if (q) { q.focus(); if (q.select) q.select(); }
  });
}

async function invOpenMaterial() {
  if (!invEdit || !invCanEditLines()) return;
  const body = invPickOpen('Add material', 'Add',
    '<input id="inv-mat-search" class="inv-input" type="search" placeholder="Search the price table…" autocomplete="off" />'
    + '<div id="inv-mat-list" class="inv-pick-list"><p class="muted setting-hint">Loading…</p></div>', null);
  const chosen = new Set();
  const search = document.getElementById('inv-mat-search');
  const list = document.getElementById('inv-mat-list');
  await Storage.ensurePriceItems();
  if (!invPickIsOpen()) return;
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const items = Storage.listPriceItems().filter(i => !q || String(i.name || '').toLowerCase().includes(q)).slice(0, 100);
    list.innerHTML = items.length ? items.map(i => {
      const p = invBestPrice(i);
      return `<label class="inv-pick-row"><input type="checkbox" data-item="${escapeHtml(i.id)}" ${chosen.has(i.id) ? 'checked' : ''} />
        <span class="inv-pick-main">${escapeHtml(i.name || '')}</span><span class="inv-pick-price">${p === null ? 'no price' : escapeHtml(invMoney(p))}</span></label>`;
    }).join('') : '<p class="muted setting-hint">No items match.</p>';
    list.querySelectorAll('input[data-item]').forEach(cb => cb.addEventListener('change', () => {
      if (cb.checked) chosen.add(cb.dataset.item); else chosen.delete(cb.dataset.item);
    }));
  };
  search.addEventListener('input', draw);
  draw();
  invPickOk = () => {
    const items = Storage.listPriceItems().filter(i => chosen.has(i.id));
    invAppend(items.map(i => ({ id: invNewId(), kind: 'item', desc: i.name || '', qty: 1, price: invBestPrice(i), markup: null, um: 'ea', src: 'material' })));
  };
}

function invOpenPaste() {
  if (!invEdit || !invCanEditLines()) return;
  invPickOpen('Paste a list', 'Add',
    '<p class="muted setting-hint">One item per line — “3x 15A breaker”, “15A breaker x3” or “3 15A breaker”. A “$” amount is the line’s total (“5x wire nuts $12.50” is 5 at $2.50); otherwise a name that matches the price table gets its price.</p>'
    + '<textarea id="inv-paste-text" class="inv-input inv-paste" rows="8"></textarea>', null);
  const ta = document.getElementById('inv-paste-text');
  if (ta) ta.focus();
  invPickOk = async () => {
    const parsed = String(ta.value || '').split(/\r?\n/).map(invParseLine).filter(Boolean);
    if (!parsed.length) return false;
    await Storage.ensurePriceItems();
    let priced = 0;
    const lines = parsed.map(p => {
      let price = null;
      if (p.total !== null && p.total !== undefined && p.qty) price = Math.round(p.total / p.qty * 10000) / 10000;   // v2026.12.11-1625
      else {
        const hit = invMatchPriceItem(p.name);
        price = hit ? invBestPrice(hit) : null;
        if (price !== null) priced++;
      }
      return { id: invNewId(), kind: 'item', desc: p.name, qty: p.qty, price, markup: null, um: 'ea', src: 'material' };
    });
    invAppend(lines);
    showActionToast(`Added ${lines.length} line${lines.length === 1 ? '' : 's'}${priced ? ` — ${priced} priced from the price table` : ''}`, null, 3500);
  };
}

(() => {
  const ok = document.getElementById('inv-pick-ok');
  if (ok) ok.addEventListener('click', async () => {
    const f = invPickOk;
    if (!f) { invPickClose(); return; }
    ok.disabled = true;
    let keep = false;
    try { keep = (await f()) === false; } finally { ok.disabled = false; }
    if (!keep) invPickClose();
  });
  const close = document.getElementById('inv-pick-close');
  if (close) close.addEventListener('click', invPickClose);
  const m = document.getElementById('inv-pick-modal');
  if (m) m.addEventListener('click', (e) => { if (e.target === m) invPickClose(); });
  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
  on('inv-add-hours', () => invOpenHours());
  on('inv-add-material', () => invOpenMaterial());
  on('inv-add-paste', () => invOpenPaste());
  // Changing an hours line's rate type: its rate and the name at the front follow.
  const lines = document.getElementById('inv-lines');
  if (lines) lines.addEventListener('change', (e) => {
    const sel = e.target.closest('select[data-f="hrsType"]');
    if (!sel || !invEdit || !invCanEditLines()) return;
    const obj = invGet(sel.closest('[data-path]').dataset.path);
    if (!obj || !obj.hrs) return;
    if (sel.value === 'item') {   // hand-added labour back to a plain line (v2026.12.11-2150)
      if (!obj.hrs.jobId) { delete obj.hrs; obj.um = 'ea'; renderInvLines(); invChanged(); }
      return;
    }
    const rates = invRates();
    const old = rates[obj.hrs.type];
    const nt = sel.value;
    if (!rates[nt]) return;
    if (old && obj.desc && obj.desc.startsWith(old.name)) obj.desc = rates[nt].name + obj.desc.slice(old.name.length);
    obj.hrs.type = nt;
    const p = invDefaultRate(nt, invEdit.data.customerId, invEdit.id);
    if (p !== null && p !== undefined) obj.price = p;
    // In an hours group: over to the group for its new type (v2026.12.07-0526); an hours group
    // left empty by the move goes.
    const d = invEdit.data;
    const from = d.lines.find(l => l.kind === 'group' && l.hrsGroup && (l.items || []).includes(obj));
    if (from && from.hrsGroup !== nt) {
      from.items.splice(from.items.indexOf(obj), 1);
      invHoursGroup(nt).items.push(obj);
      invJoinGroup(invHoursGroup(nt), obj);
      if (!from.items.length) d.lines.splice(d.lines.indexOf(from), 1);
    }
    renderInvLines();
    invChanged();
  });
})();

// ---------- INVOICES stage 3 (v2026.12.07-0450): the company's invoice look, customer copies ----------
// The look (logo, address, contacts, GST/HST no.) is settings/invoice — readable by every
// member, because a customer's app makes the same PDF; it only holds what the invoice
// prints anyway. The logo is stored as a JPEG data URL (≤ 900 px wide).
// A "print model" is what the PDF shows: groups as one line, hours combined per rate
// type, markup folded into the rate, no costs. A customer's copy (custInvoices) IS that
// model plus who may read it, and is only written while "Customer can see this
// invoice" is ticked.
const invMoney2 = (n) => invRound(n).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function invBillTo(d) {
  const out = [];
  if (d.customerId) {
    out.push(customerCrumbLabel(d.customerId));
    const def = Storage.getDefaultNoteForCustomer(d.customerId);
    const addrs = def ? extractContacts(def.body || '').addresses : [];
    if (addrs.length) {
      let ls = String(addrs[0].full || '').split(/\s*\n\s*/).filter(Boolean);
      // One line "street, city, province postal" → street, then the rest under it (v2026.12.11-1625).
      if (ls.length === 1 && ls[0].includes(',')) {
        const parts = ls[0].split(',');
        const cut = parts.length >= 3 ? parts.length - 2 : 1;
        ls = [parts.slice(0, cut).join(',').trim(), parts.slice(cut).join(',').trim()].filter(Boolean);
      }
      out.push(...ls);
    }
  } else if (d.customerName) out.push(d.customerName);
  return out;
}
function invPrintModel(d) {
  const rates = invRates();
  const rows = [];
  const hrsRows = new Map();
  (d.lines || []).forEach(l => {
    if (l.kind === 'group') {
      // A group of hours of one type (v2026.12.07-0526) prints like an hours line: its hours, hr, the
      // rate (the total over the hours, so a typed total or a markup shows through).
      const its = l.items || [];
      const t0 = its.length && its[0].hrs ? its[0].hrs.type : null;
      if (t0 && its.every(it => it.hrs && it.hrs.type === t0)) {
        const q = its.reduce((n, it) => n + invVal(it.qty), 0);
        const tot = invGroupTotal(l);
        rows.push({ qty: String(invRound(q)), desc: l.desc || (rates[t0] || { name: 'Labour' }).name, um: its[0].um || 'hr',
          unit: q ? invMoney2(tot / q) : '', amount: invMoney2(tot) });
        return;
      }
      rows.push({ qty: '', desc: l.desc || 'Group', um: '', unit: '', amount: invMoney2(invGroupTotal(l)) });
      return;
    }
    if (l.hrs) {
      const unit = invItemUnitSell(l);
      const key = `${l.hrs.type}|${invRound(unit)}`;
      let r = hrsRows.get(key);
      if (!r) { r = { desc: (rates[l.hrs.type] || { name: 'Labour' }).name, um: l.um || 'hr', q: 0, a: 0, u: unit }; hrsRows.set(key, r); rows.push(r); }
      r.q += invVal(l.qty);
      r.a += invItemAmount(l);
      return;
    }
    if (l.blank) { rows.push({ qty: '', desc: '', um: '', unit: '', amount: '' }); return; }   // v2026.12.11-1625
    if (invIsMemo(l)) { rows.push({ qty: '', desc: l.desc || '', um: '', unit: '', amount: '' }); return; }   // v2026.12.12-0659
    rows.push({ qty: String(invRound(l.qty)), desc: l.desc || '', um: l.um || '', unit: invMoney2(invItemUnitSell(l)), amount: invMoney2(invItemAmount(l)) });
  });
  const clean = rows.map(r => (r.q === undefined ? r : { qty: String(invRound(r.q)), desc: r.desc, um: r.um, unit: invMoney2(r.u), amount: invMoney2(r.a) }));
  const t = invTotals(d);
  return {
    number: invNo(d), date: d.date || '',
    kind: d.est ? 'estimate' : 'invoice', title: d.est ? 'Estimate' : 'Invoice', numLabel: d.est ? 'Estimate #' : 'Invoice #', toLabel: d.est ? 'Estimate For' : 'Invoice To',   // v2026.12.12-2219 po: d.po || '', project: d.project || '',
    customerName: d.customerName || '', billTo: invBillTo(d), rows: clean,
    subtotal: invMoney(t.subtotal), gstLabel: 'Total GST (5%)', gst: invMoney(t.gst), total: invMoney(t.total),
    deposit: t.deposit ? invMoney(-t.deposit) : '', balance: t.deposit ? invMoney(t.balance) : '',   // v2026.12.12-0006
  };
}
function invCustCopy(d) {
  // paid (v2026.12.11-2308): the only status a customer sees.
  return { ...invPrintModel(d), paid: (d.status || '') === 'paid', customerUids: Storage.customerUidsFor(d.customerId), updated: new Date().toISOString() };
}
// Keep the customer's copy in step with the invoice: written while shared, removed
// once (and only once) when it stops being shared.
function invSyncCustCopy(d) {
  if (!invCanEdit() || !d) return;
  if (d.shared && d.customerId) { Storage.saveCustInvoice(d.id, invCustCopy(d)); d.custCopy = true; }
  else if (d.custCopy) { Storage.deleteCustInvoice(d.id); d.custCopy = false; }
}
async function invLoadLook() {
  const raw = await Storage.loadInvoiceLook();
  const look = { address: raw.address || '', website: raw.website || '', contacts: Array.isArray(raw.contacts) ? raw.contacts : [], gstNo: raw.gstNo || '', logo: null,
    payment: raw.payment === undefined ? invDefaultPayment(raw) : raw.payment };   // v2026.12.11-1625
  if (raw.logo && /^data:image\/jpeg;base64,/.test(raw.logo) && raw.logoW && raw.logoH) {
    try {
      const bin = atob(raw.logo.split(',')[1]);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      look.logo = { bytes, w: raw.logoW, h: raw.logoH };
    } catch (e) { console.warn('invoice logo', e); }
  }
  return look;
}
// One PDF from a print model — the admin's invoice or a customer's copy. A new file
// every time: the name carries the date and time to the second.
// PAYMENT, EMAIL (v2026.12.11-1625). Until edited in Settings, the payment line names the
// first email in the contact blocks (the office one, usually second).
function invDefaultPayment(raw) {
  const cs = Array.isArray(raw && raw.contacts) ? raw.contacts : [];
  const em = [cs[1], cs[0]].map(t => (String(t || '').match(EMAIL_FIND_RE) || [])[0]).find(Boolean);
  return `Payment by cheque mailed to the address above, or by e-Transfer${em ? ' to ' + em : ''}.`;
}
const INV_EMAIL_SUBJECT = 'Invoice {number}';
const INV_EMAIL_BODY = 'Hi {name},\n\nPlease find invoice {number} attached.\n\nThank you!';
const EST_EMAIL_SUBJECT = 'Estimate {number}';   // v2026.12.12-2219
const EST_EMAIL_BODY = 'Hi {name},\n\nPlease find estimate {number} attached.\n\nThank you!';
function invCustomerEmail(d) { return invCustomerEmails(d)[0] || ''; }
// Every email in the customer's default note, in order (v2026.12.11-2253): the first is To,
// the rest CC.
function invCustomerEmails(d) {
  if (!d || !d.customerId) return [];
  const def = Storage.getDefaultNoteForCustomer(d.customerId);
  return def ? extractContacts(def.body || '').emails.slice() : [];
}
function invPdfFile(m, look) {
  const bytes = invoicePdf(m, look);
  const now = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const stamp = `${ymd(now)} ${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}`;
  const bad = /[\\/:*?"<>|]+/g;
  const cust = String(m.customerName || '').replace(bad, '').trim().slice(0, 40);
  const name = `INV-${(m.number || 'draft').replace(bad, '')}${cust ? ' ' + cust : ''} ${stamp}.pdf`;
  return { file: new File([bytes], name, { type: 'application/pdf' }), name };
}
function invDownload(file, name) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
async function invMakePdf(m) {
  const look = await invLoadLook();
  const { file, name } = invPdfFile(m, look);
  // Phones: the share sheet (save to Files, mail it, …). Computers: a download.
  const touch = window.matchMedia('(pointer: coarse)').matches;
  if (touch && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; }
    catch (e) { if (e && e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  showActionToast(`Saved ${name}`, null, 3500);
}

// ---- Settings → Invoices: next number and the invoice look ----
var invLookTimer = null;
async function renderInvLookSettings() {
  const start = document.getElementById('inv-start-number');
  if (start) start.value = Storage.getSettings().invStartNumber || '';
  const raw = await Storage.loadInvoiceLook();
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
  set('inv-look-address', raw.address);
  set('inv-look-website', raw.website);
  set('inv-look-contact1', (raw.contacts || [])[0]);
  set('inv-look-contact2', (raw.contacts || [])[1]);
  set('inv-look-gst', raw.gstNo);
  set('inv-look-payment', raw.payment === undefined ? invDefaultPayment(raw) : raw.payment);   // v2026.12.11-1625
  set('inv-email-subject', raw.emailSubject === undefined ? INV_EMAIL_SUBJECT : raw.emailSubject);
  set('inv-email-cc', raw.emailCc || '');   // v2026.12.11-2253
  set('inv-email-body', raw.emailBody === undefined ? INV_EMAIL_BODY : raw.emailBody);
  set('inv-est-email-subject', raw.estEmailSubject === undefined ? EST_EMAIL_SUBJECT : raw.estEmailSubject);   // v2026.12.12-2219
  set('inv-est-email-body', raw.estEmailBody === undefined ? EST_EMAIL_BODY : raw.estEmailBody);
  const img = document.getElementById('inv-logo-img');
  const rm = document.getElementById('inv-logo-remove');
  if (img) { img.hidden = !raw.logo; if (raw.logo) img.src = raw.logo; }
  if (rm) rm.hidden = !raw.logo;
  invGrowWatch(document.getElementById('settings-view'));   // v2026.12.14-1930
}
function invSaveLookText() {
  const v = (id) => { const el = document.getElementById(id); return el ? el.value : ''; };
  Storage.saveInvoiceLook({
    address: v('inv-look-address').trim(), website: v('inv-look-website').trim(),
    contacts: [v('inv-look-contact1').trim(), v('inv-look-contact2').trim()], gstNo: v('inv-look-gst').trim(),
    payment: v('inv-look-payment').trim(), emailSubject: v('inv-email-subject').trim(), emailBody: v('inv-email-body'),
    emailCc: v('inv-email-cc').trim(),
    estEmailSubject: v('inv-est-email-subject').trim(), estEmailBody: v('inv-est-email-body'),
  });
}
// A logo becomes a JPEG on white, at most 900 px wide — small enough for the settings
// document, sharp enough for print at the size it's drawn.
function invLogoFromFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 900 / img.naturalWidth);
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      resolve({ logo: c.toDataURL('image/jpeg', 0.9), logoW: w, logoH: h });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file could not be read as a picture.')); };
    img.src = url;
  });
}
(() => {
  const start = document.getElementById('inv-start-number');
  if (start) start.addEventListener('change', () => {
    const v = start.value.replace(/\D+/g, '');
    start.value = v;
    Storage.setSetting('invStartNumber', v);
  });
  ['inv-look-address', 'inv-look-website', 'inv-look-contact1', 'inv-look-contact2', 'inv-look-gst',
    'inv-look-payment', 'inv-email-subject', 'inv-email-body', 'inv-email-cc', 'inv-est-email-subject', 'inv-est-email-body'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('input', () => { clearTimeout(invLookTimer); invLookTimer = setTimeout(invSaveLookText, 700); });
  });
  const file = document.getElementById('inv-logo-file');
  if (file) file.addEventListener('change', async () => {
    const f = file.files && file.files[0];
    file.value = '';
    if (!f) return;
    try {
      const out = await invLogoFromFile(f);
      if (out.logo.length > 700000) { showActionToast('That picture is too big — try a smaller logo', null, 4000); return; }
      Storage.saveInvoiceLook(out);
      renderInvLookSettings();
    } catch (e) { showActionToast(e.message || 'That file could not be read', null, 4000); }
  });
  const rm = document.getElementById('inv-logo-remove');
  if (rm) rm.addEventListener('click', async () => {
    const raw = await Storage.loadInvoiceLook();
    const old = { logo: raw.logo || '', logoW: raw.logoW || 0, logoH: raw.logoH || 0 };
    Storage.saveInvoiceLook({ logo: '', logoW: 0, logoH: 0 });
    renderInvLookSettings();
    showActionToast('Logo removed — tap to undo', () => { Storage.saveInvoiceLook(old); renderInvLookSettings(); });
  });
})();

// ---------- list rendering ----------
// Home toolbar (v2026.10.01-1646): the destinations the big cards used to carry, as a
// row of buttons under the title. Same role rules as the cards had.
function renderHomeNav() {
  const nav = document.getElementById('home-nav');
  if (!nav) return;
  const ready = Storage.isReady();
  const items = [];
  // Home first (v2026.10.02-2126) — on desktop there was no other way back once the
  // breadcrumbs went.
  if (ready) items.push(['home', 'Home']);
  if (ready && canViewAllRole() && isFeatureOn('customers')) items.push(['customers', 'Customers']);
  if (ready && isFeatureOn('calendar')) items.push(['calendar', 'Calendar']);
  if (ready && !isCustomerRole() && Storage.canViewPriceTable() && isFeatureOn('price')) items.push(['price', 'Price Table']);
  if (ready && (canViewAllRole() || (isCustomerRole() && Storage.listCustInvoices().length))) items.push(['invoices', 'Invoices']);   // v2026.12.07-0415
  // A customer allowed to see their hours (v2026.10.03-2042)
  if (ready && isCustomerRole() && Storage.getMyCustAccess().canSeeHours) items.push(['myhours', 'My hours']);
  // Short labels for a crowded line (v2026.10.02-1913) — fitNavLabels swaps
  // them in only where the long ones would be cut off.
  // ALL ICONS (v2026.12.07-0808), like Home always was. The name stays as the tooltip and for
  // screen readers.
  const svg = (paths) => `<svg class="nav-icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
  const ICON = {
    home: svg('<path d="M3 11.5 12 4l9 7.5M6 10v9h12v-9"/>'),
    customers: svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20v-1a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v1"/><path d="M16 4.3a3.5 3.5 0 0 1 0 6.9M18.5 14.2A5 5 0 0 1 21.5 19v1"/>'),
    calendar: svg('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
    price: svg('<path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>'),
    invoices: svg('<path d="M6 2h12v20l-3-2-3 2-3-2-3 2z"/><path d="M9 7h6M9 11h6M9 15h4"/>'),
    myhours: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  };
  const html = items.map(([k, label]) =>
    `<button type="button" class="home-nav-btn nav-icon-btn" data-nav="${k}" title="${label}" aria-label="${label}">${ICON[k] || label}</button>`).join('');
  // Same row on every screen (v2026.10.01-1710).
  [nav, ...getScreenNavs()].forEach(n => { n.innerHTML = html; n.hidden = !items.length; });
  markActiveNav();
}
// One copy of the row per screen header, built on first use. Column headers
// get it under their first row (like Home); the plain row header in Settings
// gets it on a line of its own at the end. A hoisted function rather than
// top-level consts, so an early renderNotesList can't hit them uninitialised.
function getScreenNavs() {
  if (getScreenNavs.cache) return getScreenNavs.cache;
  const ids = ['customers-view', 'customer-notes-view', 'calendar-view', 'calendar-day-view',
    'price-view', 'hours-view', 'section-view', 'orphan-view', 'settings-view', 'editor-view', 'myhours-view',
    'invoices-view', 'invoice-view'];
  getScreenNavs.cache = ids.map(id => {
    const header = document.querySelector(`#${id} > header`);
    if (!header) return null;
    const n = document.createElement('nav');
    n.className = 'home-nav screen-nav';
    n.setAttribute('aria-label', 'Go to');
    n.hidden = true;
    // The very first line of the header (v2026.10.01-1756): nav, then the breadcrumb row,
    // then search.
    header.prepend(n);
    // ONE LINE (v2026.10.02-1913) on screens whose breadcrumb only said "Home › <this
    // screen>" — the highlighted nav button says that already. Back, the nav,
    // then the rest of the top row's buttons; the crumbs are hidden, not
    // removed, since code still renders into them. Customer and section
    // screens and the editor keep their crumbs: those name something.
    // v2026.10.02-2217: the nav bar has the top line to itself. Each screen's own
    // buttons move down onto its search/tools row (Back at its left end).
    // Screens without one keep a slim row for Back.
    const MERGE = ['customers-view', 'calendar-view', 'calendar-day-view', 'price-view', 'hours-view', 'settings-view', 'invoices-view'];
    if (MERGE.includes(id)) {
      const top = header.querySelector(':scope > .customers-header-top');
      const tools = header.querySelector(':scope > .customers-header-bottom');
      const from = top || header;
      const crumbs = from.querySelector(':scope > .crumbs');
      if (crumbs) crumbs.hidden = true;
      if (tools) {
        const back = from.querySelector(':scope > .app-back-btn');
        [...from.children].forEach(ch => {
          if (ch === n || ch === tools || ch === back || ch.classList.contains('crumbs')) return;
          tools.appendChild(ch);
        });
        if (back) tools.prepend(back);
        if (top) top.hidden = true;
      } else if (!top) {
        // Settings: header IS the row. Give Back a row under the nav.
        const row = document.createElement('div');
        row.className = 'customers-header-top';
        const back = header.querySelector(':scope > .app-back-btn');
        if (back) row.appendChild(back);
        header.appendChild(row);
      }
    }
    n.addEventListener('click', (e) => {
      // v2026.12.11-2308: back to where you were in that section, or — tapped again while in it —
      // its starting view.
      const b = e.target.closest('[data-nav]');
      if (b) navTo(b.dataset.nav);
    });
    return n;
  }).filter(Boolean);
  // The PDF preview keeps the row too (v2026.12.16-0251): a tap closes the preview, then goes.
  const pn = document.getElementById('inv-preview-nav');
  if (pn) {
    pn.addEventListener('click', (e) => { const b = e.target.closest('[data-nav]'); if (b) invPreviewThenNav(b.dataset.nav); });
    getScreenNavs.cache.push(pn);
  }
  return getScreenNavs.cache;
}
function fitNavLabels() {
  document.querySelectorAll('.home-nav').forEach(nav => {
    if (nav.hidden || !nav.offsetParent) return;
    nav.classList.remove('nav-compact');
    const cut = [...nav.querySelectorAll('.home-nav-btn')].some(b => b.scrollWidth > b.clientWidth + 1);
    nav.classList.toggle('nav-compact', cut);
  });
}
window.addEventListener('resize', () => requestAnimationFrame(fitNavLabels));
// CALENDAR NAV ICON (v2026.12.10-2046): a month grid in month view, a day page in day view;
// elsewhere, whichever the calendar would open to (the last view, if recent).
function calNavKind() {
  if (calendarDayView && calendarDayView.classList.contains('active')) return 'day';
  const cv = document.getElementById('calendar-view');
  if (cv && cv.classList.contains('active')) return 'month';
  try {
    const st = JSON.parse(localStorage.getItem('na-cal-memory') || 'null');
    if (st && st.view === 'day' && Date.now() - (Number(st.at) || 0) < resumeMs()) return 'day';
  } catch (e) {}
  return 'month';
}
function calNavIcon(kind) {
  const inner = kind === 'day'
    ? '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M7 14h10M7 17.5h6"/>'
    : '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M7.5 14h.01M12 14h.01M16.5 14h.01M7.5 17.5h.01M12 17.5h.01M16.5 17.5h.01"/>';
  return `<svg class="nav-icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
}
var NAV_MAIN_SCREENS = new Set(['list-view', 'customers-view', 'calendar-view', 'calendar-day-view',
  'price-view', 'invoices-view', 'myhours-view']);
function markActiveNav() {
  if (updateWaiting && !editingNow()) setTimeout(applyWaitingReload, 0);   // v2026.12.12-0917
  paintNav();
}
// The highlight itself (v2026.12.14-1930), also run whenever the data changes — see below.
function paintNav() {
  requestAnimationFrame(fitNavLabels);
  const active = {
    'list-view': 'home', 'customers-view': 'customers', 'customer-notes-view': 'customers',
    'calendar-view': 'calendar', 'calendar-day-view': 'calendar', 'price-view': 'price',
    'myhours-view': 'myhours', 'invoices-view': 'invoices', 'invoice-view': 'invoices',
  };
  const cur = document.querySelector('.screen.active');
  let key = cur ? active[cur.id] : null;
  try { key = navSectionNow() || key; } catch (e) {}
  // A screen with no section of its own (Settings) keeps the last one outlined (v2026.12.17-2120).
  if (key) paintNav.last = key; else if (cur && !['boot-view', 'signin-view'].includes(cur.id)) key = paintNav.last || null;
  // Solid on a section's own screen, outlined on a screen inside it (v2026.12.12-0659).
  const main = !!cur && NAV_MAIN_SCREENS.has(cur.id);
  document.querySelectorAll('.home-nav-btn').forEach(b => {
    const on = !!key && b.dataset.nav === key;
    b.classList.toggle('active', on && main);
    b.classList.toggle('active-sub', on && !main);
  });
  const kind = calNavKind();
  document.querySelectorAll('.home-nav-btn[data-nav="calendar"]').forEach(b => {
    if (b.dataset.cal !== kind) { b.dataset.cal = kind; b.innerHTML = calNavIcon(kind); }
  });
}
// AND after data loads or changes (v2026.12.14-1930): opened straight into a note before the data had
// arrived, the app couldn't yet tell whose note it was, and nothing looked again — so no
// button was lit. Once per frame at most. If the row was never built (the app opened on a
// screen that doesn't build it), build it now.
{ let navQ = false;
  Storage.onChange(() => {
    if (navQ) return;
    navQ = true;
    requestAnimationFrame(() => {
      navQ = false;
      if (Storage.isReady() && !document.querySelector('.home-nav .home-nav-btn')) renderHomeNav(); else paintNav();
    });
  });
}
// Follow screen changes without touching every show* function.
document.querySelectorAll('.screen').forEach(sec => {
  new MutationObserver(markActiveNav).observe(sec, { attributes: true, attributeFilter: ['class'] });
});
(() => {
  const nav = document.getElementById('home-nav');
  if (nav) nav.addEventListener('click', (e) => {
    const b = e.target.closest('[data-nav]');
    if (b) navTo(b.dataset.nav);   // v2026.12.11-2308
  });
})();

function renderNotesList() {
  renderHomeNav();
  if (homeSearchTerm.trim()) { renderHomeSearchResults(homeSearchTerm); return; }
  if (!Storage.isReady()) {
    notesList.innerHTML = '<p class="empty-state" style="font-style:normal"><span class="nav-spinner" style="width:20px;height:20px;border-width:3px;"></span></p>';
    return;
  }
  const notes = Storage.listNotes();

  // Customer/employee roles: simplified home — only the notes assigned to them.
  // (Admin and bookkeeper get the full home.)
  if (!canViewAllRole()) {
    const assigned = Storage.listAllNotes();
    const emptyState = isCustomerRole()
      ? '<p class="empty-state">No notes have been shared with you yet.</p>'
      : '<p class="empty-state">No notes yet. Tap <strong>+</strong> to add one.</p>';
    // Nav cards an employee is entitled to. This branch returns before the
    // full home is built, so anything not repeated here is invisible to them —
    // which is exactly how the Calendar card went missing for employees even
    // though the card itself was role-gated to include them.
    // Calendar and Price Table are in the home toolbar now (v2026.10.01-1646).
    const navCards = '';
    notesList.innerHTML = navCards + (assigned.length === 0
      ? emptyState
      : '<p class="section-label">Your notes:</p>' + [...assigned.filter(n => isNotePinned(n.id)), ...assigned.filter(n => !isNotePinned(n.id))].map(n => renderNoteCard(n)).join(''));
    notesList.querySelectorAll('.note-card[data-kind="note"]').forEach(wirePinHold);   // v2026.12.07-0808
    notesList.querySelectorAll('.note-card[data-nav]').forEach(card => {
      card.addEventListener('click', () => {
        if (card.dataset.nav === 'calendar') openCalendar();
        else if (card.dataset.nav === 'price') showPriceTable();
      });
    });
    notesList.querySelectorAll('.note-card[data-id]').forEach(card => {
      card.addEventListener('click', () => {
        const note = Storage.getNote(card.dataset.id);
        if (note) { returnScreen = 'notes'; showEditor(note, 'note'); }
      });
    });
    return;
  }

  // The four nav cards are titles only — the counts they used to carry
  // ("42 customers", "3 upcoming jobs") were never the reason anyone tapped
  // them, and dropping them also drops per-render work: the calendar count
  // walked every job and the hours line scanned every note looking for the
  // "hours" note, on every home draw.
  const customersCard = `
    <article class="note-card nav-card" data-nav="customers">
      <div class="note-head">
        <p class="note-title">Customers</p>
        <span class="note-chevron">›</span>
      </div>
    </article>
  `;

  // Calendar card — everyone except the read-only customer role
  const calendarCard = (isAdminRole() || isBookkeeperRole() || Storage.getRole() === 'employee') ? `
    <article class="note-card nav-card" data-nav="calendar">
      <div class="note-head">
        <p class="note-title">Calendar</p>
        <span class="note-chevron">›</span>
      </div>
    </article>
  ` : '';
  // Price table card — admins/bookkeepers always, employees only when shared
  const priceCard = Storage.canViewPriceTable() ? `
    <article class="note-card nav-card" data-nav="price">
      <div class="note-head">
        <p class="note-title">Price Table</p>
        <span class="note-chevron">›</span>
      </div>
    </article>
  ` : '';
  // Hours card — same audience as the Settings entry: admin (full) and
  // bookkeeper (read-only export).

  const keywordsRanked = getKeywords()
    .map(kw => {
      const matches = Storage.aggregateParagraphsByKeyword(kw);
      const mostRecent = matches.length > 0 ? new Date(matches[0].updated).getTime() : 0;
      return { kw, matches, mostRecent };
    })
    .sort((a, b) => b.mostRecent - a.mostRecent)
    .slice(0, getAggregatorCount());

  const keywordHtml = keywordsRanked.map(({ kw, matches }) => {
    const count = matches.length;
    let previewHtml = '';
    if (count > 0) {
      const m = matches[0];
      const label = aggregateMatchLabel(m);
      const note = Storage.getNote(m.noteId);
      // For customer notes the note title adds context; for general notes the
      // label IS the note title, so don't repeat it.
      const noteTitle = (m.customerId && note) ? (splitTitleAndBody(note.body).title || '').trim() : '';
      const list = stripKeywordToList(m.paragraph, kw);
      const notePart = noteTitle ? ` - ${escapeHtml(noteTitle)}` : '';
      previewHtml = `<span class="match-customer">${escapeHtml(label)}</span>${notePart} - ${escapeHtml(list || '(empty)')}`;
    }
    return `
      <article class="note-card keyword-card" data-keyword="${escapeHtml(kw)}">
        <div class="note-head">
          <p class="note-title">${escapeHtml(kw)}</p>
          <span class="note-date">${count} ${count === 1 ? 'match' : 'matches'}</span>
        </div>
        ${previewHtml ? `<p class="note-preview">${previewHtml}</p>` : ''}
      </article>
    `;
  }).join('');

  const pinIds = getPinnedNotes();
  const pinnedCust = pinIds.map(id => Storage.getNote(id)).filter(n => n && n.customerId);
  const recent = [...pinnedCust, ...Storage.listRecentCustomerNotes(getRecentCount() + pinnedCust.length)
    .filter(n => !pinIds.includes(n.id)).slice(0, getRecentCount())];
  const recentHtml = recent.map(n => {
    const customer = Storage.getCustomer(n.customerId);
    const def = customer ? Storage.getDefaultNoteForCustomer(customer.id) : null;
    const customerName = def ? (splitTitleAndBody(def.body).title || '').trim() : '';
    const tag = customerName ? escapeHtml(customerName) : 'Unnamed customer';
    const { title, body } = splitTitleAndBody(n.body);
    const safeTitle = title.trim()
      ? escapeHtml(title)
      : '<span style="color:var(--ink-soft);font-style:italic">Untitled</span>';
    const firstBodyLine = (body.split('\n').find(l => l.trim() !== '') || '').trim();
    const safePreview = firstBodyLine ? escapeHtml(firstBodyLine) : '';
    const sharedBadge = sharedPillsHtml(n);
    return `
      <article class="note-card home-pinned" data-id="${escapeHtml(n.id)}" data-kind="note">
        <span class="customer-tag">${tag}</span>${sharedBadge}
        <div class="note-head">
          <p class="note-title">${pinMark(n)}${safeTitle}</p>
          <span class="note-date">${formatDateTime(n.updated)}</span>
        </div>
        ${safePreview ? `<p class="note-preview">${safePreview}</p>` : ''}
      </article>
    `;
  }).join('');

  const generalLimit = getGeneralNotesCount();
  const pinnedGen = pinIds.map(id => notes.find(n => n.id === id)).filter(Boolean);
  const unpinnedGen = notes.filter(n => !pinIds.includes(n.id));
  const recentNotes = [...pinnedGen, ...unpinnedGen.slice(0, generalLimit)];
  const olderNotes = unpinnedGen.slice(generalLimit);

  let notesHtml = '';
  if (notes.length === 0) {
    notesHtml = Storage.getNotesError()
      ? notesEmptyState('No notes yet.')
      : '<p class="empty-state">No notes yet. Tap <strong>+</strong> to add one.</p>';
  } else {
    notesHtml = recentNotes.map(n => renderNoteCard(n)).join('');
  }

  const olderHtml = olderNotes.length > 0
    ? `<p class="section-label">Older general notes:</p>` + olderNotes.map(n => renderNoteCard(n)).join('')
    : '';

  // Section heading with inline controls: − + move up/down, See all
  const order = getVisiblePinnedOrder();
  const sectionLabel = (text, key) => {
    const i = order.indexOf(key);
    const upDisabled = i <= 0 ? 'disabled' : '';
    const downDisabled = (i === -1 || i >= order.length - 1) ? 'disabled' : '';
    return `
    <p class="section-label">
      <button class="section-label-btn" data-section="${key}">${text}</button>
      <span class="section-ctrls">
        <button class="section-ctrl" data-count="${key}" data-delta="-1" aria-label="Show fewer">−</button>
        <button class="section-ctrl" data-count="${key}" data-delta="1" aria-label="Show more">+</button>
        <button class="section-ctrl" data-move="${key}" data-dir="-1" aria-label="Move section up" ${upDisabled}>↑</button>
        <button class="section-ctrl" data-move="${key}" data-dir="1" aria-label="Move section down" ${downDisabled}>↓</button>
      </span>
      <button class="section-label-all" data-section="${key}">See all ›</button>
    </p>`;
  };
  const pinnedBlock = getVisiblePinnedOrder().map(key => {
    if (key === 'aggregator') return sectionLabel('Aggregators:', 'aggregator') + keywordHtml;
    if (key === 'recent') return sectionLabel("Recent Customer's Notes:", 'recent') + recentHtml;
    if (key === 'notes') return sectionLabel('General Notes:', 'notes') + notesHtml;
    return '';
  }).join('');
  const orphanCount = Storage.listOrphanedNotes().length;
  const orphanCard = `
    <article class="note-card orphan-nav-card" data-nav="orphans" style="opacity:${orphanCount > 0 ? '1' : '0.45'};">
      <div class="note-head">
        <p class="note-title">Notes without a customer</p>
        <span class="note-date">${orphanCount}</span>
      </div>
      <p class="note-preview">${orphanCount > 0 ? 'Tap to review them' : 'None right now'}</p>
    </article>`;
  // Customers and Price Table sit side by side at the top of the home screen;
  // Calendar and Hours pair up on the row beneath. A lone card fills the row.
  // The cards above are no longer drawn (v2026.10.01-1646): Customers, Calendar and
  // Price Table are in the home toolbar, and Hours is in Settings only.
  void customersCard; void calendarCard; void priceCard;
  const navRow = '';
  notesList.innerHTML = gettingStartedCardsHtml() + navRow + pinnedBlock + olderHtml + orphanCard;
  addPinMoveCtrls();

  applyLayoutMode();
  wireGettingStartedCards(notesList);
  notesList.querySelectorAll('[data-section]').forEach(btn => {
    btn.addEventListener('click', () => {
      btn.innerHTML = '<span class="nav-spinner" style="width:14px;height:14px;border-width:2px;vertical-align:middle;"></span>';
      setTimeout(() => showSection(btn.dataset.section), 0);
    });
  });

  // Inline section controls: how many to show, and section order
  notesList.querySelectorAll('[data-count]').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const key = btn.dataset.count;
      const delta = parseInt(btn.dataset.delta, 10);
      const getters = { aggregator: getAggregatorCount, recent: getRecentCount, notes: getGeneralNotesCount };
      const settingKeys = { aggregator: 'aggregatorCount', recent: 'recentCount', notes: 'generalNotesCount' };
      if (!getters[key]) return;
      const next = Math.max(0, getters[key]() + delta);
      queueSetting(settingKeys[key], next); // debounced write, instant UI
      renderNotesList();
    });
  });
  notesList.querySelectorAll('[data-move]').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (btn.disabled) return;
      movePinnedSection(btn.dataset.move, parseInt(btn.dataset.dir, 10));
      renderNotesList();
    });
  });

  notesList.querySelectorAll('.note-card[data-kind="note"]').forEach(wirePinHold);   // v2026.12.07-0808
  notesList.querySelectorAll('.note-card').forEach(card => {
    card.addEventListener('click', () => {
      // A getting-started card has its own buttons and is not itself tappable —
      // without this it falls through to the note lookup at the bottom and
      // opens nothing, which just looks broken.
      if (card.dataset.gs) return;
      if (card.dataset.nav === 'customers') {
        const chevron = card.querySelector('.note-chevron');
        if (chevron) chevron.innerHTML = '<span class="nav-spinner"></span>';
        setTimeout(showCustomers, 0);
      }
      else if (card.dataset.keyword) showAggregator(card.dataset.keyword);
      else if (card.dataset.nav === 'price') showPriceTable();
      else if (card.dataset.nav === 'calendar') openCalendar();
      else if (card.dataset.nav === 'hours') showHoursView();
      else if (card.dataset.nav === 'orphans') {
        const count = Storage.listOrphanedNotes().length;
        if (count > 0) showOrphanNotes();
      }
      else {
        const note = Storage.getNote(card.dataset.id);
        if (note) { returnScreen = 'notes'; showEditor(note, 'note'); }
      }
    });
  });
}


// ---------- getting-started cards ----------
// Replaces the first-run welcome MODAL (removed v2026.08.19-0020). A dialog in
// front of an empty app has to be answered before you can look at anything, and
// "Start empty" was the fastest way past it — so the two things worth doing got
// dismissed by people who hadn't seen the app yet. As cards they sit on the
// home screen and wait.
//
// Shown to EVERY admin of a young company, not just whoever founded it: a
// second admin added in week one is as new to the app as the first.
//
// Three gates, all of which must pass:
//   · you are an admin (nobody else can seed data or needs the full tour)
//   · the company is younger than GETTING_STARTED_DAYS — an org doc with no
//     createdAt reads as null and counts as OLD, so an established company can
//     never suddenly sprout these
//   · this person hasn't dismissed that card (stored on their own member doc)
// `onboardingSeen` is still honoured as the legacy marker for anyone who went
// through the old modal.
const GETTING_STARTED_DAYS = 90;

function gettingStartedCardsHtml() {
  if (!isAdminRole()) return '';
  if (Storage.getSettings().onboardingSeen) return '';
  const age = Storage.getOrgAgeDays();
  if (age === null || age > GETTING_STARTED_DAYS) return '';
  const done = Storage.gettingStartedDismissed();
  const card = (key, title, hint, action) => done[key] ? '' : `
    <article class="note-card getting-started-card" data-gs="${key}">
      <div class="note-head">
        <p class="note-title">${title}</p>
        <button class="member-remove-btn" data-gs-dismiss="${key}" title="Dismiss" aria-label="Dismiss">✕</button>
      </div>
      <p class="note-preview">${hint}</p>
      <button class="primary setting-wide-btn" data-gs-go="${key}" style="margin-top:8px;">${action}</button>
    </article>`;
  const both = card('tour', 'Take the tour',
      'A quick walk through the app, one screen at a time. You can start it again any time from Settings → Help.',
      'Start the tour')
    + card('sample', 'Add sample data',
      'Fills the app with example customers, jobs, hours and prices so you can try things safely. Add or remove it any time from Settings → Sample data.',
      'Add sample data');
  return both;
}

// Wired by renderNotesList after it writes the home screen.
function wireGettingStartedCards(root) {
  if (!root) return;
  root.querySelectorAll('[data-gs-dismiss]').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();       // the card itself is not a nav target, but the
                                 // home click handler walks .note-card
      await Storage.dismissGettingStarted(btn.dataset.gsDismiss);
      renderNotesList();
    });
  });
  root.querySelectorAll('[data-gs-go]').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const which = btn.dataset.gsGo;
      if (which === 'tour') { startTutorial(1); return; }
      btn.disabled = true;
      btn.textContent = 'Adding…';
      await Storage.seedSampleData();
      // Loading it counts as doing it — leaving the card offering to add data
      // that is now sitting on screen reads as if nothing happened.
      await Storage.dismissGettingStarted('sample');
      refreshSeedButtons();
      renderNotesList();
    });
  });
}

// EMPLOYEES SEE THE ADDRESS FIRST (v2026.12.11-2320), like their calendar: from the customer's
// default note when it's shared with them, else that customer's jobs they can see (the
// next one, else the latest).
function employeeNoteAddress(n) {
  if (!n || Storage.getRole() !== 'employee') return '';
  if (n.isDefault) {
    const a = extractContacts(n.body || '').addresses[0];
    if (a && a.full) return String(a.full).split(/\s*\n\s*/).filter(Boolean).join(', ');
  }
  if (!n.customerId) return '';
  const today = ymd(new Date());
  const jobs = Storage.listJobs().filter(j => j.customerId === n.customerId && !j.noWork && (j.address || '').trim() && j.date);
  const next = jobs.filter(j => j.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0];
  const last = jobs.filter(j => j.date < today).sort((a, b) => b.date.localeCompare(a.date))[0];
  const j = next || last;
  return j ? j.address.trim() : '';
}
function renderNoteCard(n) {
  const { title, body } = splitTitleAndBody(n.body);
  const safeTitle = title.trim()
    ? escapeHtml(title)
    : '<span style="color:var(--ink-soft);font-style:italic">Untitled</span>';
  const safePreview = body.trim() ? escapeHtml(body) : '';
  const pinned = n.isDefault ? 'pinned' : '';
  // Customer tag: admins use the live lookup, others the stored snapshot
  let customerTag = '';
  if (n.customerId) {
    const name = canViewAllRole()
      ? Storage.getCustomerNameSnapshot(n.customerId)
      : (n.customerName || '');
    customerTag = `<span class="customer-tag">${escapeHtml(name || 'Unnamed customer')}</span>`;
    const addr = employeeNoteAddress(n);   // v2026.12.11-2320
    if (addr) customerTag = `<div class="note-addr-head">${escapeHtml(addr)}</div><div class="note-addr-cust">${escapeHtml(name || 'Unnamed customer')}</div>`;
  }
  // Shared badge for admin/bookkeeper: this note is visible to assigned users
  const sharedBadge = canViewAllRole() ? sharedPillsHtml(n) : '';
  return `
    <article class="note-card ${pinned}" data-id="${escapeHtml(n.id)}" data-kind="note">
      ${customerTag}${sharedBadge}
      <div class="note-head">
        <p class="note-title">${pinMark(n)}${safeTitle}</p>
        <span class="note-date">${formatDateTime(n.updated)}</span>
      </div>
      ${safePreview ? `<p class="note-preview">${safePreview}</p>` : ''}
    </article>
  `;
}

// CUSTOMER LOOKUP (v2026.12.14-1930): each customer's main note and latest note time, from ONE pass over
// the notes. Finding them customer by customer copied and scanned every note again for every
// customer — and the sort did it on every comparison — so typing a search got choppy.
function customerLookup() {
  const def = new Map(), latest = new Map();
  Storage.liveNotes().forEach(n => {
    if (!n.customerId) return;
    if (n.isDefault && !def.has(n.customerId)) def.set(n.customerId, n);
    const t = new Date(n.updated).getTime();
    if (!(latest.get(n.customerId) >= t)) latest.set(n.customerId, t);
  });
  return { def, latest };
}
function customerSortKey(c, look) {
  if (look) {
    if (getCustomerSort() === 'alpha') {
      const d = look.def.get(c.id) || Storage.ensureDefaultNoteForCustomer(c.id);
      return (splitTitleAndBody(d.body).title || '').trim().toLowerCase();
    }
    return Math.max(new Date(c.updated).getTime() || 0, look.latest.get(c.id) || 0);
  }
  if (getCustomerSort() === 'alpha') {
    const def = Storage.ensureDefaultNoteForCustomer(c.id);
    const { title } = splitTitleAndBody(def.body);
    return (title || '').trim().toLowerCase();
  }
  const def = Storage.getDefaultNoteForCustomer(c.id);
  let maxTs = new Date(c.updated).getTime();
  if (def) {
    const t = new Date(def.updated).getTime();
    if (t > maxTs) maxTs = t;
  }
  Storage.listNotesByCustomer(c.id).forEach(n => {
    const t = new Date(n.updated).getTime();
    if (t > maxTs) maxTs = t;
  });
  return maxTs;
}

function applyCustomerSort(customers, look) {
  const sorted = customers.slice();
  const keys = new Map(sorted.map(c => [c.id, customerSortKey(c, look)]));   // once each, not per comparison
  const key = (c) => keys.get(c.id);
  if (getCustomerSort() === 'alpha') {
    sorted.sort((a, b) => {
      const ak = key(a);
      const bk = key(b);
      if (!ak && bk) return 1;
      if (ak && !bk) return -1;
      return ak.localeCompare(bk);
    });
  } else {
    sorted.sort((a, b) => key(b) - key(a));
  }
  return sorted;
}

// In the ⋯ menu these are ROWS, not a pressed/unpressed pair, so the active
// one is marked with a ✓ as well as aria-pressed — a menu row has no visual
// "pressed" state to read. (v2026.09.21-2300)
function updateSortButtons() {
  const v = getCustomerSort();
  sortAlphaBtn.setAttribute('aria-pressed', v === 'alpha');
  sortRecentBtn.setAttribute('aria-pressed', v === 'recent');
  sortAlphaBtn.textContent = v === 'alpha' ? 'A–Z ✓' : 'A–Z';
  sortRecentBtn.textContent = v === 'recent' ? 'Recent ✓' : 'Recent';
}

function customerMatchesSearch(c, term, look) {
  if (!term) return true;
  const def = look ? look.def.get(c.id) : Storage.getDefaultNoteForCustomer(c.id);
  const haystack = (def ? def.body : '').toLowerCase();
  const words = term.split(/\s+/).filter(w => w.length > 0);
  return words.every(w => haystack.includes(w));
}

// LIST PINCH ZOOM (v2026.11.25-2357; shared with Home in v2026.11.27-0244): two fingers scale
// a list (CSS zoom), centred on the fingers, remembered per device under its own
// key. The browser's own pinch is off over the list (touch-action), and the tap a
// pinch leaves behind is swallowed so it never opens anything. The list gets
// .zoom-list, --list-zoom and, past 1.3×, .zoom-list-big — see the CSS.
// opts (v2026.12.04-2336): min / max, and scroller — for an area that scrolls inside itself
// (the month calendar) rather than with the page; its place is kept by proportion.
function setupListZoom(el, key, opts = {}) {
  if (!el) return;
  const MIN = opts.min || 0.7, MAX = opts.max || 1.8;
  let zoom = (() => { const v = parseFloat(localStorage.getItem(key) || '1'); return v >= MIN && v <= MAX ? v : 1; })();
  const apply = () => {
    el.style.zoom = String(zoom);
    el.style.setProperty('--list-zoom', String(zoom));
    el.classList.toggle('zoom-list-big', zoom > 1.3);
  };
  el.classList.add('zoom-list');
  apply();
  let cp = null;
  let swallowUntil = 0;
  const d = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  el.addEventListener('gesturestart', (e) => e.preventDefault());
  el.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) cp = { d0: d(e.touches), z0: zoom };
  }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    if (!cp || e.touches.length !== 2) return;
    const z = Math.max(MIN, Math.min(MAX, Math.round(cp.z0 * (d(e.touches) / cp.d0) * 20) / 20));
    if (z === zoom) return;
    const sc = opts.scroller ? opts.scroller() : null;
    if (sc) {
      const r = sc.scrollTop / Math.max(1, sc.scrollHeight - sc.clientHeight);
      zoom = z;
      apply();
      sc.scrollTop = r * Math.max(0, sc.scrollHeight - sc.clientHeight);
      return;
    }
    const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
    const k = z / zoom;
    const listTop = el.getBoundingClientRect().top + window.scrollY;
    const at = window.scrollY + midY - listTop;          // px into the list under the fingers
    zoom = z;
    apply();
    window.scrollTo(0, Math.max(0, listTop + at * k - midY));
  }, { passive: true });
  el.addEventListener('touchend', (e) => {
    if (!cp) return;
    if (e.touches.length === 0) {
      cp = null;
      swallowUntil = Date.now() + 400;
      try { localStorage.setItem(key, String(zoom)); } catch (err) {}
    }
  }, { passive: true });
  // Ctrl + wheel / trackpad pinch on a computer (v2026.12.11-2233).
  let wz = null, wt = 0, ws = null;
  el.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const now = Date.now();
    if (wz === null || now - wt > 400) wz = zoom;
    wt = now;
    wz = Math.max(MIN, Math.min(MAX, wz * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025))));
    const z = Math.round(wz * 20) / 20;
    if (z === zoom) return;
    const sc = opts.scroller ? opts.scroller() : null;
    if (sc) {
      const r = sc.scrollTop / Math.max(1, sc.scrollHeight - sc.clientHeight);
      zoom = z; apply();
      sc.scrollTop = r * Math.max(0, sc.scrollHeight - sc.clientHeight);
    } else {
      const k = z / zoom;
      const listTop = el.getBoundingClientRect().top + window.scrollY;
      const at = window.scrollY + e.clientY - listTop;
      zoom = z; apply();
      window.scrollTo(0, Math.max(0, listTop + at * k - e.clientY));
    }
    clearTimeout(ws);
    ws = setTimeout(() => { try { localStorage.setItem(key, String(zoom)); } catch (err) {} }, 400);
  }, { passive: false });
  el.addEventListener('click', (e) => {
    if (cp || Date.now() < swallowUntil) { e.stopPropagation(); e.preventDefault(); }
  }, true);
}
setupListZoom(customersList, 'na-cust-zoom');
setupListZoom(notesList, 'na-home-zoom');   // Home (v2026.11.27-0244)
// (v2026.11.30-2325) The other screens that scroll as one page: a pinch used to zoom the WHOLE page,
// header too, and the toolbar ended up off-screen. Now only the body zooms.
setupListZoom(customerNotesList, 'na-custnotes-zoom');
setupListZoom(sectionViewList, 'na-section-zoom');
setupListZoom(orphanList, 'na-orphan-zoom');
setupListZoom(document.querySelector('#myhours-view .myh-main'), 'na-myhours-zoom');
setupListZoom(document.querySelector('#settings-view .settings-main'), 'na-settings-zoom');
// MAGNIFY (v2026.12.04-2355): two fingers magnify an area AS IT IS — nothing reflows, and one finger
// moves around the bigger picture, like the browser's own zoom but with the header left
// alone. Back to normal on leaving the screen (hideAllScreens). For the areas where a
// reflow would rearrange what you're looking at: the month calendar and the note editor.
// Markup: .zoom-pan > .zoom-sizer > the content. While magnified the content is pinned
// at its normal size and scaled; the sizer gives the pan its scroll room.
// `var`, not const: hideAllScreens may run before this line has.
var magnifiers;
function resetMagnifiers() { (magnifiers || []).forEach(f => f()); }
// ZOOM OUT (v2026.12.05-0001): below normal size the content gets more room in the same space —
// 1/z times taller, so more months or more of a note fit. keepWidth (the note) keeps its
// width too, so lines wrap exactly as before and it shows as a narrower centred column;
// otherwise (the calendar) it also widens to fill the screen.
// (v2026.12.05-0006) Zoomed out, a pinch zooms around the fingers: sideways by sliding the column
// (tx), up and down by shifting the scroller inside (scroller: the calendar's months,
// the note's text) by what the change of scale moved under the fingers.
// (v2026.12.05-0014) keepKey: with its Settings box ticked (localStorage keepKey = '1'), the zoom
// is saved when a pinch ends and put back by restore() when the screen opens again —
// at the top, centred. Unticked, every visit opens at normal size.
// fluid (v2026.12.09-1345): for an area that scrolls ITSELF up and down and keeps growing (the
// invoice): the content keeps its natural height, the pan scrolls both ways, the point
// under the fingers stays put in both directions, and a ResizeObserver keeps the scroll
// room right as lines are added while zoomed.
// keepRoom (v2026.12.12-0659): the half screen of room under the last line stays half a screen at any zoom —
// zoomed out it used to shrink with the page.
// Where a box's text cursor is on screen (v2026.12.14-1930): a hidden copy of the box with the same font,
// padding, width and wrapping, holding the text up to the cursor — the marker at its end is
// the cursor. Scaled by however much the box is drawn zoomed. → { x, y, h } in screen px.
function caretPoint(el, pos) {
  const cs = getComputedStyle(el);
  const isTA = el.tagName === 'TEXTAREA';
  const r = el.getBoundingClientRect();
  const k = el.offsetWidth ? r.width / el.offsetWidth : 1;
  const m = document.createElement('div');
  ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'textTransform', 'wordSpacing',
    'textIndent', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'tabSize', 'wordBreak'].forEach(p => { m.style[p] = cs[p]; });
  Object.assign(m.style, { position: 'absolute', visibility: 'hidden', top: '0', left: '-9999px', boxSizing: 'border-box', border: '0',
    width: el.clientWidth + 'px', whiteSpace: isTA ? 'pre-wrap' : 'pre', overflowWrap: isTA ? 'break-word' : 'normal' });
  m.textContent = (el.value || '').slice(0, pos);
  const mark = document.createElement('span');
  mark.textContent = '\u200b';
  m.appendChild(mark);
  document.body.appendChild(m);
  const x = mark.offsetLeft, y = mark.offsetTop, h = mark.offsetHeight || (parseFloat(cs.fontSize) || 16) * 1.2;
  m.remove();
  const bl = parseFloat(cs.borderLeftWidth) || 0, bt = parseFloat(cs.borderTopWidth) || 0;
  const cx = r.left + (bl + x - el.scrollLeft) * k;
  if (!isTA) return { x: cx, y: r.top, h: r.height };
  return { x: cx, y: r.top + (bt + y - el.scrollTop) * k, h: h * k };
}
function setupMagnify(pan, { max = 4, min = 0.2, keepWidth = false, scroller = null, keepKey = '', fluid = false, keepRoom = false } = {}) {
  const sizer = pan && pan.firstElementChild;
  const content = sizer && sizer.firstElementChild;
  if (!content) return;
  let z = 1, base = null, cp = null, swallowUntil = 0, tx = 0;
  const roomPx = () => (keepRoom && z < 1 ? (parseFloat(getComputedStyle(content).paddingBottom) || 0) * (1 - z) : 0);
  const scrollerRoom = () => {
    const sc = keepRoom && scroller ? scroller() : null;
    if (!sc) return;
    sc.style.paddingBottom = '';
    if (z < 1) sc.style.paddingBottom = ((parseFloat(getComputedStyle(sc).paddingBottom) || 0) / z) + 'px';
  };
  const apply = (nz, fx, fy) => {
    nz = Math.max(min, Math.min(max, nz));
    if (Math.abs(nz - 1) < 0.02) {
      if (z === 1) return;
      const keepY = fluid ? (pan.scrollTop + fy) / z - fy : null;
      const keepX = fluid ? (pan.scrollLeft + fx - tx) / z - fx : null;
      z = 1; base = null; tx = 0;
      pan.classList.remove('magnified', 'shrunk');
      content.style.width = content.style.height = content.style.transform = '';
      sizer.style.width = sizer.style.height = '';
      scrollerRoom();
      if (keepY !== null) { pan.scrollTop = Math.max(0, keepY); pan.scrollLeft = Math.max(0, keepX); }
      return;
    }
    if (!base) base = { w: pan.clientWidth, h: pan.clientHeight };
    if (fluid) {
      // v2026.12.09-1429: the content can be wider than the screen (invoice table view), so both
      // directions scroll; when the scaled page is narrower than the screen it is shifted
      // to keep the point under the fingers put.
      const px = (pan.scrollLeft + fx - tx) / z, py = (pan.scrollTop + fy) / z;
      z = nz;
      content.style.width = base.w + 'px';   // a min-width (table view) can make it wider
      content.style.height = '';
      const h = content.offsetHeight, sw = content.offsetWidth * z;   // layout size — transforms don't change it
      pan.classList.toggle('shrunk', z < 1); pan.classList.toggle('magnified', z > 1);
      sizer.style.height = (h * z + roomPx()) + 'px';
      if (sw <= base.w) {
        tx = keepWidth ? Math.max(0, Math.min(base.w - sw, fx - px * z)) : 0;
        sizer.style.width = base.w + 'px';
        content.style.transform = `translate(${tx}px, 0) scale(${z})`;
        pan.scrollLeft = 0;
      } else {
        tx = 0;
        sizer.style.width = sw + 'px';
        content.style.transform = `scale(${z})`;
        pan.scrollLeft = px * z - fx;
      }
      pan.scrollTop = py * z - fy;
      return;
    }
    if (nz < 1) {
      const oz = z < 1 ? z : 1, otx = z < 1 ? tx : 0;
      const sc = scroller ? scroller() : null;
      const top = sc ? sc.scrollTop : 0;
      if (keepWidth) {
        const p = (fx - otx) / oz;                                    // content x under the fingers
        tx = Math.max(0, Math.min(base.w * (1 - nz), fx - p * nz));   // ...stays there, column kept on screen
      } else tx = 0;
      z = nz;
      pan.classList.remove('magnified');
      pan.classList.add('shrunk');
      scrollerRoom();
      content.style.width = (keepWidth ? base.w : base.w / z) + 'px';
      content.style.height = (base.h / z) + 'px';
      content.style.transform = `translate(${tx}px, 0) scale(${z})`;
      sizer.style.width = base.w + 'px';
      sizer.style.height = base.h + 'px';
      pan.scrollLeft = pan.scrollTop = 0;
      if (sc) sc.scrollTop = top + fy / oz - fy / z;
      return;
    }
    // Keep the point under the fingers under the fingers.
    const oz = z > 1 ? z : 1;
    const px = (pan.scrollLeft + fx) / oz, py = (pan.scrollTop + fy) / oz;
    z = nz;
    pan.classList.remove('shrunk');
    pan.classList.add('magnified');
    scrollerRoom();
    content.style.width = base.w + 'px';
    content.style.height = base.h + 'px';
    content.style.transform = `scale(${z})`;
    sizer.style.width = (base.w * z) + 'px';
    sizer.style.height = (base.h * z) + 'px';
    pan.scrollLeft = px * z - fx;
    pan.scrollTop = py * z - fy;
  };
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  // PAUSE AT NORMAL SIZE (v2026.12.05-0009): the fingers' stretch is measured on a scale with a
  // stretch of dead band at 1×, so passing normal size holds there for a moment.
  // detent() turns a stretch into a zoom; undetent() is its inverse, so a pinch that
  // starts at any zoom carries on smoothly from it.
  const BAND = 0.12;   // ~12% of finger movement either way
  const detent = (r) => { const l = Math.log(r); return Math.abs(l) <= BAND ? 1 : Math.exp(l - Math.sign(l) * BAND); };
  const undetent = (zz) => { const l = Math.log(zz); return l === 0 ? 1 : Math.exp(l + Math.sign(l) * BAND); };
  pan.addEventListener('gesturestart', (e) => e.preventDefault());
  pan.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) cp = { d0: dist(e.touches), r0: undetent(z) };
  }, { passive: true });
  pan.addEventListener('touchmove', (e) => {
    if (!cp || e.touches.length !== 2) return;
    if (e.cancelable) e.preventDefault();   // two fingers are ours, not a scroll
    const r = pan.getBoundingClientRect();
    const fx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left;
    const fy = (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top;
    apply(detent(cp.r0 * dist(e.touches) / cp.d0), fx, fy);
  }, { passive: false });
  const keeping = () => { try { return !!keepKey && localStorage.getItem(keepKey) === '1'; } catch (err) { return false; } };
  // COMPUTER (v2026.12.11-2233): Ctrl + wheel — also what a Mac trackpad pinch sends — zooms
  // the same way, with the same pause at normal size.
  let wr = null, wt = 0, wsave = null;
  pan.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const now = Date.now();
    if (wr === null || now - wt > 400) wr = undetent(z);
    wt = now;
    wr *= Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025));
    wr = Math.max(undetent(min), Math.min(undetent(max), wr));
    const r = pan.getBoundingClientRect();
    apply(detent(wr), e.clientX - r.left, e.clientY - r.top);
    clearTimeout(wsave);
    wsave = setTimeout(() => { if (keeping()) { try { localStorage.setItem(keepKey + '-level', String(z)); } catch (err) {} } }, 400);
  }, { passive: false });
  const end = (e) => {
    if (cp && e.touches.length < 2) {
      cp = null; swallowUntil = Date.now() + 400;
      if (keeping()) { try { localStorage.setItem(keepKey + '-level', String(z)); } catch (err) {} }
    }
  };
  pan.addEventListener('touchend', end, { passive: true });
  pan.addEventListener('touchcancel', end, { passive: true });
  // The tap a pinch leaves behind must not open a day.
  pan.addEventListener('click', (e) => {
    if (cp || Date.now() < swallowUntil) { e.stopPropagation(); e.preventDefault(); }
  }, true);
  // FOLLOW THE CURSOR (v2026.12.14-1930): zoomed in, a box can run past the edge of the screen. As you
  // type, move the cursor with the arrows or tap in a box, the pan slides so the cursor stays
  // in view with a little room.
  // v2026.12.14-2141 (Davor's notes): move a CHUNK, a few letters before the edge — not a letter at a
  // time at the edge; back at the start of a line, show the box's start a little inside the
  // screen; never scroll past the box's end; keep the line two lines above the keyboard,
  // checking again once the keyboard has opened and the box has grown.
  const follow = (el) => {
    if (!el || !pan.contains(el) || document.activeElement !== el) return;
    if (z <= 1 && pan.scrollWidth <= pan.clientWidth + 1) return;   // nothing off to the side (v2026.12.19-0922)
    if (el.tagName !== 'TEXTAREA' && !(el.tagName === 'INPUT' && /^(text|search|email|tel|url|)$/i.test(el.getAttribute('type') || ''))) return;
    let pos; try { pos = el.selectionEnd; } catch (err) { return; }
    if (pos == null) return;
    const c = caretPoint(el, pos);
    if (!c) return;
    const r = pan.getBoundingClientRect(), vv = window.visualViewport;
    const top = Math.max(r.top, vv ? vv.offsetTop : r.top);
    const bottom = Math.min(r.bottom, vv ? vv.offsetTop + vv.height : r.bottom);
    const b = el.getBoundingClientRect();
    const k = el.offsetWidth ? b.width / el.offsetWidth : 1;
    const letter = (parseFloat(getComputedStyle(el).fontSize) || 16) * 0.6 * k;
    const near = Math.max(24, 3 * letter);   // about three letters
    const gap = 12;                          // box edges sit this far inside the screen
    const W = r.width;
    let dx = 0, dy = 0;
    if (c.x > r.right - near) {
      dx = c.x - (r.right - W * 0.4);                           // a chunk: the cursor lands well inside
      dx = Math.max(0, Math.min(dx, b.right - (r.right - gap))); // ...but the box's end stays on screen
    } else if (c.x < r.left + near) {
      const toStart = b.left - (r.left + gap);                  // show the box's start, a little inside
      dx = c.x - toStart <= r.right - near ? toStart : c.x - (r.left + W * 0.4);
    }
    const two = 2 * c.h + 8;
    if (c.y + c.h > bottom - two) dy = c.y + c.h - (bottom - two);
    else if (c.y < top + c.h) dy = c.y - (top + c.h);
    if (dx) pan.scrollLeft += dx;
    if (dy) pan.scrollTop += dy;
  };
  let followRaf = 0, followLater = 0;
  const queueFollow = (e) => {
    const t = e.target;
    cancelAnimationFrame(followRaf);
    followRaf = requestAnimationFrame(() => follow(t));
    clearTimeout(followLater);
    followLater = setTimeout(() => follow(t), 350);   // after the keyboard opens / the box grows
  };
  // v2026.12.19-0922: also whenever the cursor moves, and a light check five times a second while a box
  // here has it — in a box "+ Item" had just put the cursor in, the typing signals alone
  // weren't enough (Davor could repeat it; tapping out and back in fixed it).
  let lastAt = null;
  document.addEventListener('selectionchange', () => {
    const t = document.activeElement;
    if (t && pan.contains(t)) { cancelAnimationFrame(followRaf); followRaf = requestAnimationFrame(() => follow(t)); }
  });
  setInterval(() => {
    const t = document.activeElement;
    if (!t || !pan.contains(t) || !/^(TEXTAREA|INPUT)$/.test(t.tagName)) { lastAt = null; return; }
    if (z <= 1 && pan.scrollWidth <= pan.clientWidth + 1) return;
    let at; try { at = t.selectionEnd + ':' + t.value.length; } catch (err) { return; }
    if (lastAt && lastAt.el === t && lastAt.at === at) return;   // the cursor hasn't moved: leave the screen where you put it
    lastAt = { el: t, at };
    follow(t);
  }, 200);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', () => {
    const t = document.activeElement;
    if (t && pan.contains(t)) { cancelAnimationFrame(followRaf); followRaf = requestAnimationFrame(() => follow(t)); }
  });
  ['input', 'keyup', 'click', 'focusin'].forEach(ev => pan.addEventListener(ev, queueFollow));
  (magnifiers = magnifiers || []).push(() => apply(1, 0, 0));
  if (fluid && window.ResizeObserver) new ResizeObserver(() => {
    if (z === 1 || !base) return;
    sizer.style.height = (content.offsetHeight * z + roomPx()) + 'px';
    if (!tx) sizer.style.width = Math.max(base.w, content.offsetWidth * z) + 'px';
  }).observe(content);
  return {
    level() { return z; },   // v2026.12.11-2253: for the invoice's 10-minute memory
    set(v) { if (Number.isFinite(v) && v > 0 && pan.clientWidth) apply(v, pan.clientWidth / 2, 0); },
    restore() {
      if (!keeping()) return;
      const v = parseFloat(localStorage.getItem(keepKey + '-level') || '1');
      if (Number.isFinite(v) && v !== 1 && pan.clientWidth) apply(v, pan.clientWidth / 2, 0);
    },
  };
}
// `var`: showCalendar / showEditor may run before these lines have.
var calMagnify = setupMagnify(document.getElementById('cal-zoom-pan'),
  { keepWidth: true, scroller: () => calGrid.querySelector('.cal-scroll'), keepKey: 'na-keep-cal-zoom' });
var editorMagnify = setupMagnify(document.getElementById('editor-zoom-pan'),
  { keepWidth: true, scroller: () => bodyInput, keepKey: 'na-keep-note-zoom', keepRoom: true });
// FINISHING TYPING (v2026.12.11-2233): in the invoice, a tap on anything that isn't a box
// closes the keyboard — and that tap does nothing else (no opening a line's boxes).
(() => {
  const pan = document.getElementById('invoice-zoom-pan');
  if (!pan) return;
  const isField = (el) => el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && pan.contains(el);
  const onBox = (t) => t.closest('input, textarea, select, button, label, a, .inv-sug, .inv-grip, .inv-resize');
  let typing = null;
  pan.addEventListener('pointerdown', (e) => {
    typing = isField(document.activeElement) && !onBox(e.target) ? document.activeElement : null;
  }, true);
  pan.addEventListener('click', (e) => {
    if (!typing) return;
    const f = typing;
    typing = null;
    if (onBox(e.target)) return;
    if (document.activeElement === f) f.blur();
    e.stopPropagation();
  }, true);
})();
var invPreviewMagnify = setupMagnify(document.getElementById('inv-preview-pan'),   // v2026.12.11-1625
  { keepWidth: true, fluid: true, max: 5, min: 0.5 });
var invMagnify = setupMagnify(document.getElementById('invoice-zoom-pan'),   // v2026.12.09-1345
  { keepWidth: true, fluid: true, keepKey: 'na-keep-inv-zoom', keepRoom: true });
{ const r = document.getElementById('setting-resume-mins');   // v2026.12.11-2308
  if (r) r.addEventListener('change', () => {
    let v = Math.round(parseFloat(r.value));
    if (!Number.isFinite(v) || v < 0) v = 0;
    v = Math.min(1440, v);
    r.value = String(v);
    try { localStorage.setItem('na-resume-mins', String(v)); } catch (e) {}
    pushUserPrefs();
  });
}
[['setting-keep-note-zoom', 'na-keep-note-zoom'], ['setting-keep-cal-zoom', 'na-keep-cal-zoom'], ['setting-keep-inv-zoom', 'na-keep-inv-zoom']].forEach(([id, key]) => {
  const box = document.getElementById(id);
  if (!box) return;
  box.addEventListener('change', () => {
    try {
      localStorage.setItem(key, box.checked ? '1' : '0');
      if (!box.checked) localStorage.removeItem(key + '-level');
    } catch (err) {}
  });
});
function renderCustomersList() {
  updateSortButtons();
  if (!Storage.isReady()) {
    customersList.innerHTML = '<p class="empty-state" style="font-style:normal"><span class="nav-spinner" style="width:20px;height:20px;border-width:3px;"></span></p>';
    return;
  }
  const all = Storage.listCustomers();
  const term = customerSearchTerm.trim().toLowerCase();
  const look = customerLookup();   // v2026.12.14-1930
  const filtered = all.filter(c => customerMatchesSearch(c, term, look));
  const customers = applyCustomerSort(filtered, look);

  if (all.length === 0) {
    customersList.innerHTML = '<p class="empty-state">No customers yet. Tap <strong>+</strong> to add one.</p>';
    return;
  }
  // The Create row is a <ul> row elsewhere; here the list is <article> cards,
  // so it gets the same look through the shared class on a plain element.
  const createRow = (isAdminRole() && customerSearchTerm.trim())
    ? `<div class="member-item customer-create-row" data-create-customer="${escapeHtml(customerSearchTerm.trim())}">
        <span class="customer-create-plus">+</span>
        <span class="member-email">Create “${escapeHtml(customerSearchTerm.trim())}”${similarCustomersHtml(customerSearchTerm.trim(), look)}</span>
      </div>`
    : '';
  if (customers.length === 0) {
    customersList.innerHTML = '<p class="empty-state">No customers match “' + escapeHtml(customerSearchTerm) + '”.</p>' + createRow;
    wireCustomerCreateRows();
    return;
  }
  customersList.innerHTML = customers.map(c => {
    const def = look.def.get(c.id) || Storage.ensureDefaultNoteForCustomer(c.id);
    const { title, body } = splitTitleAndBody(def.body);
    const safeTitle = title.trim()
      ? escapeHtml(title)
      : '<span style="color:var(--ink-soft);font-style:italic">Untitled</span>';
    const firstBodyLine = (body.split('\n').find(l => l.trim() !== '') || '').trim();
    const safePreview = firstBodyLine ? escapeHtml(firstBodyLine) : '';
    return `
      <article class="note-card pinned" data-id="${escapeHtml(c.id)}" data-kind="customer">
        <div class="note-head">
          <p class="note-title">${safeTitle}</p>
          <span class="note-date">${formatDateTime(c.updated)}</span>
        </div>
        ${safePreview ? `<p class="note-preview">${safePreview}</p>` : ''}
      </article>
    `;
  }).join('') + createRow;
  // Taps on the cards: one handler on the list, wired once below (v2026.12.14-1930).
  wireCustomerCreateRows();
}

// Customers list only. Creates the customer and drops you into its first note
// with the name already typed, which is the same place the + does.
function wireCustomerCreateRows() {
  if (!customersList) return;
  customersList.querySelectorAll('[data-create-customer]').forEach(el => {
    el.addEventListener('click', () => {
      const name = el.dataset.createCustomer;
      const { customer, defaultNote } = createCustomerNamed(name);
      customerSearchTerm = '';
      if (customerSearchInput) customerSearchInput.value = '';
      refreshSearchClears();
      activeCustomerId = customer.id;
      returnScreen = 'customer-notes';
      showEditor(Storage.getNote(defaultNote.id) || defaultNote, 'note');
      pendingNewRecord = { kind: 'customer', id: customer.id, noteId: defaultNote.id, origin: 'customers' };
      updateCancelBtn();
    });
  });
}

function renderCustomerNotesList(customerId) {
  const all = Storage.listNotesByCustomer(customerId);
  const term = customerNotesSearchTerm.trim().toLowerCase();
  const words = term ? term.split(/\s+/).filter(w => w.length > 0) : [];
  const notes = words.length
    ? all.filter(n => words.every(w => (n.body || '').toLowerCase().includes(w)))
    : all;
  // Detach the persistent files section before re-rendering so innerHTML doesn't destroy it
  const filesSection = document.getElementById('customer-files-section');
  if (filesSection) filesSection.remove();

  if (notes.length === 0 && words.length) {
    customerNotesList.innerHTML = `<p class="empty-state">No notes match "${escapeHtml(customerNotesSearchTerm)}".</p>`;
    if (filesSection) customerNotesList.insertAdjacentElement('afterbegin', filesSection);
    return;
  }
  customerNotesList.innerHTML = notes.map(renderNoteCard).join('');
  customerNotesList.querySelectorAll('.note-card').forEach(card => {
    card.addEventListener('click', () => {
      const note = Storage.getNote(card.dataset.id);
      if (note) showEditor(note, 'note');
    });
  });
  // Place the files card right below the customer's default (pinned) note
  if (filesSection) {
    const defCard = customerNotesList.querySelector('.note-card.pinned');
    if (defCard) defCard.insertAdjacentElement('afterend', filesSection);
    else customerNotesList.insertAdjacentElement('afterbegin', filesSection);
  }
}

// ---------- editor save / back / delete ----------
// Checkpoints. Enter and paste are rare and meaningful; a space would fire
// every few characters and cost far more than the debounce it replaced.
function wireSaveCheckpoints(el) {
  if (!el) return;
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter') setTimeout(flushSave, 0); });
  // Deferred a tick so the pasted text is actually in .value when we read it.
  el.addEventListener('paste', () => setTimeout(flushSave, 0));
}
// Typing pauses used to commit after 400ms, so every glance away wrote a
// document (and each write echoes back through our own listener as a billed
// read). 1500ms cuts that several-fold. Saving on word boundaries would have
// been far WORSE — a space every ~5 characters is a write per word.
//
// The exposure window widens from 0.4s to 1.5s of typing, and only for a
// browser crash: blur, screen change, close, Enter, paste and backgrounding
// all flush immediately.
const SAVE_DEBOUNCE = 1500;
const SAVE_CEILING = 10000;   // a long unbroken burst still checkpoints
let lastCommitAt = 0;
function scheduleSave() {
  if (!currentId) return;
  if (saveTimer) clearTimeout(saveTimer);
  if (!lastCommitAt) lastCommitAt = Date.now();
  // Been typing without a break for a while? Commit now rather than deferring
  // again — otherwise a fast, continuous typist is never saved at all.
  if (Date.now() - lastCommitAt >= SAVE_CEILING) { saveTimer = null; commitSave(); return; }
  saveTimer = setTimeout(commitSave, SAVE_DEBOUNCE);
}
// Immediate save for the moments worth checkpointing: end of a line, a pasted
// block, leaving the app. Cancels the pending timer so nothing writes twice.
function flushSave() {
  if (!currentId) return;
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  commitSave();
}
wireSaveCheckpoints(titleInput);
wireSaveCheckpoints(bodyInput);
// Backgrounding the app is where a mobile session usually ends — the tab may
// never come back. visibilitychange is the last reliable moment to write.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushSave();
});

function commitSave() {
  lastCommitAt = Date.now();   // the ceiling measures from the last real save
  if (!currentId) return;
  if (currentType === 'compiled') {
    saveCompiledEdits();
    return;
  }
  // Only 'note' — see the note in commitAndCleanupEditor. A customer's name and
  // address ARE its default note's title and body, so they save through this
  // same branch; the separate 'customer' branch that wrote {name, address} was
  // unreachable and wrote a shape nothing reads. Removed v2026.09.21-2336.
  if (currentType === 'note') {
    const composed = composeBody(titleInput.value, bodyInput.value);
    // ONLY WHAT YOU TYPED (v2026.12.12-0917): unchanged since it was opened, saved or refreshed from another
    // device means nothing to write. Leaving or backgrounding a note used to write its copy every
    // time — and a device left open with an OLD copy then saved it over newer text.
    if (lastKnownRemoteBody !== null && composed === lastKnownRemoteBody) return;
    // Track our own save so the remote-change detector doesn't fire on it
    lastKnownRemoteBody = composed;
    Storage.updateNote(currentId, composed);
  }
}

// Home + : admins pick note or customer; employees only create general notes,
// so for them it stays a single tap.
const fabMenu = document.getElementById('fab-menu');
function closeFabMenu() { if (fabMenu) fabMenu.hidden = true; }
// A record created seconds ago by a + button: Cancel discards it entirely.
// Cleared as soon as the editor opens anything else.
// { kind, id, noteId, customerId }
//   id      — what Cancel deletes (the customer, or the note)
//   noteId  — the note actually open in the editor. For a CUSTOMER these
//             differ: the editor shows the customer's default note, so
//             comparing currentId against `id` never matched and Cancel
//             never appeared for a new customer.
let pendingNewRecord = null;
function newGeneralNote() {
  const note = Storage.createNote();
  returnScreen = 'notes';
  showEditor(note, 'note');
  pendingNewRecord = { kind: 'note', id: note.id, noteId: note.id };
  updateCancelBtn();
  focusNewTitle();
}
// Straight into typing on a brand-new record. MUST be called synchronously
// from the tap handler: iOS only opens the keyboard for a programmatic focus
// inside the user-gesture window, so an await or rAF anywhere between the tap
// and this call silently breaks it. createNote/createCustomer and showEditor
// are all synchronous today — keep it that way.
function focusNewTitle() {
  if (!titleInput || titleInput.readOnly) return;
  titleInput.focus();
  // The field is empty (the "Title" placeholder isn't real text), so this puts
  // the caret at the start — it only matters if a value is ever pre-filled.
  try { titleInput.setSelectionRange(titleInput.value.length, titleInput.value.length); }
  catch (e) {}
}

fab.addEventListener('click', (e) => {
  if (!isAdminRole() || !fabMenu) { newGeneralNote(); return; }
  e.stopPropagation();
  // New job only while the Calendar feature is on (Settings → Features)
  const nj = document.getElementById('fab-new-job');
  if (nj) nj.hidden = !isFeatureOn('calendar');
  fabMenu.hidden = !fabMenu.hidden;
});
// Home + → New job (v2026.10.03-2008): the job editor straight over Home, dated today.
const fabNewJob = document.getElementById('fab-new-job');
if (fabNewJob) fabNewJob.addEventListener('click', () => {
  closeFabMenu();
  openJobModal(null, ymd(new Date()));
  jobOpenedFromHome = true;
});
const fabNewNote = document.getElementById('fab-new-note');
const fabNewCustomer = document.getElementById('fab-new-customer');
if (fabNewNote) fabNewNote.addEventListener('click', () => { closeFabMenu(); newGeneralNote(); });
if (fabNewCustomer) fabNewCustomer.addEventListener('click', () => {
  closeFabMenu();
  const { customer, defaultNote } = Storage.createCustomer();
  activeCustomerId = customer.id;
  returnScreen = 'customer-notes';
  showEditor(defaultNote, 'note');
  // Started from HOME: going back should land on home, not the customers list
  pendingNewRecord = { kind: 'customer', id: customer.id, noteId: defaultNote.id, origin: 'home' };
  updateCancelBtn();
  focusNewTitle();
});
document.addEventListener('click', (e) => {
  if (fabMenu && !fabMenu.hidden && !fabMenu.contains(e.target) && e.target !== fab) closeFabMenu();
});
customersFab.addEventListener('click', () => {
  const { customer, defaultNote } = Storage.createCustomer();
  activeCustomerId = customer.id;
  returnScreen = 'customer-notes';
  showEditor(defaultNote, 'note');
  pendingNewRecord = { kind: 'customer', id: customer.id, noteId: defaultNote.id, origin: 'customers' };
  updateCancelBtn();
  focusNewTitle();
});
customerNotesFab.addEventListener('click', () => {
  if (!activeCustomerId) return;
  const note = Storage.createNote({ customerId: activeCustomerId });
  returnScreen = 'customer-notes';
  showEditor(note, 'note');
  pendingNewRecord = { kind: 'note', id: note.id, noteId: note.id, customerId: activeCustomerId };
  updateCancelBtn();
  focusNewTitle();
});

settingsBtn.addEventListener('click', showSettings);

// ---------- home layout mode ----------
// The − + ↑ ↓ controls beside each section heading only appear while layout
// mode is on, so the everyday home screen stays clean.
let homeLayoutMode = false;
const layoutBtn = document.getElementById('layout-btn');
function applyLayoutMode() {
  if (notesList) notesList.classList.toggle('layout-mode', homeLayoutMode);
  if (layoutBtn) {
    layoutBtn.textContent = homeLayoutMode ? 'Done Layout' : 'Layout';
    layoutBtn.setAttribute('aria-pressed', String(homeLayoutMode));
    layoutBtn.classList.toggle('active', homeLayoutMode);
  }
  const done = document.getElementById('layout-done-btn');
  if (done) done.hidden = !homeLayoutMode;
}
(() => {
  const done = document.getElementById('layout-done-btn');
  if (done) done.addEventListener('click', () => { homeLayoutMode = false; applyLayoutMode(); });
})();
if (layoutBtn) layoutBtn.addEventListener('click', () => {
  homeLayoutMode = !homeLayoutMode;
  applyLayoutMode();
});

function goHome() {
  activeCustomerId = null;
  activeKeyword = null;
  homeSearchTerm = '';
  if (homeSearchInput) homeSearchInput.value = '';
  // Home button = home AND top; back navigation keeps its place
  resetScrollMemory();
  showNotes();
  // Check GitHub for a newer version every time we land on the home screen.
  // If one is found, it's downloaded, activated, and applied automatically —
  // no button or prompt needed.
  if (swReg) swReg.update().catch(() => {});
}

keywordAddBtn.addEventListener('click', async () => {
  if (await addKeyword(keywordInput.value)) {
    keywordInput.value = '';
    renderKeywordList();
  } else {
    keywordInput.value = '';
  }
  keywordInput.focus();
});
keywordInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    keywordAddBtn.click();
  }
});

if (employeeAddBtn) employeeAddBtn.addEventListener('click', async () => {
  const typeSel = document.getElementById('employee-type-input');
  if (await addEmployee(employeeInput.value, typeSel ? typeSel.value : 'journeyman')) {
    employeeInput.value = '';
    renderEmployeeList();
  } else {
    employeeInput.value = '';
  }
  if (employeeInput) employeeInput.focus();
});
if (employeeInput) employeeInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); employeeAddBtn.click(); }
});

// CSV import
function parseCsv(text) {
  const rows = [];
  let cur = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else { inQuotes = false; }
      } else { field += ch; }
    } else {
      if (ch === '"') inQuotes = true;
      else if (ch === ',') { cur.push(field); field = ''; }
      else if (ch === '\n') { cur.push(field); rows.push(cur); cur = []; field = ''; }
      else if (ch === '\r') { /* skip; \n handles row end */ }
      else { field += ch; }
    }
  }
  if (field !== '' || cur.length > 0) { cur.push(field); rows.push(cur); }
  return rows.filter(r => r.some(c => c.trim() !== ''));
}

importCsvBtn.addEventListener('click', async () => {
  const raw = importCsvInput.value.trim();
  if (!raw) { importStatus.textContent = 'Paste some CSV first.'; return; }
  const rows = parseCsv(raw);
  const dataRows = importHasHeader.checked ? rows.slice(1) : rows;
  if (dataRows.length === 0) { importStatus.textContent = 'Nothing to import.'; return; }
  const customerRows = dataRows.map(cells => ({
    body: cells.map(c => c.trim()).filter(c => c !== '').join('\n'),
  })).filter(r => r.body);
  if (customerRows.length === 0) { importStatus.textContent = 'Nothing to import.'; return; }
  importStatus.textContent = `Importing ${customerRows.length}…`;
  importCsvBtn.disabled = true;
  try {
    const n = await Storage.importCustomers(customerRows);
    importStatus.textContent = `Imported ${n} customer${n === 1 ? '' : 's'}.`;
    importCsvInput.value = '';
  } catch (e) {
    importStatus.textContent = 'Import failed: ' + (e && e.message ? e.message : 'unknown');
  } finally {
    importCsvBtn.disabled = false;
  }
});

// Redrawn once typing pauses, not on every letter (v2026.12.14-1930); clearing it redraws at once.
let customerSearchTimer = 0;
customerSearchInput.addEventListener('input', () => {
  customerSearchTerm = customerSearchInput.value;
  clearTimeout(customerSearchTimer);
  if (!customerSearchTerm.trim()) { renderCustomersList(); return; }
  customerSearchTimer = setTimeout(renderCustomersList, 150);
});
// One tap handler for every customer card (v2026.12.14-1930) — the list is redrawn as you type.
customersList.addEventListener('click', (e) => {
  const card = e.target.closest('.note-card[data-kind="customer"]');
  if (card && customersList.contains(card)) showCustomerNotes(card.dataset.id);
});

homeSearchInput.addEventListener('input', () => {
  homeSearchTerm = homeSearchInput.value;
  renderNotesList();
});

if (customerNotesSearchInput) {
  customerNotesSearchInput.addEventListener('input', () => {
    customerNotesSearchTerm = customerNotesSearchInput.value;
    if (activeCustomerId) renderCustomerNotesList(activeCustomerId);
  });
}

sortAlphaBtn.addEventListener('click', async () => {
  if (getCustomerSort() === 'alpha') return;
  await setCustomerSort('alpha');
  renderCustomersList();
});
sortRecentBtn.addEventListener('click', async () => {
  if (getCustomerSort() === 'recent') return;
  await setCustomerSort('recent');
  renderCustomersList();
});

// DELETE CUSTOMER (v2026.09.21-2300). Until now the only way to remove a
// customer was to open their record and blank the name AND the body, which
// commitAndCleanupEditor reads as "this was never really created" — an
// undiscoverable side effect that a tester reported as "can't delete a
// customer". Storage.deleteCustomer is a SOFT delete: the customer and every
// note filed under them get a deletedAt and appear in Trash as one entry for
// 30 days, so the confirmation promises a way back rather than finality.
// See customer in calendar (v2026.09.30-2044): the calendar filter, set to this customer
// and no one employee. Stays on until the ✕ on the bar, like any filter.
const customerCalBtn = document.getElementById('customer-cal-btn');
if (customerCalBtn) customerCalBtn.addEventListener('click', () => {
  const id = activeCustomerId;
  if (!id) return;
  calFilter = { emps: [], custs: [id] };
  saveCalFilter();
  showCalendar();
  rerenderCalendarScreens();
});
// Customer ⋯ → See invoices (v2026.12.11-2233): the invoices list, searched for this customer
// in quotes — exactly them, and ✕ clears it like any search.
// Customer ⋯ → New invoice / New estimate (v2026.12.12-2219), with the customer already filled in.
{ const ni = document.getElementById('customer-new-inv'); if (ni) ni.addEventListener('click', () => { if (activeCustomerId) newInvoice({ customerId: activeCustomerId }); }); }
{ const ne = document.getElementById('customer-new-est'); if (ne) ne.addEventListener('click', () => { if (activeCustomerId) newInvoice({ est: true, customerId: activeCustomerId }); }); }
const customerInvoicesBtn = document.getElementById('customer-invoices-btn');
if (customerInvoicesBtn) customerInvoicesBtn.addEventListener('click', () => {
  const id = activeCustomerId;
  if (!id || !canViewAllRole()) return;
  invSearch = `"${customerCrumbLabel(id)}"`;
  const inp = document.getElementById('invoices-search');
  if (inp) inp.value = invSearch;
  showInvoices();
  refreshSearchClears();
});
// Customer ⋯ → See hours (v2026.10.03-2017): the Hours chart for this customer, from the
// oldest hours ever entered on one of their jobs to today, Who = Everyone.
const customerHoursBtn = document.getElementById('customer-hours-btn');
if (customerHoursBtn) customerHoursBtn.addEventListener('click', async () => {
  const id = activeCustomerId;
  if (!id || !(isAdminRole() || isBookkeeperRole())) return;
  const name = customerCrumbLabel(id);
  await Storage.fetchCustomerJobs(id);
  const dates = Storage.listJobs()
    .filter(j => j.customerId === id && !j.noWork && j.date && jobCrew(j).some(c => c.hours > 0))
    .map(j => j.date).sort();
  if (!dates.length) { showActionToast(`No hours recorded for ${name} yet`, null, 3500); return; }
  // The customer's "job started" date wins when set (v2026.10.03-2042)
  const started = Storage.getCustomerHours(id).started;
  if (iifFromDate) iifFromDate.value = started || dates[0];
  if (iifToDate) iifToDate.value = ymd(new Date());
  setIifEmpSel(null);
  setIifCustSel(name);
  showHoursView();
});
// Customer ⋯ → Job started… (v2026.10.03-2042): the date this customer's hours count from —
// for their own My hours and for See hours. Admin only.
(() => {
  const btn = document.getElementById('customer-jobstart-btn');
  const modal = document.getElementById('job-start-modal');
  if (!btn || !modal) return;
  const input = document.getElementById('job-start-date');
  let forId = null;
  const close = () => { modal.hidden = true; };
  btn.addEventListener('click', () => {
    if (!activeCustomerId || !isAdminRole()) return;
    forId = activeCustomerId;
    document.getElementById('job-start-title').textContent = `Job started · ${customerCrumbLabel(forId)}`;
    input.value = Storage.getCustomerHours(forId).started || '';
    modal.hidden = false;
  });
  document.getElementById('job-start-save').addEventListener('click', async () => {
    if (!forId) return;
    close();
    await Storage.setCustomerHours(forId, { started: input.value || '' });
    if (typeof renderCustomerLinks === 'function') renderCustomerLinks();
  });
  document.getElementById('job-start-clear').addEventListener('click', async () => {
    if (!forId) return;
    close();
    await Storage.setCustomerHours(forId, { started: '' });
    if (typeof renderCustomerLinks === 'function') renderCustomerLinks();
  });
  document.getElementById('job-start-close').addEventListener('click', close);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
})();
// COPY CUSTOMER (v2026.12.04-2336): a new customer carrying only this one's default note (name,
// address, details), opened straight away to edit. Same new-record flow as the +,
// so Cancel throws the copy away.
const customerCopyBtn = document.getElementById('customer-copy-btn');
if (customerCopyBtn) customerCopyBtn.addEventListener('click', () => {
  const fromId = activeCustomerId;
  if (!fromId || !isAdminRole()) return;
  const src = Storage.getDefaultNoteForCustomer(fromId);
  const { customer, defaultNote } = Storage.createCustomer();
  if (src && src.body) Storage.updateNote(defaultNote.id, src.body);
  activeCustomerId = customer.id;
  returnScreen = 'customer-notes';
  showEditor(Storage.getNote(defaultNote.id) || defaultNote, 'note');
  pendingNewRecord = { kind: 'customer', id: customer.id, noteId: defaultNote.id, origin: 'customers' };
  updateCancelBtn();
  focusNewTitle();
  // The way back (v2026.12.09-1345): the copy goes completely — not to Trash — and you land on the
  // customer you copied from.
  const copyId = customer.id, noteId = defaultNote.id;
  showActionToast('Customer copied — tap to undo', async () => {
    if (currentId === noteId) {
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      pendingNewRecord = null;
      currentId = null; currentType = null; currentIsDefault = false;
      resetUndo();
      clearCompiledState();
    }
    Storage.deleteCustomer(copyId);
    await Storage.purgeFromTrash('customer', copyId);
    refreshTrashUi();
    if (Storage.getCustomer(fromId)) showCustomerNotes(fromId); else showCustomers();
  });
});
const customerDeleteBtn = document.getElementById('customer-delete-btn');
if (customerDeleteBtn) customerDeleteBtn.addEventListener('click', async () => {
  const id = activeCustomerId;
  if (!id || !isAdminRole()) return;
  const name = (customerCrumbLabel(id) || '').trim() || 'this customer';
  // The default note always exists, so "and 1 note" would be noise on an empty
  // customer; only mention notes when there are extra ones to lose.
  const extra = Storage.listNotesByCustomer(id).filter(n => !n.isDefault && !n.deletedAt).length;
  const alsoNotes = extra === 1 ? ' and their 1 other note' : (extra ? ` and their ${extra} other notes` : '');
  // No question (v2026.10.03-1909): to Trash at once — with their notes — and an undo
  // bubble. restoreFromTrash brings back exactly the notes trashed WITH them.
  // Leave the customer FIRST (v2026.12.04-2336): deleting while still on their screen made the
  // redraw reopen it, and that said "Not found".
  activeCustomerId = null;
  showCustomers();
  Storage.deleteCustomer(id);
  refreshTrashUi();
  showActionToast(`“${name}”${alsoNotes} moved to Trash — tap to undo`, async () => {
    await Storage.restoreFromTrash('customer', id);
    refreshTrashUi();
  });
});

titleInput.addEventListener('input', scheduleSave);
// A customer's name IS its default note's title, so this is where a duplicate
// customer is usually born — the + FAB opens a blank record and you type a
// name that already exists. Said ONCE, on leaving the field rather than while
// typing, and only when the name has settled: a hint that fires on every
// keystroke is one people learn to ignore. (v2026.09.21-2312)
let lastDupeTitleWarned = '';
titleInput.addEventListener('blur', () => {
  if (currentType !== 'note' || !currentIsDefault || !currentId) return;
  const name = titleInput.value.trim();
  if (!name || normaliseName(name) === normaliseName(lastDupeTitleWarned)) return;
  const mine = Storage.getNote(currentId);
  const selfName = mine && mine.customerId ? Storage.getCustomerNameSnapshot(mine.customerId) : null;
  const hits = similarNames(name, allCustomerNames(), { limit: 2, self: selfName });
  if (!hits.length) return;
  lastDupeTitleWarned = name;
  showEditorToast(`You already have: ${hits.join(', ')}`);
});
bodyInput.addEventListener('input', scheduleSave);

checkboxBtn.addEventListener('click', () => {
  if (isReadOnlyRole()) return; // view-only
  if (!currentId) return;
  toggleCheckboxOnSelection();
});

function formatDateForInsert(d) {
  return d.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
}
function insertDateAtCursor(dateStr) {
  if (!currentId) return;
  pushUndo();
  undoLastRunType = null;
  const pos = bodyInput.selectionStart ?? bodyInput.value.length;
  const value = bodyInput.value;
  bodyInput.value = value.substring(0, pos) + dateStr + value.substring(pos);
  const newPos = pos + dateStr.length;
  bodyInput.selectionStart = bodyInput.selectionEnd = newPos;
  bodyInput.focus();
  scheduleSave();
}
function closeMoreDropdown() { if (editorMoreDropdown) editorMoreDropdown.hidden = true; }
function toggleMoreDropdown() {
  if (!editorMoreDropdown) return;
  editorMoreDropdown.hidden = !editorMoreDropdown.hidden;
}
if (editorMoreBtn) editorMoreBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  updatePinBtn();   // v2026.12.07-0808
  toggleMoreDropdown();
});
const pinNoteBtn = document.getElementById('pin-note-btn');
if (pinNoteBtn) pinNoteBtn.addEventListener('click', () => { if (currentId && currentType === 'note') toggleNotePin(currentId); });
// Close dropdown when any item inside it is clicked
// Exception: the date row holds the native picker — leave the menu open under
// it, or the input the wheel is anchored to disappears mid-gesture.
if (editorMoreDropdown) editorMoreDropdown.addEventListener('click', (e) => {
  if (e.target.closest('#date-picker-btn')) return;
  closeMoreDropdown();
});
// v2026.09.30-2316: tapping the invisible date box only opens a picker on iOS. Android
// and desktop Chrome just focus it (desktop opens the picker from its icon
// alone). Where showPicker() exists and this isn't iOS, the ROW opens the
// picker instead and the box stops catching taps.
const IS_IOS = /iP(hone|ad|od)/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const datePickerRow = document.getElementById('date-picker-btn');
if (datePickerInput && datePickerRow && !IS_IOS && typeof datePickerInput.showPicker === 'function') {
  datePickerInput.style.pointerEvents = 'none';
  datePickerRow.addEventListener('click', () => {
    datePickerInput.value = '';
    try { datePickerInput.showPicker(); }
    catch (e) { datePickerInput.focus(); datePickerInput.click(); }
  });
}
// Start every pick from empty, so a value left over from last time can't be
// re-committed by a dismissal.
if (datePickerInput) datePickerInput.addEventListener('pointerdown', () => {
  datePickerInput.value = '';
});

datePickerInput.addEventListener('change', () => {
  if (!datePickerInput.value) return;
  const [y, m, d] = datePickerInput.value.split('-').map(Number);
  insertDateAtCursor(formatDateForInsert(new Date(y, m - 1, d)));
  datePickerInput.value = '';
  closeMoreDropdown();
});
document.addEventListener('click', (e) => {
  if (editorMoreDropdown && !editorMoreDropdown.hidden) {
    if (!editorMoreDropdown.contains(e.target) && e.target !== editorMoreBtn) closeMoreDropdown();
  }
});

const highlightEl = document.getElementById('editor-body-highlight');

function renderHighlights() {
  if (!highlightEl) return;
  const term = noteSearchInput.value;
  const body = bodyInput.value;
  // Only highlight body matches (title matches are shown via selection on the title input)
  const bodyMatches = searchMatches.filter(m => !m.inTitle);
  if (!term || bodyMatches.length === 0) {
    highlightEl.innerHTML = '';
    return;
  }
  let html = '';
  let last = 0;
  bodyMatches.forEach((m, idx) => {
    // searchIndex may point to a title match — find the current body match index
    const globalIdx = searchMatches.indexOf(m);
    html += escapeHtml(body.substring(last, m.start));
    const cls = globalIdx === searchIndex ? 'current-match' : '';
    html += `<mark class="${cls}">${escapeHtml(body.substring(m.start, m.end))}</mark>`;
    last = m.end;
  });
  html += escapeHtml(body.substring(last));
  highlightEl.innerHTML = html;
  highlightEl.scrollTop = bodyInput.scrollTop;
}

function findMatches(term) {
  searchMatches = [];
  if (!term) return;
  const termLower = term.toLowerCase();
  // Search title
  const title = titleInput.value;
  const titleLower = title.toLowerCase();
  let i = 0;
  while ((i = titleLower.indexOf(termLower, i)) !== -1) {
    searchMatches.push({ start: i, end: i + term.length, inTitle: true });
    i += Math.max(term.length, 1);
  }
  // Search body
  const body = bodyInput.value;
  const bodyLower = body.toLowerCase();
  i = 0;
  while ((i = bodyLower.indexOf(termLower, i)) !== -1) {
    searchMatches.push({ start: i, end: i + term.length, inTitle: false });
    i += Math.max(term.length, 1);
  }
}
function updateSearchCount() {
  if (!noteSearchInput.value) noteSearchCount.textContent = '';
  else if (searchMatches.length === 0) noteSearchCount.textContent = '0';
  else noteSearchCount.textContent = `${searchIndex + 1}/${searchMatches.length}`;
  // Prev/next arrows only make sense with an active search and 2+ hits
  const showNav = !!noteSearchInput.value && searchMatches.length > 1;
  searchPrevBtn.style.display = showNav ? '' : 'none';
  searchNextBtn.style.display = showNav ? '' : 'none';
}
function gotoMatch(index) {
  if (searchMatches.length === 0) { updateSearchCount(); renderHighlights(); return; }
  const n = searchMatches.length;
  searchIndex = ((index % n) + n) % n;
  const m = searchMatches[searchIndex];
  updateSearchCount();
  renderHighlights();
  if (m.inTitle) {
    // Don't focus the title (would raise the mobile keyboard) — flash it instead
    titleInput.classList.add('search-hit-flash');
    setTimeout(() => titleInput.classList.remove('search-hit-flash'), 800);
    bodyInput.scrollTop = 0;
    if (highlightEl) highlightEl.scrollTop = 0;
  } else {
    bodyInput.setSelectionRange(m.start, m.end);
    // The highlight overlay mirrors the text exactly (wrapping included), so the
    // current match's real position centers the scroll accurately.
    const mark = highlightEl ? highlightEl.querySelector('mark.current-match') : null;
    if (mark) {
      const target = mark.offsetTop - (bodyInput.clientHeight / 2) + (mark.offsetHeight / 2);
      bodyInput.scrollTop = Math.max(0, target);
      highlightEl.scrollTop = bodyInput.scrollTop;
    }
  }
}
function resetNoteSearch() {
  noteSearchInput.value = '';
  searchMatches = [];
  searchIndex = 0;
  updateSearchCount();
  renderHighlights();
  refreshSearchClears();
}
noteSearchInput.addEventListener('input', () => {
  findMatches(noteSearchInput.value);
  if (searchMatches.length > 0) gotoMatch(0);
  else { updateSearchCount(); renderHighlights(); }
});

bodyInput.addEventListener('scroll', () => {
  if (highlightEl) highlightEl.scrollTop = bodyInput.scrollTop;
});
noteSearchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); gotoMatch(searchIndex + (e.shiftKey ? -1 : 1)); }
  else if (e.key === 'Escape') { e.preventDefault(); resetNoteSearch(); }
});
// Arrow navigation dismisses the keyboard (blur) — it stays down until a text field is tapped again
searchPrevBtn.addEventListener('click', () => { gotoMatch(searchIndex - 1); noteSearchInput.blur(); });
searchNextBtn.addEventListener('click', () => { gotoMatch(searchIndex + 1); noteSearchInput.blur(); });
bodyInput.addEventListener('input', () => {
  if (noteSearchInput.value) {
    findMatches(noteSearchInput.value);
    if (searchIndex >= searchMatches.length) searchIndex = Math.max(0, searchMatches.length - 1);
    updateSearchCount();
  }
});

// Whether the textarea was already focused BEFORE this tap (pointerdown fires
// before focus) — used to decide whether the keyboard should come up.
let bodyWasFocusedBeforeTap = false;
bodyInput.addEventListener('pointerdown', () => {
  bodyWasFocusedBeforeTap = document.activeElement === bodyInput;
  bodyHadSelection = bodyInput.selectionStart !== bodyInput.selectionEnd;   // v2026.12.09-1345
});
// SELECTING TEXT NEVER TICKS A BOX (v2026.12.09-1345): a tap while text was selected, or just after a
// selection changed (dragging its handles), only moves the caret.
let bodyHadSelection = false;
let bodySelChangedAt = 0;
document.addEventListener('selectionchange', () => {
  if (document.activeElement === bodyInput && bodyInput.selectionStart !== bodyInput.selectionEnd) bodySelChangedAt = Date.now();
});

// The readonly trick: a readonly textarea can still be tapped (caret moves)
// but never raises the mobile keyboard. On touch devices we flip it readonly
// for the duration of the tap; the click handler then either keeps it that way
// (checkbox tap → no keyboard) or restores + refocuses (normal tap → keyboard).
let bodyTempReadonly = false;
let bodyReadonlyTimer = null;
// A LONG PRESS KEEPS ITS COPY MENU (v2026.12.16-0251). The tap-without-keyboard trick makes a box
// read-only for 0.7 s; a long press outlasts that, and switching the box back to editable
// while text was being selected closed the select/copy menu. Now it waits until the finger
// is up and nothing is selected in the box.
var pointerIsDown = false;
document.addEventListener('pointerdown', () => { pointerIsDown = true; }, true);
['pointerup', 'pointercancel'].forEach(t => document.addEventListener(t, () => { pointerIsDown = false; }, true));
function holdBusy(el) {
  return pointerIsDown || (document.activeElement === el && el.selectionStart !== el.selectionEnd);
}
function restoreBodyWhenFree() {
  bodyReadonlyTimer = null;
  if (holdBusy(bodyInput)) { bodyReadonlyTimer = setTimeout(restoreBodyWhenFree, 250); return; }
  restoreBodyEditable();
}
function restoreBodyEditable() {
  if (!bodyTempReadonly) return;
  bodyTempReadonly = false;
  if (!isReadOnlyRole() && currentType !== null) bodyInput.readOnly = false;
  if (bodyReadonlyTimer) { clearTimeout(bodyReadonlyTimer); bodyReadonlyTimer = null; }
}
bodyInput.addEventListener('touchstart', () => {
  if (isReadOnlyRole() || bodyInput.readOnly) return;
  // Skip the trick whenever the keyboard is ALREADY UP.
  //
  // The trick exists to stop a checkbox tap RAISING the keyboard. If it's
  // already up there is nothing to prevent, and applying it can only do harm:
  // making a focused field readonly mid-session dismisses the keyboard on iOS
  // (v2026.08.02-1433, when typing a title and then tapping the body lost it).
  //
  // ASK THE KEYBOARD, NOT THE FOCUS (v2026.08.02-1823). This used to test
  // `activeElement === bodyInput || titleInput` as a stand-in for "keyboard is
  // up", and the two are not the same thing. Dismissing the keyboard with
  // Android's back button, iOS's Done key or a swipe-down leaves the field
  // FOCUSED with the keyboard gone; the guard then skipped the trick and the
  // tap brought the keyboard back — the exact behaviour the trick exists to
  // prevent. The backup blur below was conditioned on the same stale
  // assumption, so it didn't fire either.
  //
  // keyboardIsUp() measures occupancy instead, reusing the heuristics
  // keyboardInset already had to work out for --kb-inset.
  if (keyboardIsUp()) return;
  bodyTempReadonly = true;
  bodyInput.readOnly = true;
  // Safety net: a tap that never becomes a click (scroll/drag) must not leave
  // the note stuck readonly.
  if (bodyReadonlyTimer) clearTimeout(bodyReadonlyTimer);
  bodyReadonlyTimer = setTimeout(restoreBodyWhenFree, 700);
}, { passive: true });

bodyInput.addEventListener('click', () => {
  if (isReadOnlyRole()) { restoreBodyEditable(); return; } // view-only
  const value = bodyInput.value;
  const pos = bodyInput.selectionStart;
  const lineStart = pos == null ? -1 : lineStartAt(value, pos);
  const col = pos == null ? -1 : pos - lineStart;
  const head = lineStart < 0 ? '' : value.substring(lineStart, lineStart + 2);
  // An EMPTY checkbox line is only two characters long, so every tap on it
  // lands "on the box" — tapping to type would tick the item instead. Skip the
  // toggle when there's no text yet and just place the cursor.
  let lineEnd = lineStart < 0 ? -1 : value.indexOf('\n', lineStart);
  if (lineEnd === -1) lineEnd = value.length;
  const lineHasText = lineStart >= 0 && value.substring(lineStart + 2, lineEnd).trim() !== '';
  let replacement = null;
  const selecting = bodyHadSelection || bodyInput.selectionStart !== bodyInput.selectionEnd || Date.now() - bodySelChangedAt < 700;
  bodyHadSelection = false;
  if (col >= 0 && col <= 2 && lineHasText && !selecting) {
    if (head === '☐ ') replacement = '☑ ';
    else if (head === '☑ ') replacement = '☐ ';
  }

  if (!replacement) {
    // Normal tap to edit — restore editability and refocus within the same
    // gesture so the keyboard opens with the caret where the user tapped.
    if (bodyTempReadonly) {
      const caret = pos;
      restoreBodyEditable();
      bodyInput.blur();
      bodyInput.focus();
      if (caret != null) bodyInput.setSelectionRange(caret, caret);
    }
    return;
  }

  pushUndo(); // one undo step covers the toggle AND its sink-to-bottom
  undoLastRunType = null;
  bodyInput.value = value.substring(0, lineStart) + replacement + value.substring(lineStart + 2);
  bodyInput.selectionStart = bodyInput.selectionEnd = pos;
  sinkCheckedLines(pos);
  // Checkbox tap: keep the keyboard away. The textarea stays readonly for this
  // gesture (restored right after), and we blur as a second line of defense.
  const wasTemp = bodyTempReadonly;
  restoreBodyEditable();
  if (!bodyWasFocusedBeforeTap || wasTemp) bodyInput.blur();
  scheduleSave();
});

// ---------- undo (note body only) ----------
// Custom stack — programmatic edits (checkboxes, sink, date insert) wipe the
// browser's native undo, so the app keeps its own. One snapshot per word typed
// or per action; capped at 100; cleared per note and on remote changes.
const undoBtn = document.getElementById('undo-btn');
const redoBtn = document.getElementById('redo-btn');
const editorToast = document.getElementById('editor-toast');
let undoStack = [];
let redoStack = [];
let undoLastRunType = null;
let lastKnownRemoteBody = null; // body as last loaded/saved — detects remote edits
let editorToastTimer = null;

function updateUndoBtn() {
  if (undoBtn) undoBtn.disabled = undoStack.length === 0;
  if (redoBtn) redoBtn.disabled = redoStack.length === 0;
}
function resetUndo() { undoStack = []; redoStack = []; undoLastRunType = null; updateUndoBtn(); }

// Leaving a note used to throw its undo history away, so stepping out and
// straight back in lost it. The stack is now parked for the note you just
// left — ONE note, replaced on every exit, so opening anything else drops it.
//
// The body check on restore is the load-bearing part, not a nicety. Undo
// restores whole-text snapshots and the app is last-write-wins; if the note
// changed while it was closed (another device, another person), replaying a
// snapshot from before that change would silently erase it. That's the same
// reason an open note's undo clears when a sync touches it. Body only, because
// the stack only ever covered the body.
let undoStash = null;
function stashUndoForNote() {
  // Storage.getNote guards the emptied-note case: leaving a note with nothing
  // in it DELETES it a few lines above this call, and parking a stack for a
  // record that no longer exists is just litter.
  if (currentType === 'note' && currentId && undoStack.length && Storage.getNote(currentId)) {
    undoStash = { id: currentId, undo: undoStack, redo: redoStack, body: bodyInput.value };
  } else {
    undoStash = null;
  }
}
// True when the parked stack was handed back, so the caller skips resetUndo.
function restoreUndoForNote(record, type) {
  const s = undoStash;
  undoStash = null;                        // one-shot; exiting again re-parks it
  if (!s || type !== 'note' || record.id !== s.id) return false;
  if (splitTitleAndBody(record.body || '').body !== s.body) return false;
  undoStack = s.undo;
  redoStack = s.redo;
  undoLastRunType = null;                  // a fresh run starts on the next key
  updateUndoBtn();
  return true;
}
function snapshotState() {
  return { text: bodyInput.value, selStart: bodyInput.selectionStart, selEnd: bodyInput.selectionEnd };
}
function pushUndo() {
  if (!currentId) return;
  undoStack.push(snapshotState());
  if (undoStack.length > 100) undoStack.shift();
  redoStack = []; // a new edit discards the redo branch
  updateUndoBtn();
}
function showEditorToast(msg) {
  if (!editorToast) return;
  editorToast.textContent = msg;
  editorToast.hidden = false;
  if (editorToastTimer) clearTimeout(editorToastTimer);
  editorToastTimer = setTimeout(() => { editorToast.hidden = true; }, 3000);
}
// A bubble you can TAP (v2026.10.03-1749) — the alternative to stopping the work with a
// question. Says what just happened and offers the way back; ignore it and it
// goes. One at a time: a new one replaces the last.
let actionToastTimer = null;
// HOLD THE + (v2026.11.30-2325): a long press selected the "+" or opened the browser's
// press-and-hold menu, and letting go did nothing. Now letting go is a tap. If the
// browser sends its own click too, the second one is dropped so nothing opens twice.
document.querySelectorAll('.fab').forEach(btn => {
  let downAt = 0, firedAt = 0, held = false;
  btn.addEventListener('pointerdown', () => { downAt = Date.now(); held = false; });
  btn.addEventListener('contextmenu', (e) => { e.preventDefault(); held = true; });
  const release = (x, y) => {
    if (Date.now() - firedAt < 700) return;                // pointerup and touchend both came
    if (!held && Date.now() - downAt < 450) return;        // an ordinary tap: the browser clicks
    held = false;
    const r = btn.getBoundingClientRect();
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) return;   // slid off: no tap
    firedAt = Date.now();
    btn.click();
  };
  btn.addEventListener('pointerup', (e) => release(e.clientX, e.clientY));
  btn.addEventListener('touchend', (e) => { const t = e.changedTouches[0]; if (t) release(t.clientX, t.clientY); });
  btn.addEventListener('click', (e) => {
    if (e.isTrusted && Date.now() - firedAt < 700) { e.stopImmediatePropagation(); e.preventDefault(); }
  }, true);
});
function showActionToast(msg, onTap, ms = 5000) {
  const el = document.getElementById('action-toast');
  if (!el) return;
  el.textContent = msg;
  el.onclick = () => {
    clearTimeout(actionToastTimer);
    el.hidden = true;
    el.onclick = null;
    if (onTap) onTap();
  };
  el.hidden = false;
  clearTimeout(actionToastTimer);
  actionToastTimer = setTimeout(() => { el.hidden = true; el.onclick = null; }, ms);
}
function restoreSnapshot(snap) {
  bodyInput.value = snap.text;
  const s = snap.selStart == null ? snap.text.length : snap.selStart;
  const e = snap.selEnd == null ? snap.text.length : snap.selEnd;
  bodyInput.setSelectionRange(s, e);
  undoLastRunType = null;
  updateUndoBtn();
  // The input event refreshes search highlights and schedules the save
  bodyInput.dispatchEvent(new Event('input', { bubbles: true }));
}
function doUndo() {
  if (!undoStack.length || !currentId) return;
  const snap = undoStack.pop();
  redoStack.push(snapshotState());
  restoreSnapshot(snap);
}
function doRedo() {
  if (!redoStack.length || !currentId) return;
  const snap = redoStack.pop();
  undoStack.push(snapshotState());
  if (undoStack.length > 100) undoStack.shift();
  restoreSnapshot(snap);
}

// ---------- autocorrect newline repair ----------
// Accepting a keyboard suggestion fires inputType 'insertReplacementText'. On
// Android the range the keyboard asks to replace sometimes runs one character
// past the word, and mid-paragraph that character is the line break — so the
// next line jumps up into the current one. Replacing a word must never change
// how many line breaks the note has, so when one goes missing we put it back.
//
// Exported shape kept pure and testable: given the text before and after, it
// returns the repaired text and where the caret belongs, or null when the edit
// was legitimate.
function repairReplacementNewlines(prev, next, caret) {
  const lost = (prev.split('\n').length - 1) - (next.split('\n').length - 1);
  if (lost <= 0) return null;
  // Narrow the edit to the part that actually differs.
  let p = 0;
  const max = Math.min(prev.length, next.length);
  while (p < max && prev[p] === next[p]) p++;
  let s = 0;
  while (s < max - p && prev[prev.length - 1 - s] === next[next.length - 1 - s]) s++;
  const removed = prev.slice(p, prev.length - s);
  let inserted = next.slice(p, next.length - s);
  if (!inserted) return null;                                  // a deletion, not a replacement
  if (!removed.includes('\n') || inserted.includes('\n')) return null;
  // The keyboard usually substitutes a space for the break it swallowed
  // ("teh\n" becomes "the "). Drop those, or the restored line ends in spaces.
  const trailingSpaces = inserted.length - inserted.replace(/ +$/, '').length;
  const strip = Math.min(lost, trailingSpaces);
  if (strip > 0) inserted = inserted.slice(0, inserted.length - strip);
  const end = p + inserted.length;
  return {
    text: next.slice(0, p) + inserted + '\n'.repeat(lost) + next.slice(p + inserted.length + strip),
    caret: (caret == null ? end : Math.min(caret, end)),
  };
}

// (v2026.09.30-2053) Android does not only use 'insertReplacementText'. Gboard and others
// usually deliver a suggestion as a COMPOSITION (insertCompositionText, then
// compositionend) or a plain insertText, and those swallowed the line break at
// the end of a line unrepaired. So: snapshot before any insert, and for a
// composition keep the snapshot from where it STARTED and repair once it ends,
// since rewriting the value mid-composition would fight the keyboard.
//
// A break you remove on purpose is left alone: typing over a selection that
// spans lines starts with a selection containing '\n', and then no snapshot is
// taken at all.
const REPAIR_TYPES = new Set(['insertReplacementText', 'insertText', 'insertCompositionText']);
// Pasting "☐ item" onto a line that already starts with a box gave "☐ ☐ item".
// v2026.09.30-2250 caught only the 'paste' event, which keyboard clipboards
// (Gboard, iOS suggestions) never fire — they insert as plain input. So
// (v{V}) check AFTER any multi-character insert instead: remember which line
// it started on, and if that line now opens with two boxes, drop the line's
// own one and keep the pasted one. Any spacing between them is tolerated.
const DOUBLE_BOX_RE = /^[☐☑][  \t]+(?=[☐☑][  ])/;
const PASTE_TYPES = new Set(['insertFromPaste', 'insertFromDrop', 'insertText', 'insertReplacementText']);
let pasteLineStart = null;
bodyInput.addEventListener('beforeinput', (e) => {
  pasteLineStart = null;
  if (!PASTE_TYPES.has(e.inputType)) return;
  // Single typed characters are left alone; e.data is null for a real paste.
  if (e.inputType === 'insertText' && e.data != null && e.data.length < 2) return;
  const pos = bodyInput.selectionStart;
  pasteLineStart = lineStartAt(bodyInput.value, pos);
});
bodyInput.addEventListener('input', () => {
  if (pasteLineStart === null) return;
  const ls = pasteLineStart;
  pasteLineStart = null;
  const m = DOUBLE_BOX_RE.exec(bodyInput.value.slice(ls));
  if (!m) return;
  const cut = m[0].length;
  const caret = bodyInput.selectionStart;
  bodyInput.value = bodyInput.value.slice(0, ls) + bodyInput.value.slice(ls + cut);
  const c = caret > ls ? Math.max(ls, caret - cut) : caret;
  bodyInput.setSelectionRange(c, c);
  scheduleSave();
});
let replacementPrev = null;   // text as it stood just before a suggestion landed
let compositionPrev = null;   // text as it stood when the current composition began
function selectionHasBreak() {
  const a = bodyInput.selectionStart, b = bodyInput.selectionEnd;
  return a != null && b != null && a !== b && bodyInput.value.slice(a, b).includes('\n');
}
function applyNewlineRepair(prev) {
  const fix = repairReplacementNewlines(prev, bodyInput.value, bodyInput.selectionStart);
  if (!fix) return;
  // No pushUndo here: beforeinput already snapshotted this as a chunk edit, so
  // the suggestion and its repair undo together as one step.
  bodyInput.value = fix.text;
  bodyInput.setSelectionRange(fix.caret, fix.caret);
  scheduleSave();
}
bodyInput.addEventListener('compositionstart', () => {
  compositionPrev = selectionHasBreak() ? null : bodyInput.value;
});
bodyInput.addEventListener('compositionend', () => {
  const prev = compositionPrev;
  compositionPrev = null;
  if (prev === null) return;
  // After the final input event of the composition has landed.
  setTimeout(() => applyNewlineRepair(prev), 0);
});
bodyInput.addEventListener('beforeinput', (e) => {
  replacementPrev = (REPAIR_TYPES.has(e.inputType) && !e.isComposing && !selectionHasBreak())
    ? bodyInput.value : null;
});
bodyInput.addEventListener('input', (e) => {
  if (e.isComposing || !REPAIR_TYPES.has(e.inputType) || replacementPrev === null) return;
  const prev = replacementPrev;
  replacementPrev = null;
  applyNewlineRepair(prev);
});

// Typing granularity: snapshot at word boundaries, on insert/delete direction
// changes, and before chunk operations (paste, newline, autocorrect).
bodyInput.addEventListener('beforeinput', (e) => {
  if (!currentId) return;
  const t = e.inputType || '';
  const isDelete = t.startsWith('delete');
  const isChunk = t === 'insertFromPaste' || t === 'insertFromDrop'
    || t === 'insertReplacementText' || t === 'insertParagraph' || t === 'insertLineBreak';
  const wordBoundary = t === 'insertText' && e.data != null && /\s/.test(e.data);
  const runType = isDelete ? 'del' : 'ins';
  if (undoStack.length === 0 || isChunk || wordBoundary || runType !== undoLastRunType) pushUndo();
  undoLastRunType = runType;
});

if (undoBtn) {
  // pointerdown preventDefault: don't steal focus (keyboard stays as-is)
  undoBtn.addEventListener('pointerdown', (e) => e.preventDefault());
  undoBtn.addEventListener('click', doUndo);
}
if (redoBtn) {
  redoBtn.addEventListener('pointerdown', (e) => e.preventDefault());
  redoBtn.addEventListener('click', doRedo);
}

// Desktop shortcuts route to our stacks (the native ones are unreliable here):
// Ctrl/Cmd+Z = undo, Ctrl/Cmd+Shift+Z or Ctrl+Y = redo
bodyInput.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey)) return;
  const k = e.key.toLowerCase();
  if (k === 'z' && !e.shiftKey) { e.preventDefault(); doUndo(); }
  else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); doRedo(); }
});

// ---------- move checked items to paragraph bottom (per-device setting) ----------
function getMoveCheckedToBottom() { return localStorage.getItem('na-move-checked') === '1'; }

// If the setting is on, sink ☑ lines to the bottom of the paragraph containing
// `pos` (stable order otherwise). Paragraph bounds are blank lines and — in the
// compiled aggregator editor — ━━ section headers, so lines never cross into a
// neighboring section. The cursor follows the line it was on.
function sinkCheckedLines(pos) {
  if (!getMoveCheckedToBottom()) return;
  const lines = bodyInput.value.split('\n');
  // Locate the line containing pos, and the offset within it
  let idx = 0, off = 0, run = 0;
  for (let i = 0; i < lines.length; i++) {
    if (pos <= run + lines[i].length) { idx = i; off = pos - run; break; }
    run += lines[i].length + 1;
    idx = i;
    off = lines[i].length;
  }
  const isBoundary = l => l.trim() === '' || compiledHeaderRe.test(l);
  if (isBoundary(lines[idx])) return;
  let start = idx;
  while (start > 0 && !isBoundary(lines[start - 1])) start--;
  let end = idx;
  while (end + 1 < lines.length && !isBoundary(lines[end + 1])) end++;
  const para = lines.slice(start, end + 1).map((text, i) => ({ text, orig: start + i }));
  const checkedRe = /^☑ /;
  const sorted = para.filter(p => !checkedRe.test(p.text)).concat(para.filter(p => checkedRe.test(p.text)));
  if (sorted.every((p, i) => p.orig === start + i)) return; // already in order
  const newLines = lines.slice(0, start).concat(sorted.map(p => p.text), lines.slice(end + 1));
  // The cursor stays put: same line NUMBER and column as before the sink (the
  // line that slid up now sits under the cursor) — no focus/scroll jump.
  let newPos = 0;
  for (let i = 0; i < idx; i++) newPos += newLines[i].length + 1;
  newPos += Math.min(off, newLines[idx].length);
  bodyInput.value = newLines.join('\n');
  bodyInput.selectionStart = bodyInput.selectionEnd = newPos;
}

// Start of the line holding `pos`. At pos 0, lastIndexOf('\n', -1) still checks
// index 0, so a note starting with a blank line gave 1 — past the cursor — and the
// checkbox button turned that line into two boxed rows (v2026.10.15-2210).
function lineStartAt(value, pos) {
  return pos > 0 ? value.lastIndexOf('\n', pos - 1) + 1 : 0;
}
function toggleCheckboxOnSelection() {
  pushUndo();
  undoLastRunType = null;
  const value = bodyInput.value;
  const selStart = bodyInput.selectionStart;
  const selEnd = bodyInput.selectionEnd;
  const lineStart = lineStartAt(value, selStart);
  let probe = selEnd;
  if (selEnd > selStart && value[selEnd - 1] !== '\n') probe = selEnd - 1;
  let lineEnd = value.indexOf('\n', probe);
  if (lineEnd === -1) lineEnd = value.length;
  const block = value.substring(lineStart, lineEnd);
  const lines = block.split('\n');
  const checkboxRe = /^[☐☑] /;
  const allHave = lines.every(l => checkboxRe.test(l));
  const newLines = allHave
    ? lines.map(l => l.replace(checkboxRe, ''))
    : lines.map(l => checkboxRe.test(l) ? l : '☐ ' + l);
  const newBlock = newLines.join('\n');
  bodyInput.value = value.substring(0, lineStart) + newBlock + value.substring(lineEnd);
  if (selStart === selEnd) {
    const delta = allHave ? -2 : 2;
    bodyInput.selectionStart = bodyInput.selectionEnd = Math.max(lineStart, selStart + delta);
  } else {
    bodyInput.selectionStart = lineStart;
    bodyInput.selectionEnd = lineStart + newBlock.length;
  }
  sinkCheckedLines(bodyInput.selectionStart);
  bodyInput.focus();
  scheduleSave();
}

titleInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); bodyInput.focus(); }
});

bodyInput.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const val = bodyInput.value;
  const pos = bodyInput.selectionStart;
  const lineStart = lineStartAt(val, pos);
  const currentLine = val.substring(lineStart, pos);
  const prefixMatch = currentLine.match(/^([-–]\s|☐\s|☑\s)/);
  if (!prefixMatch) return;
  pushUndo(); // list auto-continue is one undo step
  undoLastRunType = null;
  // If the line is only the prefix (empty item), remove it and stop
  if (currentLine === prefixMatch[0]) {
    e.preventDefault();
    bodyInput.value = val.substring(0, lineStart) + val.substring(pos);
    bodyInput.selectionStart = bodyInput.selectionEnd = lineStart;
    scheduleSave();
    return;
  }
  e.preventDefault();
  // Always continue with ☐ (not ☑)
  const prefix = prefixMatch[0].startsWith('☑') ? '☐ ' : prefixMatch[0];
  const insert = '\n' + prefix;
  bodyInput.value = val.substring(0, pos) + insert + val.substring(pos);
  bodyInput.selectionStart = bodyInput.selectionEnd = pos + insert.length;
  scheduleSave();
});

// Where the record open in the editor was created from, so every exit path
// (back, popstate, Cancel, or discarding an empty new customer) returns there.
let newRecordOrigin = null;
// The last check before an empty customer is discarded: files live in
// IndexedDB, which is ASYNC, and commitAndCleanupEditor is not — its return
// value drives navigation on the spot. So the screen has already moved on by
// the time this decides, which is why both outcomes announce themselves.
//
// Files are per DEVICE, so the same empty customer can be discarded on a phone
// and kept on a desktop that holds a photo of the panel. That is how files work
// here, not something this check can reconcile.
//
// A failing IndexedDB is treated as "no files" — the same thing that happened
// before the check existed, rather than stranding empty records forever.
// (v2026.09.21-2327)
function discardEmptyCustomer(customerId) {
  const finish = () => {
    Storage.deleteCustomer(customerId);
    refreshTrashUi();
    showEditorToast('Empty customer discarded — it is in Trash.');
  };
  LocalFiles.list(customerId).then(recs => {
    if (recs && recs.length) {
      showEditorToast('Kept — this customer has files on this device.');
      return;
    }
    finish();
  }).catch(finish);
}

function commitAndCleanupEditor() {
  let cancelledCustomer = false;
  newRecordOrigin = pendingNewRecord ? pendingNewRecord.origin : null;
  if (currentType === 'compiled') {
    // Compiled aggregator note: flush the last save; never delete anything.
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    saveCompiledEdits();
    currentId = null;
    currentType = null;
    currentIsDefault = false;
    clearCompiledState();
    return false;
  }
  if (currentId) {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    commitSave();
    const composed = composeBody(titleInput.value, bodyInput.value);
    if (currentType === 'note') {
      if (currentIsDefault) {
        if (composed.trim() === '') {
          const note = Storage.getNote(currentId);
          // EMPTY means empty all through: no name, no details, no other notes
          // and no files (v2026.09.21-2327). It used to mean only "the name and
          // body are blank", which quietly deleted a real customer if you
          // cleared their name meaning to retype it and got distracted.
          const cid = note && note.customerId;
          const others = cid
            ? Storage.listNotesByCustomer(cid).filter(n => !n.isDefault).length
            : 0;
          if (cid && others === 0) {
            discardEmptyCustomer(cid);
            cancelledCustomer = true;
          }
        }
      } else if (composed.trim() === '') {
        Storage.deleteNote(currentId);
      }
    }
    // There is no `currentType === 'customer'` case. A customer is edited
    // THROUGH its default note (`isDefault`), handled above; nothing has called
    // showEditor with type 'customer' for a long time, and the branch that
    // deleted one here was unreachable. Removed v2026.09.21-2331.
    // `currentType` only ever holds 'note' or 'compiled'.
  }
  stashUndoForNote();     // park it before currentId/currentType are cleared
  currentId = null;
  currentType = null;
  currentIsDefault = false;
  resetUndo();
  lastKnownRemoteBody = null;
  pendingNewRecord = null;
  updateCancelBtn();
  return cancelledCustomer;
}

// Android/browser back button support
window.addEventListener('popstate', (e) => {
  // Navigating away with the system back button is you going off to do
  // something, same as tapping — but it isn't a tap, so the watcher won't see
  // it. Step aside and leave the resume pill.
  if (tutorialOverlay && !tutorialOverlay.hidden) pauseTutorial();
  // Our own history.back(), issued because a sheet was closed by its ✕ / a tap
  // outside / a Save. Consume it and do nothing — the screen must not move.
  if (modalBackSwallow > 0) { modalBackSwallow--; return; }
  // A sheet is open: this back press belongs to IT, because opening it pushed
  // its own history entry. Close the top one and leave the screen alone.
  if (modalStack.length) {
    const el = modalStack.pop();
    modalSyncing = true;            // don't let the observer echo this hide
    if (el.id === 'inv-preview') invPreviewClose(); else el.hidden = true;
    modalSyncing = false;
    if (el.id === 'trash-modal') renderTrashButton();
    return;
  }

  // An open ⋯ or + menu, or calendar search results (v2026.12.12-0006): Back closes them and the
  // screen stays. They have no history entry of their own (a menu item that navigates
  // would race it), so the entry Back just left is put back.
  if (closeMenusForBack() || calSearchBack()) {
    if (histPrev) { _pushState(histPrev, ''); histTop = histPrev; appHistoryDepth++; updateAppBackButtons(); }
    return;
  }

  // The floor (v2026.10.01-1846): reached from a sub-screen, go Home and rebuild Home on
  // top of it. Reached from Home, do nothing — the next Back leaves the app.
  if (e.state && e.state.screen === 'floor') {
    if (!listView.classList.contains('active')) {
      handlingPopstate = true;
      try {
        if (editorView.classList.contains('active')) commitAndCleanupEditor();
        showNotes();                       // stamps this entry 'home'…
      } finally { handlingPopstate = false; }
      _replaceState({ screen: 'floor' }, '');   // …so restore the floor
      _pushState({ screen: 'home' }, '');
      histTop = { screen: 'home' };
      appHistoryDepth = 0;
      updateAppBackButtons();
    }
    return;
  }

  handlingPopstate = true;
  const screen = e.state && e.state.screen;
  currentPopstateTarget = screen;

  // Lightbox and file gallery sit above everything — back closes them first.
  if (fileLightbox && !fileLightbox.hidden) {
    fileLightbox.hidden = true;
    resetLightboxZoom();
    lightboxRecId = null;
    fileLightboxImg.src = '';
    handlingPopstate = false; return;
  }
  if (galleryView && !galleryView.hidden) {
    closeFileGallery();
    handlingPopstate = false; return;
  }

  if (!screen) {
    // Bottom of the history stack (stateless entry). If we're not on the home
    // screen, show it (showNotes re-stamps this entry as home) instead of doing
    // nothing — otherwise the next back press exits the app from a sub-screen.
    if (!listView.classList.contains('active')) {
      if (editorView.classList.contains('active')) commitAndCleanupEditor();
      showNotes();
    }
    handlingPopstate = false;
    return;
  }

  // Editor check MUST come before screen === 'home' so cleanup always runs
  if (editorView.classList.contains('active')) {
    const cancelledCustomer = commitAndCleanupEditor();
    if (cancelledCustomer) {
      activeCustomerId = null;
      if (newRecordOrigin === 'home') goHome(); else showCustomers();
    } else if (newRecordOrigin === 'home') {
      goHome();
    } else {
      returnFromEditor();
    }
    newRecordOrigin = null;
    handlingPopstate = false; return;
  }

  if (screen === 'home') {
    showNotes();
    handlingPopstate = false; return;
  }

  // Section view → home
  if (sectionView && sectionView.classList.contains('active')) {
    showNotes(); handlingPopstate = false; return;
  }

  // Screen-based: if customer-notes is showing, always go to customers
  if (customerNotesView.classList.contains('active')) {
    const ret = customerNotesReturnTo;
    if (ret && ret.screen === 'aggregator' && ret.keyword) showAggregator(ret.keyword);
    else if (ret && ret.screen === 'home') showNotes();
    else showCustomers();
    handlingPopstate = false; return;
  }

  if (screen === 'editor') {
    if (!reopenRememberedNote(e.state)) returnFromEditor();   // v2026.10.28-0044
    handlingPopstate = false; return;
  }
  if (screen === 'customers') { showCustomers(); handlingPopstate = false; return; }
  if (screen === 'customer-notes') {
    // Back onto a customer that has since been deleted: just the list, no "Not found" (v2026.12.04-2336).
    if (e.state.customerId && Storage.getCustomer(e.state.customerId)) showCustomerNotes(e.state.customerId, e.state.returnTo);
    else showCustomers();
    handlingPopstate = false; return;
  }
  if (screen === 'aggregator') { showAggregator(e.state.keyword); handlingPopstate = false; return; }
  if (screen === 'orphans') { showOrphanNotes(); handlingPopstate = false; return; }
  if (screen === 'price') { showPriceTable(); handlingPopstate = false; return; }
  if (screen === 'hours') { showHoursView(); handlingPopstate = false; return; }
  if (screen === 'myhours') { showMyHours(); handlingPopstate = false; return; }
  if (screen === 'invoices') { showInvoices(); handlingPopstate = false; return; }
  if (screen === 'invoice') { openInvoice(e.state.id); handlingPopstate = false; return; }
  if (screen === 'calendar') { showCalendar(); handlingPopstate = false; return; }
  if (screen === 'calendar-day') { showCalendarDay(e.state.date); handlingPopstate = false; return; }
  if (screen === 'section') { showSection(e.state.key); handlingPopstate = false; return; }
  if (screen === 'settings') { showSettings(); handlingPopstate = false; return; }
  showNotes();
  handlingPopstate = false;
});

function closeMenusForBack() {   // v2026.12.12-0006
  const open = Array.from(document.querySelectorAll('.editor-more-dropdown, .fab-menu')).filter(m => !m.hidden);
  open.forEach(m => { m.hidden = true; });
  return open.length > 0;
}
function calSearchBack() {   // v2026.12.12-0006
  if (!calendarView || !calendarView.classList.contains('active') || !calSearchTerm.trim()) return false;
  clearCalSearch();
  return true;
}

// ---------- Cancel (discard a just-created note/customer) ----------
const editorCancelBtn = document.getElementById('editor-cancel-btn');
// Where a just-created record sits, for the breadcrumb. Crumb links already
// run commitAndCleanupEditor(), which discards an empty new record — so
// tapping Home mid-create behaves the same as Cancel.
function newRecordCrumbs(rec) {
  const crumbs = [{ label: 'Home', go: 'home' }];
  if (rec.kind === 'customer') {
    if (rec.origin === 'customers') crumbs.push({ label: 'Customers', go: 'customers' });
    crumbs.push({ label: 'New customer' });
  } else {
    if (rec.customerId && canViewAllRole()) {
      crumbs.push({ label: customerCrumbLabel(rec.customerId), go: 'customer', id: rec.customerId });
    }
    crumbs.push({ label: 'New note' });
  }
  return crumbs;
}
function updateCancelBtn() {
  if (!editorCancelBtn) return;
  const show = !!pendingNewRecord && currentType === 'note' && currentId === pendingNewRecord.noteId;
  // One wrapper holds both buttons now, so they can't get out of step.
  const bar = document.getElementById('editor-new-actions');
  if (bar) bar.hidden = !show;
  // Cancel already discards the record — showing 🗑 next to it is redundant.
  // (showEditor sets delete per role/note type; this only overrides while a
  // brand-new record is open.)
  if (show && deleteBtn) deleteBtn.style.display = 'none';
  // A real trail while creating, so you can still see (and use) where you came
  // from. Cancel used to live on this row and crowded it out on a phone; it's
  // a Cancel button at the bottom now, so the row is free. The customer's own name is
  // skipped for notes — the trail has to stay short.
  if (show) renderCrumbs('crumbs-editor', newRecordCrumbs(pendingNewRecord));
}
// Done: keep what's here and leave. history.back() is the same path the Back
// button and Android's system back use, so save flushing and return-screen
// logic are shared. commitAndCleanupEditor only discards a record that is still
// completely empty, so anything typed survives.
// Acting on POINTERDOWN means the screen changes before the finger lifts, so
// the release lands on whatever has moved under it — a Recent Notes card, on
// the way home. Swallow taps for a moment afterwards. Capture phase, so it is
// gone before any card's own handler sees it.
let navTapSuppressedUntil = 0;
function suppressNavTaps(ms = 500) { navTapSuppressedUntil = Date.now() + ms; }
document.addEventListener('click', (e) => {
  if (Date.now() >= navTapSuppressedUntil) return;
  navTapSuppressedUntil = 0;     // one tap only — never swallow a second
  e.stopPropagation();
  e.preventDefault();
}, true);

// FIRES ON POINTERDOWN, not click — the same trap the hours ✓ was written
// around. This button sits at the bottom of the screen with the keyboard up:
// the tap blurs the field, the keyboard closes, --app-vh changes, the layout
// reflows and the button moves out from under the finger between pointerdown
// and pointerup, so no click is ever dispatched. The first tap then looked
// like it only lowered the keyboard, and it took a second one to save.
// `click` stays wired for keyboard/assistive use; doneGuard makes whichever
// arrives second a no-op.
const editorDoneBtn = document.getElementById('editor-done-btn');
let doneGuard = 0;
const editorDoneAction = (ev) => {
  if (ev) { ev.preventDefault(); ev.stopPropagation(); }
  // Two events for one press (pointerdown then click) must not run twice.
  if (Date.now() - doneGuard < 700) return;
  doneGuard = Date.now();
  if (ev && ev.type === 'pointerdown') suppressNavTaps();
  // Captured now: commitAndCleanupEditor clears pendingNewRecord on the way out.
  const rec = pendingNewRecord;
  // Drop the keyboard first: leaving it up over the destination screen looks
  // broken, and blur() also commits any in-flight IME composition.
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();

  // Where "done" should leave you. Back alone returns you to where you came
  // FROM, which for a just-created record is rarely where you want to be:
  // finishing a new customer and landing on the home screen means hunting for
  // the customer you just made.
  //
  //   new customer            → that customer's note list
  //   new GENERAL note        → home
  //   note made in a customer → unchanged; back already lands on their list
  let go = null;
  if (rec && rec.kind === 'customer') {
    // Skipped when the record was discarded for being empty — back has already
    // put us somewhere sensible and there's no customer to show.
    go = () => { if (Storage.getCustomer(rec.id)) showCustomerNotes(rec.id); };
  } else if (rec && rec.kind === 'note' && !rec.customerId) {
    go = () => goHome();
  }

  if (appHistoryDepth > 0) {
    // back() still does the real work — flushing the save, discarding an empty
    // record, tearing down the editor — so none of that is duplicated here.
    // The destination has to wait until that has finished: this listener is
    // registered after the main popstate handler, which is synchronous, and
    // the timeout puts us on a later task so handlingPopstate is back to false.
    // Registered only when a back is actually issued, so it can never be left
    // waiting for a popstate that isn't coming.
    if (go) window.addEventListener('popstate', () => setTimeout(go, 0), { once: true });
    history.back();
  } else {
    commitAndCleanupEditor();
    if (go) go();
  }
};
if (editorDoneBtn) {
  editorDoneBtn.addEventListener('pointerdown', editorDoneAction);
  editorDoneBtn.addEventListener('click', editorDoneAction);
}

// Same reflow problem, same treatment — Cancel sits beside Save with the keyboard up.
let cancelGuard = 0;
const editorCancelAction = (ev) => {
  if (ev) { ev.preventDefault(); ev.stopPropagation(); }
  if (Date.now() - cancelGuard < 700) return;
  cancelGuard = Date.now();
  if (ev && ev.type === 'pointerdown') suppressNavTaps();
  const rec = pendingNewRecord;
  if (!rec) return;
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  // Nothing to keep: drop the save timer so it can't resurrect the record
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  pendingNewRecord = null;
  currentId = null; currentType = null; currentIsDefault = false;
  resetUndo();
  clearCompiledState();
  if (rec.kind === 'customer') {
    Storage.deleteCustomer(rec.id);
    activeCustomerId = null;
    if (rec.origin === 'home') goHome(); else showCustomers();
  } else {
    Storage.deleteNote(rec.id);
    if (rec.customerId) showCustomerNotes(rec.customerId);
    else showNotes();
  }
};
if (editorCancelBtn) {
  editorCancelBtn.addEventListener('pointerdown', editorCancelAction);
  editorCancelBtn.addEventListener('click', editorCancelAction);
}

deleteBtn.addEventListener('click', async () => {
  if (!currentId) return;
  if (currentType === 'note' && currentIsDefault) return;
  // Say where it goes and that it comes back — people looked in Orphaned notes
  // and concluded a deleted note had been lost. (The cascade note that used to
  // sit here belonged to the customer branch and moved with it to the ⋯ menu's
  // Delete customer, which is where a cascade can actually happen.)
  //
  // This only ever deletes a NOTE. A customer is deleted from the ⋯ menu on
  // their own screen (v2026.09.21-2300), and a customer's DEFAULT note cannot
  // reach this button at all — showEditor hides it when `currentIsDefault`, and
  // the guard above returns on the same condition. The customer wording and
  // deleteCustomer call that used to sit here were unreachable both ways.
  // Removed v2026.09.21-2336.
  // No question (v2026.10.03-1909): to Trash at once, with an undo bubble. Trash still
  // keeps it for 30 days if the bubble is missed.
  const goneId = currentId;
  Storage.deleteNote(goneId);
  currentId = null; currentType = null; currentIsDefault = false;
  returnFromEditor();
  refreshTrashUi();
  showActionToast('Note moved to Trash — tap to undo', async () => {
    await Storage.restoreFromTrash('note', goneId);
    refreshTrashUi();
  });
});

// ---------- assign users ----------
const assignBtn = document.getElementById('assign-btn');
// "Share / unshare (2)…" (v2026.10.03-1634). "Share with users" gave no hint that the
// same box is where you take someone OFF, or that anyone already had access.
// Counted against current members, so a removed account doesn't inflate it.
function shareMenuLabel(uids) {
  const n = (Array.isArray(uids) ? uids : []).filter(u => Storage.getMember(u)).length;
  return n ? `Share / unshare (${n})…` : 'Share / unshare…';
}
function refreshNoteShareLabel() {
  if (!assignBtn) return;
  const note = currentId ? Storage.getNote(currentId) : null;
  const label = shareMenuLabel(note && note.assignedTo);
  assignBtn.textContent = label;
  assignBtn.setAttribute('aria-label', label);
}
const assignModal = document.getElementById('assign-modal');
const assignModalClose = document.getElementById('assign-modal-close');
const assignMembersList = document.getElementById('assign-members-list');
const assignSaveBtn = document.getElementById('assign-save-btn');

function openAssignModal() {
  if (!currentId || !assignModal) return;
  const note = Storage.getNote(currentId);
  if (!note) return;
  const assigned = note.assignedTo || [];
  // Only limited roles can be picked — admins/bookkeepers see everything anyway.
  const members = Storage.listMembers().filter(m => m.role === 'employee' || m.role === 'customer');

  if (members.length === 0) {
    assignMembersList.innerHTML = '<li style="font-size:14px;color:var(--ink-soft)">No employee or customer members yet.</li>';
  } else {
    assignMembersList.innerHTML = members.map(m => `
      <li class="assign-member-item">
        <input type="checkbox" id="assign-${escapeHtml(m.uid)}" data-uid="${escapeHtml(m.uid)}" ${assigned.includes(m.uid) ? 'checked' : ''} />
        <label for="assign-${escapeHtml(m.uid)}" style="flex:1;cursor:pointer">
          ${escapeHtml(m.email || m.uid)}
          <span style="font-size:12px;color:var(--ink-soft);margin-left:6px">${escapeHtml(m.role)}</span>
        </label>
      </li>
    `).join('');
  }
  assignModal.hidden = false;
}

if (assignBtn) assignBtn.addEventListener('click', openAssignModal);
if (assignModalClose) assignModalClose.addEventListener('click', () => { assignModal.hidden = true; });
if (assignModal) assignModal.addEventListener('click', (e) => { if (e.target === assignModal) assignModal.hidden = true; });

// ---------- assign to customer ----------
// ---------- shared from another app ----------
// Android only: the share sheet POSTs to ./share-target, the service worker
// parks the payload in Cache Storage and redirects here with ?share=1.
// iOS never gets here — WebKit has not implemented Web Share Target.
const SHARE_CACHE = 'jobpilot-share';
const shareModal = document.getElementById('share-modal');
const shareCustomerSearch = document.getElementById('share-customer-search');
const shareCustomerList = document.getElementById('share-customer-list');
let sharePayload = null;      // { files: [File], title, text, url }

async function readSharePayload() {
  if (!('caches' in window)) return null;
  const cache = await caches.open(SHARE_CACHE);
  const metaResp = await cache.match(new Request(new URL('__share/meta', location.href)));
  if (!metaResp) return null;
  const meta = await metaResp.json().catch(() => null);
  const files = [];
  for (let i = 0; i < ((meta && meta.count) || 0); i++) {
    const r = await cache.match(new Request(new URL('__share/file-' + i, location.href)));
    if (!r) continue;
    const blob = await r.blob();
    const name = decodeURIComponent(r.headers.get('x-filename') || 'file');
    files.push(new File([blob], name, { type: blob.type }));
  }
  return { files, title: (meta && meta.title) || '', text: (meta && meta.text) || '', url: (meta && meta.url) || '' };
}
async function clearSharePayload() {
  if (!('caches' in window)) return;
  await caches.delete(SHARE_CACHE).catch(() => {});
}
function shareSummaryText(p) {
  const bits = [];
  if (p.files.length) bits.push(p.files.length === 1 ? p.files[0].name : `${p.files.length} files`);
  const txt = [p.text, p.url].filter(Boolean).join(' ');
  if (txt) bits.push(txt.length > 60 ? txt.slice(0, 60) + '…' : txt);
  return bits.join(' · ') || 'Nothing to import.';
}
function renderShareCustomers(filter) {
  if (!shareCustomerList) return;
  const words = (filter || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const customers = Storage.listCustomers().filter(c => {
    if (!words.length) return true;
    const def = Storage.getDefaultNoteForCustomer(c.id);
    return words.every(w => (def ? def.body : '').toLowerCase().includes(w));
  }).slice(0, 40);
  shareCustomerList.innerHTML = customers.length
    ? customers.map(c => `<li class="member-item share-customer-item" data-id="${escapeHtml(c.id)}">
        <span class="member-email">${escapeHtml(customerCrumbLabel(c.id))}</span></li>`).join('')
    : '<li class="member-item">No customers found.</li>';
  shareCustomerList.querySelectorAll('.share-customer-item').forEach(li => {
    li.addEventListener('click', () => acceptShare(li.dataset.id));
  });
}
async function acceptShare(customerId) {
  const p = sharePayload;
  sharePayload = null;
  if (shareModal) shareModal.hidden = true;
  await clearSharePayload();
  if (!p || !customerId) return;
  // Files are LOCAL to this device by design (see files.js) — they don't sync.
  const refusedShare = [];
  for (const f of p.files) {
    if (!isSafeFileType(f.type, f.name)) { refusedShare.push(f.name || 'file'); continue; }
    try { await LocalFiles.add(customerId, f); } catch (e) { console.warn('share file', e); }
  }
  tellRefusedFiles(refusedShare);
  // Text and links go into the customer's default note, which DOES sync.
  const txt = [p.title, p.text, p.url].filter(Boolean).join('\n').trim();
  if (txt) {
    const def = Storage.getDefaultNoteForCustomer(customerId);
    if (def) {
      const stamp = new Date().toLocaleDateString([], { month: 'short', day: 'numeric' });
      Storage.updateNote(def.id, `${def.body || ''}\n\nShared ${stamp}\n${txt}`.trim());
    }
  }
  activeCustomerId = customerId;
  showCustomerNotes(customerId);
}
async function handleIncomingShare() {
  if (!/[?&]share=1\b/.test(location.search)) return;
  // Clean the URL first: a reload must not re-import the same payload.
  history.replaceState(history.state, '', location.pathname);
  const p = await readSharePayload().catch(() => null);
  if (!p || (!p.files.length && !p.text && !p.url && !p.title)) { await clearSharePayload(); return; }
  if (!isAdminRole() && !Storage.listCustomers().length) { await clearSharePayload(); return; }
  sharePayload = p;
  const summary = document.getElementById('share-summary');
  if (summary) summary.textContent = shareSummaryText(p);
  if (shareCustomerSearch) shareCustomerSearch.value = '';
  renderShareCustomers('');
  if (shareModal) shareModal.hidden = false;
}
if (shareCustomerSearch) {
  shareCustomerSearch.addEventListener('input', () => renderShareCustomers(shareCustomerSearch.value));
}
const shareModalClose = document.getElementById('share-modal-close');
// Dismissing drops the payload — leaving it parked would re-open this next launch.
const dismissShare = async () => { sharePayload = null; if (shareModal) shareModal.hidden = true; await clearSharePayload(); };
if (shareModalClose) shareModalClose.addEventListener('click', dismissShare);
if (shareModal) shareModal.addEventListener('click', (e) => { if (e.target === shareModal) dismissShare(); });

const assignCustomerModal = document.getElementById('assign-customer-modal');
const assignCustomerModalClose = document.getElementById('assign-customer-modal-close');
const assignCustomerSearch = document.getElementById('assign-customer-search');
const assignCustomerList = document.getElementById('assign-customer-list');
const assignCustomerBtn = document.getElementById('assign-customer-btn');

function renderAssignCustomerList(filter) {
  const words = (filter || '').trim().toLowerCase().split(/\s+/).filter(w => w.length > 0);
  const customers = Storage.listCustomers().filter(c => {
    if (!words.length) return true;
    const def = Storage.getDefaultNoteForCustomer(c.id);
    const haystack = (def ? def.body : '').toLowerCase();
    return words.every(w => haystack.includes(w));
  });
  if (!assignCustomerList) return;
  // A note that already belongs to a customer can be sent back to the general
  // pool from here (no separate menu item needed).
  const note = currentId ? Storage.getNote(currentId) : null;
  const noneRow = (note && note.customerId)
    ? `<li class="assign-customer-item assign-customer-none" data-id="">
         <p class="assign-none-title">None — make this a general note</p>
         <p class="assign-none-hint">Removes it from the customer; the note itself is kept.</p>
       </li>`
    : '';
  if (customers.length === 0) {
    assignCustomerList.innerHTML = noneRow
      + '<li style="padding:10px;font-size:14px;color:var(--ink-soft)">No customers found.</li>';
    wireAssignCustomerRows();
    return;
  }
  assignCustomerList.innerHTML = noneRow + customers.map(c => {
    const def = Storage.getDefaultNoteForCustomer(c.id);
    const { title, body } = def ? splitTitleAndBody(def.body) : { title: '', body: '' };
    const name = title.trim() || 'Unnamed customer';
    const secondLine = (body.split('\n').find(l => l.trim()) || '').trim();
    return `<li class="assign-customer-item" data-id="${escapeHtml(c.id)}" style="padding:10px 16px;cursor:pointer;border-bottom:1px solid var(--line);">
      <p style="margin:0;font-size:15px;">${escapeHtml(name)}</p>
      ${secondLine ? `<p style="margin:2px 0 0;font-size:12px;color:var(--ink-soft);">${escapeHtml(secondLine)}</p>` : ''}
    </li>`;
  }).join('');
  wireAssignCustomerRows();
}

// Assigning a note STAYS IN THE NOTE (v2026.09.21-2308). It used to close the
// editor and open the customer's screen, which a tester flagged twice over: the
// jump itself ("not sure if this was intentional"), and Back from there not
// coming back to the note — the customer screen was pushed on top of the
// editor's history entry, and the popstate handler's customer-notes branch
// always falls through to the Customers list.
//
// Filing a note somewhere is not a request to GO there. Nothing about the note
// changes except where it is filed, so the note is still what you are working
// on. The breadcrumb is what reports the move: it gains (or loses) the customer
// step, which is itself tappable if you do want to go there.
function wireAssignCustomerRows() {
  assignCustomerList.querySelectorAll('.assign-customer-item').forEach(item => {
    item.addEventListener('click', () => {
      if (!currentId) return;
      commitSave();
      const targetId = item.dataset.id || null; // '' = None (general note)
      Storage.assignNoteToCustomer(currentId, targetId);
      assignCustomerModal.hidden = true;
      activeCustomerId = targetId;
      // Where Back goes from here, which is the normal rule for a note: to the
      // customer it belongs to, or home for a general note.
      returnScreen = targetId ? 'customer-notes' : 'notes';
      // A brand-new note draws a DIFFERENT trail (newRecordCrumbs), so its
      // in-progress record has to learn about the move too.
      if (pendingNewRecord && pendingNewRecord.noteId === currentId) {
        pendingNewRecord.customerId = targetId;
        updateCancelBtn();
      } else {
        renderEditorCrumbs(currentType, targetId);
      }
      // Nothing else on screen moves, so the breadcrumb — which now names the
      // new owner — flashes to show the change (v2026.10.26-0853, replaced the toast).
      const crumbsEl = document.getElementById('crumbs-editor');
      if (crumbsEl) {
        crumbsEl.classList.remove('crumbs-flash');
        void crumbsEl.offsetWidth;   // restart the animation if it is already running
        crumbsEl.classList.add('crumbs-flash');
        crumbsEl.addEventListener('animationend', () => crumbsEl.classList.remove('crumbs-flash'), { once: true });
      }
    });
  });
}

const duplicateNoteBtn = document.getElementById('duplicate-note-btn');
if (duplicateNoteBtn) duplicateNoteBtn.addEventListener('click', () => {
  if (!currentId || currentType !== 'note') return;
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  commitSave();
  const src = Storage.getNote(currentId);
  if (!src) return;
  const { title, body } = splitTitleAndBody(src.body || '');
  const copyBody = composeBody(title ? `${title} (copy)` : 'Copy', body);
  const copy = Storage.createNote({ customerId: src.customerId || null, body: copyBody });
  currentId = null; currentType = null; currentIsDefault = false;
  returnScreen = src.customerId ? 'customer-notes' : 'notes';
  if (src.customerId) activeCustomerId = src.customerId;
  showEditor(copy, 'note');
});

if (assignCustomerBtn) assignCustomerBtn.addEventListener('click', () => {
  if (!assignCustomerModal) return;
  if (assignCustomerSearch) assignCustomerSearch.value = '';
  refreshSearchClears();
  renderAssignCustomerList('');
  assignCustomerModal.hidden = false;
  setTimeout(() => { if (assignCustomerSearch) assignCustomerSearch.focus(); }, 50);
});
if (assignCustomerModalClose) assignCustomerModalClose.addEventListener('click', () => { assignCustomerModal.hidden = true; });
if (assignCustomerModal) assignCustomerModal.addEventListener('click', (e) => { if (e.target === assignCustomerModal) assignCustomerModal.hidden = true; });
if (assignCustomerSearch) assignCustomerSearch.addEventListener('input', () => renderAssignCustomerList(assignCustomerSearch.value));

if (assignSaveBtn) {
  assignSaveBtn.addEventListener('click', () => {
    if (!currentId) return;
    const checked = [...assignMembersList.querySelectorAll('input[type="checkbox"]:checked')];
    const uids = checked.map(cb => cb.dataset.uid);
    Storage.assignUsersToNote(currentId, uids);
    assignModal.hidden = true;
    // assignUsersToNote updates the cache synchronously, so the count is current
    refreshNoteShareLabel();
  });
}

// ---------- auth bootstrap ----------
function showSignin() {
  hideAllScreens();
  // Never fall back to the plain form while a link sign-in is still in play
  if (linkinCard && !linkinCard.hidden) { signinView.classList.add('active'); return; }
  signinView.classList.add('active');
}

if (signinBtn) {
  signinBtn.addEventListener('click', async () => {
    signinError.textContent = '';
    if (signinMessage) signinMessage.textContent = '';
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      console.error(err);
      signinError.textContent = err && err.message ? err.message : 'Sign-in failed.';
    }
  });
}

// ---------- email link + password auth ----------
const EMAIL_FOR_SIGNIN_KEY = 'emailForSignIn';

function friendlyAuthError(err) {
  const code = err && err.code ? err.code : '';
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Wrong email or password. If you haven’t set a password yet, use the sign-in link option below.';
  }
  if (code === 'auth/invalid-email') return 'Please enter a valid email address.';
  if (code === 'auth/missing-password') return 'Please enter your password.';
  if (code === 'auth/too-many-requests') return 'Too many attempts. Please try again later.';
  if (code === 'auth/invalid-action-code' || code === 'auth/expired-action-code') {
    return 'That sign-in link has expired or was already used. Request a new one.';
  }
  return err && err.message ? err.message : 'Sign-in failed.';
}

async function sendMagicLink(email) {
  signinError.textContent = '';
  if (signinMessage) signinMessage.textContent = '';
  if (!email) {
    signinError.textContent = 'Enter your email address first.';
    return;
  }
  try {
    await sendSignInLinkToEmail(auth, email, {
      url: APP_URL,
      handleCodeInApp: true,
    });
    window.localStorage.setItem(EMAIL_FOR_SIGNIN_KEY, email);
    if (signinMessage) signinMessage.textContent = `Sign-in link sent to ${email}. Check your inbox.`;
  } catch (err) {
    console.error(err);
    signinError.textContent = friendlyAuthError(err);
  }
}

if (emailSigninBtn) {
  emailSigninBtn.addEventListener('click', async () => {
    signinError.textContent = '';
    if (signinMessage) signinMessage.textContent = '';
    const email = (signinEmailInput.value || '').trim();
    const password = signinPasswordInput.value || '';
    if (!email || !password) {
      signinError.textContent = 'Enter your email and password, or request a sign-in link.';
      return;
    }
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (err) {
      console.error(err);
      signinError.textContent = friendlyAuthError(err);
    }
  });
}

if (magicLinkBtn) {
  magicLinkBtn.addEventListener('click', () => sendMagicLink((signinEmailInput.value || '').trim()));
}
if (forgotPasswordBtn) {
  forgotPasswordBtn.addEventListener('click', () => sendMagicLink((signinEmailInput.value || '').trim()));
}

function showSetPasswordModal() {
  if (!setPasswordModal) return;
  setPasswordInput.value = '';
  setPasswordConfirm.value = '';
  setPasswordError.textContent = '';
  setPasswordModal.hidden = false;
}

if (setPasswordSave) {
  setPasswordSave.addEventListener('click', async () => {
    setPasswordError.textContent = '';
    const pw = setPasswordInput.value;
    if (pw.length < 10) { setPasswordError.textContent = 'Password must be at least 10 characters.'; return; }
    if (pw !== setPasswordConfirm.value) { setPasswordError.textContent = 'Passwords don’t match.'; return; }
    try {
      await updatePassword(auth.currentUser, pw);
      setPasswordModal.hidden = true;
    } catch (err) {
      console.error(err);
      // Firebase only allows a password change soon after signing in (v2026.10.03-2117).
      // Send a fresh link instead of showing the raw error; opening it signs
      // them in again and this box comes back.
      if (err && err.code === 'auth/requires-recent-login' && auth.currentUser && auth.currentUser.email) {
        const email = auth.currentUser.email;
        try {
          await sendSignInLinkToEmail(auth, email, { url: APP_URL, handleCodeInApp: true });
          window.localStorage.setItem(EMAIL_FOR_SIGNIN_KEY, email);
          setPasswordError.textContent = `For security, setting a password needs a fresh sign-in. We’ve emailed a new link to ${email} — open it and you’ll be asked to set your password again.`;
        } catch (e2) {
          console.error(e2);
          setPasswordError.textContent = 'For security, setting a password needs a fresh sign-in. Sign out, sign in again with an emailed link, then set your password.';
        }
        return;
      }
      setPasswordError.textContent = err && err.message ? err.message : 'Could not set password.';
    }
  });
}
if (setPasswordSkip) {
  setPasswordSkip.addEventListener('click', () => { setPasswordModal.hidden = true; });
}

// Complete magic-link sign-in if the page was opened from an emailed link.
//
// The tricky case is an INVITE: the admin triggered the email, so the
// invitee's browser has no stored address. The old code used window.prompt(),
// which browsers can suppress (and in-app email webviews often do) — the
// function then returned silently and the plain sign-in screen appeared, as if
// the link had failed. It also stripped the link's one-time code from the URL
// even on failure, so nothing could be retried. Now: a dedicated
// "Finishing sign-in…" card, an in-page email confirm form, and the URL is
// only cleaned after success.
let pendingPasswordPrompt = false;
const linkinCard = document.getElementById('linkin-card');
const signinCard = document.getElementById('signin-card');
const linkinStatus = document.getElementById('linkin-status');
const linkinConfirm = document.getElementById('linkin-confirm');
const linkinEmail = document.getElementById('linkin-email');
const linkinContinue = document.getElementById('linkin-continue');
const linkinError = document.getElementById('linkin-error');
const linkinNewLink = document.getElementById('linkin-newlink');

// Shown between "credentials accepted" and "account ready". That gap is the
// Firestore init and first snapshot, not the credential check — it can run for
// seconds on a phone, and leaving the sign-in form up makes it look like
// nothing happened.
//
// ONLY over the sign-in screen (v2026.08.01-0401). This card lives inside
// #signin-view, so switching it on used to force that screen active — which
// meant every app open with a restored session flashed the sign-in screen even
// though the user was never signing in. A restored session stays wherever it
// is (the home skeleton, which draws its own spinner); the card is strictly
// for the case where the sign-in form is already on screen.
const loadingCard = document.getElementById('loading-card');
function showLoadingCard(on) {
  if (!loadingCard || !signinCard) return;
  // The magic-link card has its own status text — don't fight it.
  if (linkinCard && !linkinCard.hidden) { loadingCard.hidden = true; return; }
  // Not already on the sign-in screen? Then this is a session being restored,
  // not a sign-in — don't drag the user onto the sign-in screen to show it.
  if (on && !signinView.classList.contains('active')) { loadingCard.hidden = true; return; }
  loadingCard.hidden = !on;
  signinCard.hidden = on;
  if (on) {
    hideAllScreens();
    signinView.classList.add('active');
  }
}

function showLinkinCard(on) {
  if (!linkinCard || !signinCard) return;
  linkinCard.hidden = !on;
  signinCard.hidden = on;
  if (on) {
    hideAllScreens();
    signinView.classList.add('active');
  } else if (linkinError) {
    linkinError.textContent = '';
    if (linkinConfirm) linkinConfirm.hidden = true;
    if (linkinNewLink) linkinNewLink.hidden = true;
  }
}
function linkinAskForEmail(msg) {
  if (linkinStatus) linkinStatus.textContent = msg || 'Confirm your email to finish signing in.';
  if (linkinConfirm) linkinConfirm.hidden = false;
  if (linkinNewLink) linkinNewLink.hidden = false;
  setTimeout(() => { if (linkinEmail) linkinEmail.focus(); }, 50);
}

async function tryLinkSignin(email) {
  if (linkinError) linkinError.textContent = '';
  const addr = (email || '').trim();
  if (!addr) { linkinAskForEmail(); return false; }
  if (linkinStatus) linkinStatus.textContent = 'Finishing sign-in…';
  if (linkinConfirm) linkinConfirm.hidden = true;
  try {
    await signInWithEmailLink(auth, addr, window.location.href);
    window.localStorage.removeItem(EMAIL_FOR_SIGNIN_KEY);
    pendingPasswordPrompt = true;
    // Only now is the one-time code spent — safe to clean the URL. Keep a
    // screen state: a stateless bottom entry breaks the back button.
    window.history.replaceState({ screen: 'home' }, document.title, window.location.origin + window.location.pathname);
    maybeShowInstallHint();
    return true;
  } catch (err) {
    console.error(err);
    const code = err && err.code;
    if (linkinError) linkinError.textContent = friendlyAuthError(err);
    if (code === 'auth/invalid-action-code' || code === 'auth/expired-action-code') {
      // The link itself is spent — retrying the address won't help
      if (linkinStatus) linkinStatus.textContent = 'This sign-in link can’t be used.';
      if (linkinConfirm) linkinConfirm.hidden = true;
      if (linkinNewLink) linkinNewLink.hidden = false;
    } else {
      // Most likely a mistyped/mismatched address — let them correct it. The
      // URL still holds the code, so Continue can try again.
      linkinAskForEmail('That didn’t match. Confirm the email address this link was sent to:');
    }
    return false;
  }
}

async function completeEmailLinkSignin() {
  if (!isSignInWithEmailLink(auth, window.location.href)) return;
  showLinkinCard(true);
  const stored = window.localStorage.getItem(EMAIL_FOR_SIGNIN_KEY);
  if (stored) { await tryLinkSignin(stored); return; }
  // Invite case: this browser never requested the link, so ask in-page
  linkinAskForEmail();
}

if (linkinContinue) {
  linkinContinue.addEventListener('click', () => tryLinkSignin(linkinEmail.value));
}
if (linkinEmail) {
  linkinEmail.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); tryLinkSignin(linkinEmail.value); }
  });
}
if (linkinNewLink) {
  linkinNewLink.addEventListener('click', async () => {
    const addr = (linkinEmail && linkinEmail.value.trim()) || '';
    if (!addr) { linkinAskForEmail('Enter your email address and we’ll send a fresh link.'); return; }
    showLinkinCard(false);
    if (signinEmailInput) signinEmailInput.value = addr;
    await sendMagicLink(addr);
  });
}

// After signing in from a link in a normal browser tab, nudge the user to
// install the app — sessions in an email app's in-app browser don't carry
// over, and the installed app is what they'll want day to day.
const installHint = document.getElementById('install-hint');
const installHintText = document.getElementById('install-hint-text');
const installHintClose = document.getElementById('install-hint-close');
function maybeShowInstallHint() {
  if (!installHint || isStandaloneApp) return;
  if (localStorage.getItem('na-install-hint-dismissed') === '1') return;
  const iOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  installHintText.textContent = iOS
    ? 'Tip: tap the Share button, then “Add to Home Screen” to keep JobPilot one tap away.'
    : 'Tip: use your browser’s “Install app” / “Add to Home screen” option to keep JobPilot one tap away.';
  installHint.hidden = false;
}
if (installHintClose) {
  installHintClose.addEventListener('click', () => {
    localStorage.setItem('na-install-hint-dismissed', '1');
    installHint.hidden = true;
  });
}
// ---------- always-visible ✕ clear buttons on search fields ----------
const SEARCH_CLEAR_IDS = ['home-search-input', 'customer-search', 'customer-notes-search', 'note-search-input', 'assign-customer-search', 'price-search', 'job-customer-search', 'cal-search', 'share-customer-search', 'invoices-search'];   // + invoices (v2026.12.11-2233)

// Empty every search field and its backing term (used by the tutorial: a
// filtered list hides the cards its steps point at).
function clearAllSearches() {
  homeSearchTerm = '';
  customerSearchTerm = '';
  customerNotesSearchTerm = '';
  if (homeSearchInput) homeSearchInput.value = '';
  if (customerSearchInput) customerSearchInput.value = '';
  if (customerNotesSearchInput) customerNotesSearchInput.value = '';
  if (noteSearchInput) noteSearchInput.value = '';
  priceFilter = '';
  const ps = document.getElementById('price-search');
  if (ps) ps.value = '';
  clearCalSearch();
  refreshSearchClears();
}

function refreshSearchClears() {
  SEARCH_CLEAR_IDS.forEach(id => {
    const input = document.getElementById(id);
    const wrap = input ? input.closest('.search-wrap') : null;
    const btn = wrap ? wrap.querySelector('.search-clear') : null;
    if (btn) btn.hidden = !input.value;
  });
  refreshSearchCollapse();
}

SEARCH_CLEAR_IDS.forEach(id => {
  const input = document.getElementById(id);
  const wrap = input ? input.closest('.search-wrap') : null;
  const btn = wrap ? wrap.querySelector('.search-clear') : null;
  if (!btn) return;
  input.addEventListener('input', () => { btn.hidden = !input.value; });
  btn.addEventListener('click', () => {
    input.value = '';
    // Fire the normal input event so lists/highlights reset as if cleared by hand
    input.dispatchEvent(new Event('input', { bubbles: true }));
    btn.hidden = true;
  });
});

// ---------- collapsible search bars (per-device setting) ----------
// When enabled, an EMPTY, unfocused search bar collapses to a 🔍 icon;
// tapping the icon expands and focuses it. Bars with text stay expanded.
const COLLAPSIBLE_SEARCH_IDS = ['home-search-input', 'customer-search', 'customer-notes-search', 'note-search-input', 'price-search', 'cal-search'];

function getCollapseSearch() { return localStorage.getItem('na-collapse-search') === '1'; }

function syncSearchCollapse(input) {
  const wrap = input.closest('.search-wrap');
  if (!wrap || !wrap.querySelector('.search-open')) return;
  const collapsed = getCollapseSearch() && !input.value && document.activeElement !== input;
  wrap.classList.toggle('collapsed', collapsed);
}

function refreshSearchCollapse() {
  COLLAPSIBLE_SEARCH_IDS.forEach(id => {
    const input = document.getElementById(id);
    if (input) syncSearchCollapse(input);
  });
}

COLLAPSIBLE_SEARCH_IDS.forEach(id => {
  const input = document.getElementById(id);
  const wrap = input ? input.closest('.search-wrap') : null;
  const openBtn = wrap ? wrap.querySelector('.search-open') : null;
  if (!openBtn) return;
  openBtn.addEventListener('click', () => {
    wrap.classList.remove('collapsed');
    input.focus();
  });
  input.addEventListener('input', () => syncSearchCollapse(input));
  input.addEventListener('focus', () => syncSearchCollapse(input));
  input.addEventListener('blur', () => syncSearchCollapse(input));
});
refreshSearchCollapse();

// ---------- search bar pulses on arrival (v2026.10.12) ----------
// A search left typed in quietly hides most of a list, and coming back to the
// screen later it looks like data went missing. So when you ARRIVE at a screen
// whose search bar holds text, the bar pulses three times.
// "Arrive" is detected generically: a MutationObserver on every screen's class.
// Re-renders also run hideAllScreens() → add('active'), but in one task, so the
// first record of the batch still shows the screen was already active — only a
// screen that was NOT active before the batch counts. No show* function needs a call.
function flashActiveSearch(screen) {
  screen.querySelectorAll('input[type="search"]').forEach(input => {
    if (!input.value.trim() || input.offsetParent === null || input.closest('[hidden]')) return;
    const wrap = input.closest('.search-wrap') || input.parentElement;
    wrap.classList.remove('search-flash');
    void wrap.offsetWidth;            // restart the animation if it is mid-run
    wrap.classList.add('search-flash');
  });
}
document.addEventListener('animationend', (e) => {
  if (!/^search-flash/.test(e.animationName)) return;   // -dark / -light (v2026.12.09-1345)
  const wrap = e.target.closest('.search-flash');
  if (wrap) wrap.classList.remove('search-flash');
});
const screenArrivalObserver = new MutationObserver((records) => {
  const before = new Map();
  for (const r of records) if (!before.has(r.target)) before.set(r.target, r.oldValue || '');
  for (const [el, old] of before) {
    const wasActive = /(^|\s)active(\s|$)/.test(old);
    if (!wasActive && el.classList.contains('active')) flashActiveSearch(el);
  }
});
document.querySelectorAll('section.screen').forEach(s =>
  screenArrivalObserver.observe(s, { attributes: true, attributeFilter: ['class'], attributeOldValue: true }));

// Show/Hide password toggles — the set-password one flips both fields at once
function wirePasswordToggle(toggleId, inputIds) {
  const btn = document.getElementById(toggleId);
  if (!btn) return;
  btn.addEventListener('click', () => {
    const show = btn.textContent === 'Show';
    inputIds.forEach(id => {
      const inp = document.getElementById(id);
      if (inp) inp.type = show ? 'text' : 'password';
    });
    btn.textContent = show ? 'Hide' : 'Show';
    btn.setAttribute('aria-label', (show ? 'Hide' : 'Show') + ' password');
  });
}
wirePasswordToggle('signin-password-toggle', ['signin-password']);
wirePasswordToggle('set-password-toggle', ['set-password-input', 'set-password-confirm']);

const emailLinkSigninReady = completeEmailLinkSignin();
if (signoutBtn) {
  // Clear the flag first: a deliberate sign-out must show the form at once,
  // not sit through the restore grace period below.
  signoutBtn.addEventListener('click', async () => { clearSessionFlag(); await signOut(auth); });
}

// ---------- backup export ----------
// One file with everything the cloud holds. There was no export path at all
// before this (only the IIF and price CSVs), so a lost account meant lost
// notes. Restore is deliberately NOT implemented: importing would have to
// reconcile ids and could duplicate or clobber live data — this is a snapshot
// you can read, print or hand to someone, not a sync mechanism.
const backupBtn = document.getElementById('backup-btn');
const backupStatus = document.getElementById('backup-status');
if (backupBtn) backupBtn.addEventListener('click', async () => {
  await Storage.ensurePriceItems();   // rows load on first use (v2026.10.12)
  const customers = Storage.listCustomers().map(c => ({
    id: c.id,
    name: customerCrumbLabel(c.id),
    notes: Storage.listNotesByCustomer(c.id).map(n => ({ id: n.id, isDefault: !!n.isDefault, body: n.body, assignedTo: n.assignedTo || [], created: n.created, updated: n.updated })),
  }));
  const data = {
    app: 'JobPilot',
    version: APP_VERSION,
    exported: new Date().toISOString(),
    customers,
    generalNotes: Storage.listNotes().map(n => ({ id: n.id, body: n.body, assignedTo: n.assignedTo || [], created: n.created, updated: n.updated })),
    settings: Storage.getSettings(),
    priceTable: {
      vendors: Storage.getPriceConfig().vendors,
      items: Storage.listPriceItems().map(i => ({ id: i.id, name: i.name, order: i.order, cells: i.cells || {} })),
    },
  };
  // Jobs and hours (v2026.09.30-2250) — read in full from the server, since the app only
  // keeps a window of them loaded. Without these a restore can't bring the
  // calendar back.
  if (backupStatus) backupStatus.textContent = 'Collecting jobs and hours…';
  try {
    const extra = await Storage.exportJobsAndLogs();
    data.jobs = extra.jobs;
    data.timelogs = extra.timelogs;
  } catch (e) {
    console.warn('backup jobs', e);
    if (backupStatus) backupStatus.textContent = 'Could not read jobs and hours — are you online? Try again.';
    return;
  }
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `jobpilot-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  const noteCount = data.generalNotes.length + customers.reduce((s, c) => s + c.notes.length, 0);
  if (backupStatus) backupStatus.textContent = `Saved ${customers.length} customers, ${noteCount} notes, ${data.jobs.length} jobs and ${data.timelogs.length} hours records.`;
});

// ---------- backup restore (v2026.09.30-2250) ----------
// ADDS BACK WHAT IS MISSING, matched by id. Never overwrites or deletes: the
// failure this guards against is a stale backup quietly undoing newer work.
// Admin only — the only role the rules let write everything it touches.
const restoreBtn = document.getElementById('restore-btn');
const restoreFile = document.getElementById('restore-file');
if (restoreBtn && restoreFile) {
  restoreBtn.addEventListener('click', () => { restoreFile.value = ''; restoreFile.click(); });
  restoreFile.addEventListener('change', async () => {
    const f = restoreFile.files && restoreFile.files[0];
    if (!f) return;
    const say = (t) => { if (backupStatus) backupStatus.textContent = t; };
    let data = null;
    try { data = JSON.parse(await f.text()); } catch (e) {}
    if (!data || data.app !== 'JobPilot') {
      showAlert('That file isn’t a JobPilot backup.', 'Restore from backup');
      return;
    }
    say('Checking the backup against what you have…');
    let plan;
    try { plan = await Storage.planRestore(data); }
    catch (e) { console.warn('planRestore', e); say('Couldn’t check the backup — are you online? Try again.'); return; }
    const parts = [
      [plan.customers.length, 'customer'], [plan.notes.length, 'note'],
      [plan.priceItems.length, 'price row'], [plan.vendors.length, 'price column'],
      [plan.jobs.length, 'job'], [plan.timelogs.length, 'hours record'],
    ].filter(([n]) => n).map(([n, w]) => `${n} ${w}${n === 1 ? '' : 's'}`);
    const old = Array.isArray(data.jobs) ? ''
      : ' This backup is from before jobs and hours were included, so those can’t come back from it.';
    if (!parts.length) {
      say('');
      showAlert('Everything in this backup is already here — there is nothing to restore.' + old, 'Restore from backup');
      return;
    }
    const ok = await askConfirm(
      `This adds back ${parts.join(', ')} missing from the app. Nothing you already have is changed or deleted.${old}`,
      { title: 'Restore from backup', okLabel: 'Restore', danger: false });
    if (!ok) { say(''); return; }
    say('Restoring…');
    try {
      await Storage.applyRestore(plan);
      say(`Restored ${parts.join(', ')}.`);
    } catch (e) {
      console.warn('applyRestore', e);
      say('The restore stopped part-way. Run it again — it only adds what is still missing.');
    }
  });
}

// ---------- customer contact strip ----------
// Phone numbers and emails written in a customer's default note become Call /
// Text / Email buttons. In the field you open a customer to phone them — no
// reason to make anyone retype a number that's already on screen.
const contactStripEl = document.getElementById('customer-contact-strip');
// Deliberately conservative: 10+ digits with common separators, so job numbers
// and measurements ("2x4", "3.5") don't turn into phone links.
// Phones and emails come from parseContactInfo (v2026.10.03-2159) — line by line, and
// only lines that clearly ARE a number or an address count.
function extractContacts(text) {
  const info = parseContactInfo(text);
  return { phones: info.phones, emails: info.emails, addresses: info.addresses };
}

// Customer phone numbers copied onto jobs (v2026.11.16-1833) so employees, who can't read
// customer notes, still get Call and Text in the job menu. The admin's app keeps
// the copies current: once per session, and again whenever a main note's numbers change.
Storage.setJobPhonesResolver((customerId) => {
  const def = Storage.getDefaultNoteForCustomer(customerId);
  return extractContacts(def ? def.body : '').phones;
});
let jobPhonesSig = null;
let jobPhonesTimer = null;
Storage.onChange(() => {
  if (Storage.getRole() !== 'admin' || !Storage.isReady()) { jobPhonesSig = null; return; }
  const sig = Storage.liveNotes().filter(n => n.customerId && n.isDefault)
    .map(n => n.customerId + ':' + extractContacts(n.body || '').phones.map(p => p.tel).join(','))
    .sort().join('|');
  if (sig === jobPhonesSig) return;
  jobPhonesSig = sig;
  clearTimeout(jobPhonesTimer);
  jobPhonesTimer = setTimeout(() => Storage.resyncJobPhones(shiftYmd(ymd(new Date()), -30)), 3000);
});

// Directions link: Apple Maps on iPhone/iPad, Google Maps elsewhere (v2026.10.03-0725).
function mapsUrl(address) {
  // Without the unit/suite: maps apps often fail on "… Dr. Suite 12" (v2026.10.03-2159)
  const q = encodeURIComponent(navAddress(address));
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return ios ? `https://maps.apple.com/?daddr=${q}` : `https://www.google.com/maps/dir/?api=1&destination=${q}`;
}
function renderContactStrip(customerId) {
  if (!contactStripEl) return;
  const def = customerId ? Storage.getDefaultNoteForCustomer(customerId) : null;
  const { phones, emails, addresses } = extractContacts(def ? def.body : '');
  // Navigate (v2026.10.02-1936): one button per address line the job editor would offer.
  const addrs = addresses.map(x => x.full);
  if (!phones.length && !emails.length && !addrs.length) { contactStripEl.hidden = true; contactStripEl.innerHTML = ''; return; }
  const parts = [];
  addrs.forEach(a => {
    const href = mapsUrl(a);
    const street = a.split(',')[0].trim();
    const label = addrs.length > 1 ? `📍 ${street.length > 22 ? street.slice(0, 21) + '…' : street}` : '📍 Navigate';
    parts.push(`<a class="contact-btn" href="${escapeHtml(href)}" target="_blank" rel="noopener" title="${escapeHtml(a)}">${escapeHtml(label)}</a>`);
  });
  phones.forEach(p => {
    // p.tel carries an extension as ",12" (dial, pause, 12); a text goes to the number alone
    parts.push(`<a class="contact-btn" href="tel:${escapeHtml(p.tel)}">📞 Call</a>`);
    parts.push(`<a class="contact-btn" href="sms:+1${escapeHtml(p.digits)}">💬 Text</a>`);
    parts.push(`<span class="contact-value">${escapeHtml(p.display)}</span>`);
  });
  emails.forEach(e => {
    parts.push(`<a class="contact-btn" href="mailto:${escapeHtml(e)}">✉️ Email</a>`);
    parts.push(`<span class="contact-value">${escapeHtml(e)}</span>`);
  });
  contactStripEl.innerHTML = parts.join('');
  contactStripEl.hidden = false;
}

// ---------- sync status ----------
// Silence normally; "Saving…" while our writes are in flight; and when the
// device is offline, a plain statement that the change is safe here and will
// go up later — the app is offline-first, but a user in a basement had no way
// to tell a saved note from a stranded one.
const syncStatusEl = document.getElementById('sync-status');
// "Updating…" (v2026.10.12): some live list is still showing the device copy.
// Only shown once that has lasted UPDATING_DELAY, so a quick wake-up doesn't
// flash it. Offline and Saving… take priority.
const UPDATING_DELAY = 1000;
let updatingTimer = null;
let updatingShown = false;
// Offline (v2026.10.12): a brief notice, not a permanent bar. Shown for
// OFFLINE_FLASH when the connection drops, when the app opens offline, and on
// each change saved while offline (a new pending write), then it fades out.
// Saving… and Updating… stay hidden while offline — writes and listeners are
// all waiting on the connection, so they would only sit there.
const OFFLINE_FLASH = 1500;
const OFFLINE_FADE = 400;
let offlineFlashUntil = 0;
let offlineFlashTimer = null;
let offlineFadeTimer = null;
let syncWasOffline = false;
let syncLastPending = 0;
function flashOffline() {
  offlineFlashUntil = Date.now() + OFFLINE_FLASH + OFFLINE_FADE;
  clearTimeout(offlineFlashTimer); clearTimeout(offlineFadeTimer);
  offlineFlashTimer = setTimeout(() => {
    if (syncStatusEl) syncStatusEl.classList.add('sync-fade');
    offlineFadeTimer = setTimeout(renderSyncStatus, OFFLINE_FADE + 20);
  }, OFFLINE_FLASH);
}
function renderSyncStatus() {
  if (!syncStatusEl) return;
  const offline = !navigator.onLine;
  const pending = Storage.pendingWrites ? Storage.pendingWrites() : 0;
  const updating = Storage.isUpdating ? Storage.isUpdating() : false;
  if (offline && (!syncWasOffline || pending > syncLastPending)) flashOffline();
  syncWasOffline = offline;
  syncLastPending = pending;
  if (!updating) {
    if (updatingTimer) { clearTimeout(updatingTimer); updatingTimer = null; }
    updatingShown = false;
  } else if (!updatingShown && !updatingTimer) {
    updatingTimer = setTimeout(() => {
      updatingTimer = null;
      if (Storage.isUpdating()) { updatingShown = true; renderSyncStatus(); }
    }, UPDATING_DELAY);
  }
  if (offline) {
    const now = Date.now();
    if (now < offlineFlashUntil) {
      syncStatusEl.textContent = 'Offline — will sync later';
      // Keep the fade going if a re-render lands mid-fade.
      syncStatusEl.className = 'sync-toast sync-offline' + (now > offlineFlashUntil - OFFLINE_FADE ? ' sync-fade' : '');
      syncStatusEl.hidden = false;
    } else {
      syncStatusEl.hidden = true;
    }
  } else if (pending > 0) {
    syncStatusEl.textContent = 'Saving…';
    syncStatusEl.className = 'sync-toast sync-saving';
    syncStatusEl.hidden = false;
  } else if (updatingShown) {
    syncStatusEl.textContent = 'Updating…';
    syncStatusEl.className = 'sync-toast sync-updating';
    syncStatusEl.hidden = false;
  } else {
    syncStatusEl.hidden = true;
  }
}
if (Storage.onSyncChange) Storage.onSyncChange(renderSyncStatus);
window.addEventListener('online', renderSyncStatus);
window.addEventListener('offline', renderSyncStatus);
renderSyncStatus();

// ---------- trash ----------
// Deleting is a soft delete (deletedAt); this is where things can be brought
// back or finished off. A customer and the notes deleted with them appear as
// one entry, so restoring puts the whole set back together.
// Settings shows a BUTTON, not the list. The list itself lives in a modal, so
// opening Settings no longer walks every deleted record just to draw rows
// nobody asked to see.
function renderTrashButton() {
  const btn = document.getElementById('trash-open-btn');
  if (!btn || !isAdminRole()) return;
  const n = Storage.listTrash().length;
  btn.textContent = n ? `Trash (${n})` : 'Trash is empty';
  btn.disabled = n === 0;
}
// What Settings (and a background sync) should call: always the button, and
// the list too if it happens to be open.
function refreshTrashUi() {
  renderTrashButton();
  const modal = document.getElementById('trash-modal');
  if (modal && !modal.hidden) renderTrashList();
}
function openTrashModal() {
  const modal = document.getElementById('trash-modal');
  if (!modal || !isAdminRole()) return;
  renderTrashList();
  modal.hidden = false;
}
function closeTrashModal() {
  const modal = document.getElementById('trash-modal');
  if (modal) modal.hidden = true;
  renderTrashButton();     // the count may have changed while it was open
}
const trashOpenBtn = document.getElementById('trash-open-btn');
if (trashOpenBtn) trashOpenBtn.addEventListener('click', openTrashModal);
const trashCloseBtn = document.getElementById('trash-close');
if (trashCloseBtn) trashCloseBtn.addEventListener('click', closeTrashModal);
const trashModalEl = document.getElementById('trash-modal');
if (trashModalEl) trashModalEl.addEventListener('click', (e) => {
  if (e.target === trashModalEl) closeTrashModal();
});

function renderTrashList() {
  const el = document.getElementById('trash-list');
  if (!el || !isAdminRole()) return;
  const items = Storage.listTrash();
  if (!items.length) {
    el.innerHTML = '<li class="member-item"><span class="member-email">Trash is empty.</span></li>';
    return;
  }
  const days = Storage.TRASH_DAYS;
  el.innerHTML = items.map(it => {
    const left = Math.max(0, days - Math.floor((Date.now() - new Date(it.deletedAt).getTime()) / 86400000));
    const extra = it.kind === 'customer'
      ? ` · customer${it.noteCount ? ` + ${it.noteCount} note${it.noteCount === 1 ? '' : 's'}` : ''}`
      : ' · note';
    return `<li class="member-item">
      <span class="member-email">${escapeHtml(it.name)}<em class="setting-check-hint">${escapeHtml(String(left))} day${left === 1 ? '' : 's'} left${extra}</em></span>
      <button class="trash-restore" data-kind="${escapeHtml(it.kind)}" data-id="${escapeHtml(it.id)}">Restore</button>
      <button class="member-remove-btn trash-purge" data-kind="${escapeHtml(it.kind)}" data-id="${escapeHtml(it.id)}" title="Delete forever">✕</button>
    </li>`;
  }).join('');
  el.querySelectorAll('.trash-restore').forEach(btn => {
    btn.addEventListener('click', async () => {
      await Storage.restoreFromTrash(btn.dataset.kind, btn.dataset.id);
      renderTrashList();
      renderTrashButton();
    });
  });
  el.querySelectorAll('.trash-purge').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (!await askConfirm('This cannot be undone.', { title: 'Delete permanently', okLabel: 'Delete for good' })) return;
      await Storage.purgeFromTrash(btn.dataset.kind, btn.dataset.id);
      renderTrashList();
      renderTrashButton();
    });
  });
}

// ---------- sample data ----------
const seedBtn = document.getElementById('seed-btn');
const unseedBtn = document.getElementById('unseed-btn');
const seedStatus = document.getElementById('seed-status');

function refreshSeedButtons() {
  if (!seedBtn || !unseedBtn) return;
  const has = Storage.hasSampleData();
  unseedBtn.hidden = !has;
  // REFRESH, not "add more": the sample set is a coherent whole with dates
  // rebased on today, and pressing the button twice used to leave two of every
  // customer, job and price row. Refreshing also re-dates it, so a sample
  // loaded last month lands back in view.
  seedBtn.textContent = has ? 'Refresh sample data' : 'Add sample data';
}

// "3 customers, 12 notes and 10 jobs" — Oxford-comma-free, empty categories
// dropped, so the sentence stays readable however much or little there is.
const SEED_NOUNS = {
  customers: ['customer', 'customers'],
  notes: ['note', 'notes'],
  jobs: ['calendar job', 'calendar jobs'],
  timelogs: ['hour record', 'hour records'],
  priceItems: ['price table row', 'price table rows'],
  employees: ['employee', 'employees'],
  keywords: ['keyword', 'keywords'],
  vendors: ['price table vendor', 'price table vendors'],
};
function describeSeedCounts(counts) {
  const parts = [];
  for (const [key, [one, many]] of Object.entries(SEED_NOUNS)) {
    const n = (counts && counts[key]) || 0;
    if (n) parts.push(`${n} ${n === 1 ? one : many}`);
  }
  if (!parts.length) return 'nothing';
  if (parts.length === 1) return parts[0];
  return parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1];
}

if (seedBtn) {
  seedBtn.addEventListener('click', async () => {
    seedBtn.disabled = true;
    const refreshing = Storage.hasSampleData();
    if (seedStatus) seedStatus.textContent = refreshing ? 'Refreshing…' : 'Adding…';
    // Clear the old set first, or the second press doubles everything.
    if (refreshing) await Storage.removeSampleData();
    const counts = await Storage.seedSampleData();
    if (seedStatus) seedStatus.textContent = `Added ${describeSeedCounts(counts)}.`;
    seedBtn.disabled = false;
    refreshSeedButtons();
  });
}
if (unseedBtn) {
  unseedBtn.addEventListener('click', async () => {
    unseedBtn.disabled = true;
    // The plan is worked out BEFORE the prompt so the dialog names exactly what
    // will go, and the same plan is what gets deleted — no chance of the
    // confirmation describing one thing and the deletion doing another.
    // Employees, keywords and vendors are only listed when the seed added them
    // and you have not since changed them.
    let plan;
    try {
      plan = await Storage.sampleDataPlan();
    } catch (err) {
      console.warn(err);
      unseedBtn.disabled = false;
      if (seedStatus) seedStatus.textContent = 'Could not check what to remove. Try again.';
      return;
    }
    const what = describeSeedCounts(plan.counts);
    if (what === 'nothing') {
      unseedBtn.disabled = false;
      if (seedStatus) seedStatus.textContent = 'There is no sample data to remove.';
      refreshSeedButtons();
      return;
    }
    if (!await askConfirm(`Remove ${what}? This deletes only the sample data — anything you created yourself is not affected.`,
        { title: 'Remove sample data', okLabel: 'Remove' })) {
      unseedBtn.disabled = false;
      return;
    }
    const counts = await Storage.removeSampleData(plan);
    if (seedStatus) seedStatus.textContent = `Removed ${describeSeedCounts(counts)}.`;
    unseedBtn.disabled = false;
    refreshSeedButtons();
  });
}

// (The first-run welcome MODAL was removed in v2026.08.19-0020 and replaced by
// the getting-started cards on the home screen — see gettingStartedCardsHtml.
// settings.onboardingSeen is no longer written; it is still READ, so anyone who
// already answered the old dialog never sees the cards.)

// ---------- role-based UI ----------
const ROLE_LABELS = { admin: 'Admin', employee: 'Employee', bookkeeper: 'Bookkeeper', customer: 'Customer' };

// ---------- View as (v2026.11.27-0333) ----------
// Settings › View as… (admins): preview the app as one person, or as a role with
// nobody in particular. Storage answers reads as that person (getRole, getUid and
// the lists) and refuses writes; here the screens follow, the + buttons go, the
// editor turns read-only, and a strip across every header says who you're
// viewing as — tap it to go back. Never saved: a reload ends it.
function applyPreviewChrome() {
  const v = Storage.getViewAs();
  document.body.classList.toggle('previewing', !!v);
  document.querySelectorAll('.app-header > .preview-strip').forEach(el => el.remove());
  if (!v) return;
  const label = `👁 Viewing as ${v.name || ROLE_LABELS[v.role] || v.role} — tap to go back`;
  document.querySelectorAll('.app-header').forEach(h => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'preview-strip';
    b.textContent = label;
    h.insertBefore(b, h.firstChild);
  });
}
function startViewAs(v) {
  if (Storage.getRealRole() !== 'admin') return;
  if (editorView && editorView.classList.contains('active')) commitAndCleanupEditor();
  const modal = document.getElementById('view-as-modal');
  if (modal) modal.hidden = true;
  Storage.setViewAs(v);
  applyPreviewChrome();
  applyRoleUI(Storage.getRole());
  goHome();
}
function stopViewAs() {
  if (editorView && editorView.classList.contains('active')) commitAndCleanupEditor();
  Storage.setViewAs(null);
  applyPreviewChrome();
  applyRoleUI(Storage.getRole());
  goHome();
}
document.addEventListener('click', (e) => {
  if (e.target.closest && e.target.closest('.preview-strip')) { e.preventDefault(); stopViewAs(); }
});
let previewBlockedAt = 0;
Storage.onPreviewBlocked(() => {
  if (Date.now() - previewBlockedAt < 2500) return;
  previewBlockedAt = Date.now();
  showEditorToast('Previewing — nothing is saved. Tap the bar at the top to go back.');
});
function openViewAsModal() {
  const modal = document.getElementById('view-as-modal');
  const list = document.getElementById('view-as-list');
  if (!modal || !list || Storage.getRealRole() !== 'admin') return;
  const order = { employee: 0, bookkeeper: 1, customer: 2 };
  const people = Storage.listMembers()
    .filter(m => m.role && m.role !== 'admin')
    .sort((a, b) => (order[a.role] ?? 9) - (order[b.role] ?? 9)
      || String(a.name || a.email || '').localeCompare(String(b.name || b.email || '')));
  // A CUSTOMER (v2026.12.16-0251): any customer record, account or not — with none, what they'd see once
  // they have one (their jobs; nothing shared, since sharing needs an account).
  const look = customerLookup();
  const links = Storage.getSettings().customerLinks || {};
  const custs = Storage.listCustomers().map(c => {
    const b = (look.def.get(c.id) || {}).body || '';
    return { id: c.id, name: (b.split('\n')[0] || '').trim() || 'Unnamed customer', uid: links[c.id] || '' };
  }).sort((x, y) => x.name.localeCompare(y.name));
  const row = (attrs, main, sub) => `<li class="member-item view-as-row" ${attrs}><span class="member-email">${escapeHtml(main)}</span>${sub ? `<span class="muted view-as-sub">${escapeHtml(sub)}</span>` : ''}</li>`;
  const custRows = custs.length
    ? '<li class="view-as-label">A customer — what they see, with Booked times for your other work</li>'
      + '<li class="view-as-search"><input id="view-as-cust-search" class="search-input" type="search" placeholder="Search customers…" autocomplete="off" /></li>'
      + custs.map(c => row(`data-va-role="customer" data-va-cid="${escapeHtml(c.id)}"${c.uid ? ` data-va-uid="${escapeHtml(c.uid)}"` : ''} data-va-name="${escapeHtml(c.name)}" data-va-find="${escapeHtml(c.name.toLowerCase())}"`,
          c.name, c.uid ? 'has an account' : 'no account yet')).join('')
    : '';
  list.innerHTML =
    '<li class="view-as-label">A person — sees only what they would</li>'
    + (people.length
      ? people.map(m => row(`data-va-uid="${escapeHtml(m.uid)}" data-va-role="${escapeHtml(m.role)}" data-va-name="${escapeHtml(m.name || m.email || '')}"`,
          m.name || m.email || m.uid, ROLE_LABELS[m.role] || m.role)).join('')
      : '<li class="muted view-as-label">Nobody else has an account yet.</li>')
    + custRows
    + '<li class="view-as-label">A role — for checking the layout; shows everyone’s data</li>'
    + ['employee', 'bookkeeper', 'customer'].map(r => row(`data-va-role="${r}" data-va-name="any ${ROLE_LABELS[r].toLowerCase()}"`,
        `Any ${ROLE_LABELS[r].toLowerCase()}`, '')).join('');
  list.querySelectorAll('.view-as-row').forEach(li => li.addEventListener('click', () => {
    startViewAs({ uid: li.dataset.vaUid || null, role: li.dataset.vaRole, name: li.dataset.vaName || '', cid: li.dataset.vaCid || null });
  }));
  const cs = document.getElementById('view-as-cust-search');
  if (cs) cs.addEventListener('input', () => {
    const q = cs.value.trim().toLowerCase();
    list.querySelectorAll('[data-va-find]').forEach(li => { li.style.display = q && !li.dataset.vaFind.includes(q) ? 'none' : ''; });
  });
  modal.hidden = false;
}
(() => {
  const btn = document.getElementById('view-as-btn');
  if (btn) btn.addEventListener('click', openViewAsModal);
  const modal = document.getElementById('view-as-modal');
  const close = document.getElementById('view-as-close');
  if (close && modal) close.addEventListener('click', () => { modal.hidden = true; });
  if (modal) modal.addEventListener('click', (e) => { if (e.target === modal) modal.hidden = true; });
})();

function applyRoleUI(role) {
  const isAdminRole = role === 'admin';
  const isCustomer = role === 'customer';
  document.body.classList.toggle('cust-view', isCustomer);   // green own jobs on the calendar (v2026.12.16-0308)
  // View as… : real admins only, and not while already previewing (v2026.11.27-0333).
  const vaBtn = document.getElementById('view-as-btn');
  if (vaBtn) vaBtn.hidden = Storage.getRealRole() !== 'admin' || Storage.isPreviewing();
  // Admin-only controls: customer creation, per-customer note creation, delete
  const adminControls = [
    document.getElementById('customers-fab'),
    document.getElementById('customer-notes-fab'),
    document.getElementById('delete-btn'),
  ];
  adminControls.forEach(el => { if (el) el.style.display = isAdminRole ? '' : 'none'; });
  // A customer's ⋯: admin and bookkeeper (See customer in calendar); its
  // Delete item is admin-only. (v2026.09.30-2044)
  const custMore = document.getElementById('customer-more-btn');
  if (custMore) custMore.style.display = (isAdminRole || role === 'bookkeeper') ? '' : 'none';
  const restoreBtnEl = document.getElementById('restore-btn');   // v2026.09.30-2250
  if (restoreBtnEl) restoreBtnEl.style.display = isAdminRole ? '' : 'none';
  const custDel = document.getElementById('customer-delete-btn');
  if (custDel) custDel.hidden = !isAdminRole;
  const custCopy = document.getElementById('customer-copy-btn');
  if (custCopy) custCopy.hidden = !isAdminRole;
  const custJobStart = document.getElementById('customer-jobstart-btn');
  if (custJobStart) custJobStart.hidden = !isAdminRole;
  { const ci = document.getElementById('customer-invoices-btn'); if (ci) ci.hidden = !canViewAllRole(); }   // v2026.12.11-2233
  ['customer-new-inv', 'customer-new-est'].forEach(id => { const b = document.getElementById(id); if (b) b.hidden = !isAdminRole; });   // v2026.12.12-2219
  // Home + FAB: admins and employees can create general notes; read-only roles cannot
  const homeFab = document.getElementById('fab');
  if (homeFab) homeFab.style.display = (isCustomer || role === 'bookkeeper') ? 'none' : '';
  // Admin-only settings rows
  document.querySelectorAll('[data-staff-only]').forEach(el => {
    el.style.display = isAdminRole ? '' : 'none';
  });
  // Calendar search: admin and bookkeeper. An employee's calendar is their own
  // schedule — a handful of jobs they can already see — and a customer's is
  // narrower still, so neither gets a search over it.
  const calSearchWrap = document.getElementById('cal-search-wrap');
  if (calSearchWrap) {
    const on = isAdminRole || role === 'bookkeeper';
    // The row stays (it carries ⋯ now, v2026.10.02-2217); only the search box is staff-only.
    const calSearchBox = calSearchWrap.querySelector('.search-wrap');
    if (calSearchBox) calSearchBox.hidden = !on;
    calSearchWrap.hidden = false;
    if (!on) clearCalSearch();
    const filterBtn = document.getElementById('cal-filter-btn');
    if (filterBtn) filterBtn.hidden = !on;
    const dayFilterBtn = document.getElementById('calday-filter-btn');
    if (dayFilterBtn) dayFilterBtn.hidden = !on;
    renderCalFilterBars();
  }
  // Layout button only for roles that see the home sections at all
  const layoutBtnEl = document.getElementById('layout-btn');
  if (layoutBtnEl) layoutBtnEl.hidden = !(role === 'admin' || role === 'bookkeeper');
  // Personal editing prefs: hidden for read-only roles (they can't edit notes)
  document.querySelectorAll('[data-editor-pref]').forEach(el => {
    el.style.display = (isCustomer || role === 'bookkeeper') ? 'none' : '';
  });
  // QuickBooks/IIF tools: admin and bookkeeper (read-only export)
  document.querySelectorAll('[data-role-iif]').forEach(el => {
    el.style.display = (isAdminRole || role === 'bookkeeper') ? '' : 'none';
  });
  // Calendar: everyone except the customer role (an employee sees their own
  // jobs). No existing attribute covered "all but customer".
  document.querySelectorAll('[data-role-cal]').forEach(el => {
    el.style.display = isCustomer ? 'none' : '';
  });
  // Orphan view write controls: admin only
  ['orphan-select-all-btn', 'orphan-delete-selected-btn'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = isAdminRole ? '' : 'none';
  });
}

// Customer -> app account links, so a customer can be shown their own jobs.
// Same shape as employeeLinks, keyed by customer id rather than by name.
// Picked customer for a new link (v2026.10.03-2145) — a search, not a long drop-down.
let custLinkPick = null;   // customer id
function renderCustomerLinkSearch() {
  const input = document.getElementById('customer-link-search');
  const list = document.getElementById('customer-link-results');
  const chosen = document.getElementById('customer-link-chosen');
  if (!input || !list || !chosen) return;
  const links = Storage.getSettings().customerLinks || {};
  if (custLinkPick) {
    input.hidden = true; list.hidden = true; chosen.hidden = false;
    chosen.innerHTML = `<span class="job-cust-chip">${escapeHtml(customerCrumbLabel(custLinkPick))}<button type="button" class="job-cust-chip-x" aria-label="Choose a different customer">✕</button></span>`;
    chosen.querySelector('.job-cust-chip-x').addEventListener('click', () => {
      custLinkPick = null; input.value = ''; renderCustomerLinkSearch(); input.focus();
    });
    return;
  }
  input.hidden = false; chosen.hidden = true; chosen.innerHTML = '';
  const words = (input.value || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) { list.hidden = true; list.innerHTML = ''; return; }
  const hits = Storage.liveCustomers().filter(c => {
    const def = Storage.getDefaultNoteForCustomer(c.id);
    const hay = (def ? def.body : '').toLowerCase();
    return words.every(w => hay.includes(w));
  }).slice(0, 8);
  list.hidden = false;
  list.innerHTML = hits.length ? hits.map(c => {
    const addr = addressCandidates(c.id)[0] || '';
    const linked = links[c.id] ? '<span class="cust-link-tag">linked</span>' : '';
    return `<li class="member-item job-customer-item" data-pick="${escapeHtml(c.id)}"><span class="member-email">${escapeHtml(customerCrumbLabel(c.id))}${linked}${addr ? `<em class="setting-check-hint">${escapeHtml(addr)}</em>` : ''}</span></li>`;
  }).join('') : '<li class="member-item job-crew-empty">No customer matches.</li>';
  list.querySelectorAll('[data-pick]').forEach(li => li.addEventListener('click', () => {
    custLinkPick = li.dataset.pick; renderCustomerLinkSearch();
  }));
}
function renderCustomerLinks() {
  const acctSel = document.getElementById('customer-link-account');
  const listEl = document.getElementById('customer-link-list');
  const addBtn = document.getElementById('customer-link-add');
  const search = document.getElementById('customer-link-search');
  if (!acctSel || !listEl) return;
  const links = Storage.getSettings().customerLinks || {};
  const accounts = Storage.listMembers().filter(m => m.role === 'customer');
  if (search && !search.dataset.wired) {
    search.dataset.wired = '1';
    search.addEventListener('input', renderCustomerLinkSearch);
  }
  renderCustomerLinkSearch();
  acctSel.innerHTML = accounts.length
    ? accounts.map(m => `<option value="${escapeHtml(m.uid)}">${escapeHtml(m.name || m.email || m.uid)}</option>`).join('')
    : '<option value="">No customer accounts yet</option>';

  const entries = Object.entries(links);
  listEl.innerHTML = entries.length
    ? entries.map(([cid, uid]) => {
        const acct = accounts.find(m => m.uid === uid);
        const h = Storage.getCustomerHours(cid);
        return `<li class="employee-card">
          <div class="employee-card-top">
            <span class="employee-name">${escapeHtml(customerCrumbLabel(cid))} → ${escapeHtml(acct ? (acct.name || acct.email || uid) : uid)}</span>
            <button data-unlink="${escapeHtml(cid)}" class="employee-remove" aria-label="Remove link">×</button>
          </div>
          <div class="cust-link-hours">
            <label class="setting-check"><input type="checkbox" data-hours-see="${escapeHtml(cid)}" ${h.canSee ? 'checked' : ''} /><span>Can see hours</span></label>
            <label class="setting-inline-label" style="margin:0">Job started <input type="date" data-hours-start="${escapeHtml(cid)}" value="${escapeHtml(h.started || '')}" /></label>
          </div>
        </li>`;
      }).join('')
    : '<li class="keyword-empty">No customers linked yet.</li>';

  // v2026.10.03-2042: changing a link re-stamps the jobs and the customer-safe copies at
  // once (it used to wait for the Relink button), and keeps custAccess in step.
  const afterLinkChange = async (prev) => {
    await Storage.syncCustAccess(prev);
    Storage.relinkJobEmployeeUids().catch(err => console.warn('relink after link change', err));
  };
  listEl.querySelectorAll('[data-unlink]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const prev = { ...(Storage.getSettings().customerLinks || {}) };
      const next = { ...prev };
      delete next[btn.dataset.unlink];
      await Storage.setSetting('customerLinks', next);
      renderCustomerLinks();
      afterLinkChange(prev);
    });
  });
  listEl.querySelectorAll('[data-hours-see]').forEach(box => {
    box.addEventListener('change', () => Storage.setCustomerHours(box.dataset.hoursSee, { canSee: box.checked }));
  });
  listEl.querySelectorAll('[data-hours-start]').forEach(inp => {
    inp.addEventListener('change', () => Storage.setCustomerHours(inp.dataset.hoursStart, { started: inp.value || '' }));
  });
  if (addBtn && !addBtn.dataset.wired) {
    addBtn.dataset.wired = '1';
    addBtn.addEventListener('click', async () => {
      if (!custLinkPick || !acctSel.value) return;
      const prev = { ...(Storage.getSettings().customerLinks || {}) };
      const next = { ...prev };
      next[custLinkPick] = acctSel.value;
      custLinkPick = null;
      const si = document.getElementById('customer-link-search');
      if (si) si.value = '';
      await Storage.setSetting('customerLinks', next);
      renderCustomerLinks();
      await Storage.syncCustAccess(prev);
      Storage.relinkJobEmployeeUids().catch(err => console.warn('relink after link change', err));
    });
  }
}

// Linking a name to an account only stamps jobs saved afterwards. This walks
// every job and re-stamps the ones whose links have since changed.
let relinkWired = false;
function wireEmployeeRelink() {
  const btn = document.getElementById('employee-relink-btn');
  const status = document.getElementById('employee-relink-status');
  if (!btn) return;
  btn.style.display = isAdminRole() ? '' : 'none';
  if (relinkWired) return;
  relinkWired = true;
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    if (status) status.textContent = 'Checking every job…';
    try {
      const { scanned, updated } = await Storage.relinkJobEmployeeUids();
      if (status) {
        status.textContent = updated
          ? `Updated ${updated} of ${scanned} jobs — those people can see them now.`
          : `Checked ${scanned} jobs — all already linked correctly.`;
      }
    } catch (e) {
      console.warn('relink', e);
      if (status) status.textContent = 'Could not finish — check your connection and try again.';
    }
    btn.disabled = false;
  });
}

function isCustomerRole() { return Storage.getRole() === 'customer'; }
function isAdminRole() { return Storage.getRole() === 'admin'; }
function isBookkeeperRole() { return Storage.getRole() === 'bookkeeper'; }
// Bookkeeper and customer can never modify anything
// Previewing (View as, v2026.11.27-0333) is read-only for every role: nothing is saved under the wrong person.
function isReadOnlyRole() { return Storage.isPreviewing() || isCustomerRole() || isBookkeeperRole(); }
// Admin and bookkeeper see all notes and customers
function canViewAllRole() { return isAdminRole() || isBookkeeperRole(); }

// A note counts as "shared" only when someone with a limited role
// (employee/customer) is on its assigned list — admin/bookkeeper accounts
// see every note anyway, so sharing with them means nothing for the badge.
// Shared pills (v2026.10.01-1827): one per employee/customer the note is shared with,
// first name only. The row is filled with as many as fit and the rest become
// "+N" — measured after layout by fitSharedPills, since names vary in width.
function sharedNames(note) {
  if (!note || !Array.isArray(note.assignedTo)) return [];
  // Calendar colour (v2026.10.01-1832) comes from the EMPLOYEE NAME an account is linked
  // to in Settings › Time Logger. Customers and unlinked accounts have none
  // and keep the plain pill.
  const links = Storage.getSettings().employeeLinks || {};
  const empFor = (uid) => Object.keys(links).find(n => links[n] === uid) || null;
  // Display name, best source first (v2026.10.01-2305): the linked Employees name, the
  // linked customer, a customer whose details contain the account's email,
  // the account's own name — and only then the email.
  const custLinks = Storage.getSettings().customerLinks || {};
  const linkedCust = (uid) => Object.keys(custLinks).find(cid => custLinks[cid] === uid) || null;
  const custByEmail = (email) => {
    const e = String(email || '').trim().toLowerCase();
    if (!e) return null;
    const hits = Storage.liveCustomers().filter(c => {
      const def = Storage.getDefaultNoteForCustomer(c.id);
      return def && String(def.body || '').toLowerCase().includes(e);
    });
    return hits.length === 1 ? hits[0].id : null;   // ambiguous → no guess
  };
  const seen = Storage.noteSeenAt(note.id);
  return note.assignedTo.map(uid => Storage.getMember(uid))
    .filter(m => m && (m.role === 'employee' || m.role === 'customer'))
    .map(m => {
      const emp = m.role === 'employee' ? empFor(m.uid) : null;
      let name = emp ? emp.split(/\s+/)[0] : '';
      if (!name) {
        const cid = linkedCust(m.uid) || custByEmail(m.email);
        if (cid) name = (customerCrumbLabel(cid) || '').trim();
      }
      if (!name && m.name) name = String(m.name).trim().split(/\s+/)[0];
      if (!name) name = String(m.email || '').split('@')[0] || '?';   // as before
      return { name, emp, uid: m.uid };
    })
    // Who opened it last comes first (v2026.12.12-0659); nobody on record keeps the shared order.
    .map((x, i) => ({ ...x, i, at: seen[x.uid] || '' }))
    .sort((a, b) => b.at.localeCompare(a.at) || a.i - b.i);
}
function sharedPillsInner(note) {
  return sharedNames(note).map(({ name, emp }) =>
    `<span class="shared-badge" title="Shared with ${escapeHtml(name)}"${emp ? ` style="${chipStyle(emp)}"` : ''}>${escapeHtml(name)}</span>`).join('')
    + '<span class="shared-badge shared-more" hidden></span>';
}
function sharedPillsHtml(note) {
  if (!isSharedWithLimitedUsers(note)) return '';
  fitSharedPillsSoon();
  return `<span class="shared-pills">${sharedPillsInner(note)}</span>`;
}
function fitSharedPills() {
  document.querySelectorAll('.shared-pills').forEach(box => {
    if (box.hidden || !box.offsetParent) return;
    const pills = [...box.querySelectorAll('.shared-badge:not(.shared-more)')];
    const more = box.querySelector('.shared-more');
    pills.forEach(p => { p.hidden = false; });
    if (more) more.hidden = true;
    if (!more || box.scrollWidth <= box.clientWidth + 1) return;
    more.hidden = false;
    // Drop names from the end until the rest plus "+N" fit; always keep one.
    for (let k = pills.length - 1; k >= 1; k--) {
      pills[k].hidden = true;
      more.textContent = '+' + (pills.length - k);
      if (box.scrollWidth <= box.clientWidth + 1) break;
    }
  });
}
var fitPillsQueued = false;   // var: hoisted, safe if a render runs first
function fitSharedPillsSoon() {
  if (fitPillsQueued) return;
  fitPillsQueued = true;
  requestAnimationFrame(() => { fitPillsQueued = false; fitSharedPills(); });
}
window.addEventListener('resize', fitSharedPillsSoon);

function isSharedWithLimitedUsers(note) {
  if (!note || !Array.isArray(note.assignedTo)) return false;
  return note.assignedTo.some(uid => {
    const m = Storage.getMember(uid);
    return !!m && (m.role === 'employee' || m.role === 'customer');
  });
}

// ---------- shared pill tooltip (tap a pill → who is this shared with) ----------
const sharedTooltip = document.getElementById('shared-tooltip');
let sharedTooltipTimer = null;

function hideSharedTooltip() {
  if (!sharedTooltip) return;
  sharedTooltip.hidden = true;
  if (sharedTooltipTimer) { clearTimeout(sharedTooltipTimer); sharedTooltipTimer = null; }
}

function showSharedTooltip(pillEl, note) {
  if (!sharedTooltip) return;
  // Always show SOMETHING on tap — silent no-shows made the pill impossible
  // to diagnose. List every assigned entry, including admins/bookkeepers and
  // uids that no longer resolve to a member ("removed user").
  let html;
  if (!note) {
    html = "Couldn't load this note.";
  } else {
    const entries = (note.assignedTo || []).map(uid => {
      const m = Storage.getMember(uid);
      if (!m) return `<em>removed user</em><span class="tooltip-role">${escapeHtml(uid.slice(0, 8))}…</span>`;
      return `${escapeHtml(m.name || m.email || m.uid)}<span class="tooltip-role">${escapeHtml(m.role)}</span>`;
    });
    html = entries.length === 0
      ? 'Not shared with anyone.'
      : 'Shared with:<br>' + entries.join('<br>');
  }
  sharedTooltip.innerHTML = html;
  sharedTooltip.hidden = false;
  // Position above the pill, clamped to the viewport; below it if no room
  const r = pillEl.getBoundingClientRect();
  const tw = sharedTooltip.offsetWidth;
  let left = r.left + r.width / 2 - tw / 2;
  left = Math.max(8, Math.min(left, window.innerWidth - tw - 8));
  let top = r.top - sharedTooltip.offsetHeight - 8;
  if (top < 8) top = r.bottom + 8;
  sharedTooltip.style.left = `${left}px`;
  sharedTooltip.style.top = `${top}px`;
  sharedTooltipTimer = setTimeout(hideSharedTooltip, 4000);
}

// Capture-phase so a pill tap never falls through to the card (which opens the note)
document.addEventListener('click', (e) => {
  const pill = e.target.closest ? e.target.closest('.shared-badge') : null;
  if (!pill) { hideSharedTooltip(); return; }
  e.stopPropagation();
  e.preventDefault();
  let note = null;
  if (pill.closest('#editor-shared-badge')) {
    note = currentId ? Storage.getNote(currentId) : null;
  } else {
    const card = pill.closest('.note-card');
    note = card ? Storage.getNote(card.dataset.id) : null;
  }
  hideSharedTooltip();
  showSharedTooltip(pill, note);
}, true);

// ---------- Users tab ----------
// What is shared with one person (v2026.10.28-2315): every live note whose assignedTo
// has them, plus the price table for employees. Opened from Settings › Members.
function memberSharedNotes(uid) {
  return Storage.listAllNotes().filter(n => (n.assignedTo || []).includes(uid));
}
let memberSharedUid = null;
function openMemberSharedModal(uid) {
  const modal = document.getElementById('member-shared-modal');
  if (!modal) return;
  memberSharedUid = uid;
  renderMemberSharedModal();
  modal.hidden = false;
}
function renderMemberSharedModal() {
  const modal = document.getElementById('member-shared-modal');
  const list = document.getElementById('member-shared-list');
  const priceRow = document.getElementById('member-shared-price');
  if (!modal || !list || !memberSharedUid) return;
  const uid = memberSharedUid;
  const m = Storage.listMembers().find(x => x.uid === uid);
  document.getElementById('member-shared-title').textContent = 'Shared with ' + ((m && (m.name || m.email)) || 'this person');
  // Price table — employees only, same rule as Share / unshare price table.
  if (priceRow) {
    const isEmp = m && m.role === 'employee';
    priceRow.hidden = !isEmp;
    if (isEmp) {
      const on = Storage.getPriceConfig().sharedWith.includes(uid);
      priceRow.innerHTML = `<span class="member-shared-what">Price table: <strong>${on ? 'shared' : 'not shared'}</strong></span>`
        + `<button type="button" class="secondary member-shared-price-toggle">${on ? 'Unshare' : 'Share'}</button>`;
      priceRow.querySelector('button').addEventListener('click', async () => {
        const cur = Storage.getPriceConfig().sharedWith;
        const next = on ? cur.filter(u => u !== uid) : [...new Set([...cur, uid])];
        await Storage.savePriceConfig({ sharedWith: next });
        renderMemberSharedModal();
      });
    }
  }
  const notes = memberSharedNotes(uid);
  list.innerHTML = notes.length ? notes.map(n => {
    const title = splitTitleAndBody(n.body || '').title || 'Untitled';
    const sub = n.isDefault ? 'Customer record'
      : (n.customerId ? (customerCrumbLabel(n.customerId) || 'Customer') : 'General note');
    return `<li class="member-item member-shared-item">
      <button type="button" class="member-shared-open" data-id="${escapeHtml(n.id)}">
        <span class="member-shared-name">${escapeHtml(title)}</span>
        <span class="member-shared-sub">${escapeHtml(sub)}</span>
      </button>
      <button type="button" class="secondary member-shared-unshare" data-id="${escapeHtml(n.id)}">Unshare</button>
    </li>`;
  }).join('') : '<li class="member-item">No notes are shared with them.</li>';
  list.querySelectorAll('.member-shared-unshare').forEach(b => b.addEventListener('click', () => {
    const note = Storage.getNote(b.dataset.id);
    if (!note) return;
    Storage.assignUsersToNote(note.id, (note.assignedTo || []).filter(u => u !== uid));
    renderMemberSharedModal();
    renderMembersList();       // the count on the member's button
  }));
  list.querySelectorAll('.member-shared-open').forEach(b => b.addEventListener('click', () => {
    const note = Storage.getNote(b.dataset.id);
    if (!note) return;
    // Closing the sheet retires its history entry with an async history.back();
    // open the note only after that lands, or its own entry would be popped.
    window.addEventListener('popstate', () => setTimeout(() => {
      returnScreen = note.customerId ? 'customer-notes' : 'notes';
      activeCustomerId = note.customerId || null;
      showEditor(note, 'note');
    }, 0), { once: true });
    modal.hidden = true;
  }));
}
(() => {
  const modal = document.getElementById('member-shared-modal');
  const close = document.getElementById('member-shared-close');
  if (close) close.addEventListener('click', () => { modal.hidden = true; });
  if (modal) modal.addEventListener('click', (e) => { if (e.target === modal) modal.hidden = true; });
})();

function renderMembersList() {
  const membersList = document.getElementById('members-list');
  const invitesList = document.getElementById('invites-list');
  const role = Storage.getRole();
  if (!membersList || role !== 'admin') return;

  const members = Storage.listMembers();
  const currentUid = Storage.getUid();
  // You may demote yourself, but not if you are the last admin — that would
  // leave the company with nobody who can invite, set roles or run the
  // QuickBooks side, and no way back in. Pending admin INVITES do not count:
  // an unaccepted invite is not a person who can let you back in.
  // (v2026.09.21-2317. Before this, your own row was simply disabled with no
  // explanation, which read as a bug.)
  const otherAdmins = members.filter(m => m.uid !== currentUid && m.role === 'admin').length;
  const lastAdmin = otherAdmins === 0;
  // .member-card, NOT .member-item — that class is shared with eight other
  // lists (customer pickers, share list, trash), so it can't be restructured
  // here. An email is the only thing identifying a user, and squeezing it
  // beside a role select meant it was always the part that got clipped; on its
  // own line it wraps in full.
  membersList.innerHTML = members.map(m => `
    <li class="member-card">
      <div class="member-card-top">
        <span class="member-card-email">${escapeHtml(m.email || m.uid)}</span>
        ${m.uid !== currentUid ? `<button class="member-remove-btn" data-uid="${escapeHtml(m.uid)}" title="Remove">✕</button>` : ''}
      </div>
      <label class="member-field">
        <span class="member-field-label">Role</span>
        <select class="member-role-select" data-uid="${escapeHtml(m.uid)}" ${m.uid === currentUid && lastAdmin ? 'disabled' : ''}>
          <option value="admin" ${m.role === 'admin' ? 'selected' : ''}>Admin</option>
          <option value="employee" ${m.role === 'employee' ? 'selected' : ''}>Employee</option>
          <option value="bookkeeper" ${m.role === 'bookkeeper' ? 'selected' : ''}>Bookkeeper</option>
          <option value="customer" ${m.role === 'customer' ? 'selected' : ''}>Customer</option>
        </select>
      </label>
      ${m.uid === currentUid && lastAdmin
        ? '<p class="member-note">You are the only admin, so you cannot change your own role. Make someone else an admin first.</p>'
        : ''}
      ${(m.role === 'employee' || m.role === 'customer')
        ? `<button class="secondary member-shared-btn" type="button" data-uid="${escapeHtml(m.uid)}">Shared notes (${memberSharedNotes(m.uid).length})</button>`
        : ''}
    </li>
  `).join('');
  membersList.querySelectorAll('.member-shared-btn').forEach(btn => {
    btn.addEventListener('click', () => openMemberSharedModal(btn.dataset.uid));
  });

  membersList.querySelectorAll('.member-role-select').forEach(sel => {
    // Remembered so the select can be put back if the confirmation is declined
    // — a <select> has already changed by the time `change` fires.
    const was = sel.value;
    sel.addEventListener('change', async () => {
      if (sel.dataset.uid === currentUid && sel.value !== 'admin') {
        // Demoting yourself takes effect at once and hides this whole section,
        // so this confirmation is the only warning there is.
        const ok = await askConfirm(
          'You will lose admin access straight away — no more users, roles, invites or company settings. Another admin would have to put you back.',
          { title: 'Change your own role?', okLabel: 'Change it' });
        if (!ok) { sel.value = was; return; }
      }
      await Storage.updateMemberRole(sel.dataset.uid, sel.value);
    });
  });
  membersList.querySelectorAll('.member-remove-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (await askConfirm('They lose access to everything in this company.',
          { title: 'Remove this user?', okLabel: 'Remove' })) {
        await Storage.removeMember(btn.dataset.uid);
        renderMembersList();
      }
    });
  });

  if (invitesList) {
    const invites = Storage.listInvites();
    invitesList.innerHTML = invites.length === 0
      ? '<li style="font-size:13px;color:var(--ink-soft)">No pending invites</li>'
      : invites.map(inv => {
        // A founder invite is in this list so you can see and cancel it — but
        // it is NOT someone joining here, and saying "Invited as admin" would
        // read as exactly the thing it isn't.
        const what = inv.kind === 'newOrg'
          ? `Starting their own company${inv.companyName ? ` — ${escapeHtml(inv.companyName)}` : ''}`
            + ` · ${describeInviteExpiry(inv.expiresAt)}`
          : `Invited as ${escapeHtml(inv.role)}`;
        return `
        <li class="member-card">
          <div class="member-card-top">
            <span class="member-card-email">${escapeHtml(inv.email)}</span>
            <button class="invite-resend-btn" data-resend="${escapeHtml(inv.email)}">Resend</button>
            <button class="member-remove-btn" data-email="${escapeHtml(inv.email)}" title="Cancel">✕</button>
          </div>
          <span class="member-field-label">${what}</span>
        </li>`;
      }).join('');
    invitesList.querySelectorAll('.member-remove-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        await Storage.cancelInvite(btn.dataset.email);
        renderMembersList();
      });
    });
    // Resend sends the SAME link again — it doesn't touch the invite record, so
    // an expiry is not extended by resending. Cancel and re-invite for that.
    invitesList.querySelectorAll('.invite-resend-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const to = btn.dataset.resend;
        btn.disabled = true;
        const prev = btn.textContent;
        btn.textContent = 'Sending…';
        try {
          await sendSignInLinkToEmail(auth, to, { url: APP_URL, handleCodeInApp: true });
          btn.textContent = 'Sent';
        } catch (err) {
          console.error(err);
          // Firebase throttles repeated sends to one address, and says so in
          // the error — worth showing rather than a generic failure.
          btn.textContent = 'Failed';
          if (inviteStatus) inviteStatus.textContent = `Could not resend to ${to}: ${err.message || err}`;
        }
        // Stays disabled for a moment: Firebase rate-limits one address, and a
        // button that can be hammered invites exactly that.
        setTimeout(() => { btn.textContent = prev; btn.disabled = false; }, 4000);
      });
    });
  }
}

const inviteBtn = document.getElementById('invite-btn');
const inviteEmailInput = document.getElementById('invite-email');
const inviteRoleSelect = document.getElementById('invite-role');
const inviteStatus = document.getElementById('invite-status');

if (inviteBtn) {
  inviteBtn.addEventListener('click', async () => {
    const email = inviteEmailInput ? inviteEmailInput.value.trim() : '';
    const role = inviteRoleSelect ? inviteRoleSelect.value : 'employee';
    if (!email) { if (inviteStatus) inviteStatus.textContent = 'Please enter an email.'; return; }
    inviteBtn.disabled = true;
    if (inviteStatus) inviteStatus.textContent = 'Sending…';
    try {
      await Storage.inviteUser(email, role);
      // Email them a sign-in link that doubles as the invite.
      // Note: no localStorage write here — this browser isn't the one signing in.
      try {
        await sendSignInLinkToEmail(auth, email, { url: APP_URL, handleCodeInApp: true });
        if (inviteStatus) inviteStatus.textContent = `Invited ${email} — sign-in link sent.`;
      } catch (mailErr) {
        console.error(mailErr);
        if (inviteStatus) inviteStatus.textContent = `Invite created, but the email failed: ${mailErr.message || mailErr}`;
      }
      if (inviteEmailInput) inviteEmailInput.value = '';
      renderMembersList();
    } catch (e) {
      if (inviteStatus) inviteStatus.textContent = inviteFailText(e);
    }
    inviteBtn.disabled = false;
  });
}

// The rules refuse to replace another company's pending invite (v2026.11.10-2015), and
// the row can't be read to check first — so a refusal here means that.
function inviteFailText(e) {
  if (e && e.code === 'permission-denied') return 'This email already has a pending invite from another company. They need to cancel it first.';
  return 'Failed: ' + ((e && e.message) || e);
}

// A founder invite dies after a fortnight, so the pending list has to say how
// long is left — an invite that quietly stopped working looks identical to one
// that never arrived. Days, not a date: "expires in 3 days" is the thing you
// act on.
function describeInviteExpiry(expiresAt) {
  const ms = Number(expiresAt) || 0;
  if (!ms) return 'no expiry recorded';
  const left = ms - Date.now();
  if (left <= 0) return 'EXPIRED — cancel and send a new one';
  const days = Math.ceil(left / 86400000);
  if (days === 1) return 'expires today';
  return `expires in ${days} days`;
}

// ---------- company name ----------
// Any admin can rename their own company. That includes you: the original org
// predates names entirely, so this is also how it gets one.
const orgNameInput = document.getElementById('org-name-input');
const orgNameBtn = document.getElementById('org-name-save');
const orgNameRow = document.getElementById('org-name-row');
const orgNameStatus = document.getElementById('org-name-status');

function refreshOrgNameUi() {
  if (!orgNameRow) return;
  orgNameRow.hidden = !isAdminRole();
  if (orgNameInput) orgNameInput.value = Storage.getOrgName();
  if (orgNameStatus) orgNameStatus.textContent = '';
}
if (orgNameBtn) {
  orgNameBtn.addEventListener('click', async () => {
    const name = orgNameInput ? orgNameInput.value.trim() : '';
    orgNameBtn.disabled = true;
    try {
      await Storage.setOrgName(name);
      if (orgNameStatus) orgNameStatus.textContent = 'Saved.';
      // The Account line above reads from the same value.
      if (accountOrgEl) { accountOrgEl.textContent = name; accountOrgEl.hidden = !name; }
    } catch (e) {
      if (orgNameStatus) orgNameStatus.textContent = 'Failed: ' + (e.message || e);
    }
    orgNameBtn.disabled = false;
  });
}

// ---------- invite a new company (founder only) ----------
// This is the one action in the app that creates data outside your own org, so
// it is kept apart from the ordinary invite form and gated twice: the section
// is hidden unless Storage.canInviteNewOrg(), and firestore.rules refuses the
// write regardless of what the UI does.
const newOrgRow = document.getElementById('new-org-row');
const newOrgEmail = document.getElementById('new-org-email');
const newOrgName = document.getElementById('new-org-name');
const newOrgBtn = document.getElementById('new-org-btn');
const newOrgStatus = document.getElementById('new-org-status');

function refreshNewOrgUi() {
  if (!newOrgRow) return;
  newOrgRow.hidden = !Storage.canInviteNewOrg();
}

if (newOrgBtn) {
  newOrgBtn.addEventListener('click', async () => {
    const email = newOrgEmail ? newOrgEmail.value.trim() : '';
    const company = newOrgName ? newOrgName.value.trim() : '';
    if (!email) { if (newOrgStatus) newOrgStatus.textContent = 'Please enter an email.'; return; }
    if (!company) { if (newOrgStatus) newOrgStatus.textContent = 'Please enter a company name.'; return; }
    // A confirm, not because the write is dangerous to you, but because it is
    // irreversible for THEM once accepted — an org with their data in it can't
    // be un-created from here.
    if (!await askConfirm(`${email} becomes the admin of “${company}” — a separate company with its own customers, calendar and hours. None of your data goes with it.`,
        { title: 'Invite a new company?', okLabel: 'Send invite', danger: false })) return;
    newOrgBtn.disabled = true;
    if (newOrgStatus) newOrgStatus.textContent = 'Sending…';
    try {
      await Storage.inviteNewOrg(email, company);
      // Same emailed sign-in link as an ordinary invite — it is the invite.
      // No localStorage write: this browser isn't the one that will sign in.
      try {
        await sendSignInLinkToEmail(auth, email, { url: APP_URL, handleCodeInApp: true });
        if (newOrgStatus) newOrgStatus.textContent = `Invited ${email} to start ${company} — sign-in link sent.`;
      } catch (mailErr) {
        console.error(mailErr);
        if (newOrgStatus) newOrgStatus.textContent = `Invite created, but the email failed: ${mailErr.message || mailErr}`;
      }
      // Shown whether or not the email got through: the email is a convenience,
      // not the mechanism. The invite is matched by EMAIL ADDRESS at sign-in, so
      // any method — Google, a password, a link they request themselves —
      // works as long as they use the invited address.
      showHandoffPanel(email, company);
      if (newOrgEmail) newOrgEmail.value = '';
      if (newOrgName) newOrgName.value = '';
      renderMembersList();
    } catch (e) {
      if (newOrgStatus) newOrgStatus.textContent = inviteFailText(e);
    }
    newOrgBtn.disabled = false;
  });
}

// What to send someone by hand when the automatic email doesn't arrive.
//
// It is NOT the sign-in link — sendSignInLinkToEmail generates that on the
// server and never returns it to the browser, so there is nothing here to
// display. It doesn't matter: the invite is keyed to the EMAIL ADDRESS, and any
// sign-in method with that address finds it.
const newOrgHandoff = document.getElementById('new-org-handoff');
const newOrgHandoffText = document.getElementById('new-org-handoff-text');
const newOrgHandoffCopy = document.getElementById('new-org-handoff-copy');

function handoffMessage(email, company) {
  return [
    `You've been invited to set up ${company} in JobPilot.`,
    '',
    `1. Go to ${APP_URL}`,
    `2. Sign in using ${email} — any method works (Google, a password, or the emailed link).`,
    '3. Your company is created the first time you sign in, and you are its admin.',
    '',
    'The invitation lasts 14 days.',
  ].join('\n');
}
function showHandoffPanel(email, company) {
  if (!newOrgHandoff || !newOrgHandoffText) return;
  newOrgHandoffText.value = handoffMessage(email, company);
  newOrgHandoff.hidden = false;
}
if (newOrgHandoffCopy) {
  newOrgHandoffCopy.addEventListener('click', async () => {
    if (!newOrgHandoffText) return;
    const prev = newOrgHandoffCopy.textContent;
    try {
      await navigator.clipboard.writeText(newOrgHandoffText.value);
      newOrgHandoffCopy.textContent = 'Copied';
    } catch (err) {
      // Clipboard access is refused in plenty of ordinary situations (an
      // insecure origin, an iOS gesture the browser didn't like). Selecting the
      // text is the fallback, so it can still be copied by hand.
      newOrgHandoffText.focus();
      newOrgHandoffText.select();
      newOrgHandoffCopy.textContent = 'Copy it by hand';
    }
    setTimeout(() => { newOrgHandoffCopy.textContent = prev; }, 2500);
  });
}

// ---------- theme (light / dark) ----------
// ---------- theme ----------
// Three states, one button. 'auto' is stored as the ABSENCE of the key so an
// existing install keeps whatever it already chose; only a fresh one gets auto.
function getThemePref() {
  const v = localStorage.getItem('na-theme');
  return (v === 'light' || v === 'dark') ? v : 'auto';
}
function systemPrefersDark() {
  try { return window.matchMedia('(prefers-color-scheme: dark)').matches; }
  catch { return true; }   // dark is this app's default — outdoor trade use
}
function resolvedTheme() {
  const p = getThemePref();
  return p === 'auto' ? (systemPrefersDark() ? 'dark' : 'light') : p;
}
function applyTheme() {
  const theme = resolvedTheme();
  document.body.classList.toggle('dark-mode', theme === 'dark');
  document.documentElement.classList.toggle('dark-mode', theme === 'dark');   // v2026.09.30-2250
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#1f2937' : '#ffffff');
  const cs = document.querySelector('meta[name="color-scheme"]');   // v2026.10.26-0849: tints the Android system button bar
  if (cs) cs.setAttribute('content', theme === 'dark' ? 'dark' : 'light');
  const btn = document.getElementById('theme-cycle-btn');
  if (btn) {
    const p = getThemePref();
    // Auto alone says nothing about what you're looking at, so show what it
    // currently resolves to.
    const label = p === 'auto' ? `Auto · ${theme === 'dark' ? 'Dark' : 'Light'}`
      : (p === 'dark' ? 'Dark' : 'Light');
    btn.textContent = label;
    btn.setAttribute('aria-label', `Theme: ${label}. Tap to change.`);
  }
}
function cycleThemePref() {
  const next = { light: 'dark', dark: 'auto', auto: 'light' }[getThemePref()];
  if (next === 'auto') localStorage.removeItem('na-theme');
  else localStorage.setItem('na-theme', next);
  applyTheme();
  pushUserPrefs();
}
const themeCycleBtn = document.getElementById('theme-cycle-btn');
if (themeCycleBtn) themeCycleBtn.addEventListener('click', cycleThemePref);
// Follow the phone live while on auto — no reload needed at sunset.
try {
  window.matchMedia('(prefers-color-scheme: dark)')
    .addEventListener('change', () => { if (getThemePref() === 'auto') applyTheme(); });
} catch { /* older browsers: auto still resolves on load */ }
applyTheme();

// ---------- clock format button ----------
function applyClockButton() {
  const btn = document.getElementById('clock-cycle-btn');
  if (!btn) return;
  const p = getClockPref();
  const label = p === 'auto' ? `Auto · ${getClock24() ? '24-hour' : '12-hour'}`
    : (p === '24' ? '24-hour' : '12-hour');
  btn.textContent = label;
  btn.setAttribute('aria-label', `Time format: ${label}. Tap to change.`);
}
function cycleClockPref() {
  const next = { '12': '24', '24': 'auto', 'auto': '12' }[getClockPref()];
  if (next === 'auto') localStorage.removeItem('na-clock-24');
  else localStorage.setItem('na-clock-24', next === '24' ? '1' : '0');
  applyClockButton();
  pushUserPrefs();
  // Redraw whichever calendar view is showing so the change is immediate.
  if (calendarDayView && calendarDayView.classList.contains('active')) renderCalendarDay();
  else if (calendarView && calendarView.classList.contains('active')) renderCalendar();
}
// ---------- default job length (v2026.12.03-2212) ----------
const DEFAULT_JOB_LEN_CHOICES = [15, 30, 45, 60, 90, 120, 180, 240, 360, 480];
function fmtJobLen(min) {
  const h = Math.floor(min / 60), m = min % 60;
  return h && m ? `${h} h ${m} min` : (h ? `${h} hour${h === 1 ? '' : 's'}` : `${m} min`);
}
// DAYS WITHOUT BOOKED TIMES (v2026.12.16-0304): weekdays (0 = Sunday) on which customers see no grey
// Booked times. Company-wide, in the shared settings customers already read. Sat + Sun to start.
function busyHiddenDays() {
  const v = Storage.getSettings().busyHideDays;
  return Array.isArray(v) ? v.map(Number) : [0, 6];
}
function renderBusyHideDays() {
  const box = document.getElementById('busy-hide-days');
  if (!box) return;
  const on = busyHiddenDays();
  box.innerHTML = [1, 2, 3, 4, 5, 6, 0].map(d => `<label class="busy-day"><input type="checkbox" data-day="${d}"${on.includes(d) ? ' checked' : ''} />
    <span>${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]}</span></label>`).join('');
}
{ const box = document.getElementById('busy-hide-days');
  if (box) box.addEventListener('change', () => {
    const days = [...box.querySelectorAll('input[data-day]:checked')].map(x => Number(x.dataset.day)).sort();
    Storage.setSetting('busyHideDays', days);
  });
}
// DEFAULT START (v2026.12.19-1046): Settings › Jobs; a new job starts then, or when the day's last job ends.
function defaultJobStart() {
  const v = String(Storage.getSettings().defaultJobStart || '');
  return /^\d\d:\d\d$/.test(v) ? v : '08:00';
}
function nextFreeStart(date) {
  const def = defaultJobStart();
  const ends = Storage.listJobsByDate(date).map(jobSpan).filter(Boolean).map(sp => sp.trueEnd);
  const last = ends.length ? Math.max(...ends) : null;
  const defMin = minutesFromHHMM(def);
  if (last == null || last >= 24 * 60 - 15 || last <= defMin) return def;
  return `${String(Math.floor(last / 60)).padStart(2, '0')}:${String(last % 60).padStart(2, '0')}`;
}
{ const el = document.getElementById('default-job-start');
  if (el) el.addEventListener('change', () => { if (/^\d\d:\d\d$/.test(el.value)) Storage.setSetting('defaultJobStart', el.value); });
}
function renderDefaultJobLen() {
  { const el = document.getElementById('default-job-start'); if (el) el.value = defaultJobStart(); }
  const sel = document.getElementById('default-job-len');
  if (!sel) return;
  const cur = defaultJobMinutes();
  const opts = DEFAULT_JOB_LEN_CHOICES.includes(cur) ? DEFAULT_JOB_LEN_CHOICES
    : [...DEFAULT_JOB_LEN_CHOICES, cur].sort((a, b) => a - b);
  sel.innerHTML = opts.map(m => `<option value="${m}"${m === cur ? ' selected' : ''}>${fmtJobLen(m)}</option>`).join('');
}
const defaultJobLenSel = document.getElementById('default-job-len');
if (defaultJobLenSel) defaultJobLenSel.addEventListener('change', () => {
  Storage.setSetting('defaultJobMinutes', Number(defaultJobLenSel.value));
  if (calendarDayView && calendarDayView.classList.contains('active')) renderCalendarDay();
});
const clockCycleBtn = document.getElementById('clock-cycle-btn');
if (clockCycleBtn) clockCycleBtn.addEventListener('click', cycleClockPref);
applyClockButton();

const moveCheckedToggle = document.getElementById('setting-move-checked');
if (moveCheckedToggle) {
  moveCheckedToggle.addEventListener('change', () => {
    localStorage.setItem('na-move-checked', moveCheckedToggle.checked ? '1' : '0');
    pushUserPrefs();
  });
}

const collapseSearchToggle = document.getElementById('setting-collapse-search');
if (collapseSearchToggle) {
  collapseSearchToggle.addEventListener('change', () => {
    localStorage.setItem('na-collapse-search', collapseSearchToggle.checked ? '1' : '0');
    pushUserPrefs();
    refreshSearchCollapse();
  });
}

// The other device's text into the open note, keeping the cursor roughly where it was (v2026.12.12-0917).
function applyRemoteNoteText(body) {
  const { title, body: rest } = splitTitleAndBody(body);
  const keep = (el, v) => {
    const focused = document.activeElement === el;
    const a = el.selectionStart, b = el.selectionEnd;
    el.value = v;
    if (focused && a != null) { try { el.setSelectionRange(Math.min(a, v.length), Math.min(b, v.length)); } catch (e) {} }
  };
  keep(titleInput, title);
  keep(bodyInput, rest);
  try { renderHighlights(); } catch (e) {}
}
function rerenderCurrent() {
  if (signinView && signinView.classList.contains('active')) return;
  if (editorView.classList.contains('active')) {
    // A remote edit to the OPEN note makes undo snapshots stale — clear them
    // and tell the user. Our own saves keep lastKnownRemoteBody current, so
    // they never trigger this.
    if (currentType === 'note' && currentId && lastKnownRemoteBody !== null) {
      const fresh = Storage.getNote(currentId);
      if (fresh && fresh.body !== lastKnownRemoteBody) {
        // CHANGED ON ANOTHER DEVICE (v2026.12.12-0917). Nothing typed here since the last save → take theirs in.
        // Typed here too → ours is saved (it's what's on screen) and theirs is a tap away.
        const local = composeBody(titleInput.value, bodyInput.value);
        const theirs = fresh.body;
        if (local === lastKnownRemoteBody || local === theirs) {
          lastKnownRemoteBody = theirs;
          if (local !== theirs) {
            applyRemoteNoteText(theirs);
            resetUndo();
            showEditorToast('Updated from another device');
          }
        } else {
          lastKnownRemoteBody = theirs;   // so the save below goes through
          if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
          commitSave();
          showActionToast('Also changed on another device — yours kept. Tap to see theirs', () => showAlert(theirs, 'The other version'), 10000);
        }
      }
    }
    return;
  }
  // Invoices (v2026.12.07-0415): the list follows changes; the open editor is never redrawn under you.
  const invL = document.getElementById('invoices-view'), invE = document.getElementById('invoice-view');
  if (invE && invE.classList.contains('active')) return;
  if (invL && invL.classList.contains('active')) { renderInvoicesList(); return; }
  if (listView.classList.contains('active')) renderNotesList();
  else if (customersView.classList.contains('active')) renderCustomersList();
  else if (customerNotesView.classList.contains('active') && activeCustomerId) {
    showCustomerNotes(activeCustomerId, customerNotesReturnTo);
  } else if (calendarView && calendarView.classList.contains('active')) {
    renderCalendar();
  } else if (calendarDayView && calendarDayView.classList.contains('active')) {
    renderCalendarDay();
  } else if (priceView && priceView.classList.contains('active')) {
    // An open cell holds text nobody has saved yet, and re-rendering rebuilds
    // the cell empty. A background sync must not eat a half-typed price —
    // same rule as #hours-view being left out of this function entirely.
    if (!openCellKey) renderPriceTable();
  } else if (orphanView && orphanView.classList.contains('active')) {
    renderOrphanList();
  } else if (settingsView.classList.contains('active')) {
    renderKeywordList();
    renderEmployeeList();
    renderMembersList();
    refreshTrashUi();
  }
}

let unsubStorage = null;
onAuthStateChanged(auth, async (user) => {
  if (unsubStorage) { unsubStorage(); unsubStorage = null; }
  if (user) showLoadingCard(true);     // before the awaits below, not after
  if (user) startupMark('auth');   // v2026.12.14-2152
  if (user) {
    // A real user arrived — stop any pending restore wait and remember that
    // this browser has a session, so the next cold start knows to wait.
    if (restoreTimer) { clearTimeout(restoreTimer); restoreTimer = null; }
    firstAuthEmission = false;
    markSession();
  }
  if (!user) {
    showLoadingCard(false);            // signing out returns to the form
    // Give a pending magic-link sign-in a chance to complete before showing the sign-in screen.
    await emailLinkSigninReady;
    if (auth.currentUser) return; // link sign-in succeeded; a new auth event will follow
    Storage.signedOut();
    prefsLoaded = false;     // don't write this account's prefs under the next
    // iOS Safari opens IndexedDB slowly during page load, so Firebase's FIRST
    // callback can be a spurious null even when a session is stored — the real
    // user turns up a beat later. Committing to the sign-in form on that null
    // is what made every app open flash the sign-in screen. When this browser
    // is known to have had a session, hold the boot splash and wait for the
    // second emission instead. A deliberate sign-out clears the flag, so this
    // never costs anyone a wait.
    // A link sign-in in flight owns the screen — never paint over its card.
    const linkinUp = !!(linkinCard && !linkinCard.hidden);
    if (firstAuthEmission && hadSession() && !linkinUp) {
      firstAuthEmission = false;
      // The LOADING CARD, not the bare boot splash: it says what is happening
      // and spins while it does. showLoadingCard only paints when the sign-in
      // screen is active, so activate it first — this is the one case where we
      // WANT to be on that screen without the form.
      showBoot();
      signinView.classList.add('active');
      showLoadingCard(true);
      if (restoreTimer) clearTimeout(restoreTimer);
      restoreTimer = setTimeout(() => {
        restoreTimer = null;
        clearSessionFlag();   // the session really is gone — don't stall again
        showLoadingCard(false);
        startupDone = true;
        showSignin();
      }, RESTORE_GRACE_MS);
      return;
    }
    firstAuthEmission = false;
    startupDone = true;   // waiting for someone to sign in isn't startup time
    showSignin();
    return;
  }
  // Signed in — resolve org (creates or joins), then migrate if needed
  // A refused read on a FIRST sign-in is usually the server catching up with
  // a membership created a moment ago — a restart always fixed it. So retry
  // quietly a few times before showing any error (v2026.10.03-2119). Only permission
  // errors are retried; "no invite" and "expired" are real answers.
  const loadAccount = async () => {
    await Storage.init(user.uid, user.email);
    startupMark('account');
    // Wait for initial snapshots
    await new Promise((resolve) => {
      const un = Storage.onChange(() => {
        if (Storage.isReady()) { un(); resolve(); }
      });
    });
    startupMark('data');
    await Storage.maybeMigrateFromOldPath(user.uid);
    startupMark('check');
  };
  const setLoadingText = (txt) => {
    const msg = document.querySelector('#loading-card .signin-message');
    if (msg) msg.innerHTML = '<span class="nav-spinner" style="width:18px;height:18px;border-width:3px;vertical-align:-3px;"></span> ' + escapeHtml(txt);
  };
  try {
    const waits = [1000, 1500, 2500];
    for (let attempt = 0; ; attempt++) {
      try {
        await loadAccount();
        break;
      } catch (e) {
        const denied = e && (e.code === 'permission-denied' || /insufficient permissions/i.test(e.message || ''));
        if (!denied || attempt >= waits.length) throw e;
        console.warn('Account load refused — retrying', attempt + 1, e);
        setLoadingText('Setting up your account…');
        await new Promise(r => setTimeout(r, waits[attempt]));
      }
    }
    setLoadingText('Signing you in — please wait…');
    // Subscribe after a successful load (was before the migration check; the
    // retry loop re-inits, so subscribing inside it would stack listeners)
    unsubStorage = Storage.onChange(rerenderCurrent);
  } catch (err) {
    console.error('Account load failed:', err);
    showLoadingCard(false);
    if (bootView) bootView.classList.remove('active');
    showInitError(user, err);
    return;
  }
  hideInitError();
  // Link sign-in finished and the account loaded — retire the "Finishing
  // sign-in…" card so a later sign-out shows the normal form.
  showLinkinCard(false);
  // Hide write controls for customer role
  applyRoleUI(Storage.getRole());
  // An admin can change our role while we're using the app — follow it live
  Storage.onRoleChange((newRole, prevRole) => {
    if (!newRole) {
      // Removed from the org: close up and show the no-access banner
      if (editorView.classList.contains('active')) commitAndCleanupEditor();
      showInitError(user, { code: 'app/no-access' });
      return;
    }
    // Leave the editor first — a demoted user must not keep typing into a
    // note the server will now reject (saves are flushed on the way out).
    if (editorView.classList.contains('active')) commitAndCleanupEditor();
    applyPreviewChrome();   // a demoted admin's preview ends with their admin role (View as)
    applyRoleUI(newRole);
    // Land on home: the previous screen (customers, a note list) may no longer
    // be readable under the new role.
    goHome();
    showEditorToast(`Your access level changed to ${ROLE_LABELS[newRole] || newRole}`);
  });
  await initUserPrefs();     // before the first render, so the theme is right
  startupMark('prefs');
  showLoadingCard(false);
  showNotes();
  startupMark('shown');
  startupFinish();   // v2026.12.14-2152
  // Only after sign-in and the first snapshot: the picker needs the customer
  // list, and an unauthenticated user has nowhere to put a shared file.
  handleIncomingShare();
  // One-time catch-up: stamp customer names onto already-shared notes
  Storage.backfillAssignedCustomerNames();
  // Bin anything that has sat in Trash longer than 30 days
  Storage.purgeExpiredTrash();
  // Both sweeps read the member list, which can arrive after the notes —
  // wait for it, or an empty list would unshare every note (v2026.10.12).
  Storage.whenMembersLoaded().then(() => {
    // Drop stale assignments left behind by removed members (field edit only)
    Storage.cleanupOrphanedAssignments();
    // Strip admin/bookkeeper uids from assignedTo — they see everything anyway
    Storage.cleanupElevatedAssignments();
  });
  // First magic-link sign-in (or forgot-password): prompt to set a password.
  if (pendingPasswordPrompt) {
    pendingPasswordPrompt = false;
    showSetPasswordModal();
  }
  // (A new company's tour/sample-data offer used to be a modal fired from here.
  // It is the getting-started cards on the home screen now, which need no
  // trigger — renderNotesList decides whether to draw them.)
});

// ---------- startup times (v2026.12.14-2152) ----------
var STARTUP_STEPS = [['code', 'Code loaded'], ['auth', 'Signed in'], ['account', 'Company found'], ['data', 'Data loaded'],
  ['check', 'Old-version check'], ['prefs', 'Your settings'], ['shown', 'Screen shown']];
function deviceLabel() {
  const ua = navigator.userAgent || '';
  const os = /iPhone/.test(ua) ? 'iPhone' : (/iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) ? 'iPad'
    : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'Chromebook' : /Linux/.test(ua) ? 'Linux' : 'Device';
  const br = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung' : /Firefox|FxiOS/.test(ua) ? 'Firefox'
    : /CriOS|Chrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : '';
  let app = false;
  try { app = matchMedia('(display-mode: standalone)').matches || !!navigator.standalone; } catch (e) {}
  return [os, br, app ? 'installed' : 'browser'].filter(Boolean).join(' · ');
}
function startupFinish() {
  if (startupDone) return;
  startupDone = true;
  if ((startupMarks.shown || 0) > 120000) return;   // something else held it up (a sign-in screen)
  const entry = { at: new Date(Math.round(performance.timeOrigin || (Date.now() - performance.now()))).toISOString(),
    device: deviceLabel(), fast: Storage.usedOrgCache(), marks: { ...startupMarks } };
  let list = [];
  try { list = JSON.parse(localStorage.getItem('na-startups') || '[]'); } catch (e) {}
  list = [entry, ...(Array.isArray(list) ? list : [])].slice(0, 20);
  try { localStorage.setItem('na-startups', JSON.stringify(list)); } catch (e) {}
  setTimeout(() => Storage.saveStartupTime(entry), 5000);   // out of the way of the start itself
}
function startupSecs(ms) { return (Math.max(0, ms) / 1000).toFixed(1) + ' s'; }
function startupRowHtml(e) {
  const m = e.marks || {};
  let prev = 0;
  const steps = STARTUP_STEPS.filter(([k]) => typeof m[k] === 'number').map(([k, label]) => {
    const d = m[k] - prev; prev = m[k];
    return `<span class="startup-step">${label} <b>${startupSecs(d)}</b></span>`;
  }).join('');
  const when = e.at ? new Date(e.at) : null;
  const whenTxt = when && !isNaN(when) ? when.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
  return `<li class="startup-run"><div class="startup-head"><span>${escapeHtml(whenTxt)}</span><b>${startupSecs(m.shown || 0)}</b>
    <span class="muted">${escapeHtml(e.device || '')}${e.fast ? ' · fast start' : ''}</span></div><div class="startup-steps">${steps}</div></li>`;
}
async function renderStartupTimes() {
  const box = document.getElementById('startup-list');
  if (!box) return;
  box.innerHTML = '<p class="muted setting-hint">Loading…</p>';
  let people = await Storage.loadStartupTimes();
  if (!people || !people.length) {
    let local = [];
    try { local = JSON.parse(localStorage.getItem('na-startups') || '[]'); } catch (e) {}
    people = local.length ? [{ name: 'This device', list: local }] : [];
  }
  if (!people.length) { box.innerHTML = '<p class="muted setting-hint">No starts recorded yet.</p>'; return; }
  people.sort((x, y) => String((y.list && y.list[0] && y.list[0].at) || '').localeCompare(String((x.list && x.list[0] && x.list[0].at) || '')));
  box.innerHTML = people.map(p => {
    const list = p.list || [];
    const last = list[0];
    return `<details class="startup-person"${people.length === 1 ? ' open' : ''}><summary><b>${escapeHtml(p.name || p.email || 'Someone')}</b>
      <span class="muted">${last ? 'last ' + startupSecs((last.marks || {}).shown || 0) : ''} · ${list.length} start${list.length === 1 ? '' : 's'}</span></summary>
      <ul class="startup-runs">${list.map(startupRowHtml).join('')}</ul></details>`;
  }).join('');
}

// ---------- init error banner ----------
const initErrorBanner = document.getElementById('init-error-banner');
const initErrorText = document.getElementById('init-error-text');
function showInitError(user, err) {
  if (!initErrorBanner) return;
  if (err && err.code === 'app/invite-expired') {
    // Distinct from no-access on purpose: "your invite ran out" tells them what
    // to ask for, where "no access" makes them wonder if they used the wrong
    // address.
    initErrorText.textContent =
      `The invitation for ${user.email || 'this account'} has expired. Ask for a new one and sign in again.`;
  } else if (err && err.code === 'app/invite-invalid') {
    initErrorText.textContent =
      `The invitation for ${user.email || 'this account'} can no longer be used. Ask for a new one.`;
  } else if (err && err.code === 'app/no-access') {
    initErrorText.textContent =
      `${user.email || 'This account'} doesn't have access to this app yet. Ask the administrator for an invite.`;
  } else {
    const detail = (err && (err.message || err.code)) ? (err.message || err.code) : String(err);
    // err.step (v2026.10.03-2117) names what was being done, e.g. "reading your membership"
    const where = err && err.step ? ` (while ${err.step})` : '';
    initErrorText.textContent =
      `You're signed in as ${user.email || 'unknown'}, but your account couldn't be loaded${where}: ${detail}`;
  }
  initErrorBanner.hidden = false;
}
function hideInitError() {
  if (initErrorBanner) initErrorBanner.hidden = true;
}
const initErrorRetry = document.getElementById('init-error-retry');
if (initErrorRetry) initErrorRetry.addEventListener('click', () => window.location.reload());
const initErrorSignout = document.getElementById('init-error-signout');
if (initErrorSignout) initErrorSignout.addEventListener('click', async () => {
  hideInitError();
  clearSessionFlag();
  await signOut(auth);
});

window.addEventListener('beforeunload', () => {
  if (currentId) commitSave();
});

// Display app version in the home toolbar
const appVersionEl = document.getElementById('app-version');
if (appVersionEl) appVersionEl.textContent = APP_VERSION;

// ---------- local customer files (on-device only) ----------
LocalFiles.requestPersistence();

const filesToggle = document.getElementById('customer-files-toggle');
const fileInput = document.getElementById('customer-file-input');
const galleryView = document.getElementById('file-gallery-view');
const galleryGrid = document.getElementById('file-gallery-grid');
const galleryTitle = document.getElementById('file-gallery-title');
const galleryBackBtn = document.getElementById('file-gallery-back');
const galleryFileInput = document.getElementById('gallery-file-input');
const galleryCols2Btn = document.getElementById('gallery-cols-2');
const galleryCols3Btn = document.getElementById('gallery-cols-3');
const fileLightbox = document.getElementById('file-lightbox');
const fileLightboxImg = document.getElementById('file-lightbox-img');
const fileLightboxShare = document.getElementById('file-lightbox-share');
let fileObjectUrls = [];
let galleryCols = localStorage.getItem('jp-gallery-cols') === '2' ? 2 : 3;
let galleryImageIds = []; // ordered ids of image files in the current grid
let lightboxIndex = -1;   // position in galleryImageIds of the shown image
let lightboxRecId = null; // file record currently shown (for the share button)

// ---------- lightbox zoom ----------
// The image is laid out at fit size by CSS; zoom is a transform on top of it,
// with transform-origin at 0 0 so translate is in un-scaled pixels.
const LB_MAX_SCALE = 6;
const LB_TAP_SCALE = 2.5;
let lbScale = 1, lbX = 0, lbY = 0;

function applyLightboxTransform() {
  if (!fileLightboxImg) return;
  fileLightboxImg.style.transform =
    `translate(${lbX}px, ${lbY}px) scale(${lbScale})`;
  fileLightboxImg.classList.toggle('zoomed', lbScale > 1.01);
}

function resetLightboxZoom() {
  lbScale = 1; lbX = 0; lbY = 0;
  if (fileLightboxImg) {
    fileLightboxImg.style.transform = '';
    fileLightboxImg.classList.remove('zoomed');
  }
}

// Keeps the image inside the viewport: at 1x it stays put, when zoomed it may
// not be dragged past its own edges.
function clampLightboxPan() {
  if (!fileLightboxImg) return;
  const w = fileLightboxImg.clientWidth, h = fileLightboxImg.clientHeight;
  const vw = fileLightbox.clientWidth, vh = fileLightbox.clientHeight;
  // Position of the un-transformed image inside the flex-centred container.
  const baseX = (vw - w) / 2, baseY = (vh - h) / 2;
  const sw = w * lbScale, sh = h * lbScale;
  if (sw <= vw) lbX = 0; else lbX = Math.min(-baseX, Math.max(vw - sw - baseX, lbX));
  if (sh <= vh) lbY = 0; else lbY = Math.min(-baseY, Math.max(vh - sh - baseY, lbY));
}

// Scale around a viewport point so whatever is under the finger stays there.
function lightboxZoomTo(newScale, clientX, clientY) {
  const prev = lbScale;
  lbScale = Math.max(1, Math.min(LB_MAX_SCALE, newScale));
  const r = fileLightboxImg.getBoundingClientRect();
  // Point in un-scaled image coordinates that currently sits under (x, y).
  const ix = (clientX - r.left) / prev;
  const iy = (clientY - r.top) / prev;
  lbX += ix * (prev - lbScale);
  lbY += iy * (prev - lbScale);
  if (lbScale <= 1.01) { lbScale = 1; lbX = 0; lbY = 0; }
  clampLightboxPan();
  applyLightboxTransform();
}

function toggleLightboxZoom(clientX, clientY) {
  if (lbScale > 1.01) resetLightboxZoom();
  else lightboxZoomTo(LB_TAP_SCALE, clientX, clientY);
}

// One definition of each icon so the grid tiles and the photo viewer match.
const ICON_SHARE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="2.6"/><circle cx="6" cy="12" r="2.6"/><circle cx="18" cy="19" r="2.6"/><line x1="8.3" y1="10.8" x2="15.7" y2="6.2"/><line x1="8.3" y1="13.2" x2="15.7" y2="17.8"/></svg>';
const ICON_TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6.5h16"/><path d="M9.5 6.5V4.5h5v2"/><path d="M6.5 6.5l1 13h9l1-13"/><path d="M10.5 10v6M13.5 10v6"/></svg>';

function fmtFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// Updates the "Files (n)" count on the customer card.
async function renderCustomerFiles(customerId) {
  if (!filesToggle) return;
  let recs = [];
  try { recs = await LocalFiles.list(customerId); } catch (e) { console.warn('files list', e); }
  filesToggle.textContent = `Files (${recs.length}) ▸`;
}

function applyGalleryCols() {
  if (!galleryGrid) return;
  galleryGrid.classList.toggle('cols-2', galleryCols === 2);
  galleryGrid.classList.toggle('cols-3', galleryCols === 3);
  if (galleryCols2Btn) galleryCols2Btn.classList.toggle('active', galleryCols === 2);
  if (galleryCols3Btn) galleryCols3Btn.classList.toggle('active', galleryCols === 3);
}

function closeFileGallery() {
  if (galleryView) galleryView.hidden = true;
}

async function openFileGallery(customerId) {
  if (!galleryView) return;
  if (!handlingPopstate) history.pushState({ screen: 'file-gallery', customerId }, '');
  galleryView.hidden = false;
  applyGalleryCols();
  await renderFileGallery(customerId);
}

function openFileLightbox(url, recId) {
  history.pushState({ screen: 'file-lightbox' }, '');
  lightboxIndex = galleryImageIds.indexOf(recId);
  lightboxRecId = recId;
  resetLightboxZoom();
  fileLightboxImg.src = url;
  fileLightbox.hidden = false;
}

// Swipe left/right in the lightbox steps through the grid's images (no wrap).
async function lightboxStep(dir) {
  if (lightboxIndex < 0) return;
  const nextIndex = lightboxIndex + dir;
  if (nextIndex < 0 || nextIndex >= galleryImageIds.length) return;
  const rec = await LocalFiles.get(galleryImageIds[nextIndex]);
  if (!rec) return;
  const url = URL.createObjectURL(rec.blob);
  fileObjectUrls.push(url);
  lightboxIndex = nextIndex;
  lightboxRecId = rec.id;
  resetLightboxZoom();
  fileLightboxImg.src = url;
}

async function renderFileGallery(customerId) {
  if (!galleryGrid) return;
  fileObjectUrls.forEach(u => URL.revokeObjectURL(u));
  fileObjectUrls = [];
  let recs = [];
  try { recs = await LocalFiles.list(customerId); } catch (e) { console.warn('files list', e); }
  if (galleryTitle) galleryTitle.textContent = `Files (${recs.length})`;
  renderCustomerFiles(customerId);
  galleryImageIds = recs.filter(r => (r.type || '').startsWith('image/')).map(r => r.id);
  if (recs.length === 0) {
    galleryGrid.innerHTML = '<li class="gallery-tile gallery-tile-empty">No files yet. Use + Add to attach photos or documents.</li>';
    return;
  }
  galleryGrid.innerHTML = recs.map(r => {
    const isImage = (r.type || '').startsWith('image/');
    let preview;
    if (isImage) {
      const url = URL.createObjectURL(r.blob);
      fileObjectUrls.push(url);
      preview = `<img src="${url}" alt="${escapeHtml(r.name)}" />`;
    } else {
      preview = `
        <div class="gallery-tile-doc">
          <span class="file-icon">📄</span>
          <span class="file-name">${escapeHtml(r.name)}</span>
        </div>`;
    }
    return `
      <li class="gallery-tile" data-open="${escapeHtml(r.id)}" title="${escapeHtml(r.name)} · ${fmtFileSize(r.size)} · ${formatDateTime(r.addedAt)}">
        ${preview}
        <button class="gallery-tile-btn gallery-share-btn" data-share="${escapeHtml(r.id)}" aria-label="Share file">${ICON_SHARE}</button>
        <button class="gallery-tile-btn gallery-delete-btn" data-del="${escapeHtml(r.id)}" aria-label="Delete file">${ICON_TRASH}</button>
      </li>
    `;
  }).join('');

  galleryGrid.querySelectorAll('[data-open]').forEach(el => {
    el.addEventListener('click', async () => {
      const rec = await LocalFiles.get(el.dataset.open);
      if (!rec) return;
      const url = URL.createObjectURL(rec.blob);
      fileObjectUrls.push(url);
      if ((rec.type || '').startsWith('image/')) {
        openFileLightbox(url, rec.id);
      } else if (!opensInTab(rec.type) || !isSafeFileType(rec.type, rec.name)) {
        // Never open anything else in a tab — it would run in the app's origin.
        // Covers files stored before the type check existed. (v2026.11.10-2025)
        const a = document.createElement('a');
        a.href = url;
        a.download = rec.name;
        a.click();
      } else {
        // View in a new tab (phone's built-in viewer); no copy saved to Downloads.
        const win = window.open(url, '_blank');
        if (!win) {
          // Popup blocked — fall back to downloading.
          const a = document.createElement('a');
          a.href = url;
          a.download = rec.name;
          a.click();
        }
      }
    });
  });
  galleryGrid.querySelectorAll('[data-share]').forEach(btn => {
    btn.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      const rec = await LocalFiles.get(btn.dataset.share);
      if (!rec) return;
      const result = await LocalFiles.share(rec);
      if (result === 'unsupported') {
        // Desktop fallback: download instead
        const url = URL.createObjectURL(rec.blob);
        fileObjectUrls.push(url);
        const a = document.createElement('a');
        a.href = url;
        a.download = rec.name;
        a.click();
      }
    });
  });
  galleryGrid.querySelectorAll('[data-del]').forEach(btn => {
    btn.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      // No question (v2026.10.03-1909): the record — blob included — is held for the
      // bubble, and undo writes it straight back.
      const rec = await LocalFiles.get(btn.dataset.del).catch(() => null);
      await LocalFiles.remove(btn.dataset.del);
      renderFileGallery(customerId);
      if (rec) showActionToast('File deleted — tap to undo', async () => {
        await LocalFiles.restore(rec);
        renderFileGallery(customerId);
      });
    });
  });
}

function setGalleryCols(n) {
  galleryCols = n;
  localStorage.setItem('jp-gallery-cols', String(n));
  applyGalleryCols();
}
if (galleryCols2Btn) galleryCols2Btn.addEventListener('click', () => setGalleryCols(2));
if (galleryCols3Btn) galleryCols3Btn.addEventListener('click', () => setGalleryCols(3));
if (galleryBackBtn) galleryBackBtn.addEventListener('click', () => history.back());

if (filesToggle) filesToggle.addEventListener('click', () => {
  if (activeCustomerId) openFileGallery(activeCustomerId);
});

// SAFE FILE TYPES ONLY (v2026.11.10-2025, security review item 9). A stored file is opened
// from a blob: URL, which runs in the APP'S OWN origin — so an HTML or SVG file
// would run script with the app's access. Only types that cannot do that are
// stored: photos, video, audio, PDF, plain text/CSV and Office documents.
// Both the type the browser reports and the file name must pass — either can be
// missing or wrong. SVG is refused although it is an image: it can carry script.
const SAFE_FILE_EXT = /\.(jpe?g|png|gif|webp|heic|heif|bmp|tiff?|avif|mp4|mov|m4v|webm|avi|mkv|3gp|mp3|m4a|wav|aac|ogg|oga|flac|pdf|txt|csv|docx?|xlsx?|pptx?)$/i;
const UNSAFE_FILE_EXT = /\.(html?|xhtml|xht|xml|svgz?|js|mjs|mht|mhtml)$/i;
function isSafeFileType(type, name) {
  const t = String(type || '').toLowerCase().split(';')[0].trim();
  const n = String(name || '');
  if (UNSAFE_FILE_EXT.test(n) || t === 'image/svg+xml') return false;
  if (/^(image|video|audio)\//.test(t)) return true;
  if (t === 'application/pdf' || t === 'text/plain' || t === 'text/csv') return true;
  if (t === 'application/msword' || t === 'application/vnd.ms-excel' || t === 'application/vnd.ms-powerpoint'
    || t.startsWith('application/vnd.openxmlformats-officedocument.')) return true;
  // No usable type from the browser: go by the name alone.
  if (!t || t === 'application/octet-stream') return SAFE_FILE_EXT.test(n);
  return false;
}
// Only these open in a tab. Office files are stored but always download.
function opensInTab(type) {
  const t = String(type || '').toLowerCase().split(';')[0].trim();
  return t === 'application/pdf' || t === 'text/plain' || /^(video|audio)\//.test(t);
}
function tellRefusedFiles(names) {
  if (!names.length) return;
  showActionToast(names.length === 1
    ? `${names[0]} wasn’t added — this file type isn’t allowed`
    : `${names.length} files weren’t added — their file type isn’t allowed`);
}

async function addFilesFromInput(input) {
  if (!activeCustomerId || !input.files || input.files.length === 0) return;
  const refused = [];
  for (const f of input.files) {
    if (!isSafeFileType(f.type, f.name)) { refused.push(f.name || 'file'); continue; }
    try { await LocalFiles.add(activeCustomerId, f); } catch (e) { console.warn('file add', e); }
  }
  tellRefusedFiles(refused);
  input.value = '';
  renderCustomerFiles(activeCustomerId);
  if (galleryView && !galleryView.hidden) renderFileGallery(activeCustomerId);
}
if (fileInput) fileInput.addEventListener('change', () => addFilesFromInput(fileInput));
if (galleryFileInput) galleryFileInput.addEventListener('change', () => addFilesFromInput(galleryFileInput));

if (fileLightbox) {
  // Tapping the photo no longer closes it — the X button does. That leaves a
  // single tap doing nothing, so a double tap can never lose a race with it.
  const DOUBLE_TAP_MS = 400;   // gap allowed between the two taps
  const TAP_SLOP = 16;         // how far a finger may travel and still be a tap
  const TAP_MATCH = 40;        // how far apart the two taps may land

  // Android Chrome fires dblclick after a double TAP as well, which would undo
  // the zoom the touch handler below just applied. Anything close in time to a
  // touch is therefore ignored here; mouse-only double-clicks still work.
  let lastTouchAt = 0;
  fileLightbox.addEventListener('dblclick', (e) => {
    if (e.target.closest('.lightbox-btn, .lightbox-bar')) return;
    if (Date.now() - lastTouchAt < 1000) return;
    toggleLightboxZoom(e.clientX, e.clientY);
  });

  // Touch: phones don't fire dblclick reliably, so detect the double tap here.
  let touchX = 0, touchY = 0;
  let lastTapAt = 0, lastTapX = 0, lastTapY = 0;
  let panning = false, panStartX = 0, panStartY = 0, panOriginX = 0, panOriginY = 0;
  let pinching = false, pinchStartDist = 0, pinchStartScale = 1;

  function dist(t) {
    return Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  }
  function mid(t) {
    return { x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 };
  }

  fileLightbox.addEventListener('touchstart', (e) => {
    lastTouchAt = Date.now();
    if (e.target.closest('.lightbox-btn, .lightbox-bar')) return;
    if (e.touches.length === 2) {
      pinching = true;
      panning = false;
      lastTapAt = 0;              // a pinch is never half of a double tap
      pinchStartDist = dist(e.touches) || 1;
      pinchStartScale = lbScale;
      return;
    }
    touchX = e.touches[0].clientX;
    touchY = e.touches[0].clientY;
    if (lbScale > 1.01) {
      panning = true;
      panStartX = touchX; panStartY = touchY;
      panOriginX = lbX; panOriginY = lbY;
    }
  }, { passive: true });

  fileLightbox.addEventListener('touchmove', (e) => {
    if (pinching && e.touches.length === 2) {
      const m = mid(e.touches);
      lightboxZoomTo(pinchStartScale * (dist(e.touches) / pinchStartDist), m.x, m.y);
      e.preventDefault();
      return;
    }
    if (panning && e.touches.length === 1) {
      lbX = panOriginX + (e.touches[0].clientX - panStartX);
      lbY = panOriginY + (e.touches[0].clientY - panStartY);
      clampLightboxPan();
      applyLightboxTransform();
      e.preventDefault();
    }
  }, { passive: false });

  fileLightbox.addEventListener('touchend', (e) => {
    lastTouchAt = Date.now();
    if (e.target.closest('.lightbox-btn, .lightbox-bar')) return;
    if (pinching) {
      if (e.touches.length === 0) pinching = false;
      return;   // fingers lifting off a pinch — not a tap, not a swipe
    }
    const endX = e.changedTouches[0].clientX;
    const endY = e.changedTouches[0].clientY;
    const dx = endX - touchX;
    const dy = endY - touchY;
    const wasPanning = panning;
    panning = false;

    // A tap is judged only on where the finger started and finished, so a
    // wobble part-way through (common when zoomed in) still counts.
    const now = Date.now();
    const isTap = Math.hypot(dx, dy) < TAP_SLOP;
    if (isTap) {
      if (now - lastTapAt < DOUBLE_TAP_MS &&
          Math.abs(endX - lastTapX) < TAP_MATCH && Math.abs(endY - lastTapY) < TAP_MATCH) {
        lastTapAt = 0;
        toggleLightboxZoom(endX, endY);
      } else {
        lastTapAt = now; lastTapX = endX; lastTapY = endY;
      }
      return;   // single taps do nothing; close with the X
    }
    lastTapAt = 0;
    if (wasPanning || lbScale > 1.01) return;   // dragging a zoomed photo, not swiping
    // Horizontal swipe only: needs 50px+ of travel, mostly sideways.
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    lightboxStep(dx < 0 ? 1 : -1); // swipe left → next, right → previous
  }, { passive: true });
}

// The X in the corner is now the only way to dismiss the photo by tapping
// (Back / the phone's back gesture still work).
const fileLightboxClose = document.getElementById('file-lightbox-close');
if (fileLightboxClose) {
  fileLightboxClose.addEventListener('click', (ev) => {
    ev.stopPropagation();
    history.back();
  });
}

// Delete the photo currently open in the lightbox, then drop back to the grid.
const fileLightboxDelete = document.getElementById('file-lightbox-delete');
if (fileLightboxDelete) {
  fileLightboxDelete.addEventListener('click', async (ev) => {
    ev.stopPropagation();
    if (!lightboxRecId) return;
    const customerId = activeCustomerId;
    const rec = await LocalFiles.get(lightboxRecId).catch(() => null);
    await LocalFiles.remove(lightboxRecId);
    lightboxRecId = null;
    history.back();                       // closes the viewer via the popstate handler
    if (customerId) renderFileGallery(customerId);
    if (rec) showActionToast('File deleted — tap to undo', async () => {
      await LocalFiles.restore(rec);
      if (customerId) renderFileGallery(customerId);
    });
  });
}

// Share the photo currently open in the lightbox (same behaviour as the grid's
// per-tile share button, including the desktop download fallback).
if (fileLightboxShare) {
  fileLightboxShare.addEventListener('click', async (ev) => {
    ev.stopPropagation();
    if (!lightboxRecId) return;
    const rec = await LocalFiles.get(lightboxRecId);
    if (!rec) return;
    const result = await LocalFiles.share(rec);
    if (result === 'unsupported') {
      const url = URL.createObjectURL(rec.blob);
      fileObjectUrls.push(url);
      const a = document.createElement('a');
      a.href = url;
      a.download = rec.name;
      a.click();
    }
  });
}

// "What's new" list in Settings — shows at most the 100 latest changelog entries.
const changelogList = document.getElementById('changelog-list');
if (changelogList) {
  changelogList.innerHTML = CHANGELOG.slice(0, 100).map(([ver, desc]) => `
    <li class="changelog-item"><span class="changelog-ver">${ver}</span> ${desc}</li>
  `).join('');
}
// Collapsed unless this device has opened it before. Per device, not synced:
// whether you want the changelog open is about the screen you are on, and it
// is not worth a Firestore write. (v2026.09.21-2317)
const changelogToggle = document.getElementById('changelog-toggle');
if (changelogToggle && changelogList) {
  const caret = changelogToggle.querySelector('.setting-list-caret');
  const applyChangelogOpen = (open) => {
    changelogList.hidden = !open;
    changelogToggle.setAttribute('aria-expanded', String(open));
    if (caret) caret.textContent = open ? '\u25be' : '\u25b8';
  };
  let changelogOpen = false;
  try { changelogOpen = localStorage.getItem('na-changelog-open') === '1'; } catch (e) {}
  applyChangelogOpen(changelogOpen);
  changelogToggle.addEventListener('click', () => {
    changelogOpen = !changelogOpen;
    applyChangelogOpen(changelogOpen);
    try { localStorage.setItem('na-changelog-open', changelogOpen ? '1' : '0'); } catch (e) {}
  });
}

// ---------- Hours (calendar jobs → records → QuickBooks) ----------
// The hours entered on calendar jobs, rendered as a GRID that borrows the price
// table's chrome (see index.html and styles.css). One cell open at a time, tap
// elsewhere to move or close.
//
// Only the Hours column is editable, and an edit there goes straight back onto
// the job. Date, employee and customer are the job's, shown read-only —
// changing them here would mean two places to book work from.
//
// (Before v2026.08.18-2325 the rows came from parsing a general note titled
// "hours", and all four columns were editable. iif.js still exports
// parseHoursNote, unchanged, if that is ever wanted back.)
const iifBtn = document.getElementById('iif-btn');
const iifStatus = document.getElementById('iif-status');
const iifGrid = document.getElementById('iif-grid');
const iifScroll = document.getElementById('iif-scroll');
const iifDownloadBtn = document.getElementById('iif-download-btn');
const editorIifBtn = document.getElementById('editor-iif-btn');

let iifParsedEntries = [];
const iifFromDate = document.getElementById('iif-from-date');
const iifToDate = document.getElementById('iif-to-date');

// Default the IIF date range to the last two weeks (user can still change or clear it)
(function setDefaultIIFRange() {
  const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (iifFromDate && !iifFromDate.value) {
    const d = new Date();
    d.setDate(d.getDate() - 14);
    iifFromDate.value = fmt(d);
  }
  if (iifToDate && !iifToDate.value) iifToDate.value = fmt(new Date());
})();

// ---- where the rows come from: CALENDAR JOBS ----
// Until v2026.08.18-2325 this screen parsed a general note titled "hours".
// Hours are now typed per person on the job itself, so the job IS the record of
// what was worked and the note is out of the loop entirely.
//
// ONE ENTRY PER PERSON, not per job. Two people on a job usually work different
// hours (employeeHours is a per-name map), while an entry carries a single
// `hours` shared by everyone on it — so splitting here is what keeps the number
// attached to the right person. It also matches QuickBooks, which wants a row
// per person anyway.
//
// The shape returned is deliberately IDENTICAL to what parseHoursNote produced.
// That is why nothing downstream changed: the saved-record matching, the ticks,
// Save hours and the .iif writer all still see the entries they expect.
function jobEntriesInRange(range) {
  const from = range.from ? ymd(range.from) : '';
  const to = range.to ? ymd(range.to) : '';
  const jobs = Storage.listJobs()
    // A no-work entry is a day off. It has no customer and no billable hours,
    // so it must not produce a row here — the chart feeds the .iif directly.
    .filter(j => !j.noWork)
    .filter(j => j.date && (!from || j.date >= from) && (!to || j.date <= to))
    .sort((a, b) => (a.date === b.date
      ? String(a.start || '').localeCompare(String(b.start || ''))
      : a.date.localeCompare(b.date)));
  const out = [];
  for (const j of jobs) {
    // The customer LABEL has to be the same one timelogs are keyed on
    // (customerCrumbLabel), or a job could never match its own saved record.
    const cust = j.customerId ? customerCrumbLabel(j.customerId) : (j.customerName || '');
    // ONE ROW PER CREW ENTRY, not per person: someone can be on a job twice,
    // billable once and not the other, and those are two different rows both
    // here and in QuickBooks. A job with nobody on it still gets one row, so it
    // can't silently vanish.
    const crew = jobCrew(j);
    const entries = crew.length ? crew : [{ name: '', hours: null, billable: true }];
    const d = parseYmd(j.date);
    entries.forEach((c, ci) => {
      const name = c.name;
      const h = Number(c.hours);
      const hours = Number.isFinite(h) && h > 0 ? Math.round(h * 100) / 100 : 0;
      out.push({
        jobId: j.id,
        employeeName: name,
        crewIndex: crew.length ? ci : -1,   // which crew line an edit writes to
        billable: c.billable !== false,
        note: c.note || '',
        date: d,
        dateFormatted: Number.isNaN(d.getTime()) ? '' : iifFormatDate(d),
        employees: name ? [name] : [],
        hours,
        // Blank, not "0", when nothing has been entered: the cell reads "—" and
        // you can see at a glance which jobs you still owe hours for.
        hoursFormatted: hours > 0 ? formatDuration(hours) : '',
        customer: cust,
        // customerMatched is the QuickBooks JOB field and the key timelogs are
        // matched on — it must stay exactly the customer label. The address is
        // its own field, for DISPLAY only.
        customerMatched: cust,
        address: (j.address || '').trim(),
        // No parser means nothing to be unsure about — no score, no orange rows.
        confidence: null,
        raw: j.description || '',
      });
    });
  }
  return out;
}

// ---- zoom (its own key: resizing the hours chart shouldn't resize prices) ----
let iifZoom = parseFloat(localStorage.getItem('na-hours-zoom') || '1') || 1;
function applyIifZoomVar() {
  if (hoursView) hoursView.style.setProperty('--price-scale', String(iifZoom));
}
function nudgeIifZoom(delta) {
  iifZoom = Math.min(1.8, Math.max(0.7, Math.round((iifZoom + delta) * 10) / 10));
  localStorage.setItem('na-hours-zoom', String(iifZoom));
  applyIifZoomVar();
}

// ---- grid state ----
// `${entryIdx}:${employeeSlot}|${column}` — the open cell, mirroring the price
// table's openCellKey.
let openIifCell = null;

// ONE ROW PER PERSON PER JOB, straight from the calendar. Nothing else.
//
// Until v2026.08.19-0819 this screen also carried a separate `timelogs`
// collection — "a job is a plan, a timelog is a fact" — and the grid was the
// UNION of the two, painted green when they agreed and green+red when they
// disagreed, with a Save hours button to reconcile them.
//
// That made sense while hours came from a hand-written note, which genuinely
// was a different source from the schedule. It stopped making sense the moment
// hours were typed onto the job itself: the job became the fact, and the second
// copy could only ever drift from it. In practice that meant typing a correct
// number and watching the row turn red at you, then having to press Save to
// agree with yourself.
//
// So the records are gone from this screen. Editing an hours cell writes to the
// job and that is the whole transaction. Existing timelog documents are left
// alone in Firestore — nothing reads them now, and nothing deletes them.
// Who the chart is narrowed to; '' is everyone. Per DEVICE, like the zoom —
// it is a way of looking at the screen, not a property of the org.
// v{V}: a SET of names, or null for Everyone. Stored as a JSON list under
// na-iif-emps; the old single-name key is read once as a migration.
let iifEmpSel = (() => {
  try {
    const raw = localStorage.getItem('na-iif-emps');
    if (raw) { const a = JSON.parse(raw); if (Array.isArray(a)) return new Set(a.map(String)); }
    const old = localStorage.getItem('na-iif-emp');
    if (old) return new Set([old]);
  } catch (e) {}
  return null;
})();
function setIifEmpSel(sel) {
  iifEmpSel = sel;
  try {
    localStorage.removeItem('na-iif-emp');
    if (sel) localStorage.setItem('na-iif-emps', JSON.stringify([...sel]));
    else localStorage.removeItem('na-iif-emps');
  } catch (e) {}
}
// Every name with a row in the loaded range, plus anyone selected even when
// they have none — otherwise a pick silently disappears from the list.
function iifEmployeesInRange() {
  const set = new Set();
  iifParsedEntries.forEach(e => (e.employees || []).forEach(n => { if (n) set.add(n); }));
  if (iifEmpSel) iifEmpSel.forEach(n => set.add(n));
  return [...set].sort((a, b) => a.localeCompare(b));
}
function renderIifEmpFilter() {
  const btn = document.getElementById('iif-emp-btn');
  const panel = document.getElementById('iif-emp-panel');
  if (!btn || !panel) return;
  const names = iifEmployeesInRange();
  const picked = iifEmpSel ? names.filter(n => iifEmpSel.has(n)) : names;
  btn.textContent = !iifEmpSel ? 'Everyone'
    : !picked.length ? 'Nobody'
    : picked.length <= 2 ? picked.join(', ')
    : `${picked.length} people`;
  panel.innerHTML =
    `<button type="button" class="iif-who-opt" data-who="all">Everyone</button>`
    + `<button type="button" class="iif-who-opt" data-who="none">Nobody</button>`
    + names.map(n => `<label class="iif-who-row"><input type="checkbox" data-who-emp="${escapeHtml(n)}" ${(!iifEmpSel || iifEmpSel.has(n)) ? 'checked' : ''} />`
      + `<span class="cal-chip" style="${chipStyle(n)}">${escapeHtml(n)}</span></label>`).join('');
}
// Customer filter (v2026.10.03-2013): ONE customer or all, per device like Who. Matched
// on the customer label (customerMatched) — the same key the .iif writes.
let iifCustSel = (() => { try { return localStorage.getItem('na-iif-cust') || ''; } catch (e) { return ''; } })();
function setIifCustSel(v) {
  iifCustSel = v || '';
  try { if (iifCustSel) localStorage.setItem('na-iif-cust', iifCustSel); else localStorage.removeItem('na-iif-cust'); } catch (e) {}
}
function iifCustomersInRange() {
  const set = new Set();
  iifParsedEntries.forEach(e => { if (e.customerMatched) set.add(e.customerMatched); });
  if (iifCustSel) set.add(iifCustSel);   // a pick never silently vanishes
  return [...set].sort((a, b) => a.localeCompare(b));
}
function renderIifCustFilter() {
  const sel = document.getElementById('iif-cust-sel');
  if (!sel) return;
  sel.innerHTML = '<option value="">All</option>'
    + iifCustomersInRange().map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
  sel.value = iifCustSel;
}
function iifGridRows() {
  const rows = [];
  iifParsedEntries.forEach((e, idx) => {
    // Jobs with nobody on them are not hours anyone worked — left off the
    // sheet entirely (v2026.10.01-2313).
    const emps = e.employees.filter(Boolean);
    emps.forEach((emp, empIdx) => {
      // The filter narrows the rendered rows, and the totals and the .iif are
      // both built from those — so filtering exports exactly who is ticked.
      if (iifEmpSel && !iifEmpSel.has(emp)) return;
      if (iifCustSel && (e.customerMatched || '') !== iifCustSel) return;
      rows.push({ e, idx, emp, empIdx, first: empIdx === 0, kind: 'note', editable: true });
    });
  });
  return rows;
}

// ---- which rows are ticked ----
// A tick means "include this in the QuickBooks file". Everything starts ticked;
// cleared on every reload of the screen.
let iifTickState = new Map();
let iifRenderedRows = [];
function iifRowTickId(row) { return `${row.idx}:${row.empIdx}`; }
function iifRowTicked(row) {
  const id = iifRowTickId(row);
  if (!iifTickState.has(id)) iifTickState.set(id, true);
  return iifTickState.get(id);
}
function setIifRowTick(row, on) { iifTickState.set(iifRowTickId(row), on); }

function iifShortDateFromIso(iso) {
  const d = parseYmd(iso);
  if (Number.isNaN(d.getTime())) return String(iso || '—');
  return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}
// What a row displays. One source now — the calendar job behind it.
function iifRowValues(row) {
  const e = row.e;
  return {
    dateText: iifShortDate(e),
    dateIso: iifIsoDate(e),
    emp: row.emp || '',
    cust: e.customerMatched || '',
    hoursText: e.hoursFormatted || '',
  };
}
function iifRowKey(idx, empIdx) { return `${idx}:${empIdx}`; }
// A pinch gesture ends as a tap on whatever is underneath, which would open a
// cell editor nobody asked for. Same idea as the price table's pinch
// suppression: ignore cell-opening taps for a moment after a gesture.
// (This also used to cover native popups closing — date pickers and drop lists
// — which went with the read-only columns in v2026.08.18-2325.)
let iifTapSuppressedUntil = 0;
function suppressIifTaps(ms = 400) { iifTapSuppressedUntil = Date.now() + ms; }
function iifTapsSuppressed() { return Date.now() < iifTapSuppressedUntil; }
// A parsed entry holds a real Date; the grid edits it as YYYY-MM-DD.
function iifIsoDate(e) {
  return (e.date instanceof Date && !Number.isNaN(e.date.getTime())) ? ymd(e.date) : '';
}
// DISPLAY ONLY — "Tue, Jul 21". The year is noise when you're checking a
// fortnight of work, and the weekday is what you actually reconcile against.
// e.dateFormatted stays MM/DD/YYYY: generateIIF writes it straight into the
// file and QuickBooks needs the full date there.
function iifShortDate(e) {
  if (!(e.date instanceof Date) || Number.isNaN(e.date.getTime())) return e.dateFormatted || '—';
  return e.date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}
// Accepts what trades actually write: "3.5" or "3:30".
// Was iOS-only shorthand in v2026.09.21-2312, because the decimal keypad has no
// colon and the hint promised a format the phone could not type. Android turned
// out to be no better, and the right answer was a colon BUTTON (v2026.09.24-2121)
// rather than a smaller promise — so the full hint is back everywhere.
const HOURS_PLACEHOLDER = '3.5 or 3:30';

function parseHoursInput(text) {
  const val = String(text || '').trim();
  if (!val) return null;
  const colon = val.match(/^(\d+):([0-5]?\d)$/);
  if (colon) return parseInt(colon[1], 10) + parseInt(colon[2], 10) / 60;
  const dec = val.match(/^(\d+(?:\.\d+)?)$/);
  if (dec) return parseFloat(dec[1]);
  return null;
}

function iifCellHtml(row, col) {
  const { idx, empIdx } = row;
  const v = iifRowValues(row);
  // HOURS IS THE ONLY EDITABLE COLUMN (v2026.08.18-2325). Date, employee and
  // customer are the calendar job's business — change them on the job and the
  // chart follows. Everything else carries no cell key, so nothing can open an
  // editor on it. A read-only ROW (a record with no job behind it, or the
  // record half of a disagreeing pair) is locked the same way.
  if (col !== 'hours' || !row.editable) {
    if (col === 'date') return `<td class="iif-date">${escapeHtml(v.dateText)}</td>`;
    if (col === 'employee') {
      // Same colours as the calendar (chipStyle → employeeColour), so a name
      // means the same thing on both screens and a fortnight of rows can be
      // scanned by colour rather than read.
      return v.emp
        ? `<td><span class="cal-chip iif-emp-chip" style="${chipStyle(v.emp)}">${escapeHtml(v.emp)}</span></td>`
        : `<td><span class="cal-chip cal-chip-none iif-emp-chip">Nobody</span></td>`;
    }
    if (col === 'customer') {
      // Two jobs for the same customer on one day are otherwise identical rows.
      const addr = row.e.address;
      return `<td>${escapeHtml(v.cust || '—')}${
        addr ? ` <span class="iif-addr">(${escapeHtml(addr)})</span>` : ''}</td>`;
    }
    if (col === 'hours') return `<td class="iif-hours-col">${escapeHtml(v.hoursText || '—')}</td>`;
    // The spare column now carries the billing flag. Only non-billable rows are
    // marked: billable is the normal case, and a badge on every row would be
    // noise rather than information.
    if (col === 'flag') return row.e.billable === false
      ? '<td class="iif-flag"><span class="iif-nb" title="Not billable to the customer">n/b</span></td>'
      : '<td class="iif-flag"></td>';
    return '<td></td>';
  }
  const key = iifRowKey(idx, empIdx);
  const open = openIifCell === `${key}|hours`;
  const cellAttrs = `data-cellkey="${key}|hours" data-idx="${idx}" data-empidx="${empIdx}"`;
  if (open) {
    // The ✓ is the way OUT of the cell on a phone: a numeric keyboard has no
    // Return key to dismiss itself with, and tapping "somewhere else" on a
    // grid means tapping another cell. It sits INSIDE the hours cell, which is
    // safe only because Hours is the last column — the sticky tick and Date
    // columns paint over the left edge of whatever is being edited, which is
    // what killed two earlier attempts at in-cell buttons.
    return `<td class="price-cell price-cell-editing iif-hours-col" ${cellAttrs}>
      <div class="iif-edit-wrap">
        <input class="iif-edit-hours" type="text" inputmode="decimal" placeholder="${HOURS_PLACEHOLDER}"
               value="${escapeHtml(v.hoursText)}" />
        <button type="button" class="iif-edit-colon" aria-label="Insert a colon">:</button>
        <button type="button" class="iif-edit-done" aria-label="Save hours and close">✓</button>
      </div></td>`;
  }
  const dot = hoursWereChanged(row.e && row.e.jobId, row.e && row.e.crewIndex, (row.e && row.e.employeeName) || row.emp)
    ? '<span class="hours-dot" title="Changed — long-press for history"></span>' : '';
  return `<td class="price-cell iif-hours-col" ${cellAttrs}>${escapeHtml(v.hoursText || '—')}${dot}</td>`;
}

function renderIIFEntries(entries) {
  if (!iifGrid) return;
  // Opening or closing a cell rebuilds the whole table. The scroller element
  // survives, but the browser clamps its offsets while the new rows are being
  // measured — which read as the chart jumping. Put them back afterwards.
  const keepTop = iifScroll ? iifScroll.scrollTop : 0;
  const keepLeft = iifScroll ? iifScroll.scrollLeft : 0;
  const restoreScroll = () => {
    if (!iifScroll) return;
    if (iifScroll.scrollTop !== keepTop) iifScroll.scrollTop = keepTop;
    if (iifScroll.scrollLeft !== keepLeft) iifScroll.scrollLeft = keepLeft;
  };
  renderIifEmpFilter();
  renderIifCustFilter();
  // An empty chart with a filter set is not the same as an empty range — say
  // which, or the filter looks like a broken screen.
  const rowsNow = entries.length ? iifGridRows() : [];
  if (!entries.length || !rowsNow.length) {
    const msg = !entries.length ? 'No entries found.'
      : (iifEmpSel && !iifEmpSel.size) ? 'Nobody is selected — tick someone under Who.'
      : iifEmpSel ? 'No jobs for the people selected between these dates.'
      : iifCustSel ? 'No jobs for this customer between these dates.'
      : 'No entries found.';
    iifGrid.innerHTML = `<tbody><tr><td class="price-empty-state">${msg}</td></tr></tbody>`;
    const empty = document.getElementById('iif-totals');
    if (empty) { empty.hidden = true; empty.innerHTML = ''; }
    iifRenderedRows = [];
    return;
  }
  const head = `<thead><tr>
    <th class="iif-check" aria-label="Include"></th>
    <th class="iif-date">Date</th>
    <th>Employee</th>
    <th>Customer</th>
    <th>Hours</th>
    <th aria-label="Billable">&nbsp;</th>
  </tr></thead>`;

  iifRenderedRows = iifGridRows();
  // Alternate the shade by DAY, not by row: a day with three people on it is
  // one band, so the eye can count days without reading the dates.
  let bandDate = null, band = false;
  const body = iifRenderedRows.map((row, i) => {
    const rowIso = iifRowValues(row).dateIso || '';
    if (rowIso !== bandDate) { bandDate = rowIso; band = !band; }
    // No row states left. Green meant "on record" and red meant "the job
    // disagrees with the record"; with the records gone there is only one
    // version of a number and nothing for a colour to say about it.
    const cls = '';
    // EVERY row is tickable, so anything visible can be exported — including a
    // record whose job has since been deleted.
    const tick = `<input type="checkbox" class="iif-row-check" data-row="${i}" ${iifRowTicked(row) ? 'checked' : ''} />`;
    return `<tr class="${cls}${band ? ' iif-day-band' : ''}">
      <td class="iif-check">${tick}</td>
      ${iifCellHtml(row, 'date')}
      ${iifCellHtml(row, 'employee')}
      ${iifCellHtml(row, 'customer')}
      ${iifCellHtml(row, 'hours')}
      ${iifCellHtml(row, 'flag')}
    </tr>`;
  }).join('');

  iifGrid.innerHTML = head + `<tbody>${body}</tbody>`;
  applyIifZoomVar();
  renderIifTotals();
  wireIifGrid();
  // After the rows exist, so the scroller has something to scroll. focusOpenIifCell
  // runs later and still moves it deliberately on a phone.
  restoreScroll();
}

// ---- totals: each person, per day and per week ----
// Counted from the TICKED rows, not from the jobs — a tick is what the rest of
// this screen already means by "this is the truth", so the totals agree with
// what Save hours and the .iif export would do. Untick a row and it leaves the
// total, which is the point.
//
// Weeks run Sunday→Saturday to match the calendar grid. A range that straddles
// two weeks gets two tables rather than one merged column set, because "how
// many hours did Sam do that week" is the question being asked, and a total
// spanning a week boundary answers nothing.
const IIF_DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function iifWeekKey(iso) {
  const d = parseYmd(iso);
  if (Number.isNaN(d.getTime())) return '';
  const s = new Date(d.getFullYear(), d.getMonth(), d.getDate() - d.getDay());
  return ymd(s);
}
// 7.25 not 7.2500, and 8 not 8.00 — a column of trailing zeroes is harder to
// read than the numbers are worth.
function iifFmtHours(n) {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return v ? String(v) : '';
}
// Totals view (v2026.10.03-2013): 'person' = the weekly tables, 'customer' = one table
// for the range. Per device. Tapping a customer row folds out who worked it.
let iifTotMode = (() => { try { return localStorage.getItem('na-iif-tot') === 'customer' ? 'customer' : 'person'; } catch (e) { return 'person'; } })();
const iifTotOpen = new Set();
function iifTotSwitchHtml() {
  const b = (m, label) => `<button type="button" class="iif-tot-mode${iifTotMode === m ? ' active' : ''}" data-tot-mode="${m}" aria-pressed="${iifTotMode === m}">${label}</button>`;
  return `<div class="iif-tot-switch" role="group" aria-label="Totals">${b('person', 'By person')}${b('customer', 'By customer')}</div>`;
}
function renderIifCustomerTotals(box) {
  const byCust = new Map();   // label → { bill, nb, emps: Map(name → { bill, nb }) }
  for (const row of iifRenderedRows) {
    if (!iifRowTicked(row)) continue;
    const hours = Number(row.e && row.e.hours);
    if (!(hours > 0)) continue;
    const cust = (row.e.customerMatched || '').trim() || '(no customer)';
    const emp = row.emp || '';
    const billable = row.e.billable !== false;
    if (!byCust.has(cust)) byCust.set(cust, { bill: 0, nb: 0, emps: new Map() });
    const c = byCust.get(cust);
    if (!c.emps.has(emp)) c.emps.set(emp, { bill: 0, nb: 0 });
    const p = c.emps.get(emp);
    if (billable) { c.bill += hours; p.bill += hours; } else { c.nb += hours; p.nb += hours; }
  }
  if (!byCust.size) { box.hidden = true; box.innerHTML = ''; return; }
  box.hidden = false;
  const fmt = (h) => iifFmtHours(h) || '·';
  const custs = [...byCust.entries()].sort((a, b) => (b[1].bill + b[1].nb) - (a[1].bill + a[1].nb) || a[0].localeCompare(b[0]));
  let gb = 0, gn = 0;
  const body = custs.map(([name, c]) => {
    gb += c.bill; gn += c.nb;
    const open = iifTotOpen.has(name);
    const subs = open ? [...c.emps.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([emp, p]) =>
      `<tr class="iif-cust-sub"><th class="iif-tot-name"><span class="cal-chip iif-emp-chip" style="${chipStyle(emp)}">${escapeHtml(emp || '—')}</span></th>`
      + `<td>${fmt(p.bill)}</td><td>${fmt(p.nb)}</td><td class="iif-tot-sum">${fmt(p.bill + p.nb)}</td></tr>`).join('') : '';
    return `<tr class="iif-cust-row" data-cust="${escapeHtml(name)}" aria-expanded="${open}"><th class="iif-tot-name"><span class="iif-cust-caret">${open ? '▾' : '▸'}</span> ${escapeHtml(name)}</th>`
      + `<td>${fmt(c.bill)}</td><td>${fmt(c.nb)}</td><td class="iif-tot-sum">${fmt(c.bill + c.nb)}</td></tr>` + subs;
  }).join('');
  const grand = custs.length > 1
    ? `<tr class="iif-tot-all"><th class="iif-tot-name">All customers</th><td>${fmt(gb)}</td><td>${fmt(gn)}</td><td class="iif-tot-sum">${fmt(gb + gn)}</td></tr>` : '';
  box.innerHTML = iifTotSwitchHtml()
    + `<table class="iif-totals-table iif-cust-table"><thead><tr><th class="iif-tot-name">Customer</th><th>Billable</th><th>Not billable</th><th class="iif-tot-sum">Total</th></tr></thead><tbody>${body}${grand}</tbody></table>`;
}
function renderIifTotals() {
  const box = document.getElementById('iif-totals');
  if (!box) return;
  if (!box.dataset.wired) {
    box.dataset.wired = '1';
    box.addEventListener('click', (e) => {
      const m = e.target.closest('[data-tot-mode]');
      if (m) {
        iifTotMode = m.dataset.totMode === 'customer' ? 'customer' : 'person';
        try { localStorage.setItem('na-iif-tot', iifTotMode); } catch (err) {}
        renderIifTotals();
        return;
      }
      const r = e.target.closest('.iif-cust-row');
      if (r) {
        const k = r.dataset.cust;
        if (iifTotOpen.has(k)) iifTotOpen.delete(k); else iifTotOpen.add(k);
        renderIifTotals();
      }
    });
  }
  if (iifTotMode === 'customer') { renderIifCustomerTotals(box); return; }
  // weekStartIso → employee → dateIso → hours
  const weeks = new Map();
  for (const row of iifRenderedRows) {
    if (!iifRowTicked(row)) continue;
    const v = iifRowValues(row);
    const hours = Number(row.e && row.e.hours);
    if (!v.emp || !v.dateIso || !(hours > 0)) continue;
    const wk = iifWeekKey(v.dateIso);
    if (!weeks.has(wk)) weeks.set(wk, new Map());
    const byEmp = weeks.get(wk);
    if (!byEmp.has(v.emp)) byEmp.set(v.emp, new Map());
    const byDay = byEmp.get(v.emp);
    byDay.set(v.dateIso, (byDay.get(v.dateIso) || 0) + hours);
  }
  if (!weeks.size) { box.hidden = true; box.innerHTML = ''; return; }
  box.hidden = false;

  const tables = [...weeks.keys()].sort().map(wk => {
    const start = parseYmd(wk);
    const days = Array.from({ length: 7 }, (_, i) =>
      ymd(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)));
    const byEmp = weeks.get(wk);
    const names = [...byEmp.keys()].sort((a, b) => a.localeCompare(b));
    const end = parseYmd(days[6]);
    const label = `${MONTH_NAMES[start.getMonth()].slice(0, 3)} ${start.getDate()} – ${MONTH_NAMES[end.getMonth()].slice(0, 3)} ${end.getDate()}`;
    const head = `<tr><th class="iif-tot-name">Week of ${escapeHtml(label)}</th>`
      + days.map((d, i) => `<th>${IIF_DAY_NAMES[i]}<span class="iif-tot-dnum">${parseYmd(d).getDate()}</span></th>`).join('')
      + '<th class="iif-tot-sum">Total</th></tr>';
    const rows = names.map(n => {
      const byDay = byEmp.get(n);
      const cells = days.map(d => `<td>${iifFmtHours(byDay.get(d)) || '·'}</td>`).join('');
      const total = [...byDay.values()].reduce((a, b) => a + b, 0);
      return `<tr><th class="iif-tot-name"><span class="cal-chip iif-emp-chip" style="${chipStyle(n)}">${escapeHtml(n)}</span></th>`
        + cells + `<td class="iif-tot-sum">${iifFmtHours(total)}</td></tr>`;
    }).join('');
    return `<table class="iif-totals-table"><thead>${head}</thead><tbody>${rows}</tbody></table>`;
  }).join('');
  box.innerHTML = iifTotSwitchHtml() + tables;
}

// (The pinned "Note line" bar was removed in v2026.08.18-2325 along with
// saveIifNoteLine, which wrote a corrected line back into the hours note.
// There is no source line any more — a row IS a calendar job, and the job is
// edited in the calendar. #iif-src-bar went out of index.html with it.)

// `suppress` guards a historical trap: closing used to remove the Save/Cancel
// bar from the header, everything below shifted up, and the tail of the very
// tap that closed it landed on whatever cell had moved under the finger. That
// bar is gone (v2026.08.19-0752 — hours save on blur now), so closing no longer
// changes the layout and the suppression is only needed where a tap really can
// arrive late: a native popup dismissing, or a pinch ending.
//
// It MUST stay off on the blur path. Moving from one cell to the next is a
// single tap — pointerdown on the new cell blurs the old one — so suppressing
// there would make the second cell simply not open.
function closeIifCell(rerender = true, suppress = true) {
  if (suppress) suppressIifTaps(500);
  iifOutsideTap.detach();
  openIifCell = null;
  if (rerender) renderIIFEntries(iifParsedEntries);
}

function openIifCellAt(cellKey) {
  openIifCell = cellKey;
  renderIIFEntries(iifParsedEntries);
  focusOpenIifCell();
  setTimeout(() => iifOutsideTap.attach(), 0);
}

// Bring the open cell to the TOP of the chart, so the row you're editing sits
// just under the column headers however far down the chart it started. The
// 55vh of trailing space on .iif-scroll is what lets the last rows get there.
// Two frames: opening a cell changes the header's height (the Save/Cancel bar
// appears), and measuring before that reflow lands the row in the wrong place.
function focusOpenIifCell() {
  const cell = iifGrid ? iifGrid.querySelector('.price-cell-editing') : null;
  if (!cell || !iifScroll) return;
  // PHONES ONLY. Hauling the row to the top exists because a phone keyboard
  // covers the bottom half of the screen and the sticky columns paint over the
  // left — neither is true on a desktop, where the chart lurching on every
  // click is just the page moving under you for no reason.
  if (!isPhoneWidth()) {
    const input = cell.querySelector('input');
    if (input) { input.focus(); if (input.type === 'text') input.select(); }
    return;
  }
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const c = cell.getBoundingClientRect();
    const s = iifScroll.getBoundingClientRect();
    // Clear the sticky column header, nothing more.
    const headH = (iifGrid.querySelector('thead') || { getBoundingClientRect: () => ({ height: 0 }) })
      .getBoundingClientRect().height;
    iifScroll.scrollTop += (c.top - s.top) - headH - 4;
    // Horizontally, "inside the scroller" isn't enough: the tick and Date
    // columns are STICKY and paint over whatever is to their right, so a cell
    // can be technically visible and still be underneath them. Clear the far
    // edge of the last sticky column, not the edge of the scroller.
    const stickyEnd = (() => {
      const d = iifGrid.querySelector('tbody .iif-date');
      return d ? d.getBoundingClientRect().right : s.left;
    })();
    if (c.left < stickyEnd) iifScroll.scrollLeft -= (stickyEnd - c.left) + 8;
    else if (c.right > s.right) iifScroll.scrollLeft += (c.right - s.right) + 8;
    const input = cell.querySelector('input');
    if (!input) return;
    input.focus();
    // select() is only meaningful on a text field — calling it on type="date"
    // throws in some browsers.
    if (input.type === 'text') input.select();
  }));
}

const iifOutsideTap = makeOutsideTapWatcher({
  isOpen: () => !!openIifCell,
  // The include tick counts as "inside": tapping it with a cell open should
  // toggle the row, not close the editor and swallow the tap.
  editingSelector: '.price-cell-editing, .iif-check',
  cellSelector: '.iif-grid .price-cell',
  onCell: (other) => {
    if (!other.dataset.cellkey) return false;
    if (iifTapsSuppressed()) return true;   // a popup closing, not a real tap
    openIifCellAt(other.dataset.cellkey);
    return true;
  },
  onOutside: () => closeIifCell(),
});

// ---- the only commit left: hours ----
// Date, employee and customer belong to the calendar job and are not editable
// here, so commitIifDate / commitIifEmployee / commitIifCustomer (and
// resolveEmployeeName, which snapped a typed name to the configured spelling)
// went out in v2026.08.18-2325.
function commitIifHours(idx, text) {
  const e = iifParsedEntries[idx];
  if (!e) return;
  // An EMPTY box means "no hours on this line" and has to save as such.
  // Bailing out on a null parse treated a cleared cell as a typo, so the only
  // way to undo an entry was to type 0 over it. A cell holding something
  // unparseable is still left alone. (v2026.09.21-2226)
  const blank = String(text || '').trim() === '';
  const hours = blank ? 0 : parseHoursInput(text);
  if (hours === null) return;
  e.hours = Math.round(hours * 100) / 100;
  e.hoursFormatted = e.hours > 0 ? formatDuration(e.hours) : '';
  writeHoursToJob(e);
}

// The job is the source of truth for this screen, so an edit has to land there
// too — otherwise reopening the chart would show the old number and quietly
// undo the correction. In-memory first (the redraw is instant), Firestore
// fire-and-forget, same as everywhere else in the app.
//
// Admin only. A bookkeeper can still correct a number for the export; it just
// doesn't rewrite the schedule, which isn't theirs to change.
function writeHoursToJob(e) {
  if (!isAdminRole()) return;
  if (!e || !e.jobId || !e.employeeName) return;
  const job = Storage.getJob(e.jobId);
  if (!job) return;
  // The row knows WHICH crew line it came from. Writing by name would be wrong
  // now that a person can hold two lines on one job — the edit would land on
  // whichever came first and silently merge the two.
  const crew = jobCrew(job);
  const i = (e.crewIndex != null && e.crewIndex >= 0 && e.crewIndex < crew.length)
    ? e.crewIndex
    : crew.findIndex(c => c.name === e.employeeName);
  if (i === -1) return;
  // Clearing the hours blanks the line rather than storing a 0 — "no hours
  // entered" and "worked zero hours" should not look the same. The line itself
  // stays: the person is still on the job.
  crew[i] = { ...crew[i], hours: e.hours > 0 ? e.hours : null };
  // saveJob REBUILDS the document from what it is handed, so the whole job has
  // to go back — passing only the changed field would blank everything else.
  Promise.resolve(Storage.saveJob({ ...job, crew, ...crewLegacyFields(crew) }))
    .catch(err => console.warn('writeHoursToJob', err));
}

function wireIifGrid() {
  if (!iifGrid) return;
  iifGrid.querySelectorAll('.iif-row-check').forEach(cb => {
    cb.addEventListener('change', () => {
      const row = iifRenderedRows[parseInt(cb.dataset.row, 10)];
      if (!row) return;
      setIifRowTick(row, cb.checked);
      // Ticking half of a pair unticks the other half — redraw so you can see
      // that happen rather than discovering it in the exported file.
      if (row.pair) renderIIFEntries(iifParsedEntries);
      else renderIifTotals();   // the totals count ticked rows, so they moved
    });
  });
  iifGrid.querySelectorAll('.price-cell').forEach(cell => {
    // Long-press: this line's hours history (v2026.10.01-2326).
    const wasLongPress = onLongPress(cell, () => {
      const row = iifRenderedRows.find(r => iifRowKey(r.idx, r.empIdx) === String(cell.dataset.cellkey || '').split('|')[0]);
      if (row && row.e) openHoursHistory(row.e.jobId, row.e.crewIndex, row.e.employeeName || row.emp);
    });
    cell.addEventListener('click', () => {
      if (wasLongPress()) return;
      const key = cell.dataset.cellkey;
      // Already open: the editor inside owns the tap.
      if (!key || openIifCell === key) return;
      // That was a native popup closing, not a deliberate tap on this cell.
      if (iifTapsSuppressed()) return;
      openIifCellAt(key);
    });
  });
  const editing = iifGrid.querySelector('.price-cell-editing');
  if (!editing) return;
  const idx = parseInt(editing.dataset.idx, 10);
  const input = editing.querySelector('.iif-edit-hours');
  if (!input) return;

  // COMMIT ON BLUR — there are no Save/Cancel buttons any more. Leaving the
  // cell in any way (tapping another cell, tapping off the grid, Tab, the
  // keyboard closing) is the confirmation.
  //
  // `cancelled` exists for Escape only: it has to blur the field to give the
  // keyboard back, and that blur must not then save the thing Escape just
  // rejected.
  let done = false, cancelled = false;
  // `finished` separates the two ways out of a cell, which need opposite
  // handling of the tap that caused them:
  //
  //   MOVING (blur, because you tapped another cell) — one tap does both. So no
  //   suppression (it would swallow the click that opens the next cell) and no
  //   immediate re-render (it would tear the element out from under that click
  //   before it lands). Redraw a frame later, only if nothing else claimed the
  //   cursor.
  //
  //   FINISHING (the ✓) — there is no next cell. Deferring the redraw here was
  //   the bug: the redraw sometimes landed BEFORE the tap's click, which then
  //   fell on the freshly drawn cell under the finger and reopened it, so ✓
  //   appeared to do nothing. Intermittent, because it was a race. Suppress the
  //   follow-up tap and close now.
  const commit = (finished = false) => {
    if (done) return;
    done = true;
    if (!cancelled) commitIifHours(idx, input.value);
    if (finished) {
      closeIifCell(true, true);
      return;
    }
    closeIifCell(false, false);
    requestAnimationFrame(() => {
      if (!openIifCell) renderIIFEntries(iifParsedEntries);
    });
  };
  input.addEventListener('blur', commit);
  // Enter and Escape are keyboard, not taps — nothing to race with — but they
  // are finishing, not moving, so they close straight away too.
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); commit(true); input.blur(); }
    else if (ev.key === 'Escape') { ev.preventDefault(); cancelled = true; commit(true); input.blur(); }
  });

  // ✓ — on POINTERDOWN, not click. Pressing it blurs the input, which closes
  // the keyboard, which changes --app-vh; this screen is sized to --app-vh, so
  // the whole thing reflows between pointerdown and pointerup, the button slides
  // out from under the finger and no click is ever dispatched. (The same trap
  // the old header Save button was written around — see its history in git.)
  // preventDefault keeps focus put until we've read the value.
  // `inputmode="decimal"` gives a keypad with digits and a decimal point and
  // NO COLON, on iOS and Android both — so "3:30" was a format the field
  // accepted and the phone could not type. This puts the key within reach
  // rather than giving up the format. Pointerdown + preventDefault for the same
  // reason the ✓ uses it: blurring the input closes the keyboard, which
  // changes --app-vh, which reflows this screen between pointerdown and
  // pointerup so no click is ever dispatched. (v2026.09.24-2121)
  const colonBtn = editing.querySelector('.iif-edit-colon');
  if (colonBtn) {
    const insertColon = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const pos = input.selectionStart == null ? input.value.length : input.selectionStart;
      const end = input.selectionEnd == null ? pos : input.selectionEnd;
      input.value = input.value.slice(0, pos) + ':' + input.value.slice(end);
      const next = pos + 1;
      try { input.setSelectionRange(next, next); } catch (e) {}
      input.focus();
    };
    colonBtn.addEventListener('pointerdown', insertColon);
    colonBtn.addEventListener('click', insertColon);
  }
  const doneBtn = editing.querySelector('.iif-edit-done');
  if (doneBtn) {
    const finish = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      commit(true);
      input.blur();          // hand the keyboard back
    };
    doneBtn.addEventListener('pointerdown', finish);
    // Anything without pointer events, and keyboard users. `done` makes the
    // second one a no-op.
    doneBtn.addEventListener('click', finish);
  }
}

// (The Save / Cancel bar that used to live in the sticky header went in
// v2026.08.19-0752. Hours is the only editable column and it commits the
// moment focus leaves the cell, so a button whose only job was to say "yes,
// that number" was pure ceremony — and on a phone it was ceremony that moved
// the layout, which caused three separate bugs in its lifetime.)

// An exception thrown inside a re-render used to vanish into a console nobody
// can see on a phone, which looks identical to a dead button. Kept from the
// v2026.08.02-1506 diagnostic build: errors on this screen now say so.
window.addEventListener('error', (e) => {
  if (!hoursView || !hoursView.classList.contains('active')) return;
  if (iifStatus) iifStatus.textContent = 'error: ' + (e.message || 'unknown');
});

const iifZoomIn = document.getElementById('iif-zoom-in');
const iifZoomOut = document.getElementById('iif-zoom-out');
if (iifZoomIn) iifZoomIn.addEventListener('click', () => nudgeIifZoom(0.1));
if (iifZoomOut) iifZoomOut.addEventListener('click', () => nudgeIifZoom(-0.1));

// Two-finger pinch, same as the price table — it was never wired here, because
// that code is bound by id to #price-scroll. Written as a helper rather than
// copied so a future third grid doesn't get a third copy; the price table
// keeps its own version, which is entangled with its long-press cancellation
// and works.
function wirePinchZoom(el, getZoom, setZoom, onGesture) {
  if (!el) return;
  const pts = new Map();
  let startDist = 0, startZoom = 1;
  const dist = () => {
    const [a, b] = [...pts.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  el.addEventListener('pointerdown', (e) => {
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) { startDist = dist(); startZoom = getZoom(); if (onGesture) onGesture(); }
  });
  el.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2 && startDist > 0) {
      e.preventDefault();
      if (onGesture) onGesture();
      setZoom(startZoom * (dist() / startDist));
    }
  });
  const drop = (e) => {
    // Keep suppressing past the release: lifting a pinch lands as a tap on
    // whatever is underneath, which would otherwise open a cell editor.
    if (pts.size >= 2 && onGesture) onGesture();
    pts.delete(e.pointerId);
    if (pts.size < 2) startDist = 0;
  };
  el.addEventListener('pointerup', drop);
  el.addEventListener('pointercancel', drop);
  el.addEventListener('pointerleave', drop);
  // Ctrl + wheel / trackpad pinch on a computer (v2026.12.11-2233).
  let wz = null, wt = 0;
  el.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const now = Date.now();
    if (wz === null || now - wt > 400) wz = getZoom();
    wt = now;
    wz *= Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025));
    setZoom(wz);
    wz = getZoom();
  }, { passive: false });
}
function setIifZoom(z) {
  iifZoom = Math.min(1.8, Math.max(0.7, z));
  localStorage.setItem('na-hours-zoom', String(Math.round(iifZoom * 100) / 100));
  applyIifZoomVar();
}
wirePinchZoom(iifScroll, () => iifZoom, setIifZoom, () => suppressIifTaps(400));

function iifRangeFromInputs() {
  const parseInput = (el, endOfDay) => {
    if (!el || !el.value) return null;
    const [y, mo, d] = el.value.split('-').map(Number);
    return new Date(y, mo - 1, d, endOfDay ? 23 : 0, endOfDay ? 59 : 0, endOfDay ? 59 : 0);
  };
  return { from: parseInput(iifFromDate, false), to: parseInput(iifToDate, true) };
}

// The calendar keeps a LIVE WINDOW of roughly three months; anything older was
// never loaded. Widening the range to last spring would otherwise show an empty
// chart rather than the jobs that are actually there, so pull each month the
// range touches. ensureJobMonth fetches once and remembers.
function ensureJobsForRange(range) {
  if (!range.from || !range.to) return Promise.resolve();
  const months = [];
  const d = new Date(range.from.getFullYear(), range.from.getMonth(), 1);
  const end = new Date(range.to.getFullYear(), range.to.getMonth(), 1);
  // Capped: a range of several years is a mis-typed date, not a request for
  // sixty round trips.
  for (let i = 0; i < 24 && d <= end; i++) {
    months.push(ymd(d));
    d.setMonth(d.getMonth() + 1);
  }
  return Promise.all(months.map(m =>
    Promise.resolve(Storage.ensureJobMonth(m)).catch(() => {})));
}

// Build the chart from the calendar jobs in the selected date range.
// (Named runIIFParse since the note-parsing days; it no longer parses anything.)
function runIIFParse() {
  iifStatus.innerHTML = '<span class="nav-spinner" style="width:16px;height:16px;border-width:2px;vertical-align:middle;"></span> Loading your calendar jobs…';
  closeIifCell(false);                       // a re-parse invalidates row indexes
  iifTickState = new Map();                  // ...and the ticks keyed on them
  iifRenderedRows = [];
  if (iifGrid) iifGrid.innerHTML = '';
  const totalsBox = document.getElementById('iif-totals');
  if (totalsBox) { totalsBox.hidden = true; totalsBox.innerHTML = ''; }
  if (iifDownloadBtn) iifDownloadBtn.hidden = true;

  // One fetch: any month of jobs outside the calendar's live window. (The
  // timelog fetch went with the records in v2026.08.19-0819.)
  const r0 = iifRangeFromInputs();
  ensureJobsForRange(r0).catch(() => {}).then(() => {
    const range = iifRangeFromInputs();
    iifParsedEntries = jobEntriesInRange(range);

    const total = iifParsedEntries.length;
    // Status is for the WAIT and for failure, not for narrating the result —
    // the chart itself already shows how many entries there are. Cleared here
    // so the line collapses (.iif-status:empty) instead of leaving a gap.
    iifStatus.textContent = total
      ? ''
      : 'No calendar jobs between these dates. Add jobs on the calendar and enter each person’s hours there.';
    renderIIFEntries(iifParsedEntries);
    if (iifDownloadBtn) iifDownloadBtn.hidden = total === 0;
  });
}

// (Save hours and iifRowsToSave went in v2026.08.19-0819 with the timelog
// records. Editing an hours cell writes to the job immediately — there is
// nothing left to save in a second step.)

// The .iif is built from the TICKED ROWS. Untick anything you aren't ready to
// send; the rows themselves are just the calendar.
function iifExportEntries() {
  return iifRenderedRows
    .filter(iifRowTicked)
    .map(row => {
      const v = iifRowValues(row);
      const d = parseYmd(v.dateIso);
      return {
        dateFormatted: Number.isNaN(d.getTime()) ? '' : iifFormatDate(d),
        dateIso: v.dateIso,          // groups a day for the overtime split (v2026.10.01-2234)
        employees: v.emp ? [v.emp] : [],
        hours: Number(row.e && row.e.hours),
        hoursFormatted: v.hoursText,
        customerMatched: v.cust,
      };
    })
    // generateIIF skips these anyway; dropping them here keeps the count honest
    .filter(e => e.employees.length && e.hours > 0 && e.customerMatched && e.dateFormatted);
}

// A SCREEN, not a sheet: you navigate to it, and the system back button (or
// ‹ Back) leaves it like any other screen. Entered fresh every time — the jobs
// are re-read, so an uncommitted cell edit does not survive leaving. (A
// COMMITTED one does: it was written to the job.)
function showHoursView() {
  // Feature switched off — the entry points are gone, but back/forward can
  // still land on this screen's history entry.
  if (!isFeatureOn('hours')) { goHome(); return; }
  if (!hoursView) return;
  // Same gate as the Settings card: admin writes, bookkeeper reads.
  if (!isAdminRole() && !isBookkeeperRole()) return;
  hideAllScreens();
  hoursView.classList.add('active');
  // Locks page scroll behind the fixed screen — same contract as editor-open.
  document.body.classList.add('hours-open');
  renderCrumbs('crumbs-hours', [
    { label: 'Home', go: 'home' },
    { label: 'Hours' },
  ]);
  applyIifZoomVar();
  if (!handlingPopstate) history.pushState({ screen: 'hours' }, '');

  runIIFParse();
}

if (iifBtn) iifBtn.addEventListener('click', showHoursView);

// ---------- My hours (customer accounts) — v2026.10.03-2042 ----------
// Their own billable hours, from the customer-safe job copies (custJobs).
// Never before the "job started" date the admin set, when there is one.
function myHoursRows(from, to) {
  return Storage.listJobs()
    .filter(j => !j.noWork && j.date && (!from || j.date >= from) && (!to || j.date <= to))
    .map(j => {
      const lines = (Array.isArray(j.crew) ? j.crew : []).filter(c => c && c.name && Number(c.hours) > 0);
      const total = lines.reduce((a, c) => a + Number(c.hours), 0);
      const nc = lines.filter(c => c.nc).reduce((a, c) => a + Number(c.hours), 0);
      return { date: j.date, lines, total, nc };
    })
    .filter(r => r.total > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
}
function renderMyHours() {
  const fromEl = document.getElementById('myh-from');
  const toEl = document.getElementById('myh-to');
  const table = document.getElementById('myh-table');
  const note = document.getElementById('myh-note');
  if (!table) return;
  const started = Storage.getMyCustAccess().started || '';
  if (started && fromEl.value && fromEl.value < started) fromEl.value = started;
  const rows = myHoursRows(fromEl.value, toEl.value);
  const fmt = (h) => iifFmtHours(h) || '·';
  note.textContent = started ? `Showing hours from ${shortDate(started)}, when the job started.` : '';
  if (!rows.length) {
    table.innerHTML = '<tbody><tr><td class="price-empty-state">No hours recorded between these dates.</td></tr></tbody>';
    return;
  }
  // "No charge" (v2026.10.04-1847) = time worked but not charged for — not "not billed
  // yet". Totals split into Billable / No charge / Total.
  const grand = rows.reduce((a, r) => a + r.total, 0);
  const grandNc = rows.reduce((a, r) => a + r.nc, 0);
  table.innerHTML = '<thead><tr><th class="iif-tot-name">Date</th><th class="iif-tot-name">Who</th><th class="iif-tot-sum">Hours</th></tr></thead><tbody>'
    + rows.map(r => `<tr><th class="iif-tot-name">${escapeHtml(shortDate(r.date))}</th>`
      + `<td class="myh-who">${r.lines.map(c => `${escapeHtml(c.name)} ${fmt(Number(c.hours))}${c.nc ? ' <span class="myh-nc">(no charge)</span>' : ''}`).join(', ')}</td>`
      + `<td class="iif-tot-sum">${fmt(r.total)}</td></tr>`).join('')
    + (grandNc
      ? `<tr class="iif-tot-all"><th class="iif-tot-name" colspan="2">Billable</th><td class="iif-tot-sum">${fmt(grand - grandNc)}</td></tr>`
        + `<tr class="iif-tot-all"><th class="iif-tot-name" colspan="2">No charge</th><td class="iif-tot-sum">${fmt(grandNc)}</td></tr>`
      : '')
    + `<tr class="iif-tot-all"><th class="iif-tot-name" colspan="2">Total</th><td class="iif-tot-sum">${fmt(grand)}</td></tr></tbody>`;
}
function showMyHours() {
  if (!isCustomerRole()) return;
  const acc = Storage.getMyCustAccess();
  if (!acc.canSeeHours) { goHome(); return; }
  const view = document.getElementById('myhours-view');
  if (!view) return;
  hideAllScreens();
  view.classList.add('active');
  renderCrumbs('crumbs-myhours', [{ label: 'Home', go: 'home' }, { label: 'My hours' }]);
  if (!handlingPopstate) history.pushState({ screen: 'myhours' }, '');
  const fromEl = document.getElementById('myh-from');
  const toEl = document.getElementById('myh-to');
  const started = acc.started || '';
  fromEl.min = started;
  if (!fromEl.value) {
    const first = myHoursRows('', '')[0];
    fromEl.value = started || (first ? first.date : ymd(new Date()));
  }
  if (!toEl.value) toEl.value = ymd(new Date());
  renderMyHours();
}
['myh-from', 'myh-to'].forEach(id => {
  const el = document.getElementById(id);
  if (el) el.addEventListener('change', renderMyHours);
});

// Day view ⋯ › Hide / Show daily hour totals (v2026.12.09-1607).
(() => {
  const b = document.getElementById('calday-totals-btn');
  const more = document.getElementById('calday-more-btn');
  if (!b || !more) return;
  more.addEventListener('click', () => {
    b.hidden = isCustomerRole();
    b.textContent = dayTotalsOn() ? 'Hide daily hour totals' : 'Show daily hour totals';
  });
  b.addEventListener('click', () => {
    try { localStorage.setItem('na-day-totals', dayTotalsOn() ? 'off' : 'on'); } catch (e) {}
    const dd = document.getElementById('calday-more-dropdown');
    if (dd) dd.hidden = true;
    renderDayHours(lastDayHoursJobs);
  });
})();
// Calendar ⋯ › Hours (v2026.10.01-2308). Visibility is decided as the menu opens, so it
// always follows the Features switch and the role without extra wiring.
(() => {
  const b = document.getElementById('cal-hours-btn');
  const more = document.getElementById('cal-more-btn');
  if (!b || !more) return;
  more.addEventListener('click', () => {
    b.hidden = !(isFeatureOn('hours') && (isAdminRole() || isBookkeeperRole()));
  });
  b.addEventListener('click', showHoursView);
})();
// (#editor-iif-btn — the Hours shortcut in a note's ⋯ menu — is permanently
// hidden as of v2026.08.18-2325: it only ever appeared on the "hours" note,
// which no longer means anything to this screen. Handler left wired in case
// the button is ever shown again.)
if (editorIifBtn) editorIifBtn.addEventListener('click', () => {
  if (editorView.classList.contains('active')) commitAndCleanupEditor();
  showHoursView();
});
// The range lives on this screen, so changing it re-reads straight away.
const iifRangeChanged = () => {
  if (hoursView && hoursView.classList.contains('active')) runIIFParse();
};
if (iifFromDate) iifFromDate.addEventListener('change', iifRangeChanged);
if (iifToDate) iifToDate.addEventListener('change', iifRangeChanged);
// Who-filter: a redraw, not a re-read — the jobs are already loaded, and a
// re-parse would clear the ticks, which are keyed to entries the filter only
// hides. Switching back to Everyone brings them back as they were.
(() => {
  const btn = document.getElementById('iif-emp-btn');
  const panel = document.getElementById('iif-emp-panel');
  if (!btn || !panel) return;
  const apply = (sel) => {
    closeIifCell(false);
    setIifEmpSel(sel);
    renderIIFEntries(iifParsedEntries);   // also rebuilds the panel; it stays open
  };
  btn.addEventListener('click', (e) => { e.stopPropagation(); panel.hidden = !panel.hidden; });
  panel.addEventListener('click', (e) => {
    e.stopPropagation();
    const opt = e.target.closest('[data-who]');
    if (opt) apply(opt.dataset.who === 'all' ? null : new Set());
  });
  panel.addEventListener('change', (e) => {
    const box = e.target.closest('[data-who-emp]');
    if (!box) return;
    const names = iifEmployeesInRange();
    const next = new Set(iifEmpSel ? iifEmpSel : names);
    if (box.checked) next.add(box.dataset.whoEmp); else next.delete(box.dataset.whoEmp);
    // Everyone ticked is Everyone again, so new people in a later range show.
    apply(names.every(n => next.has(n)) ? null : next);
  });
  document.addEventListener('click', (e) => {
    if (!panel.hidden && !panel.contains(e.target) && e.target !== btn) panel.hidden = true;
  });
})();

// Customer: a redraw like Who, so the ticks survive switching back to All.
(() => {
  const sel = document.getElementById('iif-cust-sel');
  if (!sel) return;
  sel.addEventListener('change', () => {
    closeIifCell(false);
    setIifCustSel(sel.value);
    renderIIFEntries(iifParsedEntries);
  });
})();

if (iifDownloadBtn) iifDownloadBtn.addEventListener('click', () => {
  const includedEntries = iifExportEntries();
  if (!includedEntries.length) {
    iifStatus.textContent = 'Nothing ticked to export.';
    return;
  }
  const iif = generateIIF(includedEntries, getEmployeeTypeMap(), undefined, getIifItems(), getEmployeePayrollMap(), getEmployeeOtMap());
  const blob = new Blob([iif], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  // hours-FROM-to-TO-HHMM.iif, all LOCAL (v2026.10.01-2321) — toISOString was UTC, so an
  // evening export was stamped with tomorrow's date.
  const now = new Date();
  const today = ymd(now);
  const from = (iifFromDate && iifFromDate.value) || today;
  const to = (iifToDate && iifToDate.value) || today;
  const hhmm = String(now.getHours()).padStart(2, '0') + String(now.getMinutes()).padStart(2, '0');
  a.download = `hours-${from}-to-${to}-${hhmm}.iif`;
  a.click();
  URL.revokeObjectURL(url);
  // (Export markers retired — the Settings date range decides what gets parsed.)
});

// ---------- orphaned notes view ----------
let _orphanSort = 'recent'; // 'alpha' | 'recent'

// Menu ROWS since v2026.09.21-2331, so the active one carries a ✓ as well as
// aria-pressed — same reasoning as updateSortButtons: a row has no visual
// pressed state to read.
function updateOrphanSortButtons() {
  if (orphanSortAlphaBtn) {
    orphanSortAlphaBtn.setAttribute('aria-pressed', _orphanSort === 'alpha');
    orphanSortAlphaBtn.textContent = _orphanSort === 'alpha' ? 'A–Z ✓' : 'A–Z';
  }
  if (orphanSortRecentBtn) {
    orphanSortRecentBtn.setAttribute('aria-pressed', _orphanSort === 'recent');
    orphanSortRecentBtn.textContent = _orphanSort === 'recent' ? 'Recent ✓' : 'Recent';
  }
}

function sortOrphans(orphans) {
  const sorted = orphans.slice();
  if (_orphanSort === 'alpha') {
    sorted.sort((a, b) => {
      const at = splitTitleAndBody(a.body).title.trim().toLowerCase();
      const bt = splitTitleAndBody(b.body).title.trim().toLowerCase();
      if (!at && bt) return 1;
      if (at && !bt) return -1;
      return at.localeCompare(bt);
    });
  } else {
    sorted.sort((a, b) => new Date(b.updated).getTime() - new Date(a.updated).getTime());
  }
  return sorted;
}

function renderOrphanList() {
  if (!orphanList) return;
  const orphans = sortOrphans(Storage.listOrphanedNotes());
  updateOrphanSortButtons();
  if (orphans.length === 0) {
    orphanList.innerHTML = '<p class="empty-state">No notes without a customer.</p>';
    if (orphanDeleteSelectedBtn) orphanDeleteSelectedBtn.disabled = true;
    return;
  }
  orphanList.innerHTML = orphans.map(n => {
    const { title, body } = splitTitleAndBody(n.body);
    const safeTitle = title.trim()
      ? escapeHtml(title)
      : '<span style="color:var(--ink-soft);font-style:italic">Untitled</span>';
    const firstLine = (body.split('\n').find(l => l.trim()) || '').trim();
    const safePreview = firstLine ? escapeHtml(firstLine) : '';
    return `
      <div class="orphan-item">
        <input type="checkbox" class="orphan-cb" data-id="${escapeHtml(n.id)}" />
        <div class="orphan-item-body" data-id="${escapeHtml(n.id)}">
          <p class="note-title" style="margin:0;font-size:15px;">${safeTitle}</p>
          ${safePreview ? `<p class="note-preview" style="margin:2px 0 0;">${safePreview}</p>` : ''}
        </div>
      </div>`;
  }).join('');

  orphanList.querySelectorAll('.orphan-cb').forEach(cb => {
    cb.addEventListener('change', updateOrphanDeleteBtn);
  });

  orphanList.querySelectorAll('.orphan-item-body').forEach(el => {
    el.addEventListener('click', () => {
      const note = Storage.getNote(el.dataset.id);
      if (note) { returnScreen = 'orphans'; showEditor(note, 'note'); }
    });
  });
}

function updateOrphanDeleteBtn() {
  if (!orphanDeleteSelectedBtn || !orphanList) return;
  const anyChecked = orphanList.querySelector('.orphan-cb:checked') !== null;
  orphanDeleteSelectedBtn.disabled = !anyChecked;
}

function showOrphanNotes() {
  hideAllScreens();
  orphanView.classList.add('active');
  renderCrumbs('crumbs-orphans', [{ label: 'Home', go: 'home' }, { label: 'Notes without a customer' }]);
  restoreScroll('orphans');
  if (!handlingPopstate) history.pushState({ screen: 'orphans' }, '');
  renderOrphanList();
  if (orphanDeleteSelectedBtn) orphanDeleteSelectedBtn.disabled = true;
}

if (orphanSelectAllBtn) {
  orphanSelectAllBtn.addEventListener('click', () => {
    const cbs = orphanList.querySelectorAll('.orphan-cb');
    const allChecked = [...cbs].every(cb => cb.checked);
    cbs.forEach(cb => { cb.checked = !allChecked; });
    updateOrphanDeleteBtn();
  });
}

if (orphanDeleteSelectedBtn) {
  orphanDeleteSelectedBtn.addEventListener('click', () => {
    orphanList.querySelectorAll('.orphan-cb:checked').forEach(cb => {
      Storage.deleteNote(cb.dataset.id);
    });
    renderOrphanList();
  });
}

if (orphanSortAlphaBtn) {
  orphanSortAlphaBtn.addEventListener('click', () => {
    if (_orphanSort === 'alpha') return;
    _orphanSort = 'alpha';
    renderOrphanList();
  });
}

if (orphanSortRecentBtn) {
  orphanSortRecentBtn.addEventListener('click', () => {
    if (_orphanSort === 'recent') return;
    _orphanSort = 'recent';
    renderOrphanList();
  });
}

// ---------- tutorial ----------
const tutorialOverlay = document.getElementById('tutorial-overlay');
const tutorialBubble = document.getElementById('tutorial-bubble');
const tutorialText = document.getElementById('tutorial-text');
const tutorialNext = document.getElementById('tutorial-next');
const tutorialBack = document.getElementById('tutorial-back');
const tutorialProgress = document.getElementById('tutorial-progress');
const tutorialClose = document.getElementById('tutorial-close');
// Resume pill (see "pausing the tour" below). Declared UP HERE with the other
// tutorial refs rather than beside its own functions: endTutorial reads them
// and is defined much earlier, and a const in the temporal dead zone would be
// a hard crash rather than a quiet miss. Same reasoning as hoursView.
const tutorialResume = document.getElementById('tutorial-resume');
const tutorialResumeBtn = document.getElementById('tutorial-resume-btn');
const tutorialResumeClose = document.getElementById('tutorial-resume-close');
let tutorialPaused = false;

let tutorialStepIndex = 0;
let tutorialPart = 1;
let tutorialStartPart = 1; // the part the user launched — back never goes before it
// ONE CHAIN, 1→9 (v2026.09.18-2145). Parts 4 and 6–9 used to be "solo": they
// ended on themselves because they are role-specific and not everyone needs
// them. That made the ⋯ entries and the Settings buttons the only way to reach
// them, and left the tour feeling like nine leaflets rather than one manual.
// Now a launch point only decides where you COME IN; Next and Back roam the
// whole tour from there.
const TUTORIAL_PARTS = 10;   // v2026.12.12-0952: Invoices became 8; Running your company 9; Install 10
// Which parts a role can actually reach. A part whose screen this person never
// sees is SKIPPED rather than shown as empty bubbles — the price table, the
// calendar, hours and the admin screen are each gated, and walking an employee
// through the QuickBooks export helps nobody.
function tutorialPartApplies(part) {
  const role = Storage.getRole();
  if (part === 4) return Storage.canViewPriceTable();
  // RENUMBERED v2026.11.10-2040: Install moved from 5 to 9 (last); Calendar, Jobs, Hours
  // and Running your company each moved up one. 5 Calendar, 6 Jobs, 7 Hours,
  // 8 admin, 9 Install. The buttons in index.html carry the same numbers.
  if (part === 5 || part === 6) return role !== 'customer';
  if (part === 7) return isAdminRole() || isBookkeeperRole();
  if (part === 8) return isAdminRole() || isBookkeeperRole();   // invoices (v2026.12.12-0952)
  if (part === 9) return isAdminRole();
  return true;
}
// The next/previous part this person can actually use, or null at the ends.
function tutorialStepPart(part, dir) {
  for (let p = part + dir; p >= 1 && p <= TUTORIAL_PARTS; p += dir) {
    if (tutorialPartApplies(p)) return p;
  }
  return null;
}
function tutorialHasNext(part) { return tutorialStepPart(part, 1) !== null; }
function tutorialNextPart(part) { return tutorialStepPart(part, 1) || part; }
let tutorialSolo = false;
// The step the user launched from. Normally 0; a skip-home launch starts
// later, and Back must not reverse into a step we just said doesn't apply.
let tutorialFloorIndex = 0;

// The tutorial is split into three short parts, each startable from Settings.
// The last bubble of parts 1 and 2 offers to continue into the next part.
function tutorialSteps(part) {
  if (part === 1) return [
    {
      screen: 'home',
      target: () => document.getElementById('settings-btn'),
      text: 'Settings live here — keywords, users, your QuickBooks export.',
    },
    {
      // v2026.11.27-0244 — touch screens only.
      screen: 'home',
      requires: () => 'ontouchstart' in window,
      target: () => document.getElementById('notes-list'),
      text: 'Pinch Home with two fingers to make everything bigger or smaller. It’s kept on this device, and the customer list has its own.',
    },
    {
      screen: 'home',
      target: () => document.querySelector('#home-nav [data-nav="customers"]'),
      text: 'Your customers live here. Tap to open the list.',
    },
    {
      screen: 'customers',
      setup: () => showCustomers(),
      target: () => document.getElementById('customers-fab'),
      text: 'Tap + to add a customer.',
    },
    {
      screen: 'customers',
      setup: () => { if (!customersView.classList.contains('active')) showCustomers(); return true; },
      target: () => document.getElementById('customers-more-btn'),
      text: 'The ⋯ here sorts the list A–Z, or by the customers you worked on most recently. Pinch the list to make it bigger or smaller.',
    },
    {
      screen: 'customer-notes',
      group: 'customer',
      requires: () => Storage.listCustomers().length > 0,
      fallback: {
        target: () => document.querySelector('#home-nav [data-nav="customers"]'),
        text: 'You have no customers yet. Add one from the Customers list — or load sample data from Settings — then run this tour again to see the rest.',
      },
      setup: () => {
        const customers = Storage.listCustomers();
        if (!customers.length) return false;
        showCustomerNotes(customers[0].id);
        return true;
      },
      target: () => document.querySelector('#customer-notes-list .note-card'),
      text: 'Each customer has their own notes. Whatever you type as this first note’s title becomes the customer’s name — that’s the only part the app uses. The rest is a normal note; address and phone are just handy things to keep there.',
    },
    {
      screen: 'customer-notes',
      group: 'customer',
      requires: () => Storage.listCustomers().length > 0,
      target: () => document.getElementById('customer-notes-fab'),
      text: 'Tap + to add another note for this customer.',
    },
    {
      // No `requires` for the role check: the ⋯ is hidden for employees and
      // customers, and isTargetVisible() already skips a hidden target.
      screen: 'customer-notes',
      group: 'customer',
      requires: () => Storage.listCustomers().length > 0,
      target: () => document.getElementById('customer-more-btn'),
      text: isAdminRole()
        ? 'The ⋯ menu has See customer in calendar — the calendar showing only this customer’s jobs, until you tap Turn filter off beside its Filter button — See hours, the Hours chart for just this customer from when their job started (or their first recorded hours) to today, and See invoices, just their invoices. Job started… sets that date. Copy customer starts a new customer from this one’s default note and opens it to edit. Delete customer sends them and all their notes to Trash, in Settings, where you can put them back for 30 days.'
        : 'The ⋯ menu has See customer in calendar — the calendar showing only this customer’s jobs, until you tap Turn filter off beside its Filter button — See hours, the Hours chart for just this customer from their first recorded hours to today'
          + (isBookkeeperRole() ? ', and See invoices, just their invoices.' : '.'),
    },
    {
      // Hidden when the first note has no address, phone or email — and
      // isTargetVisible() skips a hidden target, so no requires for that.
      screen: 'customer-notes',
      group: 'customer',
      requires: () => Storage.listCustomers().length > 0,
      target: () => document.getElementById('customer-contact-strip'),
      text: 'An address, phone number or email in the customer’s first note becomes a button here: 📍 Navigate opens your maps app with directions, and 📞 Call, 💬 Text and ✉️ Email do what they say.',
    },
    {
      // Moved here from the editor part (v2026.11.10-2040): it is on this screen.
      screen: 'customer-notes',
      group: 'customer',
      requires: () => Storage.listCustomers().length > 0,
      // Only navigates when arriving from elsewhere (Back out of the next part).
      setup: () => {
        if (customerNotesView.classList.contains('active')) return true;
        const customers = Storage.listCustomers();
        if (!customers.length) return false;
        showCustomerNotes(customers[0].id);
        return true;
      },
      target: () => document.getElementById('customer-files-section'),
      text: 'Photos and documents for this customer — photos, videos, PDFs, text and Office files; other file types are refused. They stay on this device only — not synced or backed up.',
    },
  ];

  if (part === 2) {
    // Home section steps — ordered to match the current settings pinned order
    const sectionSteps = {
      notes: [
        {
          screen: 'home',
          target: () => document.querySelector('[data-section="notes"]'),
          text: 'General notes aren’t tied to a customer — shopping lists, reminders, ideas. They live right here on the home screen.',
        },
        {
          screen: 'home',
          target: () => document.getElementById('fab'),
          // Only admins get the menu; for anyone else + goes straight to a note.
          text: isAdminRole()
            ? 'Tap + to start something new — a general note, a customer, or a job on the calendar.'
            : 'Tap + to start a new general note.',
        },
      ],
      aggregator: [
        {
          screen: 'home',
          target: () => document.querySelector('[data-section="aggregator"]'),
          text: 'Start a paragraph with a keyword — todo, materials — and it shows up here. Tap a keyword to see every matching paragraph auto-merged into one note you can edit; changes save back to the original notes.',
        },
      ],
      recent: [
        {
          screen: 'home',
          target: () => document.querySelector('[data-section="recent"]'),
          text: 'The customer notes you edited most recently.',
        },
        {
          screen: 'home',
          target: () => document.querySelector('#notes-list .note-card[data-kind="note"]'),   // not an aggregator card
          text: 'Tap any card to open the note. Press and hold a note to pin it to the top of its section — 📌 marks it; hold again to unpin. In Layout (⋯ menu), the ↑ ↓ arrows on a pinned note change the order of your pins.',
        },
      ],
    };
    const ordered = getVisiblePinnedOrder().flatMap(key => sectionSteps[key] || []);
    if (ordered.length) ordered[0] = { ...ordered[0], setup: () => goHome() };
    ordered.push({
      screen: 'home',
      target: () => document.getElementById('home-search-input'),
      text: 'Search all your notes at once. Open a result and the word is already highlighted inside the note.',
    });
    ordered.push({
      screen: 'home',
      target: () => document.getElementById('home-more-btn'),
      // Layout is explained HERE (v2026.11.10-2040): its controls are hidden until Layout is
      // on, so a step pointing at them was always skipped.
      text: 'The ⋯ menu has Refresh — it fetches the latest from the server and picks up an app update if there is one — and Layout, which puts controls on each section: − and + change how many items it shows, ↑ and ↓ reorder the sections, and ↑ ↓ on a pinned note reorder your pins. Done Layout puts them away.',
    });
    ordered.push({
      // v2026.12.12-0952
      screen: 'home',
      target: () => document.getElementById('home-nav'),
      text: 'The buttons along the top are the app’s sections. Each remembers where you were in it for a few minutes (Settings sets how long), so you can hop between a customer, the calendar and an invoice. Tap the one you’re in to go to its start. Solid blue: you’re on that section’s main screen; outlined: you’re inside it.',
    });
    ordered.push({
      screen: 'home',
      target: () => document.querySelector('#notes-list .orphan-nav-card'),
      text: 'Notes whose customer was deleted land here, so nothing is lost by accident.',
    });
    return ordered;
  }

  if (part === 4) return [
    {
      screen: 'home',
      setup: () => { goHome(); return true; },
      target: () => document.querySelector('#home-nav [data-nav="price"]'),
      text: 'The price table keeps what you buy (rows) against who you buy it from (columns), so you can compare before you order.',
    },
    {
      screen: 'price',
      setup: () => { showPriceTable(); return true; },
      target: () => document.getElementById('price-fab'),
      text: 'The + adds a vendor as a column, or a thing you buy as a row. Tap a name later to rename it. Tap a vendor to add their phone number, and to call them from the 📞 Call button.',
    },
    {
      screen: 'price',
      group: 'pricecells',
      requires: () => Storage.listPriceItems().length > 0 && Storage.getPriceConfig().vendors.length > 0,
      fallback: {
        target: () => document.getElementById('price-fab'),
        text: 'Add a vendor and an item first, then run this part again to see how prices work.',
      },
      setup: () => { showPriceTable(); return true; },
      target: () => document.querySelector('#price-table .price-cell'),
      text: 'Tap any cell to record a price: the amount, the date you got it, and whether it’s in stock. Each tap ADDS a price for today, starting from the last one, which is shown above the boxes. Press and hold a cell to see every price you’ve recorded for it, with dates — and to delete a wrong one. Leaving the price empty is fine — a date and “not available” on its own records that you asked and they had none. Each cell keeps every price you’ve entered.',
    },
    {
      screen: 'price',
      group: 'pricecells',
      requires: () => Storage.listPriceItems().length > 0 && Storage.getPriceConfig().vendors.length > 0,
      setup: () => { showPriceTable(); return true; },
      target: () => document.querySelector('#price-table .price-cell'),
      text: 'The dot shows availability: green now, amber 2–3 days, grey longer, red not available. A red dot with a dash means they had none and quoted no price. A ✓ marks the lowest price you can get today. “What the colours mean” in the ⋯ menu says the same thing whenever you need it.',
    },
    {
      screen: 'price',
      setup: () => { showPriceTable(); return true; },
      target: () => document.getElementById('price-filter-btn'),
      // Filter and Layout moved out of the ⋯ menu (v2026.11.19-2156).
      text: 'Filter shows only the rows and columns you tick — on this device, until you turn it off. Apply filter with nothing ticked just cancels. While it’s on, Edit filter changes the picks, anything you add joins it, and a search looks inside the filter first: matches outside it are offered underneath, each with a + Filter tag to add it.',
    },
    {
      screen: 'price',   // v2026.12.12-1609
      setup: () => { showPriceTable(); return true; },
      target: () => document.getElementById('price-presets-btn'),
      text: 'Presets keeps filters you use again — a supplier’s order list, one job’s materials. Turn a filter on, open Presets and save it under a name; tap a preset later to turn that filter straight back on. Items or vendors deleted since are simply skipped. Presets are yours and follow you to your other devices.',
    },
    {
      screen: 'price',
      setup: () => { showPriceTable(); return true; },
      target: () => document.getElementById('price-more-btn'),
      text: 'Layout, in this ⋯ menu: tick rows or columns, then move them to the top or bottom of the table (far left or right for columns). With a filter on it works on what you can see. Finish layout, at the top, puts the boxes away. For any other move, press and hold a row or column name outside Layout and drag it.',
    },
    {
      screen: 'price',
      setup: () => { showPriceTable(); return true; },
      target: () => document.getElementById('price-more-btn'),
      text: 'The ⋯ menu also holds: Undo delete brings back the last thing you deleted once its bubble has gone, sort A–Z or by most recently priced, export to a spreadsheet (latest prices, or the full price history), import prices from a file or a pasted table (repeats are skipped), Share / unshare to let an employee see it (the number is how many can), and (admins) reset it to start over.',
    },
  ];

  if (part === 10) {
    const iOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const android = /android/i.test(navigator.userAgent);
    // Was '.home-header-top h1' — that title went in the v2026.10.02-2217 header
    // rework, which left every part-5 bubble with nothing to point at.
    const homeTarget = () => document.getElementById('home-nav');
    // The very last bubble of the whole tour (v2026.11.10-2040) — it used to close part 3,
    // from when the tour had three parts.
    const replayStep = {
      screen: 'settings',
      setup: () => { if (!settingsView.classList.contains('active')) showSettings(); return true; },
      target: () => {
        const el = document.getElementById('tutorial-btn-1');
        return el ? el.closest('.setting-row') : null;
      },
      text: 'That’s the tour. Replay any part of it from here any time.',
    };
    if (isStandaloneApp) return [
      {
        screen: 'home',
        setup: () => { goHome(); return true; },
        target: homeTarget,
        text: 'You’re already running JobPilot as an installed app — that’s why there’s no browser bar. Nothing to do here.',
      },
      replayStep,
    ];
    const installText = iOS
      ? 'Install JobPilot on your iPhone: tap the Share button in Safari’s toolbar (the square with an arrow), scroll to “Add to Home Screen”, then tap Add.'
      : android
        ? 'Install JobPilot on your Android phone: open your browser’s ⋮ menu and choose “Install app” (or “Add to home screen”), then confirm.'
        : 'Install JobPilot on this computer: click the install icon at the right of the address bar (or your browser’s menu → “Install JobPilot”).';
    return [
      {
        screen: 'home',
        setup: () => { goHome(); return true; },
        target: homeTarget,
        text: installText,
      },
      {
        screen: 'home',
        target: homeTarget,
        text: 'Once installed it opens full screen from your home screen, works with no signal, and keeps you signed in — the same notes, just quicker to reach.',
      },
      replayStep,
    ];
  }

  // part 5 — the calendar. Reached from the calendar's own ⋯ menu or Settings.
  if (part === 5) {
    const canEditJobs = () => Storage.getRole() === 'admin';
    const aDayWithJobs = () => {
      const jobs = Storage.listJobs();
      return jobs.length ? jobs[0].date : null;
    };
    // Navigate only when we're not already there. showCalendar/showCalendarDay
    // each push a history entry, so calling them once per step would bury the
    // back button under one entry per bubble.
    const goMonth = () => {
      if (!calendarView.classList.contains('active')) showCalendar();
      return true;
    };
    const goDay = () => {
      const d = aDayWithJobs();
      if (!d) return false;
      if (!calendarDayView.classList.contains('active')) showCalendarDay(d);
      return true;
    };
    return [
      {
        screen: 'home',
        setup: () => { goHome(); return true; },
        target: () => document.querySelector('#home-nav [data-nav="calendar"]'),
        text: 'The calendar is who is working where, and when. Once the work is done, each person’s hours go on the job too — that is what the Hours chart and QuickBooks read.',
      },
      {
        screen: 'calendar',
        setup: goMonth,
        target: () => document.querySelector('#cal-grid .cal-cells'),
        text: isCustomerRole()
          ? 'A month at a time. Your jobs are green; grey Booked marks times we’re working elsewhere — just when, no details — so you can see when we’re free.'
          : 'A month at a time. Each day lists its jobs, and everyone on a job gets a coloured tag — the same colour every time, so you can read the week without reading the names. On a phone the dots by the date are everyone working that day, each person once; pinch in to read the jobs.',
      },
      {
        screen: 'calendar',
        setup: goMonth,
        target: () => document.querySelector('#cal-grid .cal-cues') || document.querySelector('#cal-grid .cal-scroll'),
        // Follows Settings › Calendar swipe (v2026.09.30-2127; Scroll v2026.10.28-2305).
        text: calSwipeScroll()
          ? 'Scroll up and down through the months — they carry on in both directions. This month is outlined in blue; the month you’ve scrolled to is named at the top of the screen.'
            + (CAL_SWIPE_DORMANT ? '' : ' Swipe view in the ⋯ menu goes back to swiping a month at a time.')
          : calSwipeVertical()
          ? 'Swipe up for next month and down for last. These cues name the month you’re heading to, and you can tap them instead. Scroll view in the ⋯ menu shows the months as one long scroll; Settings › Calendar swipe switches to sideways.'
          : 'Swipe left for next month and right for last. These cues name the month you’re heading to, and you can tap them instead. Scroll view in the ⋯ menu shows the months as one long scroll; Settings › Calendar swipe switches to up and down.',
      },
      {
        screen: 'calendar',
        setup: goMonth,
        target: () => document.querySelector('#calendar-view .screen-nav [data-nav="calendar"]'),
        // v2026.12.12-0952: the button switches views; Jump to today is explained once, on the day.
        text: 'In the calendar, the Calendar button switches views: from another month it comes back to this one, from this month it opens today’s day, and from a day it goes to that day’s month. The ⋯ menu has Scroll view and Hours.',
      },
      {
        // Admin/bookkeeper only — isTargetVisible skips it for anyone else,
        // since the whole search row is hidden for them.
        screen: 'calendar',
        target: () => document.getElementById('cal-search'),
        text: 'Search your jobs by customer, address, note, or who was on them. Tap a result to open that day. It looks through the months already loaded — browse back further and those come with it.',
      },
      {
        // Admin/bookkeeper only — the Filter item is hidden for anyone else.
        screen: 'calendar',
        requires: () => isAdminRole() || isBookkeeperRole(),
        target: () => document.getElementById('cal-filter-btn'),
        text: 'Filter shows only the jobs of the customers and employees you tick — type a name to find them, and tick as many as you like. While it’s on, the button says how many you ticked, and it stays on until you tap Turn filter off beside it.',
      },
      {
        screen: 'calendar-day',
        group: 'caljobs',
        requires: () => Storage.listJobs().length > 0,
        fallback: {
          target: () => document.getElementById('cal-fab'),
          text: 'Schedule a job first, then run this part again to see the day view.',
        },
        setup: goDay,
        target: () => document.querySelector('#calendar-day-view .cal-block'),
        text: 'This is one day as a timeline — tap any day in the month to open it. Each job sits at its start time and is as tall as it is long, so a clash is something you can see rather than work out.'
          + (isAdminRole() ? ' Press and hold a job to move it. Let go without moving and it stays selected, in front of the others, so you can drag its corner even where another job covers it; tap anywhere to let it go.' : ''),
      },
      {
        screen: 'calendar-day',
        group: 'caljobs',
        requires: () => Storage.listJobs().length > 0,
        setup: goDay,
        target: () => document.querySelector('#calendar-day-view .cal-day-cues .cal-cue-side'),
        text: 'Swipe sideways for the next or previous day. The cue on each side names the day you’re going to.',
      },
      {
        // v2026.11.25-2104
        screen: 'calendar-day',
        group: 'caljobs',
        requires: () => Storage.listJobs().length > 0,
        setup: goDay,
        // Phones have no − / + (v2026.11.25-2357): point at the day itself there.
        target: () => document.getElementById('cal-day-scroll'),
        text: isPhoneWidth()
          ? 'Pinch with two fingers to zoom the day out until all 24 hours fit, and back in. The zoom is kept on this device.'
          : 'Ctrl + mouse wheel, or a pinch on a trackpad or touch screen, zooms the day out until all 24 hours fit, and back in. The zoom is kept on this device.',
      },
      {
        // v2026.12.04-2336. Hidden on a day with no hours, and isTargetVisible skips it then.
        screen: 'calendar-day',
        group: 'caljobs',
        requires: () => Storage.listJobs().length > 0,
        setup: goDay,
        target: () => document.getElementById('cal-day-hours'),
        text: 'Under the day: everyone with hours on it, with their total and, in brackets, billable / not billable.',
      },
      {
        screen: 'calendar-day',
        group: 'caljobs',
        requires: () => Storage.listJobs().length > 0,
        setup: goDay,
        target: () => document.getElementById('calday-more-btn'),
        text: (isAdminRole() || isBookkeeperRole())
          ? 'The day has its own ⋯ menu — Jump to today brings you back to today from wherever you’ve wandered, and Hide daily hour totals — and the same Filter button as the month.'
          : 'The day has its own ⋯ menu — Jump to today brings you back to today from wherever you’ve wandered.',
      },
      {
        screen: 'calendar-day',
        group: 'caljobs',
        requires: () => Storage.listJobs().length > 0 && canEditJobs(),
        setup: goDay,
        target: () => document.querySelector('#calendar-day-view .cal-block'),
        text: 'Press and hold a job to pick it up and drag it to a new time; drag the corner to change how long it runs. Both snap to quarter hours.',
      },
      {
        screen: 'calendar-day',
        group: 'caljobs',
        requires: () => Storage.listJobs().length > 0,
        setup: goDay,
        target: () => document.querySelector('#calendar-day-view .cal-block'),
        // One step for the job menu (v2026.11.10-2040); the wording follows the role.
        text: (isCustomerRole()
            ? 'Tap a job for its menu. The top shows the job and who is coming.'
            : 'Tap a job for its menu. The top shows the job, who is on it and its full note.')
          + (isCustomerRole()
            ? ' Below that: add it to your own calendar.'
            : ' Below that: add it to your own calendar, get directions to the address, and call or text the customer.')
          + (canEditJobs() ? ' As an admin you also get Edit job, Duplicate to next day and Delete job.' : ''),
      },
    ];
  }

  // part 6 — JOBS. Split out of the calendar part (v2026.09.18-2129): the calendar is
  // where you look, a job is what you make, and one part covering both ran to
  // fifteen bubbles. The calendar part rolls straight into this one,
  // because a job is the thing you opened the calendar to create.
  if (part === 6) {
    const canEditJobs = () => Storage.getRole() === 'admin';
    // Same guard as the calendar part's: showCalendar pushes history, so only navigate
    // when we are not already on the month view.
    const goMonth = () => {
      if (!calendarView.classList.contains('active')) showCalendar();
      return true;
    };
    return [
      {
        // Where you are and how you'd get here alone (v2026.09.30-2112). Every role that
        // sees this part sees the title, so the route survives the + step
        // being skipped for a non-admin.
        screen: 'calendar',
        // Only when this part is where you came in (v2026.11.10-2040) — straight after the
        // calendar part it just repeats that part's opening.
        setup: () => (tutorialStartPart === 6 ? goMonth() : false),
        target: () => document.querySelector('#calendar-view .screen-nav [data-nav="calendar"]'),
        text: 'You’re on the Calendar. To get here yourself, tap Calendar on the Home screen.',
      },
      {
        screen: 'calendar',
        requires: canEditJobs,
        // Back out of the job-editor steps must not leave it open over the +.
        setup: () => { if (jobModal && !jobModal.hidden) jobModal.hidden = true; return goMonth(); },
        target: () => document.getElementById('cal-fab'),
        text: 'Add a job with +. Only the date is required — customer, address, times and who’s going can all come later. Tapping an empty day starts one on that day; in the day view, tapping an empty time starts one at that time. A new job is an hour long until you change it.',
      },
      {
        // v2026.12.17-2120: bills on the calendar.
        screen: 'calendar',
        requires: () => isAdminRole() || isBookkeeperRole(),
        setup: () => goMonth(),
        target: () => document.getElementById('cal-fab'),
        text: (isAdminRole() ? 'The + also adds a bill (New bill)' : 'The + adds a bill')
          + ' — who it’s to, how much and when it’s due, and whether it repeats (weekly, every 2 weeks, monthly — even “the business day before the 20th” — or yearly). Bills show in red under Any time on their day and as a red line in the month; tap one to change it or Mark paid, and a paid one turns grey. ⋯ › Show bills turns them off and on. Only admins and bookkeepers ever see them.',
      },
      {
        // THE STEP THIS TOUR WAS MISSING. The Hours chart is built entirely
        // from these numbers, and until v2026.08.19-0033 the only mention of
        // them was the hours part's fallback — the step that DISAPPEARS as soon as you
        // have jobs, so anyone with a calendar never saw it.
        screen: 'calendar',
        group: 'jobhours',
        requires: () => canEditJobs() && Storage.listJobs().length > 0,
        setup: async () => {
          if (!canEditJobs()) return false;
          const jobs = Storage.listJobs();
          // Prefer a job that has people on it — the hours boxes only exist
          // beside a name, so an empty job would point the bubble at nothing.
          const job = jobs.find(j => (j.employeeNames || []).length) || jobs[0];
          if (!job) return false;
          if (!calendarView.classList.contains('active')) showCalendar();
          openJobModal(job.id);
          await new Promise(r => setTimeout(r, 60));   // let the modal paint
          return true;
        },
        target: () => document.getElementById('job-crew-add-btn'),
        text: 'This is the job’s Booking page: customer, when, and who’s going. “+ Add employee” puts someone on the job — one tap opens the list. The hours they work go on the job’s other page, Hours & notes (tap the job, or “Hours & notes →” here).',
      },
      {
        // The crew is a LIST, so the same person can be on a job twice. This is
        // the step that makes non-billable time discoverable — without it
        // everything gets typed as billable and the Billable tick is never
        // noticed. Same setup as the step above: the modal is already open.
        screen: 'calendar',
        group: 'jobhours',
        requires: () => canEditJobs() && Storage.listJobs().length > 0,
        target: () => document.getElementById('job-to-hours'),
        text: 'Hours & notes → saves the booking and opens the job’s hours page. You can add the same person twice — six hours billable on one line, two not on the next.',
      },
      {
        screen: 'calendar',
        group: 'jobhours',
        requires: () => canEditJobs() && Storage.listJobs().length > 0,
        target: () => document.getElementById('job-nowork'),
        text: 'Tick No work to mark a day off instead of a job. It shows as No Work with a red outline — ordinary jobs get a green one — and it is left out of the hours chart and the QuickBooks file.',
      },
      {
        screen: 'calendar',
        group: 'jobhours',
        requires: () => canEditJobs() && Storage.listJobs().length > 0,
        target: () => document.getElementById('job-customer-chosen'),
        text: 'Once picked, the customer shows as a chip — tap its ✕ to choose someone else.',
      },
      {
        screen: 'calendar',
        group: 'jobhours',
        requires: () => canEditJobs() && Storage.listJobs().length > 0,
        target: () => document.getElementById('job-duplicate'),
        text: 'Duplicate to next day copies everything on screen onto tomorrow. Nothing is written until you Save, so you can change the date or the crew first — handy for a job that runs several days.',
      },
      {
        screen: 'calendar',
        group: 'jobhours',
        requires: () => canEditJobs() && Storage.listJobs().length > 0,
        target: () => document.getElementById('job-delete'),
        // (v2026.12.19-1046: the Hours & notes steps follow this one.)
        text: 'Delete job removes it at once and shows a bubble — tap that to undo. Closing the editor without saving works the same way: a bubble lets you tap straight back in with your edits intact.',
      },
      {
        // v2026.12.19-1046: the Hours & notes page.
        screen: 'calendar',
        requires: () => canEditJobs() && Storage.listJobs().some(j => (j.employeeNames || []).length && !j.noWork),
        setup: async () => {
          if (jobModal && !jobModal.hidden) jobModal.hidden = true;
          const job = Storage.listJobs().find(j => (j.employeeNames || []).length && !j.noWork);
          if (!job) return false;
          if (!calendarView.classList.contains('active')) showCalendar();
          openJobHours(job.id);
          await new Promise(r => setTimeout(r, 60));
          return true;
        },
        target: () => document.getElementById('jh-crew'),
        text: 'Hours & notes: what was worked. On a past job everyone’s hours start at the job’s length; − and + change them by half an hour, Enter jumps to the next person, and closing saves. Untick Billable for time you can’t charge — travel, a warranty callback. 🕘 shows every change: from what, to what, by whom and when. A red dot on a past job means hours are missing or not confirmed.',
      },
      {
        screen: 'calendar',
        requires: () => canEditJobs() && Storage.listJobs().some(j => (j.employeeNames || []).length && !j.noWork),
        target: () => document.querySelector('#jh-crew .jh-confirm'),
        text: 'Employees can enter their own hours and a note on their jobs — those count straight away, marked “not confirmed”. Confirm (or Confirm all) marks a line checked; after that only you can change it.',
      },
      {
        // v2026.12.19-1046: employees enter their own.
        screen: 'calendar',
        requires: () => Storage.getRole() === 'employee' && Storage.listJobs().some(j => !j.noWork && j.date && j.date <= ymd(new Date())),
        setup: async () => {
          const job = Storage.listJobs().filter(j => !j.noWork && j.date && j.date <= ymd(new Date())).sort((x, y) => String(y.date).localeCompare(String(x.date)))[0];
          if (!job) return false;
          if (!calendarView.classList.contains('active')) showCalendar();
          openJobHours(job.id);
          await new Promise(r => setTimeout(r, 60));
          return true;
        },
        target: () => document.getElementById('jh-crew'),
        text: 'Tap one of your jobs, then Hours & notes, to enter the hours you worked and a note for the day. They count straight away; once the office confirms them they’re locked. A red dot on a past job means it still needs your hours.',
      },
    ];
  }

  // part 7 — the hours chart. Admin/bookkeeper only in
  // practice: the home card and Settings entry are already gated.
  if (part === 7) {
    // Since v2026.08.18-2325 the chart reads CALENDAR JOBS, so the thing that
    // has to exist is a job in the range, not a note.
    const hasJobs = () => Storage.listJobs().length > 0;
    // Two reasons this is async and guarded. showHoursView pushes history, so
    // it must run once for the part, not once per bubble. And its load waits on
    // a fetch of already-saved hours, so 120ms later the grid is still empty
    // and the footer buttons are still hidden — a step measuring then would
    // find nothing and skip itself.
    const goHours = async () => {
      if (!isAdminRole() && !isBookkeeperRole()) return false;
      if (!hoursView.classList.contains('active')) showHoursView();
      for (let i = 0; i < 20 && !document.querySelector('#iif-grid tbody tr'); i++) {
        await new Promise(r => setTimeout(r, 50));
      }
      return true;
    };
    const noJobsFallback = {
      target: () => document.querySelector('#home-nav [data-nav="calendar"]'),
      text: 'This reads your calendar. Book a job, put each person’s hours on it, then run this part again.',
    };
    return [
      {
        // Hours has no Home button since v2026.10.01-1646 — it lives in Settings.
        screen: 'settings',
        setup: () => { if (!settingsView.classList.contains('active')) showSettings(); return true; },
        target: () => document.getElementById('iif-btn'),
        text: 'Hours collects what everyone actually worked — the hours you enter on each calendar job — so you can check it and send it to QuickBooks. It is here in Settings, under QuickBooks export, and in the calendar’s ⋯ menu. Long-press anyone’s hours there, or tap 🕘 on a job’s Hours & notes page, to see every change — from what, to what, when and by whom.',
      },
      {
        screen: 'hours',
        group: 'hoursjobs',
        requires: hasJobs,
        fallback: noJobsFallback,
        setup: goHours,
        target: () => document.getElementById('iif-from-date'),
        text: 'From and To decide which jobs are shown. It opens on the last two weeks; widen it when you’re catching up.',
      },
      {
        screen: 'hours',
        group: 'hoursjobs',
        requires: hasJobs,
        setup: goHours,
        target: () => document.getElementById('iif-grid'),
        text: 'One row per person per job. A row with no hours yet shows a dash — that is a job you still owe hours for.',
      },
      {
        screen: 'hours',
        group: 'hoursjobs',
        requires: hasJobs,
        setup: goHours,
        target: () => document.querySelector('#iif-grid .price-cell'),
        text: 'Hours is the only thing you change here. Tap a cell, type the number, and it is saved onto the job the moment you leave the cell — tap the ✓ to finish and put the keyboard away. Clear the box and leave it empty to take the hours back off a line. Date, employee and customer belong to the job, so fix those on the calendar.',
      },
      {
        screen: 'hours',
        group: 'hoursjobs',
        requires: hasJobs,
        setup: goHours,
        target: () => document.getElementById('iif-totals'),
        text: 'Under the chart are the totals. By person gives one table per week, each person’s hours by day. By customer gives each customer’s billable and non-billable hours for the whole range — tap a customer to see who worked them. Both count ticked rows only, so they agree with what the download would send.',
      },
      {
        screen: 'hours',
        group: 'hoursjobs',
        requires: hasJobs,
        setup: goHours,
        target: () => document.getElementById('iif-download-btn'),
        text: 'Download .iif writes the ticked rows as a QuickBooks import file. Untick anything you’re not ready to send.',
      },
    ];
  }

  // part 8 — invoices (v2026.12.12-0952). Admin and bookkeeper; a bookkeeper's + and editing controls are
  // hidden, and isTargetVisible() skips those steps for them.
  if (part === 8) {
    const hasInv = () => Storage.listInvoices().length > 0;
    // Navigate only when not already there: both screens push history.
    const goList = () => {
      if (!document.getElementById('invoices-view').classList.contains('active')) showInvoices();
      return true;
    };
    const goInvoice = () => {
      const inv = Storage.listInvoices()[0];
      if (!inv) return false;
      const open = document.getElementById('invoice-view').classList.contains('active') && invEdit && invEdit.id === inv.id;
      if (!open) openInvoice(inv.id);
      return true;
    };
    const noInv = {
      target: () => document.querySelector('#home-nav [data-nav="invoices"]'),
      text: 'Make an invoice first — tap Invoices, then + — and run this part again to see the rest.',
    };
    return [
      {
        screen: 'home',
        setup: () => { goHome(); return true; },
        target: () => document.querySelector('#home-nav [data-nav="invoices"]'),
        text: 'Invoices are built from what is already in the app — hours from the calendar, prices from the price table — and print as your own invoice.',
      },
      {
        screen: 'invoices',
        setup: goList,
        target: () => document.getElementById('invoices-fab'),
        text: 'Tap + for a new invoice or a new estimate, then pick the customer (a customer’s own ⋯ menu starts one with them filled in). Invoices number on from your last one; estimates have their own, E-1001 and up. An estimate is Draft or Sent, takes typed labour only and has no deposit; like an invoice it becomes visible to the customer once it’s sent.',
      },
      {
        screen: 'invoices',
        setup: goList,
        target: () => document.getElementById('inv-filter-btn'),
        text: 'Every invoice shows its status: Not sent, Sent, Paid, or Past 14 days once a sent one has waited two weeks — and Void for one that was replaced or deleted after sending. Filter shows only the statuses you tick; void ones are hidden unless you tick Void.',
      },
      {
        screen: 'invoices',
        group: 'invs', requires: hasInv, fallback: noInv,
        setup: goList,
        target: () => document.querySelector('#invoices-list .inv-card'),
        text: 'Tap an invoice to open it. Press and hold it for Preview, Duplicate and Delete — a deleted invoice has an undo bubble.',
      },
      {
        // v2026.12.12-1224: only on a locked invoice — isTargetVisible skips it otherwise.
        screen: 'invoice',
        group: 'invs', requires: hasInv,
        setup: goInvoice,
        target: () => document.querySelector('#inv-fields .inv-lock-bar'),
        text: 'Once an invoice is Sent, Past 14 days or Paid it is locked — the bill can’t change by accident. Revise makes a copy numbered like “1042 Rev1”, dated today, to edit and send; the original becomes Void and stays here to look at. Deleting a sent invoice voids it too.',
      },
      {
        screen: 'invoice',
        group: 'invs', requires: hasInv,
        setup: goInvoice,
        target: () => document.querySelector('#inv-fields .inv-status-line'),
        text: 'The status; History, a small window with every change and each time it was emailed, and to whom; and Invoice visible to customer: ticked, the customer sees this invoice in their own app. It turns on by itself when the invoice is marked Sent, and you can untick it.',
      },
      {
        screen: 'invoice',
        group: 'invs', requires: hasInv,
        setup: goInvoice,
        target: () => document.getElementById('inv-fab'),
        text: 'The + adds lines: an Item (type to find a price-table item or labour), Several items (tick from the price table, or paste a list), Labour (hours from the calendar, or hours not in it), a Group, or a blank line.',
      },
      {
        screen: 'invoice',
        group: 'invs', requires: hasInv,
        setup: goInvoice,
        target: () => document.querySelector('#inv-lines .inv-item'),
        text: 'A line is a description, quantity and price; its ⋯ opens U/M, markup (not on labour) and type. A line with no quantity or no price is a memo — it prints as words only. Descriptions work like a note: - and ☐ lists carry on, and a tap ticks a box. Hold ⠿ to drag a line.',
      },
      {
        screen: 'invoice',
        group: 'invs', requires: hasInv,
        setup: goInvoice,
        target: () => document.querySelector('#inv-lines .inv-group'),
        text: 'A group prints as one line. Its items add up, or type a total to quote a price — flagged while the items don’t match it. A markup on the group fills into its lines; a line whose markup you type keeps its own.',
      },
      {
        screen: 'invoice',
        group: 'invs', requires: hasInv,
        setup: goInvoice,
        target: () => document.getElementById('inv-totals'),
        text: 'Subtotal, GST and Total. Deposit received, just under them, takes off a deposit — typed with GST included — and the invoice then shows Balance due.',
      },
      {
        screen: 'invoice',
        group: 'invs', requires: hasInv,
        setup: goInvoice,
        target: () => document.getElementById('inv-preview-btn'),
        text: 'Preview shows the invoice exactly as it prints. Share or download the PDF, or Email it, from there — emailing marks it Sent.',
      },
      {
        screen: 'invoice',
        group: 'invs', requires: hasInv,
        setup: goInvoice,
        target: () => document.getElementById('invoice-more-btn'),
        text: 'The ⋯ menu: Email, ☐ Checkbox in description, Convert to invoice on an estimate (it copies everything into a new invoice), Table view (one row per line), Delete invoice, and the colour key — each kind of labour and material has its own colour. Pinch to zoom the invoice; the toolbar stays put.',
      },
    ];
  }

  // part 9 — administration (part 8 until v2026.12.12-0952). Admin-only, and entirely on the Settings
  // screen. This was the whole missing category: the tour covered notes,
  // customers, prices, the calendar and hours, and said nothing about users,
  // roles, invites, trash, backup or sample data — which are most of what a new
  // company's owner needs in week one.
  //
  // No `requires` on most steps: isTargetVisible() already skips a step whose
  // target is hidden, and every row here is hidden by role or by circumstance
  // (the new-company block only exists for the founder). Letting that do the
  // work keeps the conditions in ONE place rather than duplicating each row's
  // visibility rule as a predicate that could drift out of step with it.
  if (part === 9) {
    // showSettings pushes history, so only call it when we aren't there —
    // otherwise the back button is buried under one entry per bubble.
    const goSettings = () => {
      if (!settingsView.classList.contains('active')) showSettings();
      return true;
    };
    const row = (id) => () => {
      const el = document.getElementById(id);
      return el ? (el.closest('.setting-row') || el) : null;
    };
    const step = (target, text) => ({ screen: 'settings', setup: goSettings, target, text });
    return [
      // Same order as the Settings sections (v2026.10.03-2132).
      step(() => document.querySelector('.settings-fold-all'),
        'This is Settings — the ⚙ at the top of the Home screen. Type in the search box to find a setting, or browse: every section starts closed. Tap a heading to open it, or open and close the lot with these two buttons.'),
      step(() => document.getElementById('org-name-input'),
        'Your company name, shown at the top of this Signed in as section. Change it whenever you like.'),
      step(() => document.getElementById('employee-list'),
        'Your crew — the names you schedule on jobs. Link a name to someone’s account and they can open JobPilot and see their own jobs; leave it unlinked for a subcontractor who doesn’t use the app. Their position (from the Positions list below the crew) is not just a label — it picks which QuickBooks item their hours are billed against and their labour line on invoices, so getting it wrong makes the import land in the wrong place. Anyone on payroll needs their QuickBooks payroll item typed in exactly, or QuickBooks rejects their hours — and an overtime item if they get it: hours past 8 in a day go there. Rename fixes a spelling everywhere at once, including on jobs from last year.'),
      step(() => document.getElementById('position-list'),   // v2026.12.12-0952
        'Positions — what each crew member is (Journeyman and Apprentice to start). Add the ones your trade uses; renaming keeps everything attached. A position someone still holds can’t be removed until you change theirs.'),
      step(() => document.getElementById('members-list'),
        'Everyone with access to this company, and what each can do. Admin does everything. Bookkeeper sees everything but changes nothing. Employee sees only the notes and jobs given to them. Customer sees only their own. You can change your own role too, as long as somebody else is an admin — the last admin is locked so the company can never be left without one.'),
      step(() => document.getElementById('view-as-btn'),
        'View as… shows the app the way one of your people sees it — their jobs, their notes, their buttons — or the way a role looks in general. Nothing can be changed while you look; tap the bar across the top to come back.'),
      step(() => document.getElementById('invites-list'),
        'Invitations you have sent that nobody has accepted yet. Cancel one with ✕ if you invited the wrong address.'),
      step(() => document.getElementById('invite-email'),
        'Invite someone by email and pick what they are. They get a link that signs them straight in — no password to set up first. Get the role wrong and you can change it here afterwards; it takes effect on their phone immediately.'),
      step(() => document.getElementById('customer-link-list'),
        'Link a customer to an app account and they can sign in to see the jobs you have booked for them — the date, the time, the address and who is coming. Tick Can see hours to also show them their hours — billable and no-charge time, marked as such, but never crew notes — and set Job started so those hours count from the start of their job.'),
      step(() => document.getElementById('qb-export-row'),
        'QuickBooks export: the Service item each position bills against — typed exactly as it is in QuickBooks, or the import fails. The Hours button opens the hours chart.'),
      step(() => document.getElementById('inv-rate-list'),   // v2026.12.12-0952
        'Invoices: the hourly rate and the name each kind of labour prints under — one row per position, then Other labour such as a service call, which you can add to, rename or remove below. Further down: the next invoice number and the invoice’s look — logo, address, contacts, GST/HST number and payment instructions.'),
      step(row('keyword-input'),
        'Note keywords — the words the Home screen gathers paragraphs under. Add your own here.'),
      step(() => document.getElementById('feature-toggle-list'),
        'Switch off what you do not use and it disappears from the app — nothing is deleted, and turning it back on puts everything where it was. This is your account only; it follows you to your other devices and changes nothing for anyone else. If part of the app has vanished, look here first.'),
      step(row('default-job-len'),
        'Jobs: Default job length is how long a new job is to begin with, and how long a job with a start time but no end is drawn on the day view. It is for the whole company.'),
      step(() => { const el = document.getElementById('theme-cycle-btn'); return el ? el.closest('.setting-row') : null; },
        CAL_SWIPE_DORMANT
          ? 'Appearance & editing: light or dark, 12- or 24-hour time, where the Back button sits, two editing options, whether notes, the month calendar and invoices keep their zoom or open at normal size, and for how many minutes the buttons at the top take you back to where you left off.'
          : 'Appearance & editing: light or dark, 12- or 24-hour time, where the Back button sits, which way the calendar swipes, two editing options, whether notes, the month calendar and invoices keep their zoom or open at normal size, and for how many minutes the buttons at the top take you back to where you left off.'),
      step(row('backup-btn'),
        'Downloads everything — including jobs and hours — as one file you can keep. Worth doing before anything drastic. Photos and documents are NOT in it; those live on the device. Restore from backup adds back anything that has gone missing, and never changes or deletes what is already here.'),
      step(() => document.getElementById('trash-open-btn'),
        'Deleting is not final. Notes and customers go here for 30 days and can be put back — including a customer with all their notes.'),
      step(row('import-csv-btn'),
        'Already have your customers in a spreadsheet? Paste the rows here and each one becomes a customer with their details as their first note.'),
      step(() => document.getElementById('tidy-addr-row'),   // v2026.12.12-1921
        'Tidy addresses: Tidy complete addresses rewrites every full customer address the same way — the street line, then “City, BC V1Y 2B3” — keeping street types as typed, with one undo for the lot. Find missing info lists the ones missing a city, province or postal code: Map shows the place so you can read the code, and Enter saves each and moves to the next.'),
      step(row('seed-btn'),
        'Fills the app with example customers, jobs, hours and prices so you can try anything without touching real work. Remove takes every bit of it back out and tells you exactly what it is deleting first.'),
      step(() => document.getElementById('new-org-email'),
        'This is different: it starts someone their OWN company, with their own customers, calendar and hours. Nothing of yours goes with it and you cannot see inside it. The invitation lasts 14 days.'),
      step(() => document.getElementById('changelog-toggle'),
        'What’s new lists every change to the app, newest first. The version you are running is shown at the top of Settings, and an update says “Updating to …” on the loading screen.')
    ];
  }

  // part 3 — editor & extras (the default)
  return [
    {
      screen: 'editor',
      group: 'note',
      requires: () => Storage.listRecentCustomerNotes(1).length > 0,
      fallback: {
        target: () => document.getElementById('fab'),
        text: 'Add a note first — tap + — and run this part again to see the editor tools.',
      },
      setup: () => {
        // Launched from the editor's own ⋯ menu, the note in front of you IS
        // the subject — switching to a different one would be baffling.
        if (editorView.classList.contains('active') && currentType === 'note' && currentId) return true;
        const recent = Storage.listRecentCustomerNotes(1);
        if (!recent.length) return false;
        // Ensure the "Go to: customer" link is shown (it hides when the
        // editor was entered from that same customer's note list)
        returnScreen = 'notes';
        activeCustomerId = null;
        showEditor(recent[0], 'note');
        return true;
      },
      target: () => document.getElementById('crumbs-editor'),
      // Says where you are and how you'd get here alone (v2026.09.30-2112).
      text: 'This is the note editor — you get here by tapping any note on Home or in a customer. The title at the top shows which customer this note belongs to.',
    },
    {
      screen: 'editor',
      group: 'note',
      requires: () => Storage.listRecentCustomerNotes(1).length > 0,
      target: () => document.getElementById('editor-more-btn'),
      text: 'Note tools: insert a date, Share / unshare — the number shows how many people can see it; untick someone there to take them off — move it to another customer, or delete it.',
    },
    {
      screen: 'editor',
      group: 'note',
      requires: () => Storage.listRecentCustomerNotes(1).length > 0,
      target: () => document.getElementById('checkbox-btn'),
      text: 'Turn lines into a checklist. Tap a box in the text to check it off — the keyboard stays down.',
    },
    {
      screen: 'editor',
      group: 'note',
      requires: () => Storage.listRecentCustomerNotes(1).length > 0,
      target: () => document.getElementById('undo-btn'),
      text: 'Undo and redo your edits, one word or action at a time.',
    },
    {
      screen: 'editor',
      group: 'note',
      requires: () => Storage.listRecentCustomerNotes(1).length > 0,
      target: () => document.getElementById('note-search-input'),
      text: 'Find text in this note. Arrows appear when there’s more than one match.',
    },
    {
      screen: 'settings',
      setup: () => { showSettings(); return true; },
      target: () => {
        const el = document.getElementById('setting-move-checked');
        return el ? el.closest('.setting-row') : null;
      },
      text: 'Optional: checked-off items sink to the bottom of their paragraph.',
    },
  ];
}

function positionBubble(targetEl) {
  if (!targetEl || !tutorialBubble) return;
  const r = targetEl.getBoundingClientRect();
  // Width is PINNED, not re-measured: re-reading offsetWidth on every scroll
  // tick let tiny differences (text rewrap, a scrollbar appearing) shift
  // `left` a little each time, so the bubble slowly walked sideways.
  const bw = Math.min(260, window.innerWidth - 24);
  tutorialBubble.style.width = bw + 'px';
  const bh = tutorialBubble.offsetHeight || 120;
  const margin = 12;
  const arrowSize = 18;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const clampX = (x) => Math.max(8, Math.min(x, vw - bw - 8));
  const clampY = (y) => Math.max(8, Math.min(y, vh - bh - 8));

  const spaceBelow = vh - r.bottom - margin;
  const spaceAbove = r.top - margin;
  const spaceRight = vw - r.right - margin;
  const spaceLeft = r.left - margin;

  // Prefer a side that actually fits; otherwise take the roomiest one so the
  // bubble never has to sit on top of the thing it's pointing at.
  let placement;
  if (spaceBelow >= bh + arrowSize) placement = 'below';
  else if (spaceAbove >= bh + arrowSize) placement = 'above';
  else if (spaceRight >= bw + arrowSize) placement = 'right';
  else if (spaceLeft >= bw + arrowSize) placement = 'left';
  else {
    const best = Math.max(spaceBelow, spaceAbove, spaceRight, spaceLeft);
    placement = best === spaceBelow ? 'below'
      : best === spaceAbove ? 'above'
      : best === spaceRight ? 'right' : 'left';
  }

  let top, left;
  const targetCX = r.left + r.width / 2;
  const targetCY = r.top + r.height / 2;

  if (placement === 'below') {
    top = clampY(r.bottom + arrowSize);
    left = clampX(targetCX - bw / 2);
    const arrowH = Math.max(8, Math.min(targetCX - left - 8, bw - 24));
    tutorialBubble.className = 'tutorial-bubble arrow-up';
    tutorialBubble.style.setProperty('--arrow-h', arrowH + 'px');
  } else if (placement === 'above') {
    top = clampY(r.top - bh - arrowSize);
    left = clampX(targetCX - bw / 2);
    const arrowH = Math.max(8, Math.min(targetCX - left - 8, bw - 24));
    tutorialBubble.className = 'tutorial-bubble arrow-down';
    tutorialBubble.style.setProperty('--arrow-h', arrowH + 'px');
  } else if (placement === 'right') {
    left = clampX(r.right + arrowSize);
    top = clampY(targetCY - bh / 2);
    const arrowV = Math.max(8, Math.min(targetCY - top - 8, bh - 24));
    tutorialBubble.className = 'tutorial-bubble arrow-left';
    tutorialBubble.style.setProperty('--arrow-v', arrowV + 'px');
  } else {
    left = clampX(r.left - bw - arrowSize);
    top = clampY(targetCY - bh / 2);
    const arrowV = Math.max(8, Math.min(targetCY - top - 8, bh - 24));
    tutorialBubble.className = 'tutorial-bubble arrow-right';
    tutorialBubble.style.setProperty('--arrow-v', arrowV + 'px');
  }

  tutorialBubble.style.top = top + 'px';
  tutorialBubble.style.left = left + 'px';
}

// iOS scrolls asynchronously (and its address bar resizes the viewport), so a
// position measured right after scrollIntoView lands where the target WAS.
// Wait for the rect to stop moving before the first placement.
function waitForScrollSettle(el, timeout = 600) {
  return new Promise(resolve => {
    let last = null, stable = 0;
    const started = Date.now();
    const tick = () => {
      const r = el.getBoundingClientRect();
      const key = Math.round(r.top) + ':' + Math.round(r.left);
      if (key === last) stable++; else { stable = 0; last = key; }
      if (stable >= 2 || Date.now() - started > timeout) { resolve(); return; }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

// Keep the bubble glued to its target while the step is on screen: the user
// can scroll, rotate, or watch the iOS toolbar resize the viewport.
let bubbleTarget = null;
let bubbleTickQueued = false;
let bubbleLastRect = '';
function repositionBubble() {
  if (!bubbleTarget || !tutorialOverlay || tutorialOverlay.hidden) return;
  if (bubbleTickQueued) return;
  bubbleTickQueued = true;
  requestAnimationFrame(() => {
    bubbleTickQueued = false;
    if (!bubbleTarget || !tutorialOverlay || tutorialOverlay.hidden) return;
    // Skip when the target hasn't actually moved — nothing can accumulate
    const r = bubbleTarget.getBoundingClientRect();
    const key = [Math.round(r.top), Math.round(r.left), Math.round(r.width), Math.round(r.height), window.innerWidth, window.innerHeight].join(':');
    if (key === bubbleLastRect) return;
    bubbleLastRect = key;
    positionBubble(bubbleTarget);
  });
}
window.addEventListener('scroll', repositionBubble, { passive: true });
window.addEventListener('resize', repositionBubble);
window.addEventListener('orientationchange', repositionBubble);

// A step whose data doesn't exist yet (no customers, no notes) shouldn't kill
// the tour — skip forward, or back if we're reversing, and only stop when a
// whole part has nothing to show.
let tutorialDirection = 1;
// Groups of steps that need data (a customer, a note). When it's missing, the
// group shows ONE substitute bubble instead of silently vanishing.
let tutorialGroupShown = {};
// An element on an inactive screen still EXISTS (screens are display:none), so
// existence isn't enough — it must actually be laid out, or the bubble ends up
// parked in the corner pointing at nothing.
function isTargetVisible(el) {
  if (!el || !el.getBoundingClientRect) return false;
  if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

function tutorialSkipStep(index) {
  const steps = tutorialSteps(tutorialPart);
  const next = index + tutorialDirection;
  // Reversing must respect the launch floor too — skipping backwards past it
  // would land on the very step a skip-home launch left out.
  const floor = tutorialPart === tutorialStartPart ? tutorialFloorIndex : 0;
  if (next >= floor && next < steps.length) { runTutorialStep(next); return; }
  if (tutorialDirection > 0 && !tutorialSolo && tutorialHasNext(tutorialPart)) {
    tutorialPart = tutorialNextPart(tutorialPart);
    runTutorialStep(0);
    return;
  }
  if (tutorialDirection < 0 && tutorialPart > tutorialStartPart && tutorialStepPart(tutorialPart, -1) !== null) {
    tutorialPart = tutorialStepPart(tutorialPart, -1);   // skip parts this person can't use (v2026.12.12-0952)
    runTutorialStep(Math.max(0, tutorialSteps(tutorialPart).length - 1));
    return;
  }
  endTutorial();
}

async function runTutorialStep(index) {
  const steps = tutorialSteps(tutorialPart);
  if (index >= steps.length) { endTutorial(); return; }
  tutorialStepIndex = index;
  const step = steps[index];

  // A filtered list shows search results instead of the usual cards, which
  // would make step targets disappear — start every step from a clean slate.
  clearAllSearches();

  // A step whose data is missing: show the group's substitute bubble once,
  // then skip the rest of that group.
  if (step.group && step.requires && !step.requires()) {
    if (tutorialGroupShown[step.group] || !step.fallback) { tutorialSkipStep(index); return; }
    tutorialGroupShown[step.group] = true;
    goHome();
    await new Promise(r => setTimeout(r, 120));
    const fbTarget = step.fallback.target();
    if (!isTargetVisible(fbTarget)) { tutorialSkipStep(index); return; }
    showTutorialBubble(fbTarget, step.fallback.text, index, steps.length);
    return;
  }

  // A lone step (no group) whose condition fails is simply skipped (v2026.11.10-2040) —
  // before this an ungrouped `requires` was never looked at.
  if (!step.group && step.requires && !step.requires()) { tutorialSkipStep(index); return; }

  // Navigate if needed. Awaited, so a setup may wait for an async render
  // (the hours grid parses before it draws) — a plain setup returning false
  // still skips exactly as before.
  if (step.setup) {
    const ok = await step.setup();
    if (ok === false) { tutorialSkipStep(index); return; }
  } else if (step.screen === 'home') {
    goHome();
  }

  // Scroll to top so targets are visible (and so a remembered position from a
  // previous visit doesn't scroll the page out from under the bubble)
  resetScrollMemory();
  window.scrollTo(0, 0);

  // Wait for render
  await new Promise(r => setTimeout(r, 120));

  const target = step.target();
  openSettingFoldFor(target);   // a closed Settings section hides it (v2026.09.30-2105)
  if (!isTargetVisible(target)) { tutorialSkipStep(index); return; }

  await showTutorialBubble(target, step.text, index, steps.length);
}

// Point the bubble at an element and wire the footer controls.
async function showTutorialBubble(target, text, index, stepCount) {
  target.scrollIntoView({ block: 'center', behavior: 'instant' });
  await waitForScrollSettle(target);

  tutorialText.textContent = text;
  // Counted from the step you STARTED on, so a skip-home launch reads
  // "1 of 5" rather than opening on "2 of 6" and looking like it lost one.
  if (tutorialProgress) {
    const floor = tutorialPart === tutorialStartPart ? tutorialFloorIndex : 0;
    // A solo run never leaves its part, so "Part 3 of 9" only advertises eight
    // others it will not visit. (v2026.09.21-2235)
    tutorialProgress.textContent = tutorialSolo
      ? `${index + 1 - floor} of ${stepCount - floor}`
      : `Part ${tutorialPart} of ${TUTORIAL_PARTS} \u00b7 ${index + 1 - floor} of ${stepCount - floor}`;
  }
  // Back is always visible, greyed when there's nothing before this step
  // (step 1 of the part the user launched).
  if (tutorialBack) {
    tutorialBack.hidden = false;
    tutorialBack.textContent = '\u2190';
    // Back roams the whole tour: it stops only at the very first step of the
    // first part this person can see, not at the part they happened to enter on.
    // ...except in a SOLO run, which has no previous part to roam into, so the
    // button must LOOK stopped as well as behave that way. (v2026.09.21-2235)
    tutorialBack.disabled = index <= 0
      && (tutorialSolo || tutorialStepPart(tutorialPart, -1) === null);
  }
  // Last bubble of parts 1 and 2 chains into the next part \u2014 unless this is a
  // solo run, which ends on its own part.
  if (tutorialNext) {
    const last = index === stepCount - 1;
    tutorialNext.textContent = !last ? 'Next \u2192'
      : ((!tutorialSolo && tutorialHasNext(tutorialPart)) ? 'Next part \u2192' : 'Done \u2713');
    tutorialNext.disabled = false;
  }
  tutorialOverlay.hidden = false;
  showResumePill(false);
  // Live only while a step is on screen, so nothing is listening once the tour
  // is paused or finished. Attached AFTER the tap that got us here has fully
  // finished (setup + two frames), so it can't pause on its own arrival.
  attachTutorialTapWatch();
  // Render bubble off-screen first to measure height
  tutorialBubble.style.top = '-9999px';
  tutorialBubble.style.left = '-9999px';
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  bubbleTarget = target;
  bubbleLastRect = '';
  positionBubble(target);

  // Highlight target, and dim everything else so "where to tap" is obvious.
  // The huge spread box-shadow is the spotlight; it needs a stacking context.
  target.style.outline = '3px solid var(--accent, #2563eb)';
  target.style.outlineOffset = '3px';
  target.style.boxShadow = '0 0 0 9999px rgba(0,0,0,0.55)';
  // Only STATIC elements need a position for z-index to apply. Checking the
  // inline style instead of the computed one forced position:relative onto the
  // fixed FABs, dropping them out of the corner — the + vanished mid-tutorial.
  if (getComputedStyle(target).position === 'static') target.style.position = 'relative';
  target.style.zIndex = '1000';
  target.dataset.tutorialHighlight = '1';
}

function clearHighlights() {
  bubbleTarget = null;
  bubbleLastRect = '';
  document.querySelectorAll('[data-tutorial-highlight]').forEach(el => {
    el.style.outline = '';
    el.style.outlineOffset = '';
    el.style.boxShadow = '';
    el.style.zIndex = '';
    el.style.position = '';
    delete el.dataset.tutorialHighlight;
  });
}

function endTutorial() {
  clearHighlights();
  detachTutorialTapWatch();
  if (tutorialOverlay) tutorialOverlay.hidden = true;
  showResumePill(false);
  tutorialPaused = false;
  tutorialStepIndex = 0;
  tutorialPart = 1;
  tutorialStartPart = 1;
  tutorialGroupShown = {};
  tutorialSolo = false;
  tutorialFloorIndex = 0;
}

// ---------- pausing the tour so people can actually try things ----------
//
// The overlay has always been `pointer-events: none`, so the app was never
// blocked during a tour — people tapped things and the tour simply didn't
// notice: the spotlight (an inline box-shadow) stayed painted on a screen they
// had left, the bubble hung over unrelated content, and Next then yanked them
// back to wherever the tour wanted them.
//
// So: touch anything outside the bubble and the tour steps aside, leaving one
// unobtrusive "Resume tutorial" pill. Resuming re-runs the current step, which
// already navigates and re-measures, so you land back exactly where you were.
function showResumePill(on) {
  if (tutorialResume) tutorialResume.hidden = !on;
}
function pauseTutorial() {
  if (tutorialPaused || !tutorialOverlay || tutorialOverlay.hidden) return;
  tutorialPaused = true;
  detachTutorialTapWatch();
  clearHighlights();
  tutorialOverlay.hidden = true;
  showResumePill(true);
}
function resumeTutorial() {
  if (!tutorialPaused) return;
  tutorialPaused = false;
  showResumePill(false);
  runTutorialStep(tutorialStepIndex);
}
if (tutorialResumeBtn) tutorialResumeBtn.addEventListener('click', resumeTutorial);
if (tutorialResumeClose) tutorialResumeClose.addEventListener('click', endTutorial);

// Judged on pointer-UP with a tap threshold, never on pointer-down: putting a
// finger on the screen to SCROLL would otherwise pause the tour on every
// swipe. Reading a long screen is part of following a step; only a deliberate
// tap counts as "doing something". Same reasoning (and the same constants) as
// the price table's outside-tap watcher.
let tutorialTapStart = null;
function tutorialTapDown(e) {
  tutorialTapStart = { x: e.clientX, y: e.clientY, t: Date.now() };
}
function tutorialTapUp(e) {
  const s = tutorialTapStart;
  tutorialTapStart = null;
  if (!s || !tutorialOverlay || tutorialOverlay.hidden) return;
  if (Math.hypot(e.clientX - s.x, e.clientY - s.y) > TAP_SLOP_PX) return;  // a drag
  if (Date.now() - s.t > TAP_MAX_MS) return;                              // a long press
  if (e.target.closest && e.target.closest('#tutorial-bubble')) return;   // tour's own controls
  pauseTutorial();
}
function attachTutorialTapWatch() {
  document.addEventListener('pointerdown', tutorialTapDown, true);
  document.addEventListener('pointerup', tutorialTapUp, true);
}
function detachTutorialTapWatch() {
  document.removeEventListener('pointerdown', tutorialTapDown, true);
  document.removeEventListener('pointerup', tutorialTapUp, true);
  tutorialTapStart = null;
}

// Start a tutorial part programmatically (getting-started cards, Settings → Help)
function startTutorial(part, opts = {}) {
  if (part === 4) Storage.ensurePriceItems();   // its steps need the rows
  tutorialPart = part || 1;
  tutorialStartPart = tutorialPart;
  tutorialDirection = 1;
  tutorialGroupShown = {};
  // Only if a caller explicitly asks. Nothing does any more — the ⋯ entries and
  // Settings buttons are entry POINTS into one continuous tour.
  tutorialSolo = !!opts.solo;
  // Launched from inside the feature: drop the opening step that points at the
  // home card, since you're looking at the thing it points to. Found by SCREEN
  // rather than by a fixed index, so reordering steps can't silently break it.
  tutorialStepIndex = 0;
  if (opts.skipHome) {
    const steps = tutorialSteps(tutorialPart);
    const firstOnScreen = steps.findIndex(s => s.screen !== 'home');
    if (firstOnScreen > 0) tutorialStepIndex = firstOnScreen;
  }
  tutorialFloorIndex = tutorialStepIndex;
  clearAllSearches();
  runTutorialStep(tutorialStepIndex);
}

if (tutorialNext) tutorialNext.addEventListener('click', () => {
  clearHighlights();
  tutorialDirection = 1;
  const steps = tutorialSteps(tutorialPart);
  if (tutorialStepIndex + 1 >= steps.length) {
    if (!tutorialSolo && tutorialHasNext(tutorialPart)) {
      tutorialPart = tutorialNextPart(tutorialPart);
      tutorialStepIndex = 0;
      runTutorialStep(0);
    } else {
      endTutorial();
    }
    return;
  }
  tutorialStepIndex++;
  runTutorialStep(tutorialStepIndex);
});

if (tutorialBack) tutorialBack.addEventListener('click', () => {
  tutorialDirection = -1;
  if (tutorialStepIndex <= 0) {
    // A SOLO run is one part by definition, so Back stops at its first step.
    // Roaming into the previous part is right for the Settings list, where the
    // tour is continuous, and wrong from a ⋯ menu, where you asked about one
    // screen. (v2026.09.21-2235)
    if (tutorialSolo) return;
    // Into the previous APPLICABLE part's last step. No longer floored at the
    // part you launched from: a ⋯ entry is where you come in, not a wall.
    const prev = tutorialStepPart(tutorialPart, -1);
    if (prev === null) return;
    clearHighlights();
    tutorialPart = prev;
    tutorialStepIndex = Math.max(0, tutorialSteps(tutorialPart).length - 1);
    runTutorialStep(tutorialStepIndex);
    return;
  }
  clearHighlights();
  tutorialStepIndex--;
  runTutorialStep(tutorialStepIndex);
});

if (tutorialClose) tutorialClose.addEventListener('click', endTutorial);

// Any button carrying data-tutorial-part starts that part — Settings' Help
// list, and the "How this works" item in a feature's own ⋯ menu. The two
// optional attributes are what make an in-feature launch behave differently;
// the Settings buttons carry neither, so their behaviour is unchanged.
document.querySelectorAll('[data-tutorial-part]').forEach(btn => {
  btn.addEventListener('click', () => {
    closeAllMoreMenus();          // the tour is about to point at things behind it
    startTutorial(parseInt(btn.dataset.tutorialPart, 10) || 1, {
      solo: btn.hasAttribute('data-tutorial-solo'),
      skipHome: btn.hasAttribute('data-tutorial-skip-home'),
    });
  });
});

// SAFE RELOADS (v2026.12.12-0917). Every reload saves first — the open note, the open invoice, pending
// settings — and waits a moment so the writes reach the device's database before the page goes.
// An update that arrives while a note or invoice is open waits (updateWaiting) until you leave it;
// markActiveNav calls applyWaitingReload on every screen change.
var updateWaiting = false;
function editingNow() {
  const iv = document.getElementById('invoice-view');
  return (editorView && editorView.classList.contains('active')) || !!(iv && iv.classList.contains('active'));
}
function flushAllSaves() {
  try { if (currentId) flushSave(); } catch (e) {}
  try { invFlush(); } catch (e) {}
  try { flushSettings(); } catch (e) {}
}
function reloadSafely(delay = 800) {
  flushAllSaves();
  setTimeout(() => window.location.reload(), delay);
}
function showUpdateReady() {
  const b = document.getElementById('update-pill-btn');
  if (b) b.textContent = 'Update ready — applies when you leave. Tap to update now';
  showUpdatePill(true);
}
function applyWaitingReload() {
  if (!updateWaiting) return;
  updateWaiting = false;
  showUpdatingScreen(pendingDeployedVersion);
  reloadSafely(800);
}

// Activate a newly-downloaded service worker as soon as it's ready —
// no user action required. The 'controllerchange' listener below reloads
// the page once the new worker takes over, so the update is picked up
// transparently.
function applyWaitingUpdate() {
  if (swReg && swReg.waiting) {
    swReg.waiting.postMessage('SKIP_WAITING');
  }
}

// The update is normally invisible: a newer worker installs, takes over, and
// the controllerchange listener reloads. When that does NOT happen the app just
// sits on the old version with nothing to show for it, which is exactly the
// state reported on iPhone and is indistinguishable from being up to date.
//
// So: if a newer version is known to be deployed and has still not taken over a
// few seconds later, say so and offer the manual route. On a healthy phone the
// automatic path wins the race and this never appears. (v2026.09.24-2031)
const UPDATE_PILL_DELAY = 5000;
let updatePillTimer = null;
function showUpdatePill(on) {
  const pill = document.getElementById('update-pill');
  if (pill) pill.hidden = !on;
}
function armUpdatePill() {
  if (updatePillTimer) return;
  updatePillTimer = setTimeout(() => {
    updatePillTimer = null;
    showUpdatePill(true);
  }, UPDATE_PILL_DELAY);
}
const updatePillBtn = document.getElementById('update-pill-btn');
if (updatePillBtn) updatePillBtn.addEventListener('click', async () => {
  if (updateWaiting) { applyWaitingReload(); return; }   // v2026.12.12-0917
  updatePillBtn.textContent = 'Updating\u2026';
  showUpdatingScreen(pendingDeployedVersion);
  try { if (swReg) await swReg.update(); } catch (e) {}
  applyWaitingUpdate();
  // If a worker was waiting it takes over and controllerchange reloads us.
  // If not, reload anyway: a plain reload re-requests the shell, which is the
  // last thing left to try.
  reloadSafely(800);
});

// ---------- deploy check ----------
// Browsers throttle their own service-worker update checks, and a phone that
// resumes from background rather than launching fresh can sit on an old
// version for a long time. So ask GitHub directly what's deployed.
//
// It reads sw.js rather than a version.json: one less file to keep in step
// with the version bump, and it can't drift from what's actually live.
function parseSwVersion(text) {
  const m = /const\s+VERSION\s*=\s*'na-([^']+)'/.exec(String(text || ''));
  return m ? 'v' + m[1] : null;
}
let lastDeployCheck = 0;
let pendingDeployedVersion = null;   // shown on the updating screen
async function checkDeployedVersion() {
  if (!navigator.onLine) return;
  if (Date.now() - lastDeployCheck < 30000) return;   // don't spam on every visit
  lastDeployCheck = Date.now();
  try {
    // The query string is REQUIRED: our own service worker answers same-origin
    // requests cache-first, so 'sw.js' would come back from the stale cache.
    // A URL it has never cached falls through to the network.
    const resp = await fetch('sw.js?ts=' + Date.now(), { cache: 'no-store' });
    if (!resp.ok) return;
    const deployed = parseSwVersion(await resp.text());
    if (deployed && deployed !== APP_VERSION) pendingDeployedVersion = deployed;
    if (!deployed || deployed === APP_VERSION) {
      showUpdatePill(false);
      return;
    }
    // A newer version IS deployed. Everything below is the attempt to take it;
    // the pill is what happens if none of it works.
    armUpdatePill();
    if (swReg) {
      await swReg.update().catch(() => {});
      // If the new worker is already parked, take it now; otherwise the
      // updatefound → controllerchange path picks it up and reloads.
      applyWaitingUpdate();
    }
  } catch (e) { /* offline or blocked — try again next time */ }
}
// iOS restores a suspended PWA without firing visibilitychange, so pageshow is
// the event that catches a phone coming back after days in the background.
window.addEventListener('pageshow', () => { checkDeployedVersion(); wakeSync(); });

// --- Reviving the data connection after the OS froze us -----------------
//
// checkDeployedVersion above asks "is there newer CODE?". This asks the other
// half of the question: "is there newer DATA?" — which nothing used to ask.
//
// Android Chrome discards backgrounded tabs and PWAs; iOS suspends them. Either
// way the Firestore websocket dies, the listeners stay attached to nothing, and
// the cache keeps serving the last thing it saw. The app looks perfectly
// healthy while showing stale data. Reported as: prices entered on a desktop
// didn't appear on an Android until the home ⟳ (a full reload) was pressed.
//
// Only after a real absence — a glance at a notification and back is not a
// freeze, and reconnecting on every tab switch would churn the connection for
// nothing. Storage.reconnect() throttles again on its own side, because a
// single wake-up can fire pageshow AND visibilitychange.
let lastHiddenAt = 0;
const WAKE_AFTER_MS = 30000;
function wakeSync() {
  if (!lastHiddenAt || Date.now() - lastHiddenAt < WAKE_AFTER_MS) return;
  lastHiddenAt = 0;
  Storage.reconnect();
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') lastHiddenAt = Date.now();
  else wakeSync();
});
// A phone coming back from a dead zone has the same broken stream as one
// coming back from the background, and fires neither of the events above.
window.addEventListener('online', () => { Storage.reconnect(); });

// Manual refresh — replaces the browser's pull-to-refresh, which fired by
// accident on non-scrolling screens. Checks for a new app version first: if
// one is waiting, the SW takes over and reloads by itself, so we only force a
// reload when nothing turned up.
const refreshBtn = document.getElementById('refresh-btn');
if (refreshBtn) {
  refreshBtn.addEventListener('click', async () => {
    if (refreshBtn.classList.contains('spinning')) return;
    refreshBtn.classList.add('spinning');
    try { if (swReg) await swReg.update(); } catch (e) {}
    reloadSafely(600);
  });
}

if ('serviceWorker' in navigator) {
  // Reload as soon as the new SW takes control
  // No controller at load = first install: that takeover isn't an update.
  const hadSwController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // Not under an open note or invoice (v2026.12.12-0917): the update waits until you leave it.
    if (hadSwController && editingNow()) { updateWaiting = true; showUpdateReady(); return; }
    if (hadSwController) showUpdatingScreen(pendingDeployedVersion);
    reloadSafely(hadSwController ? 800 : 0);
  });

  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    swReg = reg;

    // A newer SW already finished downloading from a previous check — apply it now
    if (reg.waiting && navigator.serviceWorker.controller) applyWaitingUpdate();

    reg.update().catch(() => {});

    // Also check for updates when app is foregrounded (common on mobile)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') reg.update().catch(() => {});
    });

    reg.addEventListener('updatefound', () => {
      const installing = reg.installing;
      if (!installing) return;
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          applyWaitingUpdate();
        }
      });
    });
  }).catch(() => {});
}

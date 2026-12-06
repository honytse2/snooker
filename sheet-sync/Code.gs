// The Cue-Ball Ledger ⇄ Google Sheet sync.
//
// The Sheet is the source of truth. Lose the phone, open the app on a new
// one, paste the web-app link, and every session comes back from here.
//
// Paste this whole file into the Sheet's Extensions → Apps Script editor,
// set KEY below, then Deploy → New deployment → Web app
// (Execute as: Me · Who has access: Anyone). The app talks to the
// deployment URL with ?key=<KEY> on the end. See SETUP.md.
//
// One row per session on the "Sessions" tab. The json column holds the
// whole session exactly as the app stores it; the readable columns before
// it mirror the main scores so the Sheet can be read (and typed into) by a
// person or by Claude. A value typed into a readable column wins over the
// json copy. To delete a session, tick "deleted" rather than removing the
// row, so every phone learns about it.

const KEY = 'CHANGE-ME';
const SHEET = 'Sessions';

// [header, session key]. Order is the column order. Never reorder: rows
// already in the Sheet are read by position.
const COLS = [
  ['id', 'id'],
  ['date', 'date'],
  ['updatedAt', 'updatedAt'],
  ['deleted', 'deleted'],
  ['mode', 'mode'],
  ['duration (min)', 'duration'],
  ['Imagine 想像', 'feelImagine'],
  ['Closeness 貼近', 'feelClose'],
  ['Feedback 回饋', 'feelFeedback'],
  ['Potting', 'resPot'],
  ['Position', 'resPosition'],
  ['Cue-ball control', 'resCueball'],
  ['Foundation first', 'foundationFirst'],
  ['note', 'note'],
  ['json', 'json'],
];
const IDX = {};
COLS.forEach(([, k], i) => { IDX[k] = i; });
// Columns that are a view of the session and may be typed into.
const READABLE = COLS.map(([, k]) => k)
  .filter(k => ['id', 'date', 'updatedAt', 'deleted', 'json'].indexOf(k) < 0);
const TEXT_COLS = ['id', 'date', 'updatedAt', 'mode', 'foundationFirst', 'note', 'json'];

const now_ = () => new Date().toISOString();

function sheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEET);
  if (!sh) sh = ss.insertSheet(SHEET);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, COLS.length).setValues([COLS.map(c => c[0])]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  // Plain text, so Sheets never turns a date, a timestamp or a note into
  // something else.
  TEXT_COLS.forEach(k => sh.getRange(1, IDX[k] + 1, sh.getMaxRows(), 1).setNumberFormat('@'));
  return sh;
}

const cellOut_ = v => {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return v;
};

// Sheet rows → records { id, updatedAt, deleted, session }.
function readAll_(sh) {
  const last = sh.getLastRow();
  if (last < 2) return [];
  const rows = sh.getRange(2, 1, last - 1, COLS.length).getValues();
  const out = [];
  rows.forEach((row, i) => {
    const v = k => cellOut_(row[IDX[k]]);
    if (v('id') === '' && v('date') === '' && v('json') === '') return; // blank row
    let s = {};
    if (v('json') !== '') {
      try { s = JSON.parse(v('json')); } catch (e) { s = {}; }
    }
    READABLE.forEach(k => { if (v(k) !== '') s[k] = v(k); });
    let updatedAt = String(v('updatedAt') || s.updatedAt || '');
    if (v('id') === '') {
      // A row typed straight into the Sheet: give it an id and a timestamp
      // (saved on the next sync) so every phone picks it up.
      s.id = s.id || ('s_sheet_' + Date.now() + '_' + (i + 2));
      if (!updatedAt) updatedAt = now_();
      out.dirty = true;
    }
    s.id = String(v('id') || s.id);
    if (v('date') !== '') s.date = String(v('date'));
    s.updatedAt = updatedAt;
    out.push({ id: s.id, updatedAt, deleted: v('deleted') === true || v('deleted') === 'TRUE', session: s });
  });
  return out;
}

const safe_ = v => (typeof v === 'string' && /^[=+\-@]/.test(v) ? "'" + v : v);

function rowOf_(rec) {
  const s = rec.session || {};
  return COLS.map(([, k]) => {
    if (k === 'id') return rec.id;
    if (k === 'updatedAt') return rec.updatedAt || '';
    if (k === 'deleted') return rec.deleted ? true : '';
    if (k === 'json') return rec.deleted ? '' : JSON.stringify(s);
    const v = s[k];
    return v === undefined || v === null ? '' : safe_(v);
  });
}

function reply_(recs) {
  const live = recs.filter(r => !r.deleted).map(r => r.session);
  live.sort((a, b) => (a.date < b.date ? 1 : -1));
  return ContentService.createTextOutput(JSON.stringify({
    ok: true,
    at: now_(),
    sessions: live,
    deleted: recs.filter(r => r.deleted).map(r => r.id),
  })).setMimeType(ContentService.MimeType.JSON);
}

const denied_ = () => ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'wrong key' }))
  .setMimeType(ContentService.MimeType.JSON);

// GET: read everything. Handy for a quick look in the browser.
function doGet(e) {
  if (!e || !e.parameter || e.parameter.key !== KEY) return denied_();
  return reply_(readAll_(sheet_()));
}

// POST { upserts: [session], deletes: [id] } → everything, after merging.
// For each session the newer updatedAt wins; the Sheet keeps its copy on a tie.
function doPost(e) {
  if (!e || !e.parameter || e.parameter.key !== KEY) return denied_();
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = sheet_();
    const recs = readAll_(sh);
    let changed = !!recs.dirty;
    const byId = {};
    recs.forEach(r => { byId[r.id] = r; });
    let body = {};
    try { body = JSON.parse((e.postData && e.postData.contents) || '{}'); } catch (err) { body = {}; }

    (body.upserts || []).forEach(s => {
      if (!s || !s.id) return;
      const inc = String(s.updatedAt || '');
      const r = byId[s.id];
      if (!r) {
        const rec = { id: s.id, updatedAt: inc, deleted: false, session: s };
        recs.push(rec);
        byId[s.id] = rec;
        changed = true;
      } else if (inc > r.updatedAt) {
        r.session = s;
        r.updatedAt = inc;
        r.deleted = false;
        changed = true;
      }
    });
    (body.deletes || []).forEach(id => {
      if (!id) return;
      const r = byId[id];
      if (r && r.deleted) return;
      changed = true;
      if (r) {
        r.deleted = true;
        r.updatedAt = now_();
      } else {
        const rec = { id, updatedAt: now_(), deleted: true, session: { id } };
        recs.push(rec);
        byId[id] = rec;
      }
    });

    if (changed) {
      const rows = recs.map(rowOf_);
      const last = sh.getLastRow();
      if (last >= 2) sh.getRange(2, 1, last - 1, COLS.length).clearContent();
      sh.getRange(2, 1, rows.length, COLS.length).setValues(rows);
    }
    return reply_(recs);
  } finally {
    lock.releaseLock();
  }
}

// A person typing in the Sheet bumps that row's updatedAt, so the edit wins
// over the phone's older copy at the next sync. (Edits made through the
// Sheets API do not fire this; whoever writes that way sets updatedAt.)
function onEdit(e) {
  const r = e && e.range;
  if (!r || r.getSheet().getName() !== SHEET || r.getLastRow() < 2) return;
  const col = IDX.updatedAt + 1;
  if (r.getColumn() === col && r.getNumColumns() === 1) return;
  const first = Math.max(2, r.getRow());
  const n = r.getLastRow() - first + 1;
  const stamp = now_();
  r.getSheet().getRange(first, col, n, 1).setValues(Array.from({ length: n }, () => [stamp]));
}

// Run once from the editor (▶ setup) to create the tab and headers.
function setup() {
  sheet_();
}

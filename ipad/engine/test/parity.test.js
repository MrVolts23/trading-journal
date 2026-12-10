// Parity test: the iPad engine must answer every request exactly as the Mac's real backend does.
//
// Starts the real backend (Express + better-sqlite3) on one empty database and the bundled engine
// on another, sends both the same long list of requests (accounts, trades, imports, journal notes,
// every dashboard number), and compares each answer.
//   node ipad/engine/test/parity.test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { createEngine } = require('./host');

const root = path.resolve(__dirname, '../../..');
const XLSX = require(path.join(root, 'backend/node_modules/xlsx'));
const PORT = 3977;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tj-parity-'));

function httpRequest(method, url, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const h = { ...headers };
    let payload;
    if (Buffer.isBuffer(body)) { payload = body; h['content-type'] = h['content-type'] || 'application/octet-stream'; }
    else if (body !== undefined) { payload = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)); h['content-type'] = h['content-type'] || 'application/json'; }
    if (payload) h['content-length'] = payload.length;
    const req = http.request({ host: '127.0.0.1', port: PORT, method, path: url, headers: h }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

// Timestamps written by "now" can differ by a second between the two runs; ids of upload sessions are random.
const VOLATILE = /^(created_at|updated_at|fetched_at|timestamp|uploadId|imported_at|reviewed_at)$/;
function scrub(v) {
  if (Array.isArray(v)) return v.map(scrub);
  if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) o[k] = VOLATILE.test(k) ? '(volatile)' : scrub(v[k]); return o; }
  return v;
}
const parse = (t) => { try { return JSON.parse(t); } catch (_) { return { __text: t }; } };

// Small deterministic random generator so every run sends the same trades.
let seed = 20261210;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const pad = (n) => String(n).padStart(2, '0');

function makeTrades(n) {
  const out = [];
  const start = Date.UTC(2026, 6, 1, 0, 0, 0);
  for (let i = 0; i < n; i++) {
    const t = new Date(start + Math.floor(rnd() * 150 * 86400000));
    const mins = 3 + Math.floor(rnd() * 900);
    const x = new Date(t.getTime() + mins * 60000);
    const f = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
    const symbol = pick(['XAUUSD', 'XAUUSD', 'XAUUSD', 'GBPUSD', 'USDJPY', 'NAS100']);
    const win = rnd() < 0.47;
    const pnl = i % 23 === 0 ? 0 : Math.round((win ? 1 : -1) * (20 + rnd() * 480) * 100) / 100;
    const entry = Math.round((symbol === 'XAUUSD' ? 3900 + rnd() * 300 : 1 + rnd()) * 100) / 100;
    out.push({
      account: pick(['EightCap Main', 'EightCap Main', 'FTMO 100k']), symbol, position: pick(['Long', 'Short']),
      strategy: pick(['ASIA Scalp', 'ASIA Check Six', 'Asia Flag', 'NY DUMBNESS', null]),
      entry_datetime: f(t), exit_datetime: i % 31 === 7 ? null : f(x), entry_price: entry, exit_price: Math.round((entry + (rnd() - 0.5) * 10) * 100) / 100,
      lot_size: Math.round((0.1 + rnd() * 2) * 100) / 100, stop_loss: Math.round((entry - 3) * 100) / 100, take_profit: Math.round((entry + 6) * 100) / 100,
      commission: -Math.round(rnd() * 700) / 100, pnl: i % 31 === 7 ? undefined : pnl, r_multiple: Math.round((pnl / 150) * 100) / 100, duration: mins * 60,
      grade: pick(['A', 'B', 'C', null]), lessons: i % 9 === 0 ? `Lesson ${i}: waited for the candle close — "quoted", comma, émoji 🚀` : null,
    });
  }
  return out;
}

function eightcapCsv() {
  const rows = [['Position', 'Symbol', 'Type', 'Volume', 'Open Time', 'Open Price', 'S / L', 'T / P', 'Close Time', 'Close Price', 'Commission', 'Swap', 'Profit', 'Login']];
  for (let i = 0; i < 40; i++) {
    const d = 1 + (i % 27), h = 1 + (i % 22);
    rows.push([String(900000 + i), i % 5 ? 'XAUUSD' : 'EURUSD', i % 2 ? 'buy' : 'sell', (0.1 + (i % 7) * 0.1).toFixed(2), `2026.11.${pad(d)} ${pad(h)}:15:00`, (4000 + i).toFixed(2), (3990 + i).toFixed(2), (4020 + i).toFixed(2),
      `2026.11.${pad(d)} ${pad(h)}:${pad(20 + (i % 39))}:30`, (4003 + i).toFixed(2), '-3.50', i % 6 ? '0.00' : '-1.25', ((i % 3 ? 1 : -1) * (35 + i * 3.1)).toFixed(2), '7654321']);
  }
  return rows;
}

async function main() {
  const realDb = path.join(tmp, 'real', 'journal.db');
  const engDb = path.join(tmp, 'engine', 'journal.db');
  fs.mkdirSync(path.dirname(realDb)); fs.mkdirSync(path.dirname(engDb));

  const server = spawn(process.execPath, [path.join(root, 'backend/src/index.js')], {
    env: { ...process.env, PORT: String(PORT), TRADING_JOURNAL_DB: realDb, GMA_NO_POLL: '1', FRONTEND_DIST: path.join(tmp, 'none') }, stdio: 'ignore',
  });
  const engine = createEngine(engDb);
  let failures = 0, count = 0; const tally = {};
  try {
    for (let i = 0; ; i++) {
      try { await httpRequest('GET', '/api/health'); break; } catch (e) { if (i > 60) throw new Error('real backend did not start'); await new Promise((r) => setTimeout(r, 250)); }
    }
    const booted = engine.boot();
    if (!booted.ok) throw new Error('engine boot failed: ' + booted.error);

    // Send one request to both; returns [real, engine] parsed bodies.
    const both = async (method, url, body, headers, urlForEngine) => {
      const a = await httpRequest(method, url, body, headers);
      const b = await engine.request(method, urlForEngine || url, body, headers);
      count++; tally[a.status] = (tally[a.status] || 0) + 1;
      const pa = scrub(parse(a.text)), pb = scrub(parse(b.text));
      const same = a.status === b.status && JSON.stringify(pa) === JSON.stringify(pb);
      if (!same) {
        failures++;
        console.log(`\n✗ ${method} ${url}\n  real   ${a.status} ${JSON.stringify(pa).slice(0, 600)}\n  engine ${b.status} ${JSON.stringify(pb).slice(0, 600)}`);
        const sa = JSON.stringify(pa), sb = JSON.stringify(pb);
        let k = 0; while (k < sa.length && sa[k] === sb[k]) k++;
        console.log(`  first difference at char ${k}:\n    real   …${sa.slice(Math.max(0, k - 80), k + 120)}\n    engine …${sb.slice(Math.max(0, k - 80), k + 120)}`);
      }
      return [parse(a.text), parse(b.text)];
    };

    // ── Accounts, settings, risk ──
    await both('GET', '/api/accounts');
    await both('POST', '/api/accounts', { name: 'EightCap Main', broker: 'EightCap', currency: 'USD', initial_deposit: 25000, deposit_date: '2026-06-28' });
    await both('POST', '/api/accounts', { name: 'FTMO 100k', broker: 'FTMO', initial_deposit: 100000, deposit_date: '2026-07-01', broker_account_id: 5551234 });
    await both('GET', '/api/accounts/settings');
    await both('PATCH', '/api/accounts/settings', { journal_name: "Mike's Journal", strategies: ['ASIA Scalp', 'Asia Flag', 'NY DUMBNESS'], withdrawal_pct: '0.3' });
    await both('POST', '/api/accounts/1/risk', { effective_from: '2026-07-01', risk_usd: 150 });
    await both('POST', '/api/accounts/1/risk', { effective_from: '2026-10-01', risk_usd: 250 });
    await both('POST', '/api/accounts/1/risk', { effective_from: '', risk_usd: 0 });
    await both('GET', '/api/accounts/1/risk');
    await both('POST', '/api/accounts/activity', { account: 'EightCap Main', date: '2026-08-15', activity_type: 'Withdrawal', amount: 1500, notes: 'August payout' });
    await both('POST', '/api/accounts/activity', { account: 'EightCap Main', date: '2026-09-02', activity_type: 'Deposit', amount: 5000 });
    await both('POST', '/api/accounts/1/correction', { amount: -42.5, date: '2026-09-10', notes: 'fee' });
    await both('POST', '/api/accounts/1/correction', { amount: 'abc' });
    await both('PATCH', '/api/accounts/2', { initial_deposit: '100500', broker_account_id: '5559999' });
    await both('PATCH', '/api/accounts/99', { initial_deposit: 1 });

    // ── Trades (manual entry) ──
    for (const t of makeTrades(170)) await both('POST', '/api/trades', t);
    await both('PATCH', '/api/trades/3', { lessons: 'Edited lesson', grade: 'A', strategy: 'Asia Flag' });
    await both('DELETE', '/api/trades/5');
    await both('GET', '/api/trades/3');
    await both('GET', '/api/trades/99999');

    // ── Import: CSV then XLSX, upload → preview → commit ──
    const csvRows = eightcapCsv();
    const csv = Buffer.from(csvRows.map((r) => r.join(',')).join('\n'));
    const ws = XLSX.utils.aoa_to_sheet(csvRows.map((r, i) => (i === 0 ? r : [String(Number(r[0]) + 5000), ...r.slice(1)])));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Positions');
    const xlsx = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    await both('GET', '/api/import/mapping/default');
    await both('GET', '/api/import/mapping/presets');
    await both('POST', '/api/accounts/resolve', { loginId: '7654321', broker: 'EightCap' });
    for (const [name, file] of [['positions.csv', csv], ['positions.xlsx', xlsx], ['positions.csv', csv]]) {
      const [ua, ub] = await both('POST', '/api/import/upload', file, { 'content-type': 'application/octet-stream', 'x-filename': encodeURIComponent(name) });
      const pv = async (id) => ({ uploadId: id, account: 'EightCap 7654321' });
      const a = await httpRequest('POST', '/api/import/preview', await pv(ua.uploadId));
      const b = await engine.request('POST', '/api/import/preview', await pv(ub.uploadId));
      count++;
      if (a.status !== b.status || JSON.stringify(scrub(parse(a.text))) !== JSON.stringify(scrub(parse(b.text)))) { failures++; console.log(`\n✗ import preview ${name}\n  real   ${a.status} ${a.text.slice(0, 500)}\n  engine ${b.status} ${b.text.slice(0, 500)}`); }
      const c = await httpRequest('POST', '/api/import/commit', { uploadId: ua.uploadId });
      const d = await engine.request('POST', '/api/import/commit', { uploadId: ub.uploadId });
      count++;
      if (c.status !== d.status || JSON.stringify(scrub(parse(c.text))) !== JSON.stringify(scrub(parse(d.text)))) { failures++; console.log(`\n✗ import commit ${name}\n  real   ${c.status} ${c.text.slice(0, 500)}\n  engine ${d.status} ${d.text.slice(0, 500)}`); }
    }
    await both('POST', '/api/import/upload', Buffer.alloc(0), { 'x-filename': 'empty.csv' });
    await both('POST', '/api/import/preview', { uploadId: 'nope' });
    await both('POST', '/api/import/mapping/save', { name: 'Mine', broker: 'EightCap', mapping: { trade_id: 'Position' } });
    await both('GET', '/api/import/mapping/saved');

    // ── Journal, key setups, lessons, mistake types, metadrift, daily setup, withdrawal plan ──
    const shot = 'data:image/png;base64,' + Buffer.alloc(40000, 7).toString('base64');
    await both('PUT', '/api/journal/2', { emotion: 'Calm', rule_followed: 1, entry_quality: 4, exit_quality: 3, session: 'Asia', lessons: 'Held to target', screenshot: shot, grade: 'A' });
    await both('PATCH', '/api/journal/2/reviewed', { reviewed: true });
    await both('GET', '/api/journal/2');
    await both('GET', '/api/journal');
    await both('GET', '/api/journal?account=EightCap%20Main&reviewed=0');
    await both('POST', '/api/key-setups', { name: 'Asia Flag', description: 'Flag after the open', rules: 'Wait for the retest', screenshot: shot, video_url: 'https://example.com/v' });
    await both('PUT', '/api/key-setups/1', { name: 'Asia Flag v2', description: 'Tighter' });
    await both('GET', '/api/key-setups');
    await both('GET', '/api/mistake-types');
    await both('POST', '/api/mistake-types', { name: 'Sized up after a win', color: '#22c55e' });
    await both('PUT', '/api/mistake-types/2', { name: 'Late Entry (chased)', color: '#f97316' });
    await both('POST', '/api/key-lessons', { title: 'Chased the open', symbol: 'XAUUSD', trade_date: '2026-10-14', pnl: -310.5, mistake_types: [1, 7], what_happened: 'Jumped in', what_shouldve: 'Waited', notes: 'n', source_trade_id: '3' });
    await both('PUT', '/api/key-lessons/1', { title: 'Chased the open (again)', mistake_types: [7] });
    await both('GET', '/api/key-lessons');
    await both('GET', '/api/key-lessons/analytics');
    await both('DELETE', '/api/mistake-types/7');
    await both('GET', '/api/key-lessons');
    await both('POST', '/api/metadrift/entry', { date: '2026-10-14', account: 'EightCap Main', rr: 2.5, notes: 'clean' });
    await both('POST', '/api/metadrift/entry', { date: '2026-10-15', account: 'EightCap Main', rr: -1 });
    await both('GET', '/api/metadrift/calendar?year=2026&month=10&account=EightCap%20Main');
    await both('DELETE', '/api/metadrift/entry/2026-10-15?account=EightCap%20Main');
    await both('PUT', '/api/daily-setup', { symbol: 'Gold', date: '2026-11-03', bias: 'Long', checklist: [true, false, true], notes: 'x', charts: [shot] });
    await both('GET', '/api/daily-setup?symbol=Gold&date=2026-11-03');
    await both('GET', '/api/daily-setup?symbol=NQ&date=2026-11-03');
    await both('GET', '/api/withdrawal-plan/settings');
    await both('PUT', '/api/withdrawal-plan/settings', { start_date: '2026-07-06', weeks: 26, weekly_target_pct: 2, withdrawal_pct: 25, starting_balance: 25000 });
    await both('PUT', '/api/withdrawal-plan/actuals/3', { actual_pnl: 812.4, withdrawn: 200, notes: 'ok' });
    await both('GET', '/api/withdrawal-plan/actuals');
    await both('GET', '/api/withdrawal-plan/weekly-pnl');
    await both('GET', '/api/withdrawal-plan/starting-balance?startDate=2026-07-06');

    // ── Every read the screens make, under several filters ──
    const filters = ['', 'account=All', 'account=EightCap%20Main', 'account=FTMO%20100k&dateStart=2026-08-01&dateEnd=2026-10-31', 'dateStart=2026-09-01', 'dateEnd=2026-09-30', 'account=Nobody'];
    const dash = ['stats', 'pnl-over-time', 'strategy-performance', 'market-performance', 'symbol-performance', 'daily-pnl', 'equity-curve', 'session-heatmap', 'r-distribution', 'streaks', 'winrate-by-day', 'duration-distribution', 'balance-over-time', 'plan-adherence'];
    for (const f of filters) {
      for (const d of dash) await both('GET', `/api/dashboard/${d}${f ? '?' + f : ''}`);
      await both('GET', `/api/trades${f ? '?' + f : ''}`);
      await both('GET', `/api/accounts/activity${f ? '?' + f : ''}`);
      for (const m of ['2026-07', '2026-10', '2026-11']) {
        const [y, mo] = m.split('-');
        await both('GET', `/api/calendar?year=${y}&month=${Number(mo)}${f ? '&' + f : ''}`);
        await both('GET', `/api/calendar?month=${m}${f ? '&' + f : ''}`);
      }
    }
    await both('GET', '/api/trades?symbol=XAUUSD&status=WIN&sortBy=pnl&sortDir=ASC&limit=20&offset=10');
    await both('GET', '/api/trades?search=Lesson&strategy=Asia%20Flag');
    const [st] = await both('GET', '/api/dashboard/stats');
    if (!(st.total_trades > 150)) throw new Error('test data did not load: ' + JSON.stringify(st).slice(0, 300));
    await both('GET', '/api/accounts');
    await both('GET', '/api/does-not-exist');

    // CSV export is text, compared byte for byte
    const ca = await httpRequest('GET', '/api/trades/export/csv?account=EightCap%20Main');
    const cb = await engine.request('GET', '/api/trades/export/csv?account=EightCap%20Main');
    count++;
    if (ca.text !== cb.text || ca.status !== cb.status) { failures++; console.log('\n✗ CSV export differs', ca.text.length, cb.text.length); }

    // ── Deletes last ──
    await both('DELETE', '/api/key-lessons/1');
    await both('DELETE', '/api/key-setups/1');
    await both('DELETE', '/api/accounts/activity/1');
    await both('DELETE', '/api/accounts/1/risk/1');
    await both('DELETE', '/api/trades/clear-account/FTMO%20100k');
    await both('GET', '/api/dashboard/stats');
    await both('DELETE', '/api/accounts/2');
    await both('GET', '/api/accounts');

    // The two database files must now hold the same rows.
    const Database = require(path.join(root, 'backend/node_modules/better-sqlite3'));
    const real = new Database(realDb, { readonly: true });
    const tables = real.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
    const engTables = engine.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
    count++;
    if (JSON.stringify(tables) !== JSON.stringify(engTables)) { failures++; console.log('\n✗ tables differ', tables, engTables); }
    for (const t of tables) {
      const a = JSON.stringify(scrub(real.prepare(`SELECT * FROM "${t}"`).all()));
      const b = JSON.stringify(scrub(engine.db.prepare(`SELECT * FROM "${t}"`).all()));
      count++;
      if (a !== b) { failures++; console.log(`\n✗ table ${t} differs (${a.length} vs ${b.length} chars)`); }
    }
    real.close();
  } finally {
    server.kill();
    engine.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const errors = engine.logs.filter(([l]) => l === 'error');
  if (errors.length) console.log(`\n(engine logged ${errors.length} errors; first: ${errors[0][1].slice(0, 300)})`);
  console.log('answers by status from the real backend:', JSON.stringify(tally));
  console.log(`\n${failures ? '✗' : '✓'} parity: ${count - failures} of ${count} checks identical`);
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

// Checks on the iPad engine that the parity test cannot cover: the news route (which needs the
// network, faked here), failure answers, and that the engine mounts every route the Mac does.
//   node ipad/engine/test/engine.test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { createEngine } = require('./host');

const root = path.resolve(__dirname, '../../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tj-engine-'));

async function main() {
  // 1. Same routes as the Mac's server.
  const mounted = (file) => [...fs.readFileSync(file, 'utf8').matchAll(/app\.use\('(\/api\/[^']+)'/g)].map((m) => m[1]).sort();
  assert.deepStrictEqual(mounted(path.join(__dirname, '../src/entry.js')), mounted(path.join(root, 'backend/src/index.js')), 'ipad/engine/src/entry.js must mount the same /api routes as backend/src/index.js');

  // 2. News: fetched through the native app's networking, stored, and served back.
  const monday = new Date(); monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  const day = monday.toISOString().slice(0, 10);
  const calls = [];
  const engine = createEngine(path.join(tmp, 'journal.db'), {
    httpGet: (url, headers, timeoutMs, cb) => {
      calls.push(url);
      if (/nextweek/.test(url)) return cb('The request timed out.', 0, '');
      cb(null, 200, JSON.stringify([
        { title: 'Non-Farm Payrolls', country: 'USD', date: `${day}T08:30:00-05:00`, impact: 'High', forecast: '180K', previous: '175K' },
        { title: 'Bank Holiday', country: 'JPY', date: `${day}T00:00:00-05:00`, impact: 'Holiday', forecast: '', previous: '' },
      ]));
    },
  });
  assert.strictEqual(engine.boot().ok, true);
  const month = day.slice(0, 7);
  const news = await engine.request('GET', `/api/news?month=${month}&currencies=USD`);
  assert.strictEqual(news.status, 200, news.text);
  assert.ok(calls.length >= 1 && calls.every((u) => u.startsWith('https://')), 'news is fetched over https through the app');
  assert.ok(/Non-Farm Payrolls/.test(news.text), 'the fetched event comes back: ' + news.text.slice(0, 300));

  // 3. Plain failures stay plain.
  const missing = await engine.request('GET', '/api/nope');
  assert.strictEqual(missing.status, 404);
  const badJson = await engine.request('POST', '/api/accounts', '{not json', { 'content-type': 'application/json' });
  assert.strictEqual(badJson.status, 400);
  assert.ok(JSON.parse(badJson.text).error);
  const health = JSON.parse((await engine.request('GET', '/api/health')).text);
  assert.strictEqual(health.standalone, true);

  // 4. Timers the backend sets (session clean-up, news cache) must not need anything but __native.
  assert.ok(!engine.logs.some(([level]) => level === 'error' && /is not defined|is not a function/.test(engine.logs.join(' '))), 'no missing globals');

  // 5. An existing journal from an older Mac version opens and is brought up to date.
  engine.close();
  const Database = require(path.join(root, 'backend/node_modules/better-sqlite3'));
  const oldPath = path.join(tmp, 'old.db');
  const old = new Database(oldPath);
  old.exec(require(path.join(root, 'backend/src/db/schema.js')));   // tables as first created, none of the later additions
  old.prepare("INSERT INTO trades (trade_id, account, symbol, market, position, entry_datetime, exit_datetime, pnl, status) VALUES ('1','A','XAUUSD','METAL','Long','2026-10-01 20:00:00','2026-10-01 23:30:00',120.5,'WIN')").run();
  old.close();
  const upgraded = createEngine(oldPath);
  const boot = upgraded.boot();
  assert.strictEqual(boot.ok, true, 'an older journal opens: ' + boot.error);
  const cols = upgraded.db.prepare('PRAGMA table_info(trades)').all().map((c) => c.name);
  assert.ok(cols.includes('swap') && cols.includes('reviewed'), 'older journals gain the newer columns');
  assert.strictEqual(upgraded.db.pragma('user_version', { simple: true }), 2);
  assert.ok(upgraded.db.prepare('SELECT weekday FROM trades').get().weekday, 'the market-day pass ran (uses the SQL functions written in JavaScript)');
  upgraded.close();

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('✓ engine checks passed');
}
main().catch((e) => { console.error('✗', e.message || e); process.exit(1); });

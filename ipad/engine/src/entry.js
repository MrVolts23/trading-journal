// The journal's engine for the iPad app.
//
// This is the SAME backend code the Mac app runs (backend/src/routes, services, db), bundled into
// one file. Express, better-sqlite3 and the handful of Node modules it touches are swapped for the
// small stand-ins in ./shims, so the numbers on the iPad come from the same code as on the Mac.
//
// The native app loads this file, then calls:
//   JournalEngine.boot()                         -> { ok, error? }   opens/migrates the database
//   JournalEngine.handle(request, callback)      request  = { method, url, headers, bodyText | bodyBase64 }
//                                                callback({ status, headers, bodyText })
require('./globals');
const express = require('express');

const app = express();
app.use(express.json());
app.use(express.urlencoded());

// Keep this list identical to backend/src/index.js (test/routes.test.js checks it).
app.use('/api/trades',          require('../../../backend/src/routes/trades'));
app.use('/api/dashboard',       require('../../../backend/src/routes/dashboard'));
app.use('/api/calendar',        require('../../../backend/src/routes/calendar'));
app.use('/api/accounts',        require('../../../backend/src/routes/accounts'));
app.use('/api/import',          require('../../../backend/src/routes/importRoutes'));
app.use('/api/withdrawal-plan', require('../../../backend/src/routes/withdrawalPlan'));
app.use('/api/journal',         require('../../../backend/src/routes/journal'));
app.use('/api/key-setups',      require('../../../backend/src/routes/keySetups'));
app.use('/api/key-lessons',     require('../../../backend/src/routes/keyLessons'));
app.use('/api/mistake-types',   require('../../../backend/src/routes/mistakeTypes'));
app.use('/api/metadrift',       require('../../../backend/src/routes/metadrift'));
app.use('/api/daily-setup',     require('../../../backend/src/routes/dailySetup'));
app.use('/api/news',            require('../../../backend/src/routes/news'));

app.get('/api/health', (req, res) => res.json({ status: 'ok', timestamp: new Date().toISOString(), standalone: true }));

function boot() {
  try {
    require('../../../backend/src/db/database').getDb(); // creates tables, runs migrations, seeds defaults
    return { ok: true };
  } catch (e) {
    console.error('[engine] boot failed:', e && (e.stack || e.message));
    return { ok: false, error: String((e && e.message) || e) };
  }
}

function handle(request, callback) {
  try {
    app.dispatch(request, callback);
  } catch (e) {
    callback({ status: 500, headers: { 'content-type': 'application/json; charset=utf-8' }, bodyText: JSON.stringify({ error: String((e && e.message) || e) }) });
  }
}

globalThis.JournalEngine = { boot, handle };

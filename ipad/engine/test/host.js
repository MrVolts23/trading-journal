// A stand-in for the iPad app's native side, for tests and for the browser preview server.
// It loads the bundled engine into a BARE JavaScript context (no Node globals at all, which is
// what the engine gets on the iPad) and backs it with a real SQLite file.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const Database = require(path.join(__dirname, '../../../backend/node_modules/better-sqlite3'));

function createEngine(dbPath, opts = {}) {
  const code = fs.readFileSync(opts.bundle || path.join(__dirname, '../../TradingJournal/engine.js'), 'utf8');
  const db = new Database(dbPath);
  const timers = new Set();
  const logs = [];
  const fail = (e) => ({ error: String((e && e.message) || e) });

  const native = {
    log: (level, message) => { logs.push([level, message]); if (opts.verbose) console.log(`[engine ${level}]`, message); },
    uuid: () => crypto.randomUUID().toUpperCase(),
    sqliteExec: (sql) => { try { db.exec(sql); return null; } catch (e) { return fail(e); } },
    sqliteRun: (sql, params) => {
      try {
        const st = db.prepare(sql);
        const p = params == null ? [] : Array.isArray(params) ? [Array.from(params)] : [Object.assign({}, params)];
        if (st.reader) {
          const rows = st.raw(true).all(...p);
          return { columns: st.columns().map((c) => c.name), rows, changes: 0, lastInsertRowid: 0 };
        }
        const info = st.run(...p);
        return { columns: [], rows: [], changes: info.changes, lastInsertRowid: Number(info.lastInsertRowid) };
      } catch (e) { return fail(e); }
    },
    sqliteFunction: (name, fn) => { db.function(name, { deterministic: true, varargs: true }, (...args) => fn(...args)); },
    setTimeout: (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); if (t.unref) t.unref(); timers.add(t); return t[Symbol.toPrimitive](); },
    clearTimeout: (id) => clearTimeout(id),
    httpGet: opts.httpGet || ((url, headers, timeoutMs, cb) => cb('No network in tests', 0, '')),
  };

  const context = vm.createContext({ __native: native });
  vm.runInContext(code, context, { filename: 'engine.js' });
  const engine = context.JournalEngine;

  return {
    logs, db,
    boot: () => engine.boot(),
    // body: object (sent as JSON), Buffer (sent as a raw upload), or undefined
    request(method, url, body, headers = {}) {
      return new Promise((resolve) => {
        const raw = { method, url, headers: { ...headers } };
        if (Buffer.isBuffer(body)) { raw.bodyBase64 = body.toString('base64'); raw.headers['content-type'] = raw.headers['content-type'] || 'application/octet-stream'; }
        else if (body !== undefined) { raw.bodyText = typeof body === 'string' ? body : JSON.stringify(body); raw.headers['content-type'] = raw.headers['content-type'] || 'application/json'; }
        engine.handle(raw, (out) => resolve({ status: out.status, headers: { ...out.headers }, text: out.bodyText }));
      });
    },
    close() { for (const t of timers) clearTimeout(t); db.close(); },
  };
}

module.exports = { createEngine };

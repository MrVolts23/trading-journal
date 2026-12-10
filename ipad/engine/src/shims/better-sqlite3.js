// better-sqlite3, as the journal's backend uses it, on top of the iPad app's native SQLite.
//
// The backend's code is synchronous (prepare / get / all / run / exec / pragma / transaction /
// function). The native side offers the same thing through two synchronous calls:
//   __native.sqliteExec(sql)          -> null | { error }
//   __native.sqliteRun(sql, params)   -> { columns, rows, changes, lastInsertRowid } | { error }
//   __native.sqliteFunction(name, fn) -> registers a JS function callable from SQL
// The database file itself is opened by the native app before the engine starts.

const native = () => globalThis.__native;

class SqliteError extends Error {
  constructor(message) { super(message); this.name = 'SqliteError'; this.code = 'SQLITE_ERROR'; }
}

function clean(v) {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'number' || typeof v === 'string') return v;
  if (v instanceof Date) return v.toISOString();
  throw new TypeError('SQLite3 can only bind numbers, strings, and null');
}

// better-sqlite3 calling styles: run(a, b, c) | run([a, b, c]) | run({ named }) | run()
function bindings(args) {
  if (args.length === 0) return null;
  if (args.length === 1) {
    const a = args[0];
    if (Array.isArray(a)) return a.map(clean);
    if (a !== null && typeof a === 'object' && !(a instanceof Date)) {
      const out = {};
      for (const k of Object.keys(a)) out[k] = clean(a[k]);
      return out;
    }
  }
  return args.map(clean);
}

function call(sql, params) {
  const r = native().sqliteRun(sql, params);
  if (!r || r.error) throw new SqliteError((r && r.error) || 'SQLite call failed');
  return r;
}

function toObjects(r) {
  const cols = r.columns, n = cols.length, out = new Array(r.rows.length);
  for (let i = 0; i < r.rows.length; i++) {
    const row = r.rows[i], o = {};
    for (let c = 0; c < n; c++) o[cols[c]] = row[c] === undefined ? null : row[c];
    out[i] = o;
  }
  return out;
}

class Statement {
  constructor(sql) { this.source = sql; }
  run(...args) {
    const r = call(this.source, bindings(args));
    return { changes: r.changes, lastInsertRowid: r.lastInsertRowid };
  }
  all(...args) { return toObjects(call(this.source, bindings(args))); }
  get(...args) { return toObjects(call(this.source, bindings(args)))[0]; }
}

class Database {
  constructor() { this.open = true; this._depth = 0; this.inTransaction = false; }
  prepare(sql) { return new Statement(String(sql)); }
  exec(sql) {
    const r = native().sqliteExec(String(sql));
    if (r && r.error) throw new SqliteError(r.error);
    return this;
  }
  pragma(source, opts) {
    const rows = toObjects(call(`PRAGMA ${source}`, null));
    if (opts && opts.simple) return rows.length ? rows[0][Object.keys(rows[0])[0]] : undefined;
    return rows;
  }
  function(name, a, b) {
    const fn = typeof a === 'function' ? a : b;
    native().sqliteFunction(String(name), fn);
    return this;
  }
  transaction(fn) {
    const db = this;
    const wrapped = function (...args) {
      const outer = db._depth === 0;
      const sp = `tj_sp_${db._depth}`;
      db.exec(outer ? 'BEGIN' : `SAVEPOINT ${sp}`);
      db._depth++; db.inTransaction = true;
      try {
        const result = fn.apply(this, args);
        db._depth--;
        db.exec(outer ? 'COMMIT' : `RELEASE ${sp}`);
        if (outer) db.inTransaction = false;
        return result;
      } catch (e) {
        db._depth--;
        try { db.exec(outer ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`); } catch (_) {}
        if (outer) db.inTransaction = false;
        throw e;
      }
    };
    wrapped.deferred = wrapped; wrapped.immediate = wrapped; wrapped.exclusive = wrapped;
    return wrapped;
  }
  close() { this.open = false; }
}
Database.SqliteError = SqliteError;

module.exports = Database;

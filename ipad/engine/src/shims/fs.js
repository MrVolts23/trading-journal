// A tiny in-memory file system. The only real use is the import flow, which parks an uploaded
// broker file between its "upload" and "preview" steps. Nothing here outlives the app session.
const { Buffer } = require('buffer');
const files = new Map();
const missing = (p) => Object.assign(new Error(`ENOENT: no such file or directory, '${p}'`), { code: 'ENOENT' });

module.exports = {
  existsSync: (p) => files.has(String(p)),
  mkdirSync: () => undefined,
  writeFileSync: (p, data) => { files.set(String(p), Buffer.isBuffer(data) ? Buffer.from(data) : Buffer.from(String(data), 'utf8')); },
  readFileSync: (p, enc) => {
    const b = files.get(String(p));
    if (!b) throw missing(p);
    const encoding = typeof enc === 'string' ? enc : enc && enc.encoding;
    return encoding ? b.toString(encoding) : Buffer.from(b);
  },
  unlinkSync: (p) => { if (!files.delete(String(p))) throw missing(p); },
  copyFileSync: (a, b) => { const x = files.get(String(a)); if (!x) throw missing(a); files.set(String(b), Buffer.from(x)); },
  readdirSync: () => [],
  statSync: (p) => { const b = files.get(String(p)); if (!b) throw missing(p); return { size: b.length, isFile: () => true, isDirectory: () => false }; },
  chmodSync: () => undefined,
  appendFileSync: () => undefined,
};

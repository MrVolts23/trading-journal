// The engine runs inside a bare JavaScript context on the iPad (JavaScriptCore): the language is
// all there, but none of Node's or a browser's extras are. This file supplies the few the
// journal's backend expects, on top of what the native app provides as __native.
const { Buffer } = require('buffer');
const g = globalThis;
const native = g.__native || {};

if (!g.Buffer) g.Buffer = Buffer;
if (!g.global) g.global = g;

if (!g.console || native.log) {
  const say = (level) => (...args) => {
    try {
      native.log(level, args.map((a) => (typeof a === 'string' ? a : a instanceof Error ? (a.stack || a.message) : safe(a))).join(' '));
    } catch (_) {}
  };
  const safe = (a) => { try { return JSON.stringify(a); } catch (_) { return String(a); } };
  g.console = { log: say('log'), info: say('log'), debug: say('log'), warn: say('warn'), error: say('error') };
}

if (!g.setTimeout) {
  const live = new Map(); // id -> native id (intervals re-arm themselves)
  let seq = 1;
  g.setTimeout = (fn, ms, ...args) => { const id = seq++; live.set(id, native.setTimeout(() => { live.delete(id); fn(...args); }, Number(ms) || 0)); return id; };
  g.clearTimeout = (id) => { if (live.has(id)) { native.clearTimeout(live.get(id)); live.delete(id); } };
  g.setInterval = (fn, ms, ...args) => {
    const id = seq++;
    const arm = () => live.set(id, native.setTimeout(() => { if (!live.has(id)) return; arm(); fn(...args); }, Math.max(1, Number(ms) || 0)));
    arm();
    return id;
  };
  g.clearInterval = g.clearTimeout;
  g.setImmediate = (fn, ...args) => g.setTimeout(fn, 0, ...args);
}
if (!g.queueMicrotask) g.queueMicrotask = (fn) => Promise.resolve().then(fn);

if (!g.process) {
  g.process = { env: {}, platform: 'ios', versions: {}, argv: [], on() { return g.process; }, cwd: () => '/', nextTick: (fn, ...args) => Promise.resolve().then(() => fn(...args)) };
}

if (!g.TextDecoder) {
  g.TextDecoder = class TextDecoder { constructor(enc) { this.encoding = enc || 'utf-8'; } decode(buf) { return buf ? Buffer.from(buf.buffer || buf, buf.byteOffset || 0, buf.byteLength).toString(/16/.test(this.encoding) ? 'utf16le' : /latin|8859|1252/i.test(this.encoding) ? 'latin1' : 'utf8') : ''; } };
}
if (!g.TextEncoder) {
  g.TextEncoder = class TextEncoder { encode(s) { return new Uint8Array(Buffer.from(String(s == null ? '' : s), 'utf8')); } };
}

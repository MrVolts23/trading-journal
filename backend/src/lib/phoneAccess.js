// Phone access — the passcode gate for anything that is not this machine.
//
// The journal's server answers on every network interface so the phone app (and later the home
// server's other screens) can reach it. Requests from this machine itself (the desktop app, the dev
// preview) pass straight through. Every other device has to present the journal's passcode once;
// it is then remembered in a cookie on that device.
//
// The passcode lives in phone-access.json beside journal.db, readable only by this user. It is
// shown on the Settings page of the desktop app, and only there (the info routes are local-only).

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { execFile } = require('child_process');

const DB_PATH = process.env.TRADING_JOURNAL_DB || path.join(__dirname, '../../../../trading-journal-data/journal.db');
const KEY_FILE = process.env.TRADING_JOURNAL_PHONE_KEY || path.join(path.dirname(DB_PATH), 'phone-access.json');
const COOKIE = 'tj_phone';
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no I, L, O, 0, 1: nothing to misread when typing it
const KEY_LENGTH = 16;

// ── Passcode ────────────────────────────────────────────────────────────────
const normalize = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const pretty = (key) => key.replace(/(.{4})(?=.)/g, '$1-');
const tokenFor = (key) => crypto.createHash('sha256').update('tj-phone-cookie:' + key).digest('hex');

function generateKey() {
  let out = '';
  while (out.length < KEY_LENGTH) {
    const b = crypto.randomBytes(1)[0];
    if (b < ALPHABET.length * 8) out += ALPHABET[b % ALPHABET.length]; // 248 = 31 * 8, no modulo bias
  }
  return out;
}

let cached = null;
function writeKey(key) {
  fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
  fs.writeFileSync(KEY_FILE, JSON.stringify({ key, created: new Date().toISOString() }, null, 2), { mode: 0o600 });
  try { fs.chmodSync(KEY_FILE, 0o600); } catch (_) {}
  cached = key;
  return key;
}
function getKey() {
  if (cached) return cached;
  try {
    const k = normalize(JSON.parse(fs.readFileSync(KEY_FILE, 'utf8')).key);
    if (k.length >= 12) { cached = k; return k; }
  } catch (_) {}
  return writeKey(generateKey());
}
const newKey = () => writeKey(generateKey());

function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
const passcodeMatches = (given) => safeEqual(normalize(given), getKey());
const tokenMatches = (given) => safeEqual(String(given || ''), tokenFor(getKey()));

// ── Who is asking ───────────────────────────────────────────────────────────
// The socket's own address, never a forwarded header: a header can be typed by anyone.
function isLocal(req) {
  const a = req.socket?.remoteAddress || '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}
function readCookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

// ── Wrong-passcode throttle: 5 misses from one address, then a one-minute wait ──
const misses = new Map(); // address -> { count, until }
const MAX_MISSES = 5, LOCK_MS = 60_000;
function lockedFor(addr) {
  const m = misses.get(addr);
  return m && m.until > Date.now() ? Math.ceil((m.until - Date.now()) / 1000) : 0;
}
function recordMiss(addr) {
  const m = misses.get(addr) || { count: 0, until: 0 };
  m.count += 1;
  if (m.count >= MAX_MISSES) { m.until = Date.now() + LOCK_MS; m.count = 0; }
  misses.set(addr, m);
  if (misses.size > 500) for (const [k, v] of misses) if (v.until < Date.now() && v.count === 0) misses.delete(k);
}

// ── The page a locked-out device sees ───────────────────────────────────────
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function lockPage(message) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Trading Journal — locked</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0a0a0a;color:#e0e0e0;font-family:-apple-system,system-ui,sans-serif;padding:24px;box-sizing:border-box}
  form{width:100%;max-width:360px}
  h1{font-size:20px;margin:0 0 8px}
  p{font-size:14px;line-height:1.5;color:#9a9a9a;margin:0 0 16px}
  input{width:100%;box-sizing:border-box;font:600 18px ui-monospace,Menlo,monospace;letter-spacing:1px;text-transform:uppercase;padding:14px;border-radius:10px;border:1px solid #333;background:#141414;color:#e0e0e0}
  button{width:100%;margin-top:12px;padding:14px;border:0;border-radius:10px;background:#00ff88;color:#000;font-weight:700;font-size:16px}
  .err{color:#ff6b6b;font-size:14px;margin:0 0 12px}
</style></head><body>
<form method="post" action="/phone/unlock">
  <h1>This journal is locked</h1>
  <p>Type the passcode shown on the computer that runs the journal: open Trading Journal, go to Settings, and look under Phone access.</p>
  ${message ? `<div class="err">${esc(message)}</div>` : ''}
  <input name="passcode" placeholder="XXXX-XXXX-XXXX-XXXX" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" autofocus>
  <button type="submit">Unlock</button>
</form></body></html>`;
}

// ── Middleware: mount FIRST, before the body parsers and every route ───────
function gate(req, res, next) {
  if (isLocal(req)) return next();
  if (req.path === '/api/health' || req.path === '/phone/unlock') return next();
  const given = readCookie(req, COOKIE) || req.get('x-journal-token');
  if (given && tokenMatches(given)) return next();
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'This journal is locked. Enter its passcode.', locked: true });
  res.status(401).type('html').send(lockPage());
}

// ── Routes ──────────────────────────────────────────────────────────────────
const router = express.Router();

// A device hands over the passcode; on a match it gets the cookie and lands on the journal.
router.post('/phone/unlock', express.urlencoded({ extended: false, limit: '2kb' }), (req, res) => {
  const addr = req.socket?.remoteAddress || 'unknown';
  const wait = lockedFor(addr);
  if (wait) return res.status(429).type('html').send(lockPage(`Too many wrong tries. Wait ${wait} seconds, then try again.`));
  if (!passcodeMatches(req.body?.passcode)) {
    recordMiss(addr);
    return res.status(401).type('html').send(lockPage('That passcode did not match.'));
  }
  misses.delete(addr);
  res.cookie(COOKIE, tokenFor(getKey()), { httpOnly: true, sameSite: 'lax', maxAge: 365 * 24 * 3600 * 1000, path: '/' });
  res.redirect(303, '/');
});
router.get('/phone/unlock', (req, res) => res.redirect(303, '/'));

// Everything below is for the desktop app's Settings page: this machine only.
const localOnly = (req, res, next) => (isLocal(req) ? next() : res.status(403).json({ error: 'Only available on the computer that runs the journal.' }));

// The Tailscale name of this machine, when Tailscale is installed (works at home and away).
function tailscaleName() {
  const bins = ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale', '/usr/bin/tailscale'];
  const bin = bins.find((b) => { try { return fs.existsSync(b); } catch (_) { return false; } });
  if (!bin) return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile(bin, ['status', '--json'], { timeout: 2500, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve(null);
      try { resolve(String(JSON.parse(stdout).Self?.DNSName || '').replace(/\.$/, '') || null); } catch (_) { resolve(null); }
    });
  });
}
function networkAddresses() {
  const out = { tailscaleIp: null, lan: [] };
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.internal || a.family !== 'IPv4' || a.address.startsWith('169.254.')) continue; // skip self-assigned addresses
      const [p, q] = a.address.split('.').map(Number);
      if (p === 100 && q >= 64 && q <= 127) out.tailscaleIp = a.address; // Tailscale's 100.64.0.0/10
      else out.lan.push(a.address);
    }
  }
  return out;
}

router.get('/api/phone/info', localOnly, async (req, res) => {
  const port = req.socket.localPort;
  const net = networkAddresses();
  const ts = await tailscaleName();
  const addresses = [];
  if (ts) addresses.push({ where: 'Anywhere, with Tailscale on', url: `http://${ts}:${port}`, best: true });
  else if (net.tailscaleIp) addresses.push({ where: 'Anywhere, with Tailscale on', url: `http://${net.tailscaleIp}:${port}`, best: true });
  for (const ip of net.lan) addresses.push({ where: 'Only on the same Wi-Fi', url: `http://${ip}:${port}`, best: !addresses.length });
  res.json({ passcode: pretty(getKey()), addresses, tailscale: !!(ts || net.tailscaleIp) });
});

// A new passcode locks out every device that had the old one.
router.post('/api/phone/new-passcode', localOnly, (req, res) => {
  res.json({ passcode: pretty(newKey()) });
});

module.exports = { gate, router, getKey, isLocal, KEY_FILE, _test: { normalize, pretty, tokenFor, generateKey } };

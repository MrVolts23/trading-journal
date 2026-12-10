// Browser preview of the iPad app, for development and screenshots.
// Plays the part of the native app: serves the bundled screens and answers /api from the bundled
// engine, with a throwaway database of sample trades (or JOURNAL_DB=/path/to/journal.db).
//   node ipad/engine/test/preview-server.js   ->  http://localhost:4173
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { createEngine } = require('./host');
const { seed } = require('./seed');

const web = path.join(__dirname, '../../TradingJournal/web');
const PORT = Number(process.env.PORT) || 4173;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

// What the native app injects before the page loads (plus a pretend message handler).
const INJECT = `<script>
window.__TJ_STANDALONE__ = { platform: 'ipad', version: 'preview', build: '0' };
window.webkit = window.webkit || { messageHandlers: { journal: { postMessage(m) {
  window.__nativeMessages = (window.__nativeMessages || []).concat([m]);
  if (m && m.id) setTimeout(() => window.dispatchEvent(new CustomEvent('journal-native', { detail:
    m.action === 'journalInfo' ? { id: m.id, ok: true, sizeBytes: 3456789, modified: Date.now() - 3600000, trades: 220 } : { id: m.id, ok: false, cancelled: true } })), 50);
} } } };
</script>`;

async function main() {
  const dbPath = process.env.JOURNAL_DB || path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tj-preview-')), 'journal.db');
  const fresh = !fs.existsSync(dbPath);
  const engine = createEngine(dbPath, { verbose: !!process.env.VERBOSE });
  const booted = engine.boot();
  if (!booted.ok) throw new Error(booted.error);
  if (fresh) await seed((m, u, b) => engine.request(m, u, b));

  http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const urlPath = req.url.split('?')[0];
      if (urlPath.startsWith('/api/')) {
        const body = Buffer.concat(chunks);
        const isJson = /json/.test(req.headers['content-type'] || '');
        const out = await engine.request(req.method, req.url, body.length ? (isJson ? body.toString('utf8') : body) : undefined, req.headers);
        res.writeHead(out.status, out.headers); return res.end(out.text);
      }
      let file = path.join(web, path.normalize(decodeURIComponent(urlPath)));
      if (!file.startsWith(web) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(web, 'index.html');
      let data = fs.readFileSync(file);
      if (file.endsWith('index.html')) data = Buffer.from(data.toString('utf8').replace('<head>', '<head>' + INJECT));
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(data);
    });
  }).listen(PORT, () => console.log(`iPad preview on http://localhost:${PORT}  (database: ${dbPath})`));
}
main().catch((e) => { console.error(e); process.exit(1); });

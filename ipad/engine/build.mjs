// Bundles the journal's backend into one plain-JavaScript file for the iPad app.
//   node ipad/engine/build.mjs [outfile]
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import path from 'path';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const require = createRequire(path.join(root, 'frontend/package.json')); // esbuild ships with Vite
const esbuild = require('esbuild');
const shim = (name) => path.join(here, 'src/shims', name);
const outfile = path.resolve(process.argv[2] || path.join(here, '../TradingJournal/engine.js'));

await esbuild.build({
  entryPoints: [path.join(here, 'src/entry.js')],
  outfile,
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'safari15',
  legalComments: 'none',
  logLevel: 'warning',
  nodePaths: [path.join(here, '../node_modules'), path.join(root, 'backend/node_modules')],
  define: { __dirname: '"/app"', 'process.env.NODE_ENV': '"production"' },
  alias: {
    'better-sqlite3': shim('better-sqlite3.js'),
    express: shim('express.js'),
    cors: shim('cors.js'),
    fs: shim('fs.js'),
    os: shim('os.js'),
    path: shim('path.js'),
    crypto: shim('crypto.js'),
    https: shim('https.js'),
    http: shim('https.js'),
    child_process: shim('empty.js'),
    stream: shim('empty.js'),
  },
});
console.log('engine built ->', path.relative(root, outfile));

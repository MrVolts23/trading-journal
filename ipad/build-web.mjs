// Builds everything the iPad app carries inside it:
//   TradingJournal/web/        the journal's screens (the same frontend the Mac app shows)
//   TradingJournal/engine.js   the journal's engine (the same backend code the Mac app runs)
// Fonts are bundled too, so the app looks right with no internet.
//   node ipad/build-web.mjs
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import fs from 'fs';
import path from 'path';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const web = path.join(here, 'TradingJournal/web');
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: 'inherit' });

for (const dir of ['backend', 'frontend', 'ipad']) {
  if (!fs.existsSync(path.join(root, dir, 'node_modules'))) run('npm', ['install', '--no-audit', '--no-fund'], path.join(root, dir));
}

// 1. Screens. Built into the iPad app's own folder, never into frontend/dist (that one belongs to the Mac build).
run(process.execPath, [path.join(root, 'frontend/node_modules/vite/bin/vite.js'), 'build', '--outDir', web, '--emptyOutDir'], path.join(root, 'frontend'));

// 2. Fonts: swap the Google Fonts links for copies inside the app.
const fonts = [
  ['Inter', '@fontsource/inter', 'inter', [300, 400, 500, 600, 700]],
  ['JetBrains Mono', '@fontsource/jetbrains-mono', 'jetbrains-mono', [400, 500, 600]],
];
fs.mkdirSync(path.join(web, 'fonts'), { recursive: true });
let css = '';
for (const [family, pkg, slug, weights] of fonts) {
  for (const w of weights) {
    const file = `${slug}-latin-${w}-normal.woff2`;
    fs.copyFileSync(path.join(here, 'node_modules', pkg, 'files', file), path.join(web, 'fonts', file));
    css += `@font-face{font-family:'${family}';font-style:normal;font-weight:${w};font-display:swap;src:url('/fonts/${file}') format('woff2')}\n`;
  }
}
fs.writeFileSync(path.join(web, 'fonts/fonts.css'), css);
const indexPath = path.join(web, 'index.html');
let html = fs.readFileSync(indexPath, 'utf8');
const before = html;
html = html.replace(/\s*<link[^>]+fonts\.(googleapis|gstatic)\.com[^>]*>/g, '');
if (html === before || /fonts\.googleapis/.test(html)) throw new Error('index.html no longer has the Google Fonts links this script expects');
html = html.replace('</title>', '</title>\n    <link rel="stylesheet" href="/fonts/fonts.css" />');
fs.writeFileSync(indexPath, html);

// 3. Engine.
run(process.execPath, [path.join(here, 'engine/build.mjs')], root);

const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
fs.writeFileSync(path.join(web, 'build-info.json'), JSON.stringify({ journalVersion: version, built: new Date().toISOString() }));
console.log(`iPad web bundle ready (journal v${version})`);

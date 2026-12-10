function normalize(p) {
  const abs = p.startsWith('/');
  const out = [];
  for (const part of p.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') { if (out.length && out[out.length - 1] !== '..') out.pop(); else if (!abs) out.push('..'); }
    else out.push(part);
  }
  return (abs ? '/' : '') + out.join('/') || (abs ? '/' : '.');
}
const join = (...parts) => normalize(parts.filter((x) => x !== '').join('/'));
module.exports = {
  sep: '/', join, normalize,
  resolve: (...parts) => { let p = ''; for (const x of parts) p = String(x).startsWith('/') ? String(x) : (p ? p + '/' + x : String(x)); return normalize(p.startsWith('/') ? p : '/' + p); },
  dirname: (p) => { const n = normalize(String(p)); const i = n.lastIndexOf('/'); return i < 0 ? '.' : i === 0 ? '/' : n.slice(0, i); },
  basename: (p, ext) => { let b = String(p).replace(/\/+$/, '').split('/').pop() || ''; if (ext && b.endsWith(ext)) b = b.slice(0, -ext.length); return b; },
  extname: (p) => { const b = String(p).split('/').pop() || ''; const i = b.lastIndexOf('.'); return i > 0 ? b.slice(i) : ''; },
};

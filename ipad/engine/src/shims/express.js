// The small part of Express the journal's routes use, with no network underneath: the native app
// hands a request to app.handle() and gets the response back through a callback.

const { Buffer } = require('buffer');

function compile(pattern, prefix) {
  if (pattern === '*') return { re: /^.*$/, keys: [] };
  const keys = [];
  let src = String(pattern).replace(/\/+$/, '').replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/:([A-Za-z0-9_]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; });
  return { re: new RegExp('^' + src + (prefix ? '(?=/|$)' : '/?$')), keys };
}

function parseQuery(qs) {
  const out = {};
  if (!qs) return out;
  for (const part of qs.split('&')) {
    if (!part) continue;
    const i = part.indexOf('=');
    const dec = (s) => { try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch (_) { return s; } };
    let k = dec(i < 0 ? part : part.slice(0, i));
    const v = i < 0 ? '' : dec(part.slice(i + 1));
    const isList = /\[\d*\]$/.test(k);
    if (isList) k = k.replace(/\[\d*\]$/, '');
    if (isList) (out[k] = Array.isArray(out[k]) ? out[k] : (k in out ? [out[k]] : [])).push(v);
    else if (k in out) out[k] = [].concat(out[k], v);
    else out[k] = v;
  }
  return out;
}

function makeRouter() {
  const stack = [];
  const router = function (req, res, next) { router.handle(req, res, next); };

  router.use = (...args) => {
    let path = '';
    if (typeof args[0] === 'string') path = args.shift();
    for (const fn of args) stack.push({ kind: 'use', path, match: compile(path, true), fn });
    return router;
  };
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    router[method] = (path, ...fns) => {
      for (const fn of fns) stack.push({ kind: 'route', method: method.toUpperCase(), match: compile(path, false), fn });
      return router;
    };
  }

  router.handle = (req, res, done) => {
    let i = 0;
    const baseUrl = req.baseUrl || '';
    const fullPath = req.path;
    const next = (err) => {
      req.baseUrl = baseUrl; req.path = fullPath;
      const layer = stack[i++];
      if (!layer) return done(err);
      const isErrorHandler = layer.fn.length === 4;
      if (err ? !isErrorHandler : isErrorHandler) return next(err);
      if (layer.kind === 'route' && layer.method !== req.method) return next(err);
      const m = layer.match.re.exec(fullPath);
      if (!m) return next(err);
      if (layer.kind === 'route') {
        req.params = { ...(req.params || {}) };
        layer.match.keys.forEach((k, n) => { try { req.params[k] = decodeURIComponent(m[n + 1]); } catch (_) { req.params[k] = m[n + 1]; } });
      } else if (layer.path) {
        req.baseUrl = baseUrl + m[0];
        req.path = fullPath.slice(m[0].length) || '/';
      }
      try {
        const out = err ? layer.fn(err, req, res, next) : layer.fn(req, res, next);
        if (out && typeof out.then === 'function') out.then(undefined, (e) => next(e || new Error('Request failed')));
      } catch (e) { next(e); }
    };
    next();
  };
  return router;
}

function makeReq(raw) {
  const headers = {};
  for (const k of Object.keys(raw.headers || {})) headers[k.toLowerCase()] = String(raw.headers[k]);
  const url = String(raw.url || '/');
  const q = url.indexOf('?');
  const listeners = { data: [], end: [], error: [] };
  let flowing = false;
  const req = {
    method: String(raw.method || 'GET').toUpperCase(),
    url, originalUrl: url,
    path: q < 0 ? url : url.slice(0, q),
    query: parseQuery(q < 0 ? '' : url.slice(q + 1)),
    headers, params: {}, body: undefined,
    socket: { remoteAddress: '127.0.0.1' },
    get: (name) => headers[String(name).toLowerCase()],
    rawBody: () => (raw.bodyBase64 != null ? Buffer.from(raw.bodyBase64, 'base64') : Buffer.from(raw.bodyText || '', 'utf8')),
    bodyText: () => (raw.bodyBase64 != null ? Buffer.from(raw.bodyBase64, 'base64').toString('utf8') : (raw.bodyText || '')),
    // Stream-style reading (the import upload reads its body this way)
    on(event, fn) {
      (listeners[event] || (listeners[event] = [])).push(fn);
      if (!flowing && (event === 'data' || event === 'end')) {
        flowing = true;
        Promise.resolve().then(() => {
          const body = req.rawBody();
          if (body.length) listeners.data.forEach((f) => f(body));
          listeners.end.forEach((f) => f());
        });
      }
      return req;
    },
    destroy() {}, resume() {},
  };
  return req;
}

function makeRes(finish) {
  const res = {
    statusCode: 200, headersSent: false, _headers: {},
    status(code) { res.statusCode = code; return res; },
    setHeader(k, v) { res._headers[String(k).toLowerCase()] = String(v); return res; },
    set(k, v) { return res.setHeader(k, v); },
    get: (k) => res._headers[String(k).toLowerCase()],
    type(t) { return res.setHeader('content-type', t === 'html' ? 'text/html; charset=utf-8' : t === 'json' ? 'application/json; charset=utf-8' : t); },
    json(obj) {
      if (!res._headers['content-type']) res.setHeader('content-type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify(obj === undefined ? null : obj));
    },
    send(body) {
      if (body !== null && typeof body === 'object' && !Buffer.isBuffer(body)) return res.json(body);
      if (!res._headers['content-type']) res.setHeader('content-type', 'text/html; charset=utf-8');
      return res.end(body == null ? '' : String(body));
    },
    sendStatus(code) { return res.status(code).end(''); },
    end(text) {
      if (res.headersSent) return res;
      res.headersSent = true;
      finish({ status: res.statusCode, headers: res._headers, bodyText: text == null ? '' : String(text) });
      return res;
    },
    on() { return res; },
  };
  return res;
}

function express() {
  const app = makeRouter();
  // raw = { method, url, headers, bodyText | bodyBase64 } ; callback({ status, headers, bodyText })
  app.dispatch = (raw, callback) => {
    let finished = false;
    const finish = (out) => { if (!finished) { finished = true; callback(out); } };
    const res = makeRes(finish);
    let req;
    try { req = makeReq(raw); } catch (e) { return finish({ status: 400, headers: {}, bodyText: JSON.stringify({ error: e.message }) }); }
    app.handle(req, res, (err) => {
      if (res.headersSent) return;
      if (err) res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
      else res.status(404).json({ error: `Route ${req.path} not found` });
    });
  };
  return app;
}

express.Router = makeRouter;
express.json = () => (req, res, next) => {
  if (req.body !== undefined) return next();
  const type = req.headers['content-type'] || '';
  if (!/json/i.test(type)) { req.body = {}; return next(); }
  const text = req.bodyText();
  if (!text) { req.body = {}; return next(); }
  try { req.body = JSON.parse(text); } catch (e) { return next(Object.assign(new Error(`JSON parse error: ${e.message}`), { status: 400 })); }
  next();
};
express.urlencoded = () => (req, res, next) => {
  if (/x-www-form-urlencoded/i.test(req.headers['content-type'] || '')) req.body = parseQuery(req.bodyText());
  next();
};
express.static = () => (req, res, next) => next();

module.exports = express;

// https.get, as the news route uses it, carried by the native app's own networking.
//   __native.httpGet(url, headers, timeoutMs, callback(error, status, bodyText))
function get(url, options, onResponse) {
  if (typeof options === 'function') { onResponse = options; options = {}; }
  const handlers = { error: [], timeout: [] };
  let dead = false;
  const req = {
    on(event, fn) { (handlers[event] || (handlers[event] = [])).push(fn); return req; },
    destroy() { dead = true; },
    end() {},
  };
  const native = globalThis.__native;
  Promise.resolve().then(() => {
    if (!native || typeof native.httpGet !== 'function') return handlers.error.forEach((f) => f(new Error('No network access in this build')));
    native.httpGet(String(url), (options && options.headers) || {}, (options && options.timeout) || 15000, (error, status, bodyText) => {
      if (dead) return;
      if (error) {
        if (/timed out/i.test(String(error)) && handlers.timeout.length) return handlers.timeout.forEach((f) => f());
        return handlers.error.forEach((f) => f(new Error(String(error))));
      }
      const listeners = { data: [], end: [] };
      const res = {
        statusCode: Number(status), headers: {},
        on(event, fn) { (listeners[event] || (listeners[event] = [])).push(fn); return res; },
        resume() {}, setEncoding() {},
      };
      if (onResponse) onResponse(res);
      Promise.resolve().then(() => {
        if (bodyText) listeners.data.forEach((f) => f(String(bodyText)));
        listeners.end.forEach((f) => f());
      });
    });
  });
  return req;
}
module.exports = { get };

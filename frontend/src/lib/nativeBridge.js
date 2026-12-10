// Bridge to the native apps. The iPhone app and the iPad app both show this same frontend inside
// a web view and listen on a message handler called "journal". In the desktop app and in a plain
// browser there is no such handler, so every call here is a quiet no-op.
const handler = () => (typeof window !== 'undefined' ? window.webkit?.messageHandlers?.journal : null);

// The iPhone app: a window onto the journal that runs on the Mac.
export const inPhoneApp = () => !!handler() && !standaloneInfo();

// The iPad app: the whole journal (engine and database) lives on the device itself. The native
// side announces this by setting window.__TJ_STANDALONE__ = { platform, version, build } before
// the page loads.
export const standaloneInfo = () => (typeof window !== 'undefined' && window.__TJ_STANDALONE__) || null;
export const isStandalone = () => !!standaloneInfo();

export function tellNative(message) {
  try { handler()?.postMessage(message); } catch (_) { /* not in a native app */ }
}

// Ask the native app to do something and wait for its answer. The app replies by firing a
// "journal-native" event on window with { id, ok, ... }. Resolves to that reply, or to
// { ok: false } when there is no native app to answer.
let askSeq = 0;
export function askNative(message, timeoutMs = 10 * 60 * 1000) {
  return new Promise((resolve) => {
    if (!handler()) return resolve({ ok: false, error: 'Not available here.' });
    const id = `ask-${Date.now()}-${++askSeq}`;
    let timer = null;
    const onReply = (e) => {
      if (e.detail?.id !== id) return;
      window.removeEventListener('journal-native', onReply);
      clearTimeout(timer);
      resolve(e.detail);
    };
    window.addEventListener('journal-native', onReply);
    timer = setTimeout(() => { window.removeEventListener('journal-native', onReply); resolve({ ok: false, error: 'No answer from the app.' }); }, timeoutMs);
    tellNative({ ...message, id });
  });
}

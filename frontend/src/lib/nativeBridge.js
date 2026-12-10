// Bridge to the iPhone app. The phone app shows this same frontend inside a web view and listens
// on a message handler called "journal". In the desktop app and in a plain browser there is no
// such handler, so every call here is a quiet no-op.
const handler = () => (typeof window !== 'undefined' ? window.webkit?.messageHandlers?.journal : null);

export const inPhoneApp = () => !!handler();

export function tellNative(message) {
  try { handler()?.postMessage(message); } catch (_) { /* not in the phone app */ }
}

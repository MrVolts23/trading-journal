// Only what the journal uses: unique ids for import sessions.
module.exports = {
  randomUUID: () => {
    const n = globalThis.__native;
    if (n && typeof n.uuid === 'function') return String(n.uuid()).toLowerCase();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16); });
  },
};

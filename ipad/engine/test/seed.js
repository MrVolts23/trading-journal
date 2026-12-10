// Sample journal data for the browser preview and for screenshots. Not Mike's real trades.
function makeTrades(n, seedValue = 20261210) {
  let seed = seedValue;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const pad = (x) => String(x).padStart(2, '0');
  const out = [];
  const start = Date.UTC(2026, 6, 1, 0, 0, 0);
  for (let i = 0; i < n; i++) {
    const t = new Date(start + Math.floor(rnd() * 160 * 86400000));
    const mins = 3 + Math.floor(rnd() * 240);
    const x = new Date(t.getTime() + mins * 60000);
    const f = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
    const symbol = pick(['XAUUSD', 'XAUUSD', 'XAUUSD', 'XAUUSD', 'GBPUSD', 'USDJPY']);
    const win = rnd() < 0.52;
    const pnl = Math.round((win ? 1.6 : -1) * (40 + rnd() * 260) * 100) / 100;
    const entry = Math.round((symbol === 'XAUUSD' ? 3900 + rnd() * 300 : 1 + rnd()) * 100) / 100;
    out.push({
      account: 'EightCap Main', symbol, position: pick(['Long', 'Short']), strategy: pick(['ASIA Scalp', 'ASIA Check Six', 'Asia Flag', 'NY DUMBNESS']),
      entry_datetime: f(t), exit_datetime: f(x), entry_price: entry, exit_price: Math.round((entry + (rnd() - 0.5) * 10) * 100) / 100,
      lot_size: Math.round((0.1 + rnd() * 2) * 100) / 100, stop_loss: Math.round((entry - 3) * 100) / 100, take_profit: Math.round((entry + 6) * 100) / 100,
      commission: -Math.round(rnd() * 700) / 100, pnl, r_multiple: Math.round((pnl / 150) * 100) / 100, duration: mins * 60,
      grade: pick(['A', 'B', 'C']), lessons: i % 6 === 0 ? 'Waited for the candle close before entering.' : null,
    });
  }
  return out;
}

async function seed(request) {
  await request('POST', '/api/accounts', { name: 'EightCap Main', broker: 'EightCap', currency: 'USD', initial_deposit: 25000, deposit_date: '2026-06-28' });
  await request('POST', '/api/accounts/1/risk', { effective_from: '2026-07-01', risk_usd: 150 });
  await request('PATCH', '/api/accounts/settings', { journal_name: "Mike's Journal" });
  for (const t of makeTrades(220)) await request('POST', '/api/trades', t);
  await request('POST', '/api/accounts/activity', { account: 'EightCap Main', date: '2026-09-15', activity_type: 'Withdrawal', amount: 2000, notes: 'Payout' });
  await request('POST', '/api/key-lessons', { title: 'Chased the open', symbol: 'XAUUSD', trade_date: '2026-10-14', pnl: -310.5, mistake_types: [1, 7], what_happened: 'Jumped in before the retest.', what_shouldve: 'Waited for the retest.' });
  await request('POST', '/api/key-setups', { name: 'Asia Flag', description: 'Flag after the Asia open', rules: 'Wait for the retest of the flag high.' });
}

module.exports = { makeTrades, seed };

import { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { ChevronDown, Sun, Moon, SlidersHorizontal } from 'lucide-react';
import { getAccounts } from '../../lib/api';
import { tellNative } from '../../lib/nativeBridge';
import { pageLabel } from './Sidebar';

export default function TopNav({ account, onAccountChange, dateStart, dateEnd, onDateChange }) {
  const [accounts, setAccounts] = useState([]);
  const [isLight, setIsLight] = useState(() =>
    document.documentElement.classList.contains('light')
  );
  const [filtersOpen, setFiltersOpen] = useState(false); // phone only
  const location = useLocation();

  // Fetch on mount, then refresh every 30 s so newly imported accounts
  // (e.g. "Paper Trading") appear without requiring a full page reload.
  useEffect(() => {
    const load = () => getAccounts().then(data => setAccounts(data)).catch(() => {});
    load();
    const interval = setInterval(load, 30_000);
    return () => clearInterval(interval);
  }, []);

  const toggleTheme = () => {
    const next = !isLight;
    setIsLight(next);
    if (next) {
      document.documentElement.classList.add('light');
      localStorage.setItem('theme', 'light');
    } else {
      document.documentElement.classList.remove('light');
      localStorage.setItem('theme', 'dark');
    }
    tellNative({ theme: next ? 'light' : 'dark' });
  };

  // The phone's theme switch lives in the menu drawer; it asks for the same toggle with this event.
  useEffect(() => {
    const onToggle = () => toggleTheme();
    window.addEventListener('journal-toggle-theme', onToggle);
    return () => window.removeEventListener('journal-toggle-theme', onToggle);
  });

  const clearDates = () => { onDateChange('start', ''); onDateChange('end', ''); };
  const filtering = account !== 'All' || !!dateStart || !!dateEnd;

  const themeButton = (size) => (
    <button
      onClick={toggleTheme}
      title={isLight ? 'Switch to dark mode' : 'Switch to light mode'}
      className={`flex items-center justify-center ${size} rounded border border-terminal-border text-terminal-muted hover:text-terminal-text hover:border-terminal-dim transition-colors`}
    >
      {isLight ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
    </button>
  );

  return (
    <>
    {/* ── Desktop top bar ─────────────────────────────────────────────────── */}
    <header className="hidden lg:flex h-14 bg-terminal-surface border-b border-terminal-border items-center px-6 gap-4 sticky top-0 z-10">
      {/* Account selector */}
      <div className="flex items-center gap-2">
        <span className="text-xs font-mono text-terminal-muted uppercase tracking-wider">Account</span>
        <div className="relative">
          <select
            value={account}
            onChange={e => onAccountChange(e.target.value)}
            className="select-field pr-8 text-xs appearance-none"
          >
            <option value="All">All Accounts</option>
            {accounts.map(a => (
              <option key={a.id} value={a.name}>{a.name}</option>
            ))}
          </select>
          <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-3 h-3 text-terminal-muted pointer-events-none" />
        </div>
      </div>

      <div className="w-px h-6 bg-terminal-border" />

      {/* Date range */}
      <div className="flex items-center gap-2">
        <span className="text-xs font-mono text-terminal-muted uppercase tracking-wider">From</span>
        <input
          type="date"
          value={dateStart}
          onChange={e => onDateChange('start', e.target.value)}
          className="input-field text-xs py-1.5"
        />
        <span className="text-xs font-mono text-terminal-muted">to</span>
        <input
          type="date"
          value={dateEnd}
          onChange={e => onDateChange('end', e.target.value)}
          className="input-field text-xs py-1.5"
        />
        {(dateStart || dateEnd) && (
          <button
            onClick={clearDates}
            className="text-xs font-mono text-terminal-muted hover:text-terminal-red transition-colors"
          >
            ✕ Clear
          </button>
        )}
      </div>

      <div className="ml-auto flex items-center gap-4">
        <span className="text-xs font-mono text-terminal-dim">
          {new Date().toLocaleDateString('en-AU', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}
        </span>

        {/* Theme toggle */}
        {themeButton('w-7 h-7')}
      </div>
    </header>

    {/* ── Phone top bar: page name, and filters that fold away ────────────── */}
    <header className="lg:hidden bg-terminal-surface border-b border-terminal-border sticky top-0 z-10 pt-[env(safe-area-inset-top)]">
      <div className="h-12 flex items-center gap-2 pl-4 pr-3">
        <h1 className="flex-1 min-w-0 text-base font-mono font-semibold text-terminal-text truncate">{pageLabel(location.pathname)}</h1>
        <button
          onClick={() => setFiltersOpen(o => !o)}
          aria-expanded={filtersOpen}
          className={`flex items-center gap-1.5 h-9 px-3 rounded-lg border text-xs font-mono transition-colors ${
            filtering ? 'border-terminal-green text-terminal-green font-semibold' : 'border-terminal-border text-terminal-muted'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          {filtering ? 'Filters on' : 'Filters'}
          <ChevronDown className={`w-3 h-3 transition-transform ${filtersOpen ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {filtersOpen && (
        <div className="px-3 pb-3 space-y-2">
          <label className="block">
            <span className="block text-[10px] font-mono text-terminal-muted uppercase tracking-wider mb-1">Account</span>
            <div className="relative">
              <select
                value={account}
                onChange={e => onAccountChange(e.target.value)}
                className="select-field w-full pr-8 text-sm appearance-none"
              >
                <option value="All">All Accounts</option>
                {accounts.map(a => (
                  <option key={a.id} value={a.name}>{a.name}</option>
                ))}
              </select>
              <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-terminal-muted pointer-events-none" />
            </div>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block min-w-0">
              <span className="block text-[10px] font-mono text-terminal-muted uppercase tracking-wider mb-1">From</span>
              <input type="date" value={dateStart} onChange={e => onDateChange('start', e.target.value)} className="input-field w-full min-w-0 text-sm" />
            </label>
            <label className="block min-w-0">
              <span className="block text-[10px] font-mono text-terminal-muted uppercase tracking-wider mb-1">To</span>
              <input type="date" value={dateEnd} onChange={e => onDateChange('end', e.target.value)} className="input-field w-full min-w-0 text-sm" />
            </label>
          </div>
          <div className="flex items-center justify-between">
            <button onClick={() => { clearDates(); onAccountChange('All'); }} disabled={!filtering} className="text-xs font-mono text-terminal-muted disabled:opacity-40 underline underline-offset-2">
              Clear filters
            </button>
            <button onClick={() => setFiltersOpen(false)} className="btn-ghost py-1.5 px-3 text-xs">Done</button>
          </div>
        </div>
      )}
    </header>
    </>
  );
}

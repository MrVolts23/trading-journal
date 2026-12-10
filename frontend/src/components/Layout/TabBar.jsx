import { NavLink, useLocation } from 'react-router-dom';
import { Menu, LayoutDashboard, Calendar, TableProperties, BookOpen } from 'lucide-react';

// Phone only: the four screens Mike opens most, one thumb away, plus the full menu.
// The desktop app never shows this (it has the sidebar).
const TABS = [
  { to: '/',         label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/calendar', label: 'Calendar',  icon: Calendar },
  { to: '/trades',   label: 'Trades',    icon: TableProperties },
  { to: '/journal',  label: 'Journal',   icon: BookOpen },
];

// The current tab is marked three ways (bar on top, brighter text, heavier weight), never by colour alone.
const tabClass = (active) =>
  `relative flex flex-col items-center justify-center gap-1 landscape:gap-0 min-w-0 text-[10px] font-mono transition-colors ${
    active ? 'text-terminal-green font-semibold' : 'text-terminal-muted active:text-terminal-text'
  }`;
const Marker = ({ active }) =>
  active ? <span className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full bg-terminal-green" aria-hidden="true" /> : null;

export default function TabBar({ onMenu, menuOpen }) {
  const { pathname } = useLocation();
  const onATab = TABS.some(t => (t.end ? pathname === t.to : pathname === t.to || pathname.startsWith(t.to + '/')));
  const menuActive = menuOpen || !onATab; // every other page is reached through the menu

  return (
    <nav aria-label="Main" className="lg:hidden flex-shrink-0 bg-terminal-surface border-t border-terminal-border pb-[env(safe-area-inset-bottom)]">
      <div className="grid grid-cols-5 h-14 landscape:h-11">
        <button onClick={onMenu} aria-label="Open the full menu" className={tabClass(menuActive)}>
          <Marker active={menuActive} />
          <Menu className="w-5 h-5" />
          <span className="landscape:hidden">Menu</span>
        </button>
        {TABS.map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} className={({ isActive }) => tabClass(isActive && !menuOpen)}>
            {({ isActive }) => (
              <>
                <Marker active={isActive && !menuOpen} />
                <Icon className="w-5 h-5" />
                <span className="landscape:hidden truncate max-w-full px-1">{label}</span>
              </>
            )}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}

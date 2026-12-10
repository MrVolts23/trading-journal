import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import Sidebar from './Sidebar';
import TopNav from './TopNav';
import TabBar from './TabBar';
import { scrollMainToTop } from '../../lib/phone';

export default function Layout() {
  const [account, setAccount] = useState('All');
  const [dateStart, setDateStart] = useState('');
  const [dateEnd, setDateEnd] = useState('');
  // Phone only: the sidebar is a drawer that slides in over the page. On desktop it is always there.
  const [navOpen, setNavOpen] = useState(false);
  const location = useLocation();

  useEffect(() => { setNavOpen(false); scrollMainToTop(); }, [location.pathname]); // picking a page closes the drawer; a new page starts at its top

  const handleDateChange = (which, val) => {
    if (which === 'start') setDateStart(val);
    else setDateEnd(val);
  };

  const filters = { account, dateStart, dateEnd };

  return (
    <div className="app-shell flex overflow-hidden bg-terminal-bg">
      {navOpen && <div className="fixed inset-0 z-30 bg-black/60 lg:hidden" onClick={() => setNavOpen(false)} aria-hidden="true" />}
      <Sidebar open={navOpen} onClose={() => setNavOpen(false)} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <TopNav
          account={account}
          onAccountChange={setAccount}
          dateStart={dateStart}
          dateEnd={dateEnd}
          onDateChange={handleDateChange}
        />
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <main className="flex-1 min-w-0 overflow-auto">
            <Outlet context={filters} />
          </main>
        </div>
        <TabBar onMenu={() => setNavOpen(true)} menuOpen={navOpen} />
      </div>
    </div>
  );
}

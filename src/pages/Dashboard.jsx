import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { LayoutDashboard, Inbox, Receipt, Route as RouteIcon, Car, UserRound, Users, CalendarRange, Wallet, Undo2, BarChart3, Bell, Settings, Menu, X, LogOut } from 'lucide-react';
import OwnerBookingDetail from '../components/OwnerBookingDetail.jsx';
import { Overview, BookingsView, CalendarView, CustomersView, FleetView, PaymentsView, RefundsView, ReportsView, NotificationsView, SettingsView } from './OwnerViews.jsx';
import { getToken, ownerLogout } from '../services/ownerApi.js';
import { BRAND } from '../config.js';

const NAV = [
  ['overview', 'Overview', LayoutDashboard], ['requests', 'Booking requests', Inbox], ['quotes', 'Quote management', Receipt, ['quoted', 'accepted']], ['trips', 'Upcoming trips', RouteIcon, ['confirmed', 'active']],
  ['customers', 'Customers', Users], ['fleet', 'Vehicles', Car], ['drivers', 'Drivers', UserRound], ['calendar', 'Reservations', CalendarRange],
  ['payments', 'Payments', Wallet], ['refunds', 'Refunds', Undo2], ['reports', 'Reports', BarChart3], ['notifications', 'Notifications', Bell], ['settings', 'Settings', Settings],
];

// The owner dashboard shows REAL data from the API. Without a login token it sends you to the login page.
export default function Dashboard() { return getToken() ? <Inner /> : <Navigate to="/owner/login" replace />; }

function Inner() {
  const nav = useNavigate();
  const [view, setView] = useState('overview'), [open, setOpen] = useState(false), [sel, setSel] = useState(null), [tick, setTick] = useState(0);
  const item = NAV.find((n) => n[0] === view);
  const go = (k) => { setView(k); setOpen(false); };
  const refresh = () => setTick((t) => t + 1);
  const body = () => {
    switch (view) {
      case 'overview': return <Overview go={go} />;
      case 'requests': return <BookingsView onOpen={setSel} />;
      case 'quotes': case 'trips': return <BookingsView preset={item[3]} onOpen={setSel} />;
      case 'customers': return <CustomersView onOpen={setSel} />;
      case 'fleet': return <FleetView kind="vehicles" />;
      case 'drivers': return <FleetView kind="drivers" />;
      case 'calendar': return <CalendarView onOpen={setSel} />;
      case 'payments': return <PaymentsView onOpen={setSel} />;
      case 'refunds': return <RefundsView onOpen={setSel} />;
      case 'reports': return <ReportsView />;
      case 'notifications': return <NotificationsView />;
      default: return <SettingsView />;
    }
  };
  return (
    <div className="dash">
      <aside className={'side' + (open ? ' open' : '')} aria-label="Owner navigation">
        <Link to="/" className="brand">{BRAND.name}</Link>
        <nav>{NAV.map(([k, l, Icon]) => <button key={k} className={view === k ? 'on' : ''} aria-current={view === k ? 'page' : undefined} onClick={() => go(k)}><Icon size={18} aria-hidden="true" />{l}</button>)}
          <button onClick={() => { ownerLogout(); nav('/owner/login'); }}><LogOut size={18} aria-hidden="true" />Log out</button></nav>
      </aside>
      <div className="dash-main">
        <div className="topbar">
          <button className="icon-btn side-toggle" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? <X size={22} /> : <Menu size={22} />}</button>
          <h1>{item[1]}</h1>
        </div>
        <div className="dash-body" key={view + tick}>{body()}</div>
      </div>
      {sel && <OwnerBookingDetail id={sel} onClose={() => setSel(null)} onChanged={refresh} />}
    </div>
  );
}

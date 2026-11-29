import { BrowserRouter as Router, Routes, Route, Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { GoogleOAuthProvider } from '@react-oauth/google';
import Home from './pages/Home';
import Layout from './pages/Layout';
import About from './pages/About';
import Faq from './pages/Faq';
import Feedback from './pages/Feedback';
import Terms from './pages/Terms';
import Privacy from './pages/Privacy';
import Login from './pages/Login';
import Signup from './pages/Signup';
import Welcome from './pages/Welcome';
import SiteFooter from './components/SiteFooter';
import LoadingModal from './components/LoadingModal';
import ConfirmModal from './components/ConfirmModal';
import ThemeToggle from './components/ThemeToggle';
import CookieConsent from './components/CookieConsent';
import SystemErrorBoundary from './components/SystemErrorBoundary';
import ApiAvailabilityGate from './components/ApiAvailabilityGate';
import AuthApiGuard from './components/AuthApiGuard';
import NotFound from './pages/NotFound';
import { AuthProvider, useAuth } from './utils/auth';
import { apiRequest } from './utils/api';
import { SPOTLIGHT_ENABLED } from './data/features';
import './App.css';

const Spotlight = lazy(() => import('./pages/Spotlight'));
const Photobooth = lazy(() => import('./pages/Photobooth'));
const EditPage = lazy(() => import('./pages/EditPage'));
const MyGallery = lazy(() => import('./pages/MyGallery'));
const EventTicketsPage = lazy(() => import('./pages/EventTicketsPage'));
const EventHostListPage = lazy(() => import('./pages/events/host/EventHostListPage'));
const EventHostDetailPage = lazy(() => import('./pages/events/host/EventHostDetailPage'));
const EventHostCreatePage = lazy(() => import('./pages/events/host/EventHostCreatePage'));
const EventHostEditPage = lazy(() => import('./pages/events/host/EventHostEditPage'));
const EventEditor = lazy(() => import('./pages/events/host/EventEditor'));
const EventGuestShell = lazy(() => import('./pages/events/guest/EventGuestShell'));
const EventPublic = lazy(() => import('./pages/events/guest/EventPublic'));
const EventLayouts = lazy(() => import('./pages/events/guest/EventLayouts'));
const EventPhotobooth = lazy(() => import('./pages/events/guest/EventPhotobooth'));
const AdminLogin = lazy(() => import('./pages/AdminLogin'));
const AdminShell = lazy(() => import('./pages/AdminShell'));
const AdminOverview = lazy(() => import('./pages/AdminOverview'));
const AdminUsers = lazy(() => import('./pages/AdminUsers'));
const AdminEvents = lazy(() => import('./pages/AdminEvents'));
const AdminPayments = lazy(() => import('./pages/AdminPayments'));
const AdminSettings = lazy(() => import('./pages/AdminSettings'));
const AdminSpotlight = lazy(() => import('./pages/AdminSpotlight'));
const AdminFeedback = lazy(() => import('./pages/AdminFeedback'));

function RouteFallback() {
  return (
    <div className="route-fallback" role="status" aria-live="polite">
      Loading…
    </div>
  );
}

const NAV_LINKS = [
  { to: '/', label: 'Home' },
  ...(SPOTLIGHT_ENABLED ? [{ to: '/spotlight', label: 'Spotlight' }] : []),
  { to: '/layouts', label: 'Layouts' },
  { to: '/about', label: 'About' },
  { to: '/faq', label: 'FAQ' },
];

const googleClientId = process.env.REACT_APP_GOOGLE_CLIENT_ID || '';
const THEME_FADE_MS = 450;

function App() {
  const [theme, setTheme] = useState('dark');
  const fadeTimerRef = useRef(null);

  const toggleTheme = () => {
    const nextTheme = theme === 'light' ? 'dark' : 'light';
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (reduceMotion) {
      setTheme(nextTheme);
      return;
    }

    if (document.startViewTransition) {
      document.startViewTransition(() => {
        flushSync(() => setTheme(nextTheme));
      });
      return;
    }

    const root = document.documentElement;
    root.classList.add('theme-fading');
    clearTimeout(fadeTimerRef.current);
    fadeTimerRef.current = setTimeout(() => root.classList.remove('theme-fading'), THEME_FADE_MS);
    setTheme(nextTheme);
  };
  const navProps = { theme, toggleTheme };

  return (
    <GoogleOAuthProvider clientId={googleClientId || 'missing-client-id'}>
      <AuthProvider>
        <Router>
          <SystemErrorBoundary>
            <ApiAvailabilityGate>
              <AuthApiGuard>
              <div className="App" data-theme={theme}>
                <LoadingModal />
                <Suspense fallback={<RouteFallback />}>
                <Routes>
                  <Route path="/" element={<SitePage className="page-home" {...navProps}><Home /></SitePage>} />
                  <Route
                    path="/spotlight"
                    element={
                      SPOTLIGHT_ENABLED
                        ? <SitePage className="page-spotlight" {...navProps}><Spotlight /></SitePage>
                        : <Navigate to="/" replace />
                    }
                  />
                  <Route path="/photobooth" element={
                    <div className="page-photobooth-wrapper page-fade">
                      <Photobooth theme={theme} toggleTheme={toggleTheme} />
                    </div>
                  } />
                  <Route path="/layouts" element={<SitePage className="page-layout" {...navProps}><Layout /></SitePage>} />
                  <Route path="/about" element={<SitePage className="page-about" {...navProps}><About /></SitePage>} />
                  <Route path="/faq" element={<SitePage className="page-faq" {...navProps}><Faq /></SitePage>} />
                  <Route path="/feedback" element={<SitePage className="page-home" {...navProps}><Feedback /></SitePage>} />
                  <Route path="/terms" element={<SitePage className="page-legal" {...navProps}><Terms /></SitePage>} />
                  <Route path="/privacy" element={<SitePage className="page-legal" {...navProps}><Privacy /></SitePage>} />
                  <Route path="/login" element={<SitePage className="page-home" {...navProps}><Login /></SitePage>} />
                  <Route path="/signup" element={<SitePage className="page-home" {...navProps}><Signup /></SitePage>} />
                  <Route path="/welcome" element={<SitePage className="page-home" {...navProps}><Welcome /></SitePage>} />
                  <Route path="/gallery" element={<SitePage className="page-home" {...navProps}><MyGallery /></SitePage>} />
                  <Route path="/tickets" element={<SitePage className="page-home" {...navProps}><EventTicketsPage /></SitePage>} />
                  {/* Host event management (logged-in customer) */}
                  <Route path="/events" element={<SitePage className="page-home" {...navProps}><EventHostListPage /></SitePage>} />
                  <Route path="/events/new" element={<SitePage className="page-home" {...navProps}><EventHostCreatePage /></SitePage>} />
                  <Route path="/events/:id/edit" element={<SitePage className="page-home" {...navProps}><EventHostEditPage /></SitePage>} />
                  <Route path="/events/:id/strips/:stripId/edit" element={<SitePage className="page-home" {...navProps}><EventEditor /></SitePage>} />
                  <Route path="/events/:id" element={<SitePage className="page-home" {...navProps}><EventHostDetailPage /></SitePage>} />

                  {/* Guest event flow — own shell + pages (not site navbar / normal booth) */}
                  <Route path="/e/:code" element={<EventGuestShell />}>
                    <Route index element={<EventPublic />} />
                    <Route path="layouts" element={<div className="page-layout"><EventLayouts /></div>} />
                    <Route path="photobooth" element={
                      <div className="page-event-photobooth-wrapper">
                        <EventPhotobooth />
                      </div>
                    } />
                    <Route path="editor" element={<Navigate to="../photobooth" replace />} />
                  </Route>

                  <Route path="/editor" element={<div className="page-fade"><EditPage /></div>} />
                  <Route path="/admin/login" element={<div className="page-fade"><AdminLogin /></div>} />
                  <Route path="/admin" element={<AdminShell {...navProps} />}>
                    <Route index element={<AdminOverview />} />
                    <Route path="users" element={<AdminUsers />} />
                    <Route path="strips" element={<Navigate to="/admin" replace />} />
                    <Route path="spotlight" element={<AdminSpotlight />} />
                    <Route path="feedback" element={<AdminFeedback />} />
                    <Route path="events" element={<AdminEvents />} />
                    <Route path="payments" element={<AdminPayments />} />
                    <Route path="settings" element={<AdminSettings />} />
                  </Route>
                  <Route path="*" element={<NotFound />} />
                </Routes>
                </Suspense>
                <CookieConsent />
              </div>
              </AuthApiGuard>
            </ApiAvailabilityGate>
          </SystemErrorBoundary>
        </Router>
      </AuthProvider>
    </GoogleOAuthProvider>
  );
}

function SitePage({ className, theme, toggleTheme, children }) {
  const location = useLocation();

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [location.pathname]);

  return (
    <div className={`site-page ${className}`}>
      <AppNavbar theme={theme} toggleTheme={toggleTheme} />
      <div key={location.pathname} className="page-fade">
        {children}
      </div>
      <SiteFooter />
    </div>
  );
}

function AppNavbar({ theme, toggleTheme }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, isAuthenticated, isCustomer, isAdmin, logout, loading } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [tickets, setTickets] = useState(null);
  const profileRef = useRef(null);
  const profileName = user?.displayName || user?.email || 'Account';
  const profileInitial = String(profileName).trim().charAt(0).toUpperCase() || 'A';

  useEffect(() => {
    setMenuOpen(false);
    setProfileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen && !profileOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        setProfileOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen, profileOpen]);

  useEffect(() => {
    if (!isAuthenticated || !isCustomer) {
      setTickets(null);
      return undefined;
    }
    let cancelled = false;
    (async () => {
      try {
        const data = await apiRequest('/api/tickets', { silent: true });
        if (!cancelled) setTickets(Number(data.tickets || 0));
      } catch {
        if (!cancelled) setTickets(null);
      }
    })();
    return () => { cancelled = true; };
  }, [isAuthenticated, isCustomer, location.pathname]);

  useEffect(() => {
    if (!profileOpen) return undefined;
    const onPointerDown = (event) => {
      if (!profileRef.current?.contains(event.target)) setProfileOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [profileOpen]);

  const links = NAV_LINKS;

  return (
    <header className={`navbar${menuOpen ? ' is-menu-open' : ''}`}>
      <Link to="/" className="logo">
        <span className="logo-text">Photobothus</span>
      </Link>

      <div className={`nav-menu${menuOpen ? ' is-open' : ''}`} id="site-nav-menu">
        <nav className="nav-links">
          {links.map(({ to, label }) => (
            <Link
              key={to}
              to={to}
              className={location.pathname === to ? 'active' : ''}
            >
              {label}
            </Link>
          ))}
          {!loading && isAuthenticated && isAdmin && <Link to="/admin">Admin</Link>}
        </nav>

        <div className="nav-actions">
          {!loading && (
            isAuthenticated ? (
              <>
                {isCustomer && tickets != null && (
                  <Link
                    to="/tickets"
                    className="nav-tickets"
                    title="Buy event tickets"
                  >
                    <span className="nav-tickets-count">{tickets}</span>
                    <span className="nav-tickets-label">{tickets === 1 ? 'ticket' : 'tickets'}</span>
                  </Link>
                )}
                <div className="nav-profile" ref={profileRef}>
                  <button
                    type="button"
                    className={`nav-profile-btn${profileOpen ? ' is-open' : ''}`}
                    aria-expanded={profileOpen}
                    aria-haspopup="menu"
                    onClick={() => setProfileOpen((open) => !open)}
                  >
                    {user?.avatarUrl ? (
                      <img className="nav-profile-avatar" src={user.avatarUrl} alt="" />
                    ) : (
                      <span className="nav-profile-avatar nav-profile-avatar-fallback" aria-hidden="true">
                        {profileInitial}
                      </span>
                    )}
                    <span className="nav-profile-copy">
                      <span className="nav-profile-name">{profileName}</span>
                      <span className="nav-profile-hint">Signed in with Google</span>
                    </span>
                    <span className="nav-profile-caret" aria-hidden="true">▾</span>
                  </button>
                  {profileOpen && (
                    <div className="nav-profile-menu" role="menu">
                      <p className="nav-profile-menu-email">{user?.email}</p>
                      {isCustomer && (
                        <>
                          <Link to="/events" role="menuitem" onClick={() => setProfileOpen(false)}>
                            Event Dashboard
                          </Link>
                          <Link to="/gallery" role="menuitem" onClick={() => setProfileOpen(false)}>
                            Gallery
                          </Link>
                        </>
                      )}
                      {isAdmin && (
                        <Link to="/admin" role="menuitem" onClick={() => setProfileOpen(false)}>
                          Admin
                        </Link>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setProfileOpen(false);
                          setConfirmLogout(true);
                        }}
                      >
                        Log out
                      </button>
                    </div>
                  )}
                </div>
                {confirmLogout && (
                  <ConfirmModal
                    title="Log out?"
                    message="Are you sure?"
                    confirmLabel="Log out"
                    onCancel={() => setConfirmLogout(false)}
                    onConfirm={() => {
                      setConfirmLogout(false);
                      logout();
                      navigate('/');
                    }}
                  />
                )}
              </>
            ) : (
              <>
                <Link
                  to="/login"
                  className={`nav-login${location.pathname === '/login' ? ' active' : ''}`}
                >
                  Log in
                </Link>
                <Link to="/signup" className="nav-signup">Sign up</Link>
              </>
            )
          )}

          <ThemeToggle theme={theme} toggleTheme={toggleTheme} className="nav-desktop-only" />
        </div>
      </div>

      <div className="nav-mobile-tools">
        <ThemeToggle theme={theme} toggleTheme={toggleTheme} />
        <button
          type="button"
          className="nav-burger"
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={menuOpen}
          aria-controls="site-nav-menu"
          onClick={() => setMenuOpen((open) => !open)}
        >
          <span className="nav-burger-line" />
          <span className="nav-burger-line" />
          <span className="nav-burger-line" />
        </button>
      </div>

      {menuOpen && <div className="nav-backdrop" onClick={() => setMenuOpen(false)} aria-hidden="true" />}
    </header>
  );
}

export default App;

import {StrictMode, Suspense, lazy} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import ErrorBoundary, {refreshForNewVersion} from './components/ErrorBoundary.tsx';
import './index.css';

// The portals load on their own, so visitors never download them.
const AdminPortal = lazy(() => import('./components/AdminPortal.tsx'));
const OrganizerPortal = lazy(() => import('./components/organizer/OrganizerPortal.tsx'));

// A page file that is gone because a new version went live: refresh once.
window.addEventListener('vite:preloadError', (e) => {
  if (refreshForNewVersion('ChunkLoadError')) e.preventDefault();
});

const path = window.location.pathname;
const isAdminRoute = path.startsWith('/admin');
// /organizer… is the portal; /organizers… stays the public organiser pages.
const isOrganizerRoute = /^\/organizer(\/|$)/.test(path);

const portalLoading = (
  <div style={{ minHeight: '100vh', background: '#000' }} />
);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
    {isAdminRoute ? (
      <Suspense fallback={portalLoading}>
        <AdminPortal />
      </Suspense>
    ) : isOrganizerRoute ? (
      <Suspense fallback={portalLoading}>
        <OrganizerPortal />
      </Suspense>
    ) : (
      <App />
    )}
    </ErrorBoundary>
  </StrictMode>,
);

import React from 'react';

const CHUNK = /dynamically imported module|module script failed|error loading dynamically|Unable to preload|ChunkLoadError/i;

/** A new version went live while this tab was open, so an old file is gone:
 *  one refresh brings the new one. True if a refresh is on its way. */
export function refreshForNewVersion(message: string): boolean {
  if (!CHUNK.test(message)) return false;
  try {
    const last = Number(sessionStorage.getItem('jazba-refreshed')) || 0;
    if (Date.now() - last < 60000) return false;
    sessionStorage.setItem('jazba-refreshed', String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}

export function reportCrash(error: unknown, stack = ''): void {
  if (/^(localhost|127\.)/.test(location.hostname)) return;
  const e = error as Error;
  fetch('/api/client-error', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    keepalive: true,
    body: JSON.stringify({ message: String(e?.message || error), stack: `${e?.stack || ''}\n${stack}`.slice(0, 2000), page: location.pathname }),
  }).catch(() => undefined);
}

interface Props { children: React.ReactNode; /** A new value (the address) tries again. */ resetKey?: string }

/** A crash shows a way on instead of a blank page, and the team is told. */
export default class ErrorBoundary extends React.Component<Props, { failed: boolean; refreshing: boolean }> {
  declare props: Props;
  declare setState: (s: { failed: boolean; refreshing: boolean }) => void;
  state = { failed: false, refreshing: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    if (refreshForNewVersion(String(error?.message))) return this.setState({ failed: true, refreshing: true });
    if (!CHUNK.test(String(error?.message))) reportCrash(error, info.componentStack || '');
  }

  componentDidUpdate(prev: Props) {
    if (prev.resetKey !== this.props.resetKey && this.state.failed) this.setState({ failed: false, refreshing: false });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    if (this.state.refreshing) return <div style={{ minHeight: '60vh' }} />;
    return (
      <div className="min-h-[60vh] bg-white text-black flex items-center justify-center px-6 text-center">
        <div className="max-w-md">
          <h1 className="font-display font-bold text-2xl">Something went wrong</h1>
          <p className="text-sm text-[#666] mt-3 leading-relaxed">This page didn’t load properly. Please refresh it. If you were paying, check your email first: your tickets arrive there.</p>
          <button type="button" onClick={() => window.location.reload()} className="mt-6 bg-black text-white font-bold text-sm px-6 py-3.5 cursor-pointer hover:bg-neutral-800 transition-colors">Refresh the page</button>
        </div>
      </div>
    );
  }
}

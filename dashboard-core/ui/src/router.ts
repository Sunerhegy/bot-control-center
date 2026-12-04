// Minimaler Hash-Router: #/  #/game/:g  #/game/:g/:acc/:tab  #/einrichtung/:g  #/alerts  #/setup
import { useEffect, useState } from 'react';

export interface Route { page: 'start' | 'game' | 'account' | 'alerts' | 'setup' | 'wizard'; game?: string; account?: string; tab?: string }

export function parse(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] === 'game' && parts[1] && parts[2]) return { page: 'account', game: parts[1], account: parts[2], tab: parts[3] };
  if (parts[0] === 'game' && parts[1]) return { page: 'game', game: parts[1] };
  if (parts[0] === 'einrichtung' && parts[1]) return { page: 'wizard', game: parts[1] };
  if (parts[0] === 'alerts') return { page: 'alerts' };
  if (parts[0] === 'setup') return { page: 'setup' };
  return { page: 'start' };
}

export function href(r: Route): string {
  const e = encodeURIComponent;
  switch (r.page) {
    case 'game': return `#/game/${e(r.game!)}`;
    case 'account': return `#/game/${e(r.game!)}/${e(r.account!)}${r.tab ? `/${e(r.tab)}` : ''}`;
    case 'wizard': return `#/einrichtung/${e(r.game!)}`;
    case 'alerts': return '#/alerts';
    case 'setup': return '#/setup';
    default: return '#/';
  }
}

export function go(r: Route) { location.hash = href(r); }

export function useRoute(): Route {
  const [r, setR] = useState(() => parse(location.hash));
  useEffect(() => {
    const on = () => setR(parse(location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return r;
}

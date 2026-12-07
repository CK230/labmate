import { useEffect, useState } from 'react';

export const PAGES = ['plan', 'assistant', 'code', 'versions', 'review'] as const;
export type Page = (typeof PAGES)[number];

export type Route =
  | { page: 'home' }
  | { page: Page; experimentId: string; detailId?: string };

export const pageTitles: Record<Page, string> = {
  plan: '实验方案',
  assistant: '提问与调整',
  code: '代码分析',
  versions: '方案版本',
  review: '实验总结',
};

const isPage = (value: string): value is Page => (PAGES as readonly string[]).includes(value);

export function parseHash(hash: string): Route {
  const segments = hash.replace(/^#/, '').split('/').filter(Boolean).map(segment => {
    try { return decodeURIComponent(segment); } catch { return segment; }
  });
  if (segments[0] !== 'experiments' || !segments[1]) return { page: 'home' };
  const experimentId = segments[1];
  if (segments.length < 3) return { page: 'plan', experimentId };
  if (!isPage(segments[2])) return { page: 'home' };
  return segments[3] ? { page: segments[2], experimentId, detailId: segments[3] } : { page: segments[2], experimentId };
}

export function experimentPath(id: string, page: Page = 'plan', detail?: string | number): string {
  const base = `/experiments/${encodeURIComponent(id)}/${page}`;
  return detail === undefined || detail === null || detail === '' ? base : `${base}/${encodeURIComponent(String(detail))}`;
}

export function navigate(path: string): void {
  const next = path.startsWith('#') ? path : `#${path}`;
  if (window.location.hash === next) {
    window.dispatchEvent(new Event('hashchange'));
    return;
  }
  window.location.hash = next;
}

export function useRoute(): Route {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return parseHash(hash);
}

import type { Location } from 'react-router-dom';

/**
 * Where to go once signed in. A sign-in link carries the page it was on in the router's
 * location state. Email sign-in never leaves the app, so that is enough for it. Google and
 * GitHub do leave, and always come back to the home page (the one address Supabase is
 * certain to allow), so for those the page is also put in sessionStorage, which lasts as
 * long as the tab and is not shared with others.
 */
const KEY = 'cip-return-to';

/** The page a sign-in link was followed from, or the home page. */
export function returnPath(location: Pick<Location, 'state'>): string {
  const from = (location.state as { from?: unknown } | null)?.from;
  return isLocalPath(from) ? from : '/';
}

/** A path within this site. `//host` would be another one. */
function isLocalPath(path: unknown): path is string {
  return typeof path === 'string' && /^\/(?![/\\])/.test(path);
}

/** Set, or with '/' forget, the page to go to after a trip to Google or GitHub. */
export function rememberReturn(path: string): void {
  try {
    if (path === '/') sessionStorage.removeItem(KEY);
    else sessionStorage.setItem(KEY, path);
  } catch {
    // Storage is blocked: signing in still works, and ends on the home page.
  }
}

/** The remembered page, once: it is forgotten as it is read. */
export function takeReturn(): string | null {
  try {
    const path = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return isLocalPath(path) ? path : null;
  } catch {
    return null;
  }
}

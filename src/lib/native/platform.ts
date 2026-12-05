import { Capacitor } from '@capacitor/core';

export const isNativeApp = (): boolean => Capacitor.isNativePlatform();

/** A native local origin is never a usable invitation for another person. */
export function publicAppOrigin(): string {
  return isNativeApp() || typeof window === 'undefined'
    ? 'https://havenstudent.com' : window.location.origin;
}

/** Only explicit Haven routes may enter the bundled app from another app. */
export function nativeLinkPath(value: string): string | null {
  try {
    const url = new URL(value);
    const official = url.protocol === 'https:' && url.hostname === 'havenstudent.com' && !url.port;
    const custom = url.protocol === 'havenstudent:' && url.hostname === 'app' && !url.port;
    if ((!official && !custom) || url.username || url.password) return null;
    const path = url.pathname.replace(/\/$/, '') || '/';
    const publicRoutes = ['/join', '/notes-join', '/planner-join'];
    const authRoutes = ['/welcome', '/reset-password'];
    // Auth credentials use verified HTTPS links only, never an unverified custom scheme.
    if (!publicRoutes.includes(path) && !(official && authRoutes.includes(path))) return null;
    return `${path}/${url.search}${official && authRoutes.includes(path) ? url.hash : ''}`;
  } catch { return null; }
}

export function exportFilename(value: string): string {
  return value.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/^\.+/, '').slice(0, 160) || 'Haven';
}

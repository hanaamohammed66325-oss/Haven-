'use client';
import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { NOTES_ENABLED } from '@/lib/featureFlags';
export function OutsideNotes({ children }: { children: ReactNode }) {
  const path = usePathname()?.replace(/\/+$/, '');
  return path === '/havi-notes-preview/compare' || path === '/havi-notes-preview/showcase' || NOTES_ENABLED && (path === '/notes' || path === '/notes-preview' || path?.startsWith('/notes/')) ? null : children;
}

import type { ReactNode } from 'react';
import { useAuthStore } from '../stores/auth.ts';

/** Render children only when the current user holds every listed permission. */
export function PermissionGate({ perm, children, fallback = null }: { perm: string | string[]; children: ReactNode; fallback?: ReactNode }) {
  const hasPerm = useAuthStore((s) => s.hasPerm);
  const perms = Array.isArray(perm) ? perm : [perm];
  return <>{perms.every((p) => hasPerm(p)) ? children : fallback}</>;
}

export function useCan(perm: string | string[]): boolean {
  const hasPerm = useAuthStore((s) => s.hasPerm);
  const perms = Array.isArray(perm) ? perm : [perm];
  return perms.every((p) => hasPerm(p));
}

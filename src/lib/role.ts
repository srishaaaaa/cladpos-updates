import { useAdminAuthStore } from '../store/store'

/**
 * Admin-only actions (plans, settings, deleting, adjusting points...) refuse to run unless the signed-in portal user is
 * the admin. CLAD signs in with a shop password (not a database user), so this is enforced by the app; the database
 * itself cannot tell admin from staff.
 */
export function requireAdmin(): void {
  if (useAdminAuthStore.getState().role !== 'admin') throw new Error('Only the admin can do this.')
}

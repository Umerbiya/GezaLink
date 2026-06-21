import { UserRole } from '@kiraylink/database';

/**
 * Authenticated session context resolved from Supabase JWT app_metadata.
 * Shared across all workspaces for consistent type-safe session handling.
 */
export interface AuthSession {
  userId: string;
  role: UserRole;
  subCityId?: string;
}

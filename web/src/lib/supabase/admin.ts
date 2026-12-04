import "server-only";
import { createClient } from "@supabase/supabase-js";

// Service-role client — bypasses RLS entirely. Used in exactly two places:
//   * the Admins page Server Action, to call the Auth admin API (inviting
//     new admin logins);
//   * /api/mobile/container-photo, to store checklist photos for staff who
//     sign in by PIN — only after container_job_staff() has checked their
//     session token in SQL.
// Never use it for ordinary data access; the regular
// createSupabaseServerClient (which respects RLS under the caller's own
// session) covers everything else.
export function createSupabaseAdminClient() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

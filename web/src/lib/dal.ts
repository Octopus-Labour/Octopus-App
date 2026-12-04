import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "./supabase/server";

// Who is signed in, checked once per request.
//
// getClaims() verifies the session JWT locally against the project's
// published signing key (the project uses asymmetric ES256 keys), so unlike
// getUser() it doesn't make a round trip to Supabase Auth on every page.
// cache() means the layout and the page share one lookup per request
// instead of each doing their own.
const loadSession = cache(async () => {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (error || !claims?.sub) return null;

  const { data: profile } = await supabase
    .from("profiles")
    .select("id, full_name, role, active")
    .eq("auth_user_id", claims.sub)
    .single();

  const user = { id: claims.sub, email: typeof claims.email === "string" ? claims.email : undefined };
  return { user, profile };
});

export async function verifySession() {
  const session = await loadSession();
  if (!session) {
    redirect("/login");
  }

  const { user, profile } = session;
  if (!profile || !profile.active || profile.role === "staff") {
    // web dashboard is admin/operations only — staff use the mobile app
    redirect("/login");
  }

  return { user, profile };
}

// For Route Handlers (file exports, etc.) where a redirect isn't the right
// response — returns null instead of throwing/redirecting, so the caller
// can respond with a plain 401/403. Admin/superadmin only, not operations,
// since this backs financial exports (pay/billing).
export async function requireAdmin() {
  const session = await loadSession();
  if (!session) return null;

  const { user, profile } = session;
  if (!profile || !profile.active || profile.role === "staff" || profile.role === "operations") {
    return null;
  }

  return { user, profile };
}

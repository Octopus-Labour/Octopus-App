import "server-only";
import { cookies } from "next/headers";
import type { StateCode } from "@/lib/constants";
import { STATE_FILTER_COOKIE_NAME, parseStateFilter } from "./shared";

// The state picked in the sidebar switcher, or null for "All states".
export async function getStateFilter(): Promise<StateCode | null> {
  const cookieStore = await cookies();
  return parseStateFilter(cookieStore.get(STATE_FILTER_COOKIE_NAME)?.value);
}

type Supabase = Awaited<ReturnType<typeof import("@/lib/supabase/server").createSupabaseServerClient>>;

// Ids of the customers (by customers.state) or staff (by profiles.state,
// their home state) in a state — for filtering report rows that carry an id.
export async function idsInState(sb: Supabase, table: "customers" | "profiles", state: StateCode): Promise<Set<string>> {
  const { data, error } = await sb.from(table).select("id").eq("state", state);
  if (error) throw new Error(error.message);
  return new Set((data ?? []).map((r: { id: string }) => r.id));
}

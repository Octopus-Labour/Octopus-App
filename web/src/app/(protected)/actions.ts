"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { STATE_FILTER_COOKIE_NAME, parseStateFilter } from "@/lib/state/shared";

export async function logout() {
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut();
  redirect("/login");
}

// Sidebar state switcher. Empty (or anything unknown) means "All states".
export async function setStateFilter(state: string) {
  const cookieStore = await cookies();
  const value = parseStateFilter(state);
  if (value) {
    cookieStore.set(STATE_FILTER_COOKIE_NAME, value, { path: "/", maxAge: 31536000, sameSite: "lax" });
  } else {
    cookieStore.delete(STATE_FILTER_COOKIE_NAME);
  }
  // every page under the (protected) layout filters by it
  revalidatePath("/", "layout");
}

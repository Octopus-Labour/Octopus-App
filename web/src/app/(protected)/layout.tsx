import Link from "next/link";
import { cookies } from "next/headers";
import { verifySession } from "@/lib/dal";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { BrandLogo } from "@/lib/theme/BrandLogo";
import { CollapsibleSidebar } from "@/lib/settings/CollapsibleSidebar";
import { NOTIFICATIONS_COOKIE_NAME, parseNotificationsPref } from "@/lib/settings/shared";
import { NavDropdown } from "@/lib/nav/NavDropdown";
import { StateSwitcher } from "@/lib/state/StateSwitcher";
import { STATE_FILTER_COOKIE_NAME, parseStateFilter } from "@/lib/state/shared";
import { logout, setStateFilter } from "./actions";

export default async function ProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { profile } = await verifySession();
  const cookieStore = await cookies();
  const notificationsOn = parseNotificationsPref(cookieStore.get(NOTIFICATIONS_COOKIE_NAME)?.value);
  const stateFilter = parseStateFilter(cookieStore.get(STATE_FILTER_COOKIE_NAME)?.value);

  let hazardOpenCount = 0;
  let incidentOpenCount = 0;
  if (notificationsOn) {
    const supabase = await createSupabaseServerClient();
    // Badge counts follow the state filter (reports count by their site's state).
    const hazards = stateFilter
      ? supabase.from("hazard_reports").select("id, customers!inner(state)", { count: "exact", head: true }).eq("customers.state", stateFilter)
      : supabase.from("hazard_reports").select("id", { count: "exact", head: true });
    const incidents = stateFilter
      ? supabase.from("incident_reports").select("id, customers!inner(state)", { count: "exact", head: true }).eq("customers.state", stateFilter)
      : supabase.from("incident_reports").select("id", { count: "exact", head: true });
    const [{ count: hazardCount }, { count: incidentCount }] = await Promise.all([
      hazards.eq("status", "open"),
      incidents.eq("status", "open"),
    ]);
    hazardOpenCount = hazardCount ?? 0;
    incidentOpenCount = incidentCount ?? 0;
  }

  return (
    <div className="flex flex-1 min-h-full">
      <CollapsibleSidebar>
        <div className="flex items-center gap-2">
          <BrandLogo size={28} />
          <span className="text-sm font-semibold">Octopus Labour</span>
        </div>
        <div className="text-sm text-text-secondary">{profile.full_name}</div>
        <StateSwitcher current={stateFilter} action={setStateFilter} />
        <nav className="flex flex-col gap-2">
          <Link href="/overview" className="text-sm">
            Dashboard
          </Link>
          <NavDropdown
            label="Operations"
            items={[
              { href: "/dashboard", label: "Daily View" },
              { href: "/roster", label: "Roster" },
              {
                href: "/safety",
                label: "Safety",
                badge: (
                  <>
                    {hazardOpenCount > 0 && (
                      <Link
                        href="/safety?type=hazard&status=open"
                        title={`${hazardOpenCount} open hazard report${hazardOpenCount === 1 ? "" : "s"}`}
                        className="bg-danger-text text-bg text-xs rounded-full px-1.5 leading-5"
                      >
                        H {hazardOpenCount}
                      </Link>
                    )}
                    {incidentOpenCount > 0 && (
                      <Link
                        href="/safety?type=incident&status=open"
                        title={`${incidentOpenCount} open incident report${incidentOpenCount === 1 ? "" : "s"}`}
                        className="bg-danger-text text-bg text-xs rounded-full px-1.5 leading-5"
                      >
                        I {incidentOpenCount}
                      </Link>
                    )}
                  </>
                ),
              },
              { href: "/leave", label: "Leave" },
            ]}
          />
          <NavDropdown
            label="Records"
            items={[
              { href: "/customers", label: "Customers" },
              { href: "/staff", label: "Staff" },
              ...(profile.role !== "operations"
                ? [
                    {
                      label: "Billing",
                      children: [
                        { href: "/billing?view=customer", label: "Customer Invoicing" },
                        { href: "/billing?view=staff", label: "Staff Pays" },
                      ],
                    },
                  ]
                : []),
              ...(profile.role === "superadmin" ? [{ href: "/admins", label: "Admins" }] : []),
            ]}
          />
          <Link href="/settings" className="text-sm">
            Settings
          </Link>
        </nav>
        <div className="mt-auto flex flex-col gap-3">
          <form action={logout}>
            <button type="submit" className="text-sm text-text-secondary">
              Log out
            </button>
          </form>
        </div>
      </CollapsibleSidebar>
      <div className="flex-1 min-w-0 p-8">{children}</div>
    </div>
  );
}

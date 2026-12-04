import Link from "next/link";
import { verifySession } from "@/lib/dal";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getStateFilter } from "@/lib/state/server";
import { withState } from "@/lib/state/shared";
import { setStaffActive } from "./actions";

interface StaffRow {
  id: string;
  full_name: string;
  position: string | null;
  state: string | null;
  active: boolean;
  created_at: string;
}

interface ComplianceRow {
  profile_id: string;
  address: { street?: string; suburb?: string; state?: string; postcode?: string } | null;
  bank_bsb_encrypted: string | null;
  bank_account_number_encrypted: string | null;
  tax_type: string | null;
}

function isAddressComplete(addr: ComplianceRow["address"] | undefined) {
  return !!(addr && addr.street && addr.suburb && addr.state && addr.postcode);
}

function missingSections(row: ComplianceRow | undefined) {
  const missing: string[] = [];
  if (!isAddressComplete(row?.address)) missing.push("Address");
  if (!(row?.bank_bsb_encrypted && row?.bank_account_number_encrypted)) missing.push("Bank details");
  if (!row?.tax_type) missing.push("Tax details");
  return missing;
}

export default async function StaffPage({ searchParams }: { searchParams: Promise<{ pins?: string }> }) {
  const { profile: viewer } = await verifySession();
  const isAdmin = viewer.role === "admin" || viewer.role === "superadmin";
  const showPins = isAdmin && (await searchParams).pins === "show";
  const state = await getStateFilter();
  const supabase = await createSupabaseServerClient();
  let staffQuery = supabase
    .from("profiles")
    .select("id, full_name, position, state, active, created_at")
    .eq("role", "staff");
  // Staff with no home state yet still show, so they can be given one.
  if (state) staffQuery = staffQuery.or(`state.eq.${state},state.is.null`);
  const { data: staff, error: staffError } = await staffQuery.order("full_name").returns<StaffRow[]>();
  if (staffError) throw new Error(staffError.message);

  // staff_sensitive is RLS-gated to admin/superadmin only — operations
  // can't see it, so skip the compliance column entirely for them rather
  // than showing a misleading "everything missing" badge.
  let complianceByStaffId = new Map<string, ComplianceRow>();
  if (viewer.role !== "operations" && staff && staff.length > 0) {
    const { data: compliance } = await supabase
      .from("staff_sensitive")
      .select("profile_id, address, bank_bsb_encrypted, bank_account_number_encrypted, tax_type")
      .in(
        "profile_id",
        staff.map((s) => s.id)
      )
      .returns<ComplianceRow[]>();
    complianceByStaffId = new Map((compliance ?? []).map((c) => [c.profile_id, c]));
  }

  // PINs are only fetched when an admin clicks "Show PINs", so they aren't
  // in the page (or the audit log) on every visit. Admin-only RPC (0012).
  let pinByStaffId: Map<string, string> | null = null;
  if (showPins) {
    const { data: pins, error } = await supabase
      .rpc("admin_get_staff_pins", { p_profile_id: null });
    if (error) throw new Error(error.message);
    const rows = (pins ?? []) as { profile_id: string; pin: string }[];
    pinByStaffId = new Map(rows.map((p) => [p.profile_id, p.pin]));
  }

  const columnCount = 5 + (viewer.role !== "operations" ? 1 : 0) + (isAdmin ? 1 : 0);

  return (
    <div className="flex flex-col gap-8 max-w-3xl">
      <h1 className="text-lg font-semibold">{withState("Staff", state)}</h1>

      <Link
        href="/staff/new"
        className="bg-foreground text-bg rounded px-3 py-1.5 self-start text-sm"
      >
        + Add staff
      </Link>

      <table className="text-sm w-full">
        <thead>
          <tr className="text-left text-text-muted">
            <th className="font-normal pr-4">Name</th>
            <th className="font-normal pr-4">Position</th>
            <th className="font-normal pr-4">State</th>
            <th className="font-normal pr-4">Status</th>
            {viewer.role !== "operations" && <th className="font-normal pr-4">Compliance</th>}
            {isAdmin && (
              <th className="font-normal pr-4">
                PIN{" "}
                <Link href={showPins ? "/staff" : "/staff?pins=show"} className="text-xs text-text-secondary ml-1">
                  {showPins ? "Hide" : "Show PINs"}
                </Link>
              </th>
            )}
            <th />
          </tr>
        </thead>
        <tbody>
          {(staff ?? []).map((s) => (
            <tr key={s.id} className="border-t border-border">
              <td className="py-2 pr-4">{s.full_name}</td>
              <td className="py-2 pr-4">{s.position ?? "—"}</td>
              <td className="py-2 pr-4">
                {s.state ?? (
                  <Link href={`/staff/${s.id}`} className="text-xs text-warning-text" title="Set their home state on their page">
                    Not set
                  </Link>
                )}
              </td>
              <td className="py-2 pr-4">{s.active ? "Active" : "Inactive"}</td>
              {viewer.role !== "operations" && (
                <td className="py-2 pr-4">
                  <Link href={`/staff/${s.id}`} className="text-xs">
                    {(() => {
                      const missing = missingSections(complianceByStaffId.get(s.id));
                      return missing.length === 0 ? (
                        <span className="text-success-text">Complete</span>
                      ) : (
                        <span className="text-danger-text">Missing: {missing.join(", ")}</span>
                      );
                    })()}
                  </Link>
                </td>
              )}
              {isAdmin && (
                <td className="py-2 pr-4">
                  {!pinByStaffId ? (
                    <span className="font-mono tracking-widest text-text-muted">••••</span>
                  ) : pinByStaffId.has(s.id) ? (
                    <span className="font-mono tracking-widest">{pinByStaffId.get(s.id)}</span>
                  ) : (
                    <Link href={`/staff/${s.id}`} className="text-xs text-text-muted" title="No PIN set, or set before PINs could be viewed. Set one on their page.">
                      Not on file
                    </Link>
                  )}
                </td>
              )}
              <td className="py-2">
                <form action={setStaffActive.bind(null, s.id, !s.active)}>
                  <button type="submit" className="text-xs text-text-secondary">
                    {s.active ? "Deactivate" : "Reactivate"}
                  </button>
                </form>
              </td>
            </tr>
          ))}
          {(staff ?? []).length === 0 && (
            <tr>
              <td colSpan={columnCount} className="py-2 text-text-secondary">
                {state ? `No staff in ${state}.` : "No staff yet."}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

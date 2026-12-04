import Link from "next/link";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getStateFilter } from "@/lib/state/server";
import { emptyText, withState } from "@/lib/state/shared";
import { CustomerTable, type CustomerListRow } from "./CustomerTable";

export default async function CustomersPage() {
  const state = await getStateFilter();
  const supabase = await createSupabaseServerClient();
  let query = supabase.from("customers").select("id, name, address, operating_hours");
  if (state) query = query.eq("state", state);
  const { data: customers, error } = await query.order("name").returns<CustomerListRow[]>();
  if (error) throw new Error(error.message);

  return (
    <div className="flex flex-col gap-6 max-w-3xl">
      <h1 className="text-lg font-semibold">{withState("Customers", state)}</h1>

      <Link
        href="/customers/new"
        className="bg-foreground text-bg rounded px-3 py-1.5 self-start text-sm"
      >
        + Add customer
      </Link>

      <CustomerTable customers={customers ?? []} emptyText={emptyText("customers", state)} />
    </div>
  );
}

"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { DEFAULT_HOURLY_POSITIONS, STATES, isStateCode } from "@/lib/constants";

// customers.state is generated from address.state (0019), and every page
// filters by it, so it has to be one of the states we operate in.
function requireState(state: string) {
  if (!isStateCode(state)) throw new Error(`Choose a state (${STATES.join(", ")}).`);
  return state;
}

export async function addCustomer(formData: FormData) {
  const supabase = await createSupabaseServerClient();
  const state = requireState(String(formData.get("state") || ""));

  const { data: customer, error } = await supabase
    .from("customers")
    .insert({
      name: String(formData.get("name") || ""),
      address: {
        street: String(formData.get("street") || ""),
        suburb: String(formData.get("suburb") || ""),
        state,
        postcode: String(formData.get("postcode") || ""),
      },
      operating_hours: String(formData.get("operating_hours") || "") || null,
      ...contactFields({
        accountsEmail: String(formData.get("accounts_email") || ""),
        abn: String(formData.get("abn") || ""),
        dcManagerPhone: String(formData.get("dc_manager_phone") || ""),
        dcManagerEmail: String(formData.get("dc_manager_email") || ""),
      }),
    })
    .select("id")
    .single();

  if (error) throw new Error(error.message);

  // Every hourly pay lookup resolves to exactly one of these four keys, so
  // every customer needs all four from the start (rates start blank —
  // editable below — but the rows exist so none get missed).
  const { error: rateError } = await supabase.from("rate_cards").insert(
    DEFAULT_HOURLY_POSITIONS.map((position) => ({
      customer_id: customer.id,
      work_type: "hourly",
      position_or_type: position,
      size: null,
      charge_rate: null,
      pay_rate: null,
    }))
  );

  if (rateError) throw new Error(rateError.message);
  revalidatePath("/customers");
  redirect("/customers");
}

export interface CustomerContacts {
  accountsEmail: string;
  abn: string;
  dcManagerPhone: string;
  dcManagerEmail: string;
}

// Blank fields are stored as null. ABN is stored as digits only so it
// matches however it was typed ("12 345 678 901" or "12345678901").
function contactFields(c: CustomerContacts) {
  const blank = (v: string) => v.trim() || null;
  return {
    accounts_email: blank(c.accountsEmail),
    abn: blank(c.abn.replace(/\s/g, "")),
    dc_manager_phone: blank(c.dcManagerPhone),
    dc_manager_email: blank(c.dcManagerEmail),
  };
}

export async function updateCustomer(
  id: string,
  details: {
    name: string;
    address: { street: string; suburb: string; state: string; postcode: string };
    operatingHours: string | null;
  } & CustomerContacts
) {
  requireState(details.address.state);
  const supabase = await createSupabaseServerClient();

  const { error } = await supabase
    .from("customers")
    .update({
      name: details.name,
      address: details.address,
      operating_hours: details.operatingHours,
      ...contactFields(details),
    })
    .eq("id", id);

  if (error) throw new Error(error.message);
  revalidatePath("/customers");
  revalidatePath(`/customers/${id}`);
}

export async function addRateCard(formData: FormData) {
  const supabase = await createSupabaseServerClient();
  const workType = String(formData.get("work_type"));
  const size = String(formData.get("size") || "");
  const customerId = String(formData.get("customer_id"));

  const { error } = await supabase.from("rate_cards").insert({
    customer_id: customerId,
    work_type: workType,
    position_or_type: String(formData.get("position_or_type") || ""),
    size: workType === "container" ? size || null : null,
    charge_rate: Number(formData.get("charge_rate")) || null,
    pay_rate: Number(formData.get("pay_rate")) || null,
  });

  if (error) throw new Error(error.message);
  revalidatePath(`/customers/${customerId}`);
}

export async function updateRateCard(id: string, chargeRate: number | null, payRate: number | null) {
  const supabase = await createSupabaseServerClient();

  const { error } = await supabase
    .from("rate_cards")
    .update({ charge_rate: chargeRate, pay_rate: payRate })
    .eq("id", id);

  if (error) throw new Error(error.message);
  revalidatePath("/customers/[id]", "page");
}

export async function deleteRateCard(id: string) {
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("rate_cards").delete().eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/customers/[id]", "page");
}

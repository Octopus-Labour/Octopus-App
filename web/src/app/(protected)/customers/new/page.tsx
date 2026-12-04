import { STATES } from "@/lib/constants";
import { addCustomer } from "../actions";

export default function NewCustomerPage() {
  return (
    <div className="flex flex-col gap-6 max-w-md">
      <h1 className="text-lg font-semibold">Add customer</h1>

      <form action={addCustomer} className="flex flex-col gap-2 border border-border rounded p-4">
        <input
          name="name"
          placeholder="Name"
          required
          className="border border-border rounded px-2 py-1 bg-panel"
        />
        <input name="street" placeholder="Street" className="border border-border rounded px-2 py-1 bg-panel" />
        <div className="flex gap-2">
          <input
            name="suburb"
            placeholder="Suburb"
            className="border border-border rounded px-2 py-1 bg-panel flex-1"
          />
          <select name="state" required className="border border-border rounded px-2 py-1 bg-panel">
            <option value="">State</option>
            {STATES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <input
            name="postcode"
            placeholder="Postcode"
            className="border border-border rounded px-2 py-1 bg-panel w-24"
          />
        </div>
        <input
          name="operating_hours"
          placeholder="Operating hours (e.g. 7am-5pm)"
          className="border border-border rounded px-2 py-1 bg-panel"
        />

        <h2 className="text-sm font-medium mt-3">Billing &amp; contacts</h2>
        <input
          name="abn"
          placeholder="Company ABN"
          inputMode="numeric"
          pattern="\s*(\d\s*){11}"
          title="11 digits"
          className="border border-border rounded px-2 py-1 bg-panel"
        />
        <input
          name="accounts_email"
          type="email"
          placeholder="Accounts email"
          className="border border-border rounded px-2 py-1 bg-panel"
        />
        <input
          name="dc_manager_phone"
          type="tel"
          placeholder="DC Manager phone"
          className="border border-border rounded px-2 py-1 bg-panel"
        />
        <input
          name="dc_manager_email"
          type="email"
          placeholder="DC Manager email"
          className="border border-border rounded px-2 py-1 bg-panel"
        />
        <button type="submit" className="bg-foreground text-bg rounded px-3 py-1.5 mt-2 self-start">
          Add customer
        </button>
      </form>
    </div>
  );
}

"use client";

import { useActionState } from "react";
import { STATES } from "@/lib/constants";
import { addStaff, type FormState } from "../actions";

const initialState: FormState = { error: null };

export function AddStaffForm() {
  const [state, formAction, pending] = useActionState(addStaff, initialState);

  return (
    <form action={formAction} className="flex flex-col gap-2 border border-border rounded p-4">
      <input
        name="full_name"
        placeholder="Full name"
        required
        className="border border-border rounded px-2 py-1 bg-panel"
      />
      <input
        name="position"
        placeholder="Position (e.g. General Labourer)"
        className="border border-border rounded px-2 py-1 bg-panel"
      />
      <select name="state" required defaultValue="" className="border border-border rounded px-2 py-1 bg-panel">
        <option value="" disabled>
          Home state
        </option>
        {STATES.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
      <input
        name="pin"
        placeholder="PIN (4–8 digits)"
        inputMode="numeric"
        pattern="[0-9]{4,8}"
        title="4 to 8 digits"
        required
        className="border border-border rounded px-2 py-1 bg-panel"
      />
      <p className="text-xs text-text-muted">
        This PIN is what they&apos;ll use to sign in on the mobile app. It must be different from every
        other staff member&apos;s PIN. Address/bank/tax/super/visa details are added afterwards from their
        compliance page.
      </p>
      {state.error && <p className="text-sm text-danger-text">{state.error}</p>}
      <button
        type="submit"
        disabled={pending}
        className="bg-foreground text-bg rounded px-3 py-1.5 mt-2 self-start"
      >
        {pending ? "Adding…" : "Add staff"}
      </button>
    </form>
  );
}

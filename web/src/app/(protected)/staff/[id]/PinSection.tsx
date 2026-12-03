"use client";

import { useActionState, useState } from "react";
import { setStaffPin, type FormState } from "../actions";

const initialState: FormState = { error: null };

export function PinSection({ profileId, currentPin }: { profileId: string; currentPin: string | null }) {
  const [state, formAction, pending] = useActionState(setStaffPin.bind(null, profileId), initialState);
  const [revealed, setRevealed] = useState(false);

  return (
    <section className="flex flex-col gap-2 border border-border rounded p-4">
      <h2 className="text-sm font-semibold">Mobile app PIN</h2>

      <div className="flex items-center gap-3 text-sm">
        <span className="text-text-muted">Current PIN</span>
        {currentPin ? (
          <>
            <span className="font-mono tracking-widest">{revealed ? currentPin : "••••"}</span>
            <button type="button" onClick={() => setRevealed((r) => !r)} className="text-xs text-text-secondary">
              {revealed ? "Hide" : "Show"}
            </button>
          </>
        ) : (
          <span className="text-text-muted">
            None to show. Either no PIN is set (they can&apos;t sign in to the mobile app), or it was set
            before PINs could be viewed. Set a new one below.
          </span>
        )}
      </div>

      <form action={formAction} className="flex items-center gap-2 mt-1">
        <input
          name="pin"
          placeholder="New PIN (4–8 digits)"
          inputMode="numeric"
          pattern="[0-9]{4,8}"
          title="4 to 8 digits"
          required
          className="border border-border rounded px-2 py-1 bg-panel text-sm"
        />
        <button type="submit" disabled={pending} className="bg-foreground text-bg rounded px-3 py-1 text-sm">
          {pending ? "Saving…" : currentPin ? "Change PIN" : "Set PIN"}
        </button>
      </form>
      {state.error && <p className="text-sm text-danger-text">{state.error}</p>}
      {state.ok && <p className="text-sm text-success-text">PIN updated. Tell the staff member their new PIN.</p>}
      <p className="text-xs text-text-muted">
        Viewing and changing PINs is limited to admins and recorded in the audit log.
      </p>
    </section>
  );
}

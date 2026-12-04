"use client";

import { useTransition } from "react";
import { STATES, type StateCode } from "@/lib/constants";

export function StateSwitcher({
  current,
  action,
}: {
  current: StateCode | null;
  action: (state: string) => Promise<void>;
}) {
  const [pending, startTransition] = useTransition();

  return (
    <label className="flex flex-col gap-1 text-xs text-text-muted">
      State
      <select
        value={current ?? ""}
        disabled={pending}
        onChange={(e) => {
          const next = e.target.value;
          startTransition(() => action(next));
        }}
        className="border border-border rounded px-2 py-1 bg-panel text-sm text-foreground"
      >
        <option value="">All states</option>
        {STATES.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
    </label>
  );
}

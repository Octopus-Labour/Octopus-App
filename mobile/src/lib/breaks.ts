import type { BreakRow } from "./staff-api";

// Break rules for hourly shifts. DRAFT, from Joel's spec (Nov 2026), not
// yet confirmed against the award / payroll:
//   1st break: 15 min timer, reminder at 2 min left
//   2nd break: 30 min timer, reminders at 10 and 2 min left
//   any later break: plain "Start break", no timer or reminders
// The timer never ends a break by itself; only "End break" does.
// After a break ends its button stays (greyed out) for 5 min, then nothing
// for 10 more min, then the next break's button appears. The same gap is
// applied before every break, including the extra ones (assumption).
// These rules only shape the buttons on the phone; the database still
// accepts a break at any time.
// Pay doesn't depend on breaks taken: a flat 30 min meal break is deducted
// from every shift and all other break time is paid (paid_hours(), 0014).

// Shift limits (must match 0014/0015 in supabase/migrations):
// paid hours = sign-on to sign-off minus a flat 30 min meal break, capped at
// 7.5 h per shift. Overtime is rostered as a separate shift.
export const MEAL_BREAK_MS = 30 * 60_000;
export const MAX_PAID_MS = 7.5 * 60 * 60_000;
export const SHIFT_LIMIT_SPAN_MS = MAX_PAID_MS + MEAL_BREAK_MS; // 8 h after sign-on
// How long after "Sign off" it can still be undone (undo_sign_off, 0015).
export const UNDO_SIGN_OFF_MS = 15 * 60_000;

export type BreakKind = "first" | "second" | "extra";

export interface TimedBreakRule {
  label: string;
  minutes: number;
  remindersMinutesLeft: number[];
}

export const TIMED_BREAKS: Record<Exclude<BreakKind, "extra">, TimedBreakRule> = {
  first: { label: "First break", minutes: 15, remindersMinutesLeft: [2] },
  second: { label: "Second break", minutes: 30, remindersMinutesLeft: [10, 2] },
};

const MINUTE = 60_000;
export const ENDED_BUTTON_VISIBLE_MS = 5 * MINUTE;
export const NEXT_BREAK_GAP_MS = 15 * MINUTE; // 5 min visible + 10 min hidden

export function breakKindFor(index: number): BreakKind {
  return index === 0 ? "first" : index === 1 ? "second" : "extra";
}

export function startLabel(kind: BreakKind) {
  return kind === "first" ? "Start first break" : kind === "second" ? "Start second break" : "Start break";
}

export function breakLabel(kind: BreakKind) {
  return kind === "extra" ? "Break" : TIMED_BREAKS[kind].label;
}

export type BreakState =
  // On a break. remainingMs is null for untimed (extra) breaks and goes
  // negative once a timed break runs over.
  | { mode: "onBreak"; kind: BreakKind; elapsedMs: number; remainingMs: number | null }
  // Between breaks: the last break's button may still be showing (greyed),
  // and the next one unlocks at availableAt.
  | {
      mode: "waiting";
      justEnded: { kind: BreakKind; durationMs: number } | null;
      nextKind: BreakKind;
      availableAt: Date;
    }
  | { mode: "ready"; nextKind: BreakKind };

export function computeBreakState(breaks: BreakRow[], now: Date): BreakState {
  const sorted = [...breaks].sort((a, b) => a.start_time.localeCompare(b.start_time));
  const nowMs = now.getTime();

  const openIndex = sorted.findIndex((b) => !b.end_time);
  if (openIndex !== -1) {
    const kind = breakKindFor(openIndex);
    const elapsedMs = nowMs - new Date(sorted[openIndex].start_time).getTime();
    const remainingMs = kind === "extra" ? null : TIMED_BREAKS[kind].minutes * MINUTE - elapsedMs;
    return { mode: "onBreak", kind, elapsedMs, remainingMs };
  }

  const nextKind = breakKindFor(sorted.length);
  const last = sorted[sorted.length - 1];
  if (!last?.end_time) return { mode: "ready", nextKind };

  const endedMs = new Date(last.end_time).getTime();
  const sinceEnd = nowMs - endedMs;
  if (sinceEnd >= NEXT_BREAK_GAP_MS) return { mode: "ready", nextKind };

  return {
    mode: "waiting",
    justEnded:
      sinceEnd < ENDED_BUTTON_VISIBLE_MS
        ? {
            kind: breakKindFor(sorted.length - 1),
            durationMs: endedMs - new Date(last.start_time).getTime(),
          }
        : null,
    nextKind,
    availableAt: new Date(endedMs + NEXT_BREAK_GAP_MS),
  };
}

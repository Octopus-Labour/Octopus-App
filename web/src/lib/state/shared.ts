import { isStateCode, type StateCode } from "@/lib/constants";

// The state filter (All / NSW / VIC / QLD) is a per-browser cookie, set from
// the switcher in the sidebar and read by every page.
export const STATE_FILTER_COOKIE_NAME = "state-filter";

export function parseStateFilter(value: string | undefined | null): StateCode | null {
  return isStateCode(value) ? value : null;
}

// For headings: "Roster · VIC", or just "Roster" when showing all states.
export function withState(title: string, state: StateCode | null) {
  return state ? `${title} · ${state}` : title;
}

// For empty states: "No customers in VIC" / "No customers yet".
export function emptyText(things: string, state: StateCode | null) {
  return state ? `No ${things} in ${state}.` : `No ${things} yet.`;
}

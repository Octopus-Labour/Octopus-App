import { getStateFilter } from "@/lib/state/server";
import { withState } from "@/lib/state/shared";
import { DailyView } from "./DailyView";

export default async function DashboardPage() {
  const state = await getStateFilter();
  return (
    <div className="max-w-3xl">
      <h1 className="text-lg font-semibold mb-4">{withState("Daily view", state)}</h1>
      <DailyView state={state} />
    </div>
  );
}

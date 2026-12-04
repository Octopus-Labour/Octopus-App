"use client";

import { useEffect, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { formatDuration } from "@/lib/format";
import type { StateCode } from "@/lib/constants";
import { getContainerPhotoLinks, type ContainerPhotoLinks } from "./actions";

interface BreakRow {
  id: string;
  start_time: string;
  end_time: string | null;
}

interface SignOnRow {
  id: string;
  sign_on_time: string;
  sign_off_time: string | null;
  profiles: { full_name: string } | null;
  shifts: { date: string; customers: { name: string } | null } | null;
  breaks: BreakRow[];
}

interface JobCrewRow {
  staff_id: string;
  participation_pct: number | null;
  profiles: { full_name: string } | null;
}

interface ChecklistRow {
  empty_photo_path: string | null;
  number_photo_path: string | null;
  number_matches: boolean | null;
  number_confirmed_by: string | null;
  number_confirm_note: string | null;
  detected_number: string | null;
  swept: boolean;
  damage: boolean | null;
  damage_notes: string | null;
}

interface JobRow {
  id: string;
  job_type: "container" | "rework";
  type: string;
  size: string | null;
  quantity: number | null;
  container_number: string | null;
  status: string;
  shifts: { date: string; customers: { name: string } | null } | null;
  job_crew: JobCrewRow[];
  ncr_reports: { id: string }[];
  // one-to-one (job_id is the key), but tolerate PostgREST returning a list
  container_checklists: ChecklistRow | ChecklistRow[] | null;
}

function checklistOf(j: JobRow): ChecklistRow | null {
  const c = j.container_checklists;
  return Array.isArray(c) ? (c[0] ?? null) : c;
}

// Container checklist status (0019): both photos, number matched (or
// confirmed by hand), swept, damage answered.
function ChecklistStatus({ checklist }: { checklist: ChecklistRow | null }) {
  if (!checklist) return <span className="text-text-muted">Checklist not started</span>;
  const numberOk = checklist.number_matches || !!checklist.number_confirmed_by;
  const complete =
    !!checklist.empty_photo_path && !!checklist.number_photo_path && numberOk && checklist.swept && checklist.damage !== null;
  return (
    <span className="flex flex-col">
      {complete ? (
        <span className="text-success-text">Checklist ✓</span>
      ) : (
        <span className="text-warning-text">Checklist incomplete</span>
      )}
      {checklist.number_confirmed_by && !checklist.number_matches && (
        <span className="text-warning-text text-xs">
          ⚠ Number confirmed by hand
          {checklist.detected_number ? ` (photo read ${checklist.detected_number})` : " (photo unreadable)"}
          {checklist.number_confirm_note ? `: ${checklist.number_confirm_note}` : ""}
        </span>
      )}
      {checklist.damage && (
        <span className="text-danger-text text-xs">Damage: {checklist.damage_notes ?? "reported"}</span>
      )}
    </span>
  );
}

function PhotoLinks({ jobId }: { jobId: string }) {
  const [links, setLinks] = useState<ContainerPhotoLinks | null>(null);
  const [loading, setLoading] = useState(false);

  async function open() {
    setLoading(true);
    setLinks(await getContainerPhotoLinks(jobId));
    setLoading(false);
  }

  if (!links) {
    return (
      <button type="button" onClick={open} disabled={loading} className="text-xs underline">
        {loading ? "Loading…" : "Photos"}
      </button>
    );
  }
  if (links.error) return <span className="text-xs text-danger-text">{links.error}</span>;
  return (
    <span className="flex gap-2 text-xs">
      {links.empty ? (
        <a href={links.empty} target="_blank" rel="noreferrer" className="underline">
          Empty container
        </a>
      ) : (
        <span className="text-text-muted">No empty photo</span>
      )}
      {links.number ? (
        <a href={links.number} target="_blank" rel="noreferrer" className="underline">
          Container number
        </a>
      ) : (
        <span className="text-text-muted">No number photo</span>
      )}
    </span>
  );
}

const POLL_MS = 15_000;

export function DailyView({ state }: { state: StateCode | null }) {
  const [signOns, setSignOns] = useState<SignOnRow[]>([]);
  const [jobs, setJobs] = useState<JobRow[]>([]);
  const [now, setNow] = useState(() => new Date());
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const supabase = createSupabaseBrowserClient();
    const today = new Date().toISOString().slice(0, 10);

    // With a state picked, only work at that state's customers.
    const customerEmbed = state ? "customers!inner(name, state)" : "customers(name)";

    async function load() {
      let signOnQuery = supabase
        .from("sign_ons")
        .select(
          `id, sign_on_time, sign_off_time, profiles(full_name), shifts!inner(date, ${customerEmbed}), breaks(id, start_time, end_time)`
        )
        .eq("shifts.date", today);
      let jobQuery = supabase
        .from("jobs")
        .select(
          `id, job_type, type, size, quantity, container_number, status, shifts!inner(date, ${customerEmbed}), job_crew(staff_id, participation_pct, profiles(full_name)), ncr_reports(id), container_checklists(empty_photo_path, number_photo_path, number_matches, number_confirmed_by, number_confirm_note, detected_number, swept, damage, damage_notes)`
        )
        .eq("shifts.date", today)
        .neq("status", "finalised");
      if (state) {
        signOnQuery = signOnQuery.eq("shifts.customers.state", state);
        jobQuery = jobQuery.eq("shifts.customers.state", state);
      }
      const [{ data: signOnData }, { data: jobData }] = await Promise.all([
        signOnQuery.order("sign_on_time").returns<SignOnRow[]>(),
        jobQuery.returns<JobRow[]>(),
      ]);
      setSignOns(signOnData ?? []);
      setJobs(jobData ?? []);
      setLoading(false);
    }

    load();
    const dataTimer = setInterval(load, POLL_MS);
    const clockTimer = setInterval(() => setNow(new Date()), 1000);
    return () => {
      clearInterval(dataTimer);
      clearInterval(clockTimer);
    };
  }, [state]);

  if (loading) return <p className="text-sm text-text-secondary">Loading…</p>;

  return (
    <div className="flex flex-col gap-8">
      <section>
        <h2 className="font-semibold mb-2">Signed on today</h2>
        {signOns.length === 0 && (
          <p className="text-sm text-text-secondary">
            {state ? `No one signed on in ${state} yet.` : "No one signed on yet."}
          </p>
        )}
        <table className="text-sm w-full">
          <tbody>
            {signOns.map((s) => {
              const openBreak = s.breaks.find((b) => !b.end_time);
              const signedOff = !!s.sign_off_time;
              const start = new Date(s.sign_on_time).getTime();
              const end = s.sign_off_time ? new Date(s.sign_off_time).getTime() : now.getTime();
              const breakMs = s.breaks.reduce((sum, b) => {
                const bStart = new Date(b.start_time).getTime();
                const bEnd = b.end_time ? new Date(b.end_time).getTime() : now.getTime();
                return sum + (bEnd - bStart);
              }, 0);
              const elapsed = end - start - breakMs;
              const status = signedOff ? "Signed off" : openBreak ? "On break" : "Working";
              return (
                <tr key={s.id} className="border-t border-border">
                  <td className="py-2 pr-4">{s.profiles?.full_name}</td>
                  <td className="py-2 pr-4 text-text-secondary">{s.shifts?.customers?.name}</td>
                  <td className="py-2 pr-4">{status}</td>
                  <td className="py-2 font-mono">{formatDuration(elapsed)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section>
        <h2 className="font-semibold mb-2">Container / rework jobs in progress</h2>
        {jobs.length === 0 && (
          <p className="text-sm text-text-secondary">{state ? `Nothing in progress in ${state}.` : "Nothing in progress."}</p>
        )}
        <table className="text-sm w-full">
          <tbody>
            {jobs.map((j) => (
              <tr key={j.id} className="border-t border-border">
                <td className="py-2 pr-4">{j.shifts?.customers?.name}</td>
                <td className="py-2 pr-4">
                  {j.job_type === "container"
                    ? `${j.container_number ?? j.type} (${j.size ?? "—"})`
                    : `${j.type} × ${j.quantity ?? 0}`}
                </td>
                <td className="py-2 pr-4">{j.status}</td>
                <td className="py-2 pr-4 text-text-secondary">
                  {j.job_crew.map((c) => c.profiles?.full_name).filter(Boolean).join(", ") || "no crew"}
                </td>
                <td className="py-2 pr-4 text-xs">
                  {j.job_type === "container" && (
                    <span className="flex flex-col gap-1">
                      <ChecklistStatus checklist={checklistOf(j)} />
                      {(checklistOf(j)?.empty_photo_path || checklistOf(j)?.number_photo_path) && (
                        <PhotoLinks jobId={j.id} />
                      )}
                    </span>
                  )}
                </td>
                <td className="py-2 text-danger-text">
                  {j.ncr_reports.length > 0 ? `${j.ncr_reports.length} NCR` : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

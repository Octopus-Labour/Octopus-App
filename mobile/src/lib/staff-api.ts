import { supabase } from "./supabase";

// Thin typed wrappers over the staff-facing RPCs in
// supabase/migrations/0002_mobile_work.sql. Every call takes the session
// token minted by verify_staff_pin (see auth-context.tsx) as its first
// argument — staff have no Supabase Auth session, so this token is the
// only credential these RPCs check.

// Session tokens expire 12 hours after the PIN is entered (staff_sessions,
// 0002). Every staff RPC raises this message for an expired token; when that
// happens the auth context signs the user out so they land on the PIN screen
// instead of staring at empty screens.
export const SESSION_EXPIRED_MESSAGE = "Invalid or expired session";

let onSessionExpired: (() => void) | null = null;

export function setSessionExpiredHandler(handler: (() => void) | null) {
  onSessionExpired = handler;
}

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    if (error.message.includes(SESSION_EXPIRED_MESSAGE)) onSessionExpired?.();
    throw new Error(error.message);
  }
  return data as T;
}

export type ShiftType = "hourly" | "container" | "rework";

export interface ShiftToday {
  shift_id: string;
  customer_name: string;
  role: string;
  start_time: string;
  status: string;
  is_overtime?: boolean; // 0018
}

export async function getMyShiftToday(token: string, shiftType: ShiftType) {
  const rows = await call<ShiftToday[]>("get_my_shift_today", {
    p_token: token,
    p_shift_type: shiftType,
  });
  return rows?.[0] ?? null;
}

// Every shift the person is rostered on today, across all work types (0019).
// The Work tab uses this to open the right screen without asking.
export interface RosteredShift {
  shift_id: string;
  shift_type: ShiftType;
  customer_name: string;
  role: string;
  start_time: string;
  status: string;
  is_overtime: boolean;
  signed_on: boolean;
  finished: boolean;
}

export async function getMyShiftsToday(token: string) {
  return (await call<RosteredShift[]>("get_my_shifts_today", { p_token: token })) ?? [];
}

export function toShiftToday(s: RosteredShift): ShiftToday {
  return {
    shift_id: s.shift_id,
    customer_name: s.customer_name,
    role: s.role,
    start_time: s.start_time,
    status: s.status,
    is_overtime: s.is_overtime,
  };
}

// Picks the shift a work screen should show: a shift of this type the
// person is signed on to right now wins (so an approved overtime shift takes
// over), then the one chosen on the Work tab, then the old per-type lookup.
export async function resolveShiftForScreen(
  token: string,
  shiftType: ShiftType,
  shiftId: string | undefined
): Promise<ShiftToday | null> {
  const list = await getMyShiftsToday(token);
  const sameType = list.filter((s) => s.shift_type === shiftType);
  const signedOn = sameType.find((s) => s.signed_on);
  if (signedOn) return toShiftToday(signedOn);
  const chosen = shiftId ? list.find((s) => s.shift_id === shiftId) : undefined;
  if (chosen) return toShiftToday(chosen);
  return getMyShiftToday(token, shiftType);
}

export interface BreakRow {
  id: string;
  start_time: string;
  end_time: string | null;
}

export interface SignOnStatus {
  sign_on_id: string;
  sign_on_time: string;
  sign_off_time: string | null;
  breaks: BreakRow[];
}

export async function getSignOnStatus(token: string, shiftId: string) {
  const rows = await call<SignOnStatus[]>("get_sign_on_status", {
    p_token: token,
    p_shift_id: shiftId,
  });
  return rows?.[0] ?? null;
}

export function signOn(token: string, shiftId: string) {
  return call<string>("sign_on", { p_token: token, p_shift_id: shiftId });
}

export function startBreak(token: string, shiftId: string) {
  return call<string>("start_break", { p_token: token, p_shift_id: shiftId });
}

export function endBreak(token: string, shiftId: string) {
  return call<void>("end_break", { p_token: token, p_shift_id: shiftId });
}

export function signOff(token: string, shiftId: string) {
  return call<void>("sign_off", { p_token: token, p_shift_id: shiftId });
}

export interface ShiftLimit {
  limit_at: string; // when this sign-on reaches 7.5 paid hours
  decision: "approved" | "declined" | null;
  decided_by: string | null;
}

export async function getShiftLimit(token: string, shiftId: string) {
  const rows = await call<ShiftLimit[]>("get_shift_limit", { p_token: token, p_shift_id: shiftId });
  return rows?.[0] ?? null;
}

// Supervisor's overtime decision (0018). Returns the new overtime shift's id
// when approved, null when declined.
export function recordOvertimeDecision(
  token: string,
  shiftId: string,
  approved: boolean,
  supervisorName: string,
  supervisorEmail: string,
  signatureSvg: string
) {
  return call<string | null>("record_overtime_decision", {
    p_token: token,
    p_shift_id: shiftId,
    p_approved: approved,
    p_supervisor_name: supervisorName,
    p_supervisor_email: supervisorEmail,
    p_signature_svg: signatureSvg,
  });
}

// Reopens the shift if it was signed off less than 15 minutes ago (0015).
export function undoSignOff(token: string, shiftId: string) {
  return call<void>("undo_sign_off", { p_token: token, p_shift_id: shiftId });
}

export interface JobCrewMember {
  staff_id: string;
  full_name: string;
  participation_pct: number | null;
}

export interface NcrRow {
  id: string;
  issues: string[];
  created_at: string;
}

export const NCR_ISSUES = ["Mixed", "Heavy", "Collapsing", "Broken/damaged products"] as const;

export interface Job {
  job_id: string;
  job_type: "container" | "rework";
  type: string;
  size: string | null;
  quantity: number | null;
  container_number: string | null;
  carton_count: number | null;
  sku_count: number | null;
  notes: string | null;
  status: "pending" | "started" | "paused" | "finalised";
  started_at: string | null;
  finalised_at: string | null;
  pauses: { start_time: string; end_time?: string }[];
  crew: JobCrewMember[];
  ncr: NcrRow[];
  // Set when the crew discarded the recorded time at finalise (0020).
  actual_minutes?: number | null;
  time_discard_reason?: string | null;
}

/** Minutes from start to now (or finalise), minus pauses. null before start. */
export function recordedJobMinutes(job: Job, now = Date.now()): number | null {
  if (!job.started_at) return null;
  const end = job.finalised_at ? Date.parse(job.finalised_at) : now;
  const paused = (job.pauses ?? []).reduce((sum, p) => {
    const pEnd = p.end_time ? Date.parse(p.end_time) : end;
    return sum + Math.max(0, pEnd - Date.parse(p.start_time));
  }, 0);
  return Math.max(0, Math.round((end - Date.parse(job.started_at) - paused) / 60_000));
}

export function formatMinutes(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function getJobsForShift(token: string, shiftId: string) {
  return call<Job[]>("get_jobs_for_shift", { p_token: token, p_shift_id: shiftId });
}

export interface RateOption {
  position_or_type: string;
  size: string | null;
}

// Valid type/size combos from the customer's actual rate cards — using
// these instead of free text guarantees add_job's selection always matches
// a real rate, so pay never silently comes out as $0.
export function getRateOptions(token: string, shiftId: string, jobType: "container" | "rework") {
  return call<RateOption[]>("get_rate_options", {
    p_token: token,
    p_shift_id: shiftId,
    p_job_type: jobType,
  });
}

export interface CrewCandidate {
  staff_id: string;
  full_name: string;
  role: string;
}

export function getCrewCandidates(token: string, shiftId: string) {
  return call<CrewCandidate[]>("get_crew_candidates", { p_token: token, p_shift_id: shiftId });
}

export function addJob(
  token: string,
  shiftId: string,
  jobType: "container" | "rework",
  type: string,
  opts: {
    size?: string;
    quantity?: number;
    containerNumber?: string;
    cartonCount?: number;
    skuCount?: number;
    notes?: string;
  } = {}
) {
  return call<string>("add_job", {
    p_token: token,
    p_shift_id: shiftId,
    p_job_type: jobType,
    p_type: type,
    p_size: opts.size ?? null,
    p_quantity: opts.quantity ?? null,
    p_container_number: opts.containerNumber ?? null,
    p_carton_count: opts.cartonCount ?? null,
    p_sku_count: opts.skuCount ?? null,
    p_notes: opts.notes ?? null,
  });
}

export function setJobCrew(token: string, jobId: string, staffIds: string[]) {
  return call<void>("set_job_crew", { p_token: token, p_job_id: jobId, p_staff_ids: staffIds });
}

export function startJob(token: string, jobId: string) {
  return call<void>("start_job", { p_token: token, p_job_id: jobId });
}

export function pauseJob(token: string, jobId: string) {
  return call<void>("pause_job", { p_token: token, p_job_id: jobId });
}

export function resumeJob(token: string, jobId: string) {
  return call<void>("resume_job", { p_token: token, p_job_id: jobId });
}

export function finaliseJob(
  token: string,
  jobId: string,
  participation: { staff_id: string; participation_pct: number }[],
  // Discard the recorded time and use this instead (reason required).
  actualTime?: { minutes: number; reason: string }
) {
  return call<void>("finalise_job", {
    p_token: token,
    p_job_id: jobId,
    p_participation: participation,
    ...(actualTime ? { p_actual_minutes: actualTime.minutes, p_discard_reason: actualTime.reason } : {}),
  });
}

export function addNcr(token: string, jobId: string, issues: string[]) {
  return call<string>("add_ncr", { p_token: token, p_job_id: jobId, p_issues: issues });
}

// ---- Container checklist (0019) ----

export interface ContainerChecklist {
  container_number: string | null;
  has_empty_photo: boolean;
  has_number_photo: boolean;
  detected_number: string | null;
  number_matches: boolean | null;
  number_confirmed: boolean;
  swept: boolean;
  damage: boolean | null;
  damage_notes: string | null;
}

export const CHECKLIST_STEPS = 4;

// How many of the 4 checklist steps are done: empty photo, number photo
// (matching or confirmed by hand), swept, damage answered.
export function checklistProgress(c: ContainerChecklist | null | undefined) {
  if (!c) return 0;
  return [
    c.has_empty_photo,
    c.has_number_photo && (c.number_matches === true || c.number_confirmed),
    c.swept,
    c.damage !== null,
  ].filter(Boolean).length;
}

export async function getContainerChecklist(token: string, jobId: string) {
  const rows = await call<ContainerChecklist[]>("get_container_checklist", { p_token: token, p_job_id: jobId });
  return rows?.[0] ?? null;
}

export function saveContainerChecks(
  token: string,
  jobId: string,
  swept: boolean,
  damage: boolean | null,
  damageNotes: string | null
) {
  return call<void>("save_container_checks", {
    p_token: token,
    p_job_id: jobId,
    p_swept: swept,
    p_damage: damage,
    p_damage_notes: damageNotes,
  });
}

// The secondary check when the photo doesn't match: take the number read
// from the photo, or confirm the typed number with a note.
export function resolveContainerNumber(token: string, jobId: string, useDetected: boolean, note?: string) {
  return call<void>("resolve_container_number", {
    p_token: token,
    p_job_id: jobId,
    p_use_detected: useDetected,
    p_note: note ?? null,
  });
}

// Photos go through the web app (it holds the Storage upload rights and
// reads the container number with AI), not straight to Supabase.
const API_BASE = process.env.EXPO_PUBLIC_API_URL ?? "https://octopus-app-web.vercel.app";

export interface ContainerPhotoResult {
  detectedNumber: string | null;
  typedNumber: string | null;
  matches: boolean | null;
  checkDigitOk: boolean | null;
}

export async function uploadContainerPhoto(
  token: string,
  jobId: string,
  kind: "empty" | "number",
  imageBase64: string,
  typedNumber?: string
): Promise<ContainerPhotoResult> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/mobile/container-photo`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, jobId, kind, imageBase64, mediaType: "image/jpeg", typedNumber }),
    });
  } catch {
    throw new Error("Couldn't upload the photo. Check your connection and try again.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const message: string = body?.error ?? `Upload failed (${res.status})`;
    if (message.includes(SESSION_EXPIRED_MESSAGE)) onSessionExpired?.();
    throw new Error(message);
  }
  return body as ContainerPhotoResult;
}

export interface PayItem {
  item_date: string;
  customer_name: string;
  label: string;
  amount: number;
}

export function getMyPay(token: string, startDate: string, endDate: string) {
  return call<PayItem[]>("get_my_pay", {
    p_token: token,
    p_start_date: startDate,
    p_end_date: endDate,
  });
}

export const LEAVE_TYPES = ["Annual", "Sick", "Unpaid", "Other"] as const;

export interface LeaveRequestRow {
  id: string;
  type: string;
  start_date: string;
  end_date: string;
  status: "pending" | "approved" | "declined";
  created_at: string;
}

export function submitLeaveRequest(token: string, type: string, startDate: string, endDate: string) {
  return call<string>("submit_leave_request", {
    p_token: token,
    p_type: type,
    p_start_date: startDate,
    p_end_date: endDate,
  });
}

export function cancelLeaveRequest(token: string, leaveId: string) {
  return call<void>("cancel_leave_request", { p_token: token, p_leave_id: leaveId });
}

export function getMyLeaveRequests(token: string) {
  return call<LeaveRequestRow[]>("get_my_leave_requests", { p_token: token });
}

export interface CustomerOption {
  id: string;
  name: string;
}

export function listCustomers(token: string) {
  return call<CustomerOption[]>("list_customers", { p_token: token });
}

export const HAZARD_CATEGORIES = [
  "Slip/trip hazard",
  "Manual handling",
  "Equipment/machinery",
  "Chemical/spill",
  "Electrical",
  "Other",
] as const;

export const SEVERITY_LEVELS = ["Low", "Medium", "High", "Critical"] as const;

export interface HazardReportRow {
  id: string;
  customer_name: string | null;
  category: string;
  description: string;
  severity: string;
  status: "open" | "in_review" | "resolved";
  created_at: string;
}

export function submitHazardReport(
  token: string,
  customerId: string | null,
  category: string,
  description: string,
  severity: string
) {
  return call<string>("submit_hazard_report", {
    p_token: token,
    p_customer_id: customerId,
    p_category: category,
    p_description: description,
    p_severity: severity,
  });
}

export function getMyHazardReports(token: string) {
  return call<HazardReportRow[]>("get_my_hazard_reports", { p_token: token });
}

export const INCIDENT_TYPES = ["Injury", "Near miss", "Property damage", "Other"] as const;
export const YES_NO = ["Yes", "No"] as const;

export interface IncidentDetails {
  injuredPersonName?: string;
  injuredPersonContact?: string;
  injuredPersonPosition?: string;
  incidentType?: string;
  dateTime?: string;
  taskActivity?: string;
  firstAidGiven?: string;
  firstAiderName?: string;
  treatment?: string;
  stoppedWork?: string;
  potentialSeverity?: string;
  investigationNotes?: string;
  signatoryName?: string;
}

export interface IncidentReportRow {
  id: string;
  report_no: string;
  customer_name: string | null;
  description: string;
  status: "open" | "in_review" | "resolved";
  details: IncidentDetails;
  created_at: string;
}

export function submitIncidentReport(
  token: string,
  customerId: string | null,
  description: string,
  details: IncidentDetails
) {
  return call<string>("submit_incident_report", {
    p_token: token,
    p_customer_id: customerId,
    p_description: description,
    p_details: details,
  });
}

export function getMyIncidentReports(token: string) {
  return call<IncidentReportRow[]>("get_my_incident_reports", { p_token: token });
}

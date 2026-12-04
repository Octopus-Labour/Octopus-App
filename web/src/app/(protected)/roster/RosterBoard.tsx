"use client";

import { useMemo, useState } from "react";
import { ROLES, SHIFT_TYPES, STATES, type StateCode } from "@/lib/constants";
import {
  addContainerJob,
  addShift,
  assignStaffToRole,
  moveAssignment,
  removeContainerJob,
  removeShift,
  setShiftStatus,
  unassignStaff,
  updateShiftStartTime,
} from "./actions";

interface CustomerRow {
  id: string;
  name: string;
  address: { state?: string } | null;
  state: string | null;
}
interface StaffRow {
  id: string;
  full_name: string;
  position: string | null;
  state: string | null;
}
interface ShiftRow {
  id: string;
  customer_id: string;
  start_time: string;
  shift_type: "hourly" | "container" | "rework";
  status: "draft" | "confirmed";
  is_overtime?: boolean; // created by a supervisor-approved overtime (0018)
}
interface AssignmentRow {
  id: string;
  shift_id: string;
  staff_id: string;
  role: string;
}
interface JobRow {
  id: string;
  shift_id: string;
  type: string;
  size: string | null;
  status: string;
}
interface ContainerRateCardRow {
  id: string;
  customer_id: string;
  position_or_type: string;
  size: string | null;
}

const POOL = "__pool__";

interface DragPayload {
  staffId: string;
  from: string;
  assignmentId: string | null;
}

function availableRoles(shiftType: string): string[] {
  if (shiftType === "container") return ROLES.filter((r) => r !== "LO Driver");
  return [...ROLES];
}

function requiredRole(shiftType: string): string | null {
  return shiftType === "hourly" ? null : "Manager";
}

export function RosterBoard({
  date,
  state,
  customers,
  staff,
  shifts,
  assignments,
  jobs,
  containerRateCards,
}: {
  date: string;
  state: StateCode | null;
  customers: CustomerRow[];
  staff: StaffRow[];
  shifts: ShiftRow[];
  assignments: AssignmentRow[];
  jobs: JobRow[];
  containerRateCards: ContainerRateCardRow[];
}) {
  const [selected, setSelected] = useState<DragPayload | null>(null);
  const [dragOverZone, setDragOverZone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [staffQuery, setStaffQuery] = useState("");
  const [customerQuery, setCustomerQuery] = useState("");
  const [allStates, setAllStates] = useState(false);

  const shiftById = useMemo(() => new Map(shifts.map((s) => [s.id, s])), [shifts]);
  const customerById = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);
  const staffById = useMemo(() => new Map(staff.map((s) => [s.id, s])), [staff]);

  const assignmentsByZone = useMemo(() => {
    const map = new Map<string, AssignmentRow[]>();
    for (const a of assignments) {
      const key = `${a.shift_id}::${a.role}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(a);
    }
    return map;
  }, [assignments]);

  const assignmentsByStaff = useMemo(() => {
    const map = new Map<string, AssignmentRow[]>();
    for (const a of assignments) {
      if (!map.has(a.staff_id)) map.set(a.staff_id, []);
      map.get(a.staff_id)!.push(a);
    }
    return map;
  }, [assignments]);

  const jobsByShift = useMemo(() => {
    const map = new Map<string, JobRow[]>();
    for (const j of jobs) {
      if (!map.has(j.shift_id)) map.set(j.shift_id, []);
      map.get(j.shift_id)!.push(j);
    }
    return map;
  }, [jobs]);

  const containerRateCardsByCustomer = useMemo(() => {
    const map = new Map<string, ContainerRateCardRow[]>();
    for (const rc of containerRateCards) {
      if (!map.has(rc.customer_id)) map.set(rc.customer_id, []);
      map.get(rc.customer_id)!.push(rc);
    }
    return map;
  }, [containerRateCards]);

  function zoneLabel(zoneKey: string): string {
    if (zoneKey === POOL) return "the pool";
    const [shiftId, role] = zoneKey.split("::");
    const shift = shiftById.get(shiftId);
    const customer = shift ? customerById.get(shift.customer_id) : null;
    return `${customer?.name ?? "?"} · ${role}`;
  }

  // Moving a shift's start time mustn't put anyone on it onto two shifts
  // starting at the same time (same rule as findConflict below).
  function startTimeConflict(shiftId: string, newStart: string): string | null {
    for (const a of assignments) {
      if (a.shift_id !== shiftId) continue;
      for (const other of assignmentsByStaff.get(a.staff_id) ?? []) {
        if (other.shift_id === shiftId) continue;
        const otherShift = shiftById.get(other.shift_id);
        if (otherShift && otherShift.start_time.slice(0, 5) === newStart) {
          const name = staffById.get(a.staff_id)?.full_name ?? "Someone";
          return `${name} is already on ${zoneLabel(`${other.shift_id}::${other.role}`)} at ${newStart}.`;
        }
      }
    }
    return null;
  }

  function isConfirmedZone(zoneKey: string): boolean {
    if (zoneKey === POOL) return false;
    const shiftId = zoneKey.split("::")[0];
    return shiftById.get(shiftId)?.status === "confirmed";
  }

  function findConflict(staffId: string, targetShiftId: string, excludeAssignmentId: string | null): string | null {
    const targetShift = shiftById.get(targetShiftId);
    if (!targetShift) return null;
    for (const a of assignmentsByStaff.get(staffId) ?? []) {
      if (a.id === excludeAssignmentId) continue;
      if (a.shift_id === targetShiftId) return `${a.shift_id}::${a.role}`;
      const otherShift = shiftById.get(a.shift_id);
      if (otherShift && otherShift.start_time === targetShift.start_time) {
        return `${a.shift_id}::${a.role}`;
      }
    }
    return null;
  }

  async function tryAssign(staffId: string, targetZoneKey: string, fromZoneKey: string | null, fromAssignmentId: string | null) {
    if (targetZoneKey === fromZoneKey) return;

    if (targetZoneKey === POOL) {
      if (fromAssignmentId) {
        setBusy(true);
        await unassignStaff(fromAssignmentId);
        setBusy(false);
      }
      return;
    }

    if (isConfirmedZone(targetZoneKey)) {
      setMessage(`${zoneLabel(targetZoneKey)} is confirmed — unlock it first to make changes.`);
      return;
    }
    if (fromZoneKey && fromZoneKey !== POOL && isConfirmedZone(fromZoneKey)) {
      setMessage(`${zoneLabel(fromZoneKey)} is confirmed — unlock it first to move staff.`);
      return;
    }

    const [targetShiftId, targetRole] = targetZoneKey.split("::");
    const conflictZone = findConflict(staffId, targetShiftId, fromAssignmentId);
    if (conflictZone) {
      setMessage(`Already assigned to ${zoneLabel(conflictZone)} at the same time.`);
      return;
    }

    setMessage(null);
    setBusy(true);
    if (fromAssignmentId) {
      await moveAssignment(fromAssignmentId, targetShiftId, targetRole);
    } else {
      await assignStaffToRole(targetShiftId, staffId, targetRole);
    }
    setBusy(false);
  }

  function handleChipClick(staffId: string, zoneKey: string, assignmentId: string | null, locked: boolean) {
    if (locked) return;
    const isSame = selected?.staffId === staffId && selected?.from === zoneKey;
    if (isSame) {
      setSelected(null);
    } else {
      setSelected({ staffId, from: zoneKey, assignmentId });
    }
  }

  function handleZoneClick(zoneKey: string, locked: boolean) {
    if (locked || !selected) return;
    tryAssign(selected.staffId, zoneKey, selected.from, selected.assignmentId);
    setSelected(null);
  }

  // Staff panel: the picked state's people plus anyone with no home state
  // yet (unless "all states" is on), narrowed by the name search.
  const sq = staffQuery.trim().toLowerCase();
  const visibleStaff = staff.filter(
    (s) =>
      (allStates || !state || !s.state || s.state === state) &&
      (!sq || s.full_name.toLowerCase().includes(sq))
  );
  const rosteredStaffIds = new Set(assignments.map((a) => a.staff_id));
  const unassignedStaff = visibleStaff.filter((s) => !rosteredStaffIds.has(s.id));
  const rosteredStaff = visibleStaff.filter((s) => rosteredStaffIds.has(s.id));

  const cq = customerQuery.trim().toLowerCase();
  const stateCustomers = state ? customers.filter((c) => c.state === state) : customers;
  const visibleCustomers = stateCustomers.filter((c) => !cq || c.name.toLowerCase().includes(cq));
  const customersByState = new Map<string, CustomerRow[]>();
  for (const c of visibleCustomers) {
    const key = c.state && (STATES as readonly string[]).includes(c.state) ? c.state : "No state";
    if (!customersByState.has(key)) customersByState.set(key, []);
    customersByState.get(key)!.push(c);
  }
  const groupOrder = [...STATES, "No state"];

  return (
    <div className="flex gap-6 items-start">
      <aside className="w-56 shrink-0 border border-border rounded p-3 flex flex-col gap-3 sticky top-8 max-h-[calc(100vh-4rem)] overflow-y-auto">
        <input
          type="search"
          value={staffQuery}
          onChange={(e) => setStaffQuery(e.target.value)}
          placeholder="Search staff"
          aria-label="Search staff by name"
          className="border border-border rounded px-2 py-1 bg-panel text-sm"
        />
        {state && (
          <label className="flex items-center gap-2 text-xs text-text-secondary">
            <input type="checkbox" checked={allStates} onChange={(e) => setAllStates(e.target.checked)} />
            Show staff from all states
          </label>
        )}
        <PoolZone
          title={`Unassigned (${unassignedStaff.length})`}
          staffList={unassignedStaff}
          selected={selected}
          dragOverZone={dragOverZone}
          setDragOverZone={setDragOverZone}
          onChipClick={handleChipClick}
          tryAssign={tryAssign}
          assignmentsByStaff={assignmentsByStaff}
          zoneLabel={zoneLabel}
        />
        <PoolZone
          title={`Rostered today (${rosteredStaff.length})`}
          staffList={rosteredStaff}
          selected={selected}
          dragOverZone={dragOverZone}
          setDragOverZone={setDragOverZone}
          onChipClick={handleChipClick}
          tryAssign={tryAssign}
          assignmentsByStaff={assignmentsByStaff}
          zoneLabel={zoneLabel}
        />
      </aside>

      <div className="flex-1 flex flex-col gap-6">
        {message && (
          <div className="text-sm text-warning-text border border-border rounded p-2">{message}</div>
        )}
        {busy && <div className="text-xs text-text-muted">Saving…</div>}

        <input
          type="search"
          value={customerQuery}
          onChange={(e) => setCustomerQuery(e.target.value)}
          placeholder="Search customers"
          aria-label="Search customers"
          className="border border-border rounded px-2 py-1 bg-panel text-sm max-w-xs"
        />

        {groupOrder.map((st) => {
          const group = customersByState.get(st);
          if (!group || group.length === 0) return null;
          return (
            <div key={st} className="flex flex-col gap-3">
              {!state && <h2 className="text-sm font-semibold text-text-secondary">{st}</h2>}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {group.map((customer) => (
                  <CustomerColumn
                    key={customer.id}
                    date={date}
                    customer={customer}
                    shifts={shifts.filter((s) => s.customer_id === customer.id)}
                    assignmentsByZone={assignmentsByZone}
                    staffById={staffById}
                    selected={selected}
                    dragOverZone={dragOverZone}
                    setDragOverZone={setDragOverZone}
                    onChipClick={handleChipClick}
                    onZoneClick={handleZoneClick}
                    tryAssign={tryAssign}
                    jobsByShift={jobsByShift}
                    containerRateCards={containerRateCardsByCustomer.get(customer.id) ?? []}
                    startTimeConflict={startTimeConflict}
                  />
                ))}
              </div>
            </div>
          );
        })}
        {customers.length === 0 ? (
          <p className="text-sm text-text-secondary">Add customers on the Customers tab first.</p>
        ) : stateCustomers.length === 0 ? (
          <p className="text-sm text-text-secondary">No customers in {state}. Add one on the Customers tab.</p>
        ) : (
          visibleCustomers.length === 0 && (
            <p className="text-sm text-text-secondary">No customers match &quot;{customerQuery.trim()}&quot;.</p>
          )
        )}
      </div>
    </div>
  );
}

function PoolZone({
  title,
  staffList,
  selected,
  dragOverZone,
  setDragOverZone,
  onChipClick,
  tryAssign,
  assignmentsByStaff,
  zoneLabel,
}: {
  title: string;
  staffList: StaffRow[];
  selected: DragPayload | null;
  dragOverZone: string | null;
  setDragOverZone: (z: string | null) => void;
  onChipClick: (staffId: string, zoneKey: string, assignmentId: string | null, locked: boolean) => void;
  tryAssign: (staffId: string, target: string, from: string | null, assignmentId: string | null) => void;
  assignmentsByStaff: Map<string, AssignmentRow[]>;
  zoneLabel: (zoneKey: string) => string;
}) {
  const isDragOver = dragOverZone === POOL;

  return (
    <div>
      <div className="text-xs font-semibold text-text-muted mb-1">{title}</div>
      <ul
        onDragOver={(e) => {
          e.preventDefault();
          setDragOverZone(POOL);
        }}
        onDragLeave={() => setDragOverZone(null)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOverZone(null);
          try {
            const payload: DragPayload = JSON.parse(e.dataTransfer.getData("text/plain"));
            tryAssign(payload.staffId, POOL, payload.from, payload.assignmentId);
          } catch {
            // ignore malformed drag payloads
          }
        }}
        onClick={() => {
          if (selected) tryAssign(selected.staffId, POOL, selected.from, selected.assignmentId);
        }}
        className={`flex flex-col gap-1 min-h-8 rounded p-1 ${isDragOver ? "bg-hover" : ""}`}
      >
        {staffList.length === 0 && <li className="text-xs text-text-muted px-1">None</li>}
        {staffList.map((s) => {
          const tags = (assignmentsByStaff.get(s.id) ?? []).map((a) => zoneLabel(`${a.shift_id}::${a.role}`));
          const isSelected = selected?.staffId === s.id && selected?.from === POOL;
          return (
            <li
              key={s.id}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(
                  "text/plain",
                  JSON.stringify({ staffId: s.id, from: POOL, assignmentId: null })
                );
              }}
              onClick={(e) => {
                e.stopPropagation();
                onChipClick(s.id, POOL, null, false);
              }}
              className={`text-sm border border-border rounded px-2 py-1 cursor-grab ${isSelected ? "ring-2 ring-foreground" : ""}`}
            >
              <div>{s.full_name}</div>
              {tags.length > 0 && <div className="text-xs text-text-muted">{tags.join(" · ")}</div>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function CustomerColumn({
  date,
  customer,
  shifts,
  assignmentsByZone,
  staffById,
  selected,
  dragOverZone,
  setDragOverZone,
  onChipClick,
  onZoneClick,
  tryAssign,
  jobsByShift,
  containerRateCards,
  startTimeConflict,
}: {
  date: string;
  customer: CustomerRow;
  shifts: ShiftRow[];
  assignmentsByZone: Map<string, AssignmentRow[]>;
  staffById: Map<string, StaffRow>;
  selected: DragPayload | null;
  dragOverZone: string | null;
  setDragOverZone: (z: string | null) => void;
  onChipClick: (staffId: string, zoneKey: string, assignmentId: string | null, locked: boolean) => void;
  onZoneClick: (zoneKey: string, locked: boolean) => void;
  tryAssign: (staffId: string, target: string, from: string | null, assignmentId: string | null) => void;
  jobsByShift: Map<string, JobRow[]>;
  containerRateCards: ContainerRateCardRow[];
  startTimeConflict: (shiftId: string, newStart: string) => string | null;
}) {
  const [adding, setAdding] = useState(false);

  return (
    <div className="border border-border rounded p-3 flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <h3 className="font-semibold">{customer.name}</h3>
        <button
          type="button"
          onClick={() => setAdding((v) => !v)}
          title={`Add a shift for ${customer.name}`}
          aria-label={`Add a shift for ${customer.name}`}
          aria-expanded={adding}
          className="border border-border rounded w-6 h-6 leading-none text-sm"
        >
          {adding ? "−" : "+"}
        </button>
      </div>
      {adding && (
        <form
          action={async (formData) => {
            await addShift(formData);
            setAdding(false);
          }}
          className="flex flex-wrap gap-2 items-end text-sm border border-dashed border-border rounded p-2"
        >
          <input type="hidden" name="customer_id" value={customer.id} />
          <input type="hidden" name="date" value={date} />
          <label className="flex flex-col gap-1 text-xs text-text-muted">
            Shift type
            <select name="shift_type" className="border border-border rounded px-2 py-1 bg-panel text-sm text-foreground">
              {SHIFT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-text-muted">
            Start
            <input
              type="time"
              name="start_time"
              defaultValue="07:00"
              required
              className="border border-border rounded px-2 py-1 bg-panel text-sm text-foreground"
            />
          </label>
          <button type="submit" className="bg-foreground text-bg rounded px-3 py-1">
            Add shift
          </button>
        </form>
      )}
      {shifts.length === 0 && !adding && <p className="text-xs text-text-secondary">No shifts today.</p>}
      {shifts.map((shift) => (
        <ShiftBlock
          key={shift.id}
          shift={shift}
          assignmentsByZone={assignmentsByZone}
          staffById={staffById}
          selected={selected}
          dragOverZone={dragOverZone}
          setDragOverZone={setDragOverZone}
          onChipClick={onChipClick}
          onZoneClick={onZoneClick}
          tryAssign={tryAssign}
          jobs={jobsByShift.get(shift.id) ?? []}
          containerRateCards={containerRateCards}
          startTimeConflict={startTimeConflict}
        />
      ))}
    </div>
  );
}

function ShiftBlock({
  shift,
  assignmentsByZone,
  staffById,
  selected,
  dragOverZone,
  setDragOverZone,
  onChipClick,
  onZoneClick,
  tryAssign,
  jobs,
  containerRateCards,
  startTimeConflict,
}: {
  shift: ShiftRow;
  assignmentsByZone: Map<string, AssignmentRow[]>;
  staffById: Map<string, StaffRow>;
  selected: DragPayload | null;
  dragOverZone: string | null;
  setDragOverZone: (z: string | null) => void;
  onChipClick: (staffId: string, zoneKey: string, assignmentId: string | null, locked: boolean) => void;
  onZoneClick: (zoneKey: string, locked: boolean) => void;
  tryAssign: (staffId: string, target: string, from: string | null, assignmentId: string | null) => void;
  jobs: JobRow[];
  containerRateCards: ContainerRateCardRow[];
  startTimeConflict: (shiftId: string, newStart: string) => string | null;
}) {
  const locked = shift.status === "confirmed";
  const currentStart = shift.start_time.slice(0, 5);
  const [editingStart, setEditingStart] = useState(false);
  const [startValue, setStartValue] = useState(currentStart);
  const [startError, setStartError] = useState<string | null>(null);
  const [savingStart, setSavingStart] = useState(false);

  async function saveStart() {
    if (startValue === currentStart) {
      setEditingStart(false);
      return;
    }
    const conflict = startTimeConflict(shift.id, startValue);
    if (conflict) {
      setStartError(conflict);
      return;
    }
    setSavingStart(true);
    const result = await updateShiftStartTime(shift.id, startValue);
    setSavingStart(false);
    if (result.error) {
      setStartError(result.error);
      return;
    }
    setStartError(null);
    setEditingStart(false);
  }

  function cancelStart() {
    setStartValue(currentStart);
    setStartError(null);
    setEditingStart(false);
  }
  const roles = availableRoles(shift.shift_type);
  const required = requiredRole(shift.shift_type);
  const hasRequired = !required || (assignmentsByZone.get(`${shift.id}::${required}`)?.length ?? 0) > 0;

  return (
    <div className={`border rounded p-2 flex flex-col gap-2 ${locked ? "border-border opacity-90" : "border-border"}`}>
      <div className="flex items-center justify-between text-sm">
        <span className="flex items-center gap-1 flex-wrap">
          {shift.shift_type}
          {shift.is_overtime && <span className="text-warning-text"> (overtime)</span>} ·{" "}
          {editingStart && !locked ? (
            <>
              <input
                type="time"
                value={startValue}
                onChange={(e) => setStartValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") saveStart();
                  if (e.key === "Escape") cancelStart();
                }}
                autoFocus
                className="border border-border rounded px-1 bg-panel text-sm"
              />
              <button onClick={saveStart} disabled={savingStart || !startValue} className="text-xs">
                {savingStart ? "Saving…" : "Save"}
              </button>
              <button onClick={cancelStart} className="text-xs text-text-secondary">
                Cancel
              </button>
            </>
          ) : locked ? (
            <span title="Unlock the shift to change its start time">{currentStart}</span>
          ) : (
            <button
              onClick={() => {
                setStartValue(currentStart);
                setEditingStart(true);
              }}
              title="Change start time"
              className="underline decoration-dotted underline-offset-2"
            >
              {currentStart}
            </button>
          )}{" "}
          · <span className={locked ? "text-success-text" : "text-warning-text"}>{shift.status}</span>
        </span>
        <div className="flex gap-2">
          <button
            onClick={() => setShiftStatus(shift.id, locked ? "draft" : "confirmed")}
            disabled={!locked && !hasRequired}
            title={!locked && !hasRequired ? `Needs a ${required} assigned before confirming` : undefined}
            className="text-xs"
          >
            {locked ? "Unlock" : "Confirm"}
          </button>
          {!locked && (
            <button onClick={() => removeShift(shift.id)} className="text-xs text-danger-text">
              Remove
            </button>
          )}
        </div>
      </div>

      {startError && <p className="text-xs text-danger-text">{startError}</p>}

      {shift.shift_type === "container" && (
        <ContainerJobsSection shiftId={shift.id} jobs={jobs} containerRateCards={containerRateCards} locked={locked} />
      )}

      {roles.map((role) => {
        const zoneKey = `${shift.id}::${role}`;
        const zoneAssignments = assignmentsByZone.get(zoneKey) ?? [];
        const isDragOver = dragOverZone === zoneKey;
        return (
          <div key={role}>
            <div className="text-xs text-text-muted">
              {role}
              {role === required ? " *" : ""}
            </div>
            <ul
              onDragOver={(e) => {
                if (locked) return;
                e.preventDefault();
                setDragOverZone(zoneKey);
              }}
              onDragLeave={() => setDragOverZone(null)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOverZone(null);
                if (locked) return;
                try {
                  const payload: DragPayload = JSON.parse(e.dataTransfer.getData("text/plain"));
                  tryAssign(payload.staffId, zoneKey, payload.from, payload.assignmentId);
                } catch {
                  // ignore malformed drag payloads
                }
              }}
              onClick={() => onZoneClick(zoneKey, locked)}
              className={`flex flex-col gap-1 min-h-8 rounded p-1 border border-dashed ${
                isDragOver ? "bg-hover border-foreground" : "border-border"
              }`}
            >
              {zoneAssignments.length === 0 && (
                <li className="text-xs text-text-muted px-1">{locked ? "—" : "Drag staff here"}</li>
              )}
              {zoneAssignments.map((a) => {
                const person = staffById.get(a.staff_id);
                const isSelected = selected?.staffId === a.staff_id && selected?.from === zoneKey;
                return (
                  <li
                    key={a.id}
                    draggable={!locked}
                    onDragStart={(e) => {
                      e.dataTransfer.setData(
                        "text/plain",
                        JSON.stringify({ staffId: a.staff_id, from: zoneKey, assignmentId: a.id })
                      );
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onChipClick(a.staff_id, zoneKey, a.id, locked);
                    }}
                    className={`text-sm border border-border rounded px-2 py-1 flex justify-between items-center gap-2 ${
                      locked ? "" : "cursor-grab"
                    } ${isSelected ? "ring-2 ring-foreground" : ""}`}
                  >
                    <span>{person?.full_name ?? "?"}</span>
                    {!locked && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          unassignStaff(a.id);
                        }}
                        className="text-danger-text text-xs"
                      >
                        ✕
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function ContainerJobsSection({
  shiftId,
  jobs,
  containerRateCards,
  locked,
}: {
  shiftId: string;
  jobs: JobRow[];
  containerRateCards: ContainerRateCardRow[];
  locked: boolean;
}) {
  return (
    <div className="border border-border rounded p-2 flex flex-col gap-2">
      <div className="text-xs text-text-muted">Containers</div>
      <ul className="flex flex-col gap-1">
        {jobs.length === 0 && <li className="text-xs text-text-muted px-1">None added yet</li>}
        {jobs.map((j) => (
          <li
            key={j.id}
            className="text-sm border border-border rounded px-2 py-1 flex justify-between items-center gap-2"
          >
            <span>
              {j.type}
              {j.size ? ` — ${j.size}` : ""} · <span className="text-text-muted text-xs">{j.status}</span>
            </span>
            {j.status === "pending" && (
              <button onClick={() => removeContainerJob(j.id)} className="text-danger-text text-xs">
                ✕
              </button>
            )}
          </li>
        ))}
      </ul>
      {!locked &&
        (containerRateCards.length === 0 ? (
          <p className="text-xs text-text-muted">
            No container rate cards set up for this customer yet — add one on the Customers tab first.
          </p>
        ) : (
          <form action={addContainerJob.bind(null, shiftId)} className="flex gap-2 items-end text-sm">
            <select name="rate_card_id" required className="border border-border rounded px-2 py-1 bg-panel flex-1">
              {containerRateCards.map((rc) => (
                <option key={rc.id} value={rc.id}>
                  {rc.position_or_type}
                  {rc.size ? ` — ${rc.size}` : ""}
                </option>
              ))}
            </select>
            <button type="submit" className="text-xs border border-border rounded px-2 py-1">
              Add container
            </button>
          </form>
        ))}
    </div>
  );
}

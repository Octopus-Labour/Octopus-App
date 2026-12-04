import { useCallback, useEffect, useState } from "react";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { OvertimeApprovalModal } from "@/components/overtime-approval-modal";
import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { useAuth } from "@/lib/auth-context";
import { formatDuration, formatMoney, localISODate } from "@/lib/format";
import {
  getMyPay,
  getShiftLimit,
  getSignOnStatus,
  endBreak,
  signOff,
  signOn,
  recordOvertimeDecision,
  resolveShiftForScreen,
  startBreak,
  undoSignOff,
  type PayItem,
  type ShiftLimit,
  type ShiftToday,
  type SignOnStatus,
} from "@/lib/staff-api";
import { useTheme } from "@/hooks/use-theme";
import {
  breakLabel,
  computeBreakState,
  startLabel,
  UNDO_SIGN_OFF_MS,
  type BreakKind,
} from "@/lib/breaks";
import {
  cancelBreakReminders,
  cancelShiftLimitReminder,
  scheduleBreakReminders,
  scheduleShiftLimitReminder,
} from "@/lib/notifications";

// 75000 -> "1:15"
function formatMinSec(ms: number) {
  const total = Math.floor(Math.abs(ms) / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

// -> "10:45am"
function formatClock(d: Date) {
  const h = d.getHours();
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")}${h < 12 ? "am" : "pm"}`;
}

export default function HourlyWorkScreen() {
  const { staff } = useAuth();
  const theme = useTheme();
  // The shift picked on the Work tab (when rostered on more than once today).
  const { shiftId } = useLocalSearchParams<{ shiftId?: string }>();
  const [loading, setLoading] = useState(true);
  const [shift, setShift] = useState<ShiftToday | null>(null);
  const [status, setStatus] = useState<SignOnStatus | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [payToday, setPayToday] = useState<PayItem | null>(null);
  const [remindersBlocked, setRemindersBlocked] = useState(false);
  const [limit, setLimit] = useState<ShiftLimit | null>(null);
  const [overtimeClosed, setOvertimeClosed] = useState(false);

  const refresh = useCallback(async () => {
    if (!staff) return;
    const s = await resolveShiftForScreen(staff.sessionToken, "hourly", shiftId);
    setShift(s);
    if (s) {
      const st = await getSignOnStatus(staff.sessionToken, s.shift_id);
      setStatus(st);
      let lim: ShiftLimit | null = null;
      if (st) {
        try {
          lim = await getShiftLimit(staff.sessionToken, s.shift_id);
        } catch {
          lim = null; // overtime check unavailable; the shift itself still works
        }
      }
      setLimit(lim);
      // Keep the 7.5 h alert in place for a shift that's under way (e.g.
      // after an app restart). Never prompts for permission from here.
      if (st && !st.sign_off_time && lim) {
        scheduleShiftLimitReminder(new Date(lim.limit_at), false).catch(() => {});
      }
    }
  }, [staff, shiftId]);

  // Reload every time the screen comes into view, so a shift rostered in the
  // web app after the app was opened still shows up.
  useFocusEffect(
    useCallback(() => {
      refresh()
        .catch((e) => setError(e instanceof Error ? e.message : "Could not load your shift."))
        .finally(() => setLoading(false));
    }, [refresh])
  );

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // When the 15 min undo window closes, reload: if there's an overtime shift
  // later today, it takes over the screen.
  const undoUntilMs = status?.sign_off_time ? Date.parse(status.sign_off_time) + UNDO_SIGN_OFF_MS : null;
  const undoExpired = undoUntilMs !== null && now.getTime() >= undoUntilMs;
  useEffect(() => {
    if (undoExpired) refresh().catch(() => {});
  }, [undoExpired, refresh]);

  // Returns true if the action succeeded.
  async function withBusy(action: () => Promise<unknown>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      await action();
      await refresh();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleStartBreak(kind: BreakKind) {
    if (!staff || !shift) return;
    const startedAt = new Date();
    const ok = await withBusy(() => startBreak(staff.sessionToken, shift.shift_id));
    if (!ok) return;
    try {
      setRemindersBlocked(!(await scheduleBreakReminders(kind, startedAt)));
    } catch {
      setRemindersBlocked(true);
    }
  }

  async function handleEndBreak() {
    if (!staff || !shift) return;
    const ok = await withBusy(() => endBreak(staff.sessionToken, shift.shift_id));
    if (ok) cancelBreakReminders().catch(() => {});
  }

  async function handleSignOn() {
    if (!staff || !shift) return;
    const ok = await withBusy(() => signOn(staff.sessionToken, shift.shift_id));
    if (!ok) return;
    try {
      const lim = await getShiftLimit(staff.sessionToken, shift.shift_id);
      if (lim) await scheduleShiftLimitReminder(new Date(lim.limit_at), true);
    } catch {
      // the on-screen limit still works without the notification
    }
  }

  async function handleSignOff() {
    if (!staff || !shift) return;
    const ok = await withBusy(() => signOff(staff.sessionToken, shift.shift_id));
    if (!ok) return;
    cancelShiftLimitReminder().catch(() => {});
    try {
      const today = localISODate();
      const rows = await getMyPay(staff.sessionToken, today, today);
      setPayToday(rows.find((r) => r.label === "Hourly") ?? null);
    } catch {
      // pay summary is a nice-to-have; sign-off itself succeeded
    }
  }

  async function handleUndoSignOff() {
    if (!staff || !shift || !status) return;
    const ok = await withBusy(() => undoSignOff(staff.sessionToken, shift.shift_id));
    if (!ok) return;
    setPayToday(null);
  }

  // Supervisor's decision from the overtime popup. Returns an error message,
  // or null on success.
  async function handleOvertimeDecision(approved: boolean, name: string, email: string, signatureSvg: string) {
    if (!staff || !shift) return "Not signed in.";
    setBusy(true);
    try {
      await recordOvertimeDecision(staff.sessionToken, shift.shift_id, approved, name, email, signatureSvg);
      cancelShiftLimitReminder().catch(() => {});
      cancelBreakReminders().catch(() => {});
      setOvertimeClosed(false);
      await refresh();
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : "Couldn't save the decision.";
    } finally {
      setBusy(false);
    }
  }

  if (loading) return null;

  if (!shift) {
    return (
      <ThemedView style={styles.container}>
        <SafeAreaView style={styles.safeArea}>
          {error ? (
            <ThemedText themeColor="dangerText">{error}</ThemedText>
          ) : (
            <ThemedText type="subtitle">Not rostered for hourly work today.</ThemedText>
          )}
        </SafeAreaView>
      </ThemedView>
    );
  }

  const openBreak = status?.breaks.find((b) => !b.end_time) ?? null;
  const signedOff = !!status?.sign_off_time;
  // Overtime shifts only get plain, untimed breaks.
  const breakState = status ? computeBreakState(status.breaks, now, shift.is_overtime ? 2 : 0) : null;
  const canUndo = signedOff && undoUntilMs !== null && !undoExpired;

  // At 7.5 paid hours the clock stops until a supervisor decides on overtime.
  const limitAtMs = status && !signedOff && limit ? Date.parse(limit.limit_at) : null;
  const limitReached = limitAtMs !== null && now.getTime() >= limitAtMs;
  const awaitingOvertime = limitReached && limit?.decision === null;
  const overtimeDeclined = limitReached && limit?.decision === "declined";

  let elapsedMs = 0;
  if (status) {
    const start = Date.parse(status.sign_on_time);
    const end = status.sign_off_time
      ? Date.parse(status.sign_off_time)
      : Math.min(now.getTime(), limitAtMs ?? Infinity);
    let breakMs = 0;
    for (const b of status.breaks) {
      const bStart = Math.min(Date.parse(b.start_time), end);
      const bEnd = Math.min(b.end_time ? Date.parse(b.end_time) : end, end);
      breakMs += Math.max(0, bEnd - bStart);
    }
    elapsedMs = end - start - breakMs;
  }

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <OvertimeApprovalModal
          visible={awaitingOvertime && !overtimeClosed}
          busy={busy}
          onSubmit={handleOvertimeDecision}
          onLater={() => setOvertimeClosed(true)}
        />

        <ThemedText type="subtitle">{shift.customer_name}</ThemedText>
        <ThemedText type="small">
          {shift.role}
          {shift.is_overtime ? " · Overtime" : ""}
        </ThemedText>

        {!status && (
          <TouchableOpacity
            style={[styles.button, { backgroundColor: theme.textPrimary }]}
            disabled={busy}
            onPress={handleSignOn}
          >
            <ThemedText style={{ color: theme.bg, fontWeight: "600" }}>Sign on</ThemedText>
          </TouchableOpacity>
        )}

        {status && (
          <>
            <ThemedText type="title" style={styles.timer}>
              {formatDuration(elapsedMs)}
            </ThemedText>
            <ThemedText type="small">
              {signedOff ? "Signed off" : openBreak ? "On break" : "Working"}
            </ThemedText>

            {!signedOff && (
              <>
                {breakState?.mode === "onBreak" && (
                  <View style={[styles.breakCard, { borderColor: theme.border }]}>
                    <ThemedText type="small">{breakLabel(breakState.kind)}</ThemedText>
                    {breakState.remainingMs === null ? (
                      <ThemedText type="subtitle">{formatMinSec(breakState.elapsedMs)}</ThemedText>
                    ) : breakState.remainingMs >= 0 ? (
                      <ThemedText type="subtitle">{formatMinSec(breakState.remainingMs)} left</ThemedText>
                    ) : (
                      <ThemedText type="subtitle" themeColor="dangerText">
                        {formatMinSec(breakState.remainingMs)} over
                      </ThemedText>
                    )}
                    <TouchableOpacity
                      style={[styles.button, { backgroundColor: theme.textPrimary }]}
                      disabled={busy}
                      onPress={handleEndBreak}
                    >
                      <ThemedText style={{ color: theme.bg, fontWeight: "600" }}>End break</ThemedText>
                    </TouchableOpacity>
                  </View>
                )}

                {breakState?.mode === "ready" && (
                  <TouchableOpacity
                    style={[styles.button, { borderColor: theme.border, borderWidth: 1 }]}
                    disabled={busy}
                    onPress={() => handleStartBreak(breakState.nextKind)}
                  >
                    <ThemedText>{startLabel(breakState.nextKind)}</ThemedText>
                  </TouchableOpacity>
                )}

                {breakState?.mode === "waiting" && (
                  <>
                    {breakState.justEnded && (
                      <View style={[styles.button, { borderColor: theme.border, borderWidth: 1, opacity: 0.5 }]}>
                        <ThemedText>
                          {breakLabel(breakState.justEnded.kind)} done · {formatMinSec(breakState.justEnded.durationMs)}
                        </ThemedText>
                      </View>
                    )}
                    <ThemedText type="small" themeColor="textMuted">
                      {breakState.nextKind === "extra" ? "Next break" : breakLabel(breakState.nextKind)}{" "}
                      available from {formatClock(breakState.availableAt)}
                    </ThemedText>
                  </>
                )}

                {remindersBlocked && breakState?.mode === "onBreak" && (
                  <ThemedText type="small" themeColor="textMuted">
                    Notifications are off, so you won&apos;t get break reminders. Turn them on in your phone&apos;s
                    Settings.
                  </ThemedText>
                )}

                <TouchableOpacity
                  style={[styles.button, { backgroundColor: theme.dangerText }]}
                  disabled={busy || !!openBreak}
                  onPress={handleSignOff}
                >
                  <ThemedText style={{ color: "#fff", fontWeight: "600" }}>Sign off</ThemedText>
                </TouchableOpacity>
              </>
            )}

            {awaitingOvertime && (
              <>
                <ThemedText themeColor="dangerText" style={styles.centered}>
                  7.5 hours reached. Your clock has stopped. See your supervisor to approve overtime.
                </ThemedText>
                <TouchableOpacity
                  style={[styles.button, { backgroundColor: theme.textPrimary }]}
                  disabled={busy}
                  onPress={() => setOvertimeClosed(false)}
                >
                  <ThemedText style={{ color: theme.bg, fontWeight: "600" }}>Get overtime approval</ThemedText>
                </TouchableOpacity>
              </>
            )}

            {overtimeDeclined && (
              <ThemedText themeColor="dangerText" style={styles.centered}>
                Overtime was declined{limit?.decided_by ? ` by ${limit.decided_by}` : ""}. Please sign off.
              </ThemedText>
            )}

            {signedOff && payToday && (
              <ThemedText type="subtitle">Pay: {formatMoney(payToday.amount)}</ThemedText>
            )}

            {canUndo && undoUntilMs !== null && (
              <>
                <TouchableOpacity
                  style={[styles.button, { borderColor: theme.border, borderWidth: 1 }]}
                  disabled={busy}
                  onPress={handleUndoSignOff}
                >
                  <ThemedText>Undo sign off</ThemedText>
                </TouchableOpacity>
                <ThemedText type="small" themeColor="textMuted" style={styles.centered}>
                  Signed off by mistake? You can undo until {formatClock(new Date(undoUntilMs))}.
                </ThemedText>
              </>
            )}
          </>
        )}

        {error && <ThemedText themeColor="dangerText">{error}</ThemedText>}
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  safeArea: { flex: 1, padding: 24, gap: 16, alignItems: "center", justifyContent: "center" },
  timer: { fontSize: 48 },
  centered: { textAlign: "center" },
  breakCard: { width: "100%", borderWidth: 1, borderRadius: 8, padding: 16, gap: 8, alignItems: "center" },
  button: {
    borderRadius: 8,
    paddingVertical: 12,
    paddingHorizontal: 24,
    width: "100%",
    alignItems: "center",
  },
});

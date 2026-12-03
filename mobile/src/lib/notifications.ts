import * as Notifications from "expo-notifications";

import { TIMED_BREAKS, type BreakKind } from "./breaks";

// Show reminders as a banner (with sound) even while the app is open —
// staff will often have the app on screen during their break.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

const BREAK_PREFIX = "break-";
const SHIFT_LIMIT_ID = "shift-limit";

async function ensurePermission(ask: boolean): Promise<boolean> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (!ask || !current.canAskAgain) return false;
  const requested = await Notifications.requestPermissionsAsync();
  return requested.granted;
}

async function scheduleAt(identifier: string, fireAt: Date, title: string, body: string) {
  if (fireAt.getTime() <= Date.now()) return;
  // Re-using an identifier replaces the earlier notification, so calling
  // this again (e.g. on every screen refresh) never doubles up.
  await Notifications.scheduleNotificationAsync({
    identifier,
    content: { title, body, sound: true },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: fireAt },
  });
}

async function cancelWhere(match: (id: string) => boolean) {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled
      .filter((n) => match(n.identifier))
      .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier))
  );
}

// Schedules the "X minutes left" reminders for a timed break that started
// at startedAt. Returns false if notifications aren't allowed (the on-screen
// timer still works).
export async function scheduleBreakReminders(kind: BreakKind, startedAt: Date): Promise<boolean> {
  if (kind === "extra") return true;
  if (!(await ensurePermission(true))) return false;

  const rule = TIMED_BREAKS[kind];
  for (const minutesLeft of rule.remindersMinutesLeft) {
    await scheduleAt(
      `${BREAK_PREFIX}${kind}-${minutesLeft}`,
      new Date(startedAt.getTime() + (rule.minutes - minutesLeft) * 60_000),
      `${minutesLeft} minutes left`,
      `Your ${rule.label.toLowerCase()} (${rule.minutes} min) ends in ${minutesLeft} minutes. Remember to tap End break.`
    );
  }
  return true;
}

export function cancelBreakReminders() {
  return cancelWhere((id) => id.startsWith(BREAK_PREFIX));
}

// Alert when the shift reaches 7.5 paid hours (limitAt comes from the
// server: 8 h after sign-on on the first shift of the day, 7.5 h on later
// ones). It fires even if the app is closed. askPermission=false is for
// background refreshes: schedule only if already allowed, never prompt.
export async function scheduleShiftLimitReminder(limitAt: Date, askPermission: boolean) {
  if (!(await ensurePermission(askPermission))) return false;
  await scheduleAt(
    SHIFT_LIMIT_ID,
    limitAt,
    "7.5 hours reached: clock stopped",
    "See your supervisor to approve overtime. They can approve it in the app on your phone."
  );
  return true;
}

export function cancelShiftLimitReminder() {
  return cancelWhere((id) => id === SHIFT_LIMIT_ID);
}

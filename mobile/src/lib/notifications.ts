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

async function ensurePermission(): Promise<boolean> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (!current.canAskAgain) return false;
  const requested = await Notifications.requestPermissionsAsync();
  return requested.granted;
}

// Schedules the "X minutes left" reminders for a timed break that started
// at startedAt. Returns false if notifications aren't allowed (the on-screen
// timer still works).
export async function scheduleBreakReminders(kind: BreakKind, startedAt: Date): Promise<boolean> {
  if (kind === "extra") return true;
  if (!(await ensurePermission())) return false;

  const rule = TIMED_BREAKS[kind];
  for (const minutesLeft of rule.remindersMinutesLeft) {
    const fireAt = new Date(startedAt.getTime() + (rule.minutes - minutesLeft) * 60_000);
    if (fireAt.getTime() <= Date.now()) continue;
    await Notifications.scheduleNotificationAsync({
      content: {
        title: `${minutesLeft} minutes left`,
        body: `Your ${rule.label.toLowerCase()} (${rule.minutes} min) ends in ${minutesLeft} minutes. Remember to tap End break.`,
        sound: true,
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: fireAt },
    });
  }
  return true;
}

// Break reminders are the only notifications this app schedules, so ending
// a break early just clears everything still pending.
export function cancelBreakReminders() {
  return Notifications.cancelAllScheduledNotificationsAsync();
}

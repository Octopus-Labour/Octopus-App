import { useCallback, useRef, useState } from "react";
import { useFocusEffect, useRouter } from "expo-router";
import { RefreshControl, ScrollView, StyleSheet, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { useTheme } from "@/hooks/use-theme";
import { useAuth } from "@/lib/auth-context";
import { getMyShiftsToday, type RosteredShift, type ShiftType } from "@/lib/staff-api";

// The Work tab opens whatever the person is rostered on today instead of
// asking them to pick a work type. One shift: it opens straight away (once,
// so Back returns here rather than looping). Several: they choose which one
// to sign on for.

const SCREEN: Record<ShiftType, "/work/hourly" | "/work/containers" | "/work/rework"> = {
  hourly: "/work/hourly",
  container: "/work/containers",
  rework: "/work/rework",
};

const TYPE_LABEL: Record<ShiftType, string> = {
  hourly: "Hourly",
  container: "Containers",
  rework: "Rework",
};

// "07:30:00" -> "7:30am"
function formatStart(time: string) {
  const [h, m] = time.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")}${h < 12 ? "am" : "pm"}`;
}

export default function WorkTab() {
  const { staff } = useAuth();
  const theme = useTheme();
  const router = useRouter();
  const [shifts, setShifts] = useState<RosteredShift[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const autoOpened = useRef(false);

  const open = useCallback(
    (s: RosteredShift) => router.push({ pathname: SCREEN[s.shift_type], params: { shiftId: s.shift_id } }),
    [router]
  );

  const load = useCallback(async () => {
    if (!staff) return;
    try {
      const rows = await getMyShiftsToday(staff.sessionToken);
      setShifts(rows);
      setError(null);
      if (rows.length === 1 && !autoOpened.current) {
        autoOpened.current = true;
        open(rows[0]);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load your roster.");
    }
  }, [staff, open]);

  // Reload whenever the tab comes into view, so a shift added in the web
  // app after the app was opened still shows up.
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  async function onRefresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={["bottom"]}>
        <ScrollView
          contentContainerStyle={styles.scroll}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        >
          <ThemedText type="title" style={styles.title}>
            Today&apos;s work
          </ThemedText>

          {error && <ThemedText themeColor="dangerText">{error}</ThemedText>}

          {shifts !== null && shifts.length === 0 && !error && (
            <ThemedText>You&apos;re not rostered on today. Check with your supervisor.</ThemedText>
          )}

          {shifts !== null && shifts.length > 1 && (
            <ThemedText themeColor="textSecondary">You&apos;re rostered on more than once today. Pick one to sign on for.</ThemedText>
          )}

          {(shifts ?? []).map((s) => (
            <TouchableOpacity
              key={s.shift_id}
              style={[styles.card, { borderColor: s.signed_on ? theme.textPrimary : theme.border }]}
              onPress={() => open(s)}
            >
              <View style={styles.cardHeader}>
                <ThemedText type="subtitle" style={styles.customer}>
                  {s.customer_name}
                </ThemedText>
                {s.signed_on && <Badge label="Signed on" theme={theme} strong />}
                {!s.signed_on && s.finished && <Badge label="Finished" theme={theme} />}
              </View>
              <ThemedText>
                {TYPE_LABEL[s.shift_type]}
                {s.is_overtime ? " · Overtime" : ""} · {formatStart(s.start_time)}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {s.role}
              </ThemedText>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
  );
}

function Badge({ label, theme, strong }: { label: string; theme: Record<string, string>; strong?: boolean }) {
  return (
    <View
      style={[
        styles.badge,
        strong ? { backgroundColor: theme.textPrimary } : { borderColor: theme.border, borderWidth: 1 },
      ]}
    >
      <ThemedText type="small" style={strong ? { color: theme.bg } : undefined}>
        {label}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  safeArea: { flex: 1 },
  scroll: { padding: 24, gap: 16 },
  title: { fontSize: 24, marginBottom: 8 },
  card: { borderWidth: 1, borderRadius: 12, padding: 20, gap: 4 },
  cardHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  customer: { flex: 1 },
  badge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 2 },
});

import { router } from "expo-router";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { ThemeToggle } from "@/components/theme-toggle";
import { useTheme } from "@/hooks/use-theme";

// Opened from the gear on the Home screen. Hidden from the tab bar.
export default function SettingsScreen() {
  const theme = useTheme();

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={["top"]}>
        <View style={styles.header}>
          <TouchableOpacity
            onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <ThemedText type="link">‹ Back</ThemedText>
          </TouchableOpacity>
        </View>

        <ThemedText type="title">Settings</ThemedText>

        <View style={[styles.section, { borderColor: theme.border }]}>
          <ThemedText type="smallBold">Appearance</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Auto follows your phone&apos;s light or dark setting.
          </ThemedText>
          <ThemeToggle />
        </View>
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  safeArea: { flex: 1, padding: 24, gap: 16 },
  header: { flexDirection: "row", alignItems: "center" },
  section: { borderWidth: 1, borderRadius: 12, padding: 16, gap: 10, alignItems: "flex-start" },
});

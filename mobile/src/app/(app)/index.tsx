import { router } from "expo-router";
import { SymbolView } from "expo-symbols";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { BrandLogo } from "@/components/brand-logo";
import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { useTheme } from "@/hooks/use-theme";
import { useAuth } from "@/lib/auth-context";

export default function HomeScreen() {
  const { staff, signOut } = useAuth();
  const theme = useTheme();

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.topBar}>
          <TouchableOpacity
            onPress={() => router.push("/settings")}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Settings"
          >
            <SymbolView
              name={{ ios: "gearshape", android: "settings" }}
              size={26}
              tintColor={theme.textSecondary}
              fallback={<ThemedText themeColor="textSecondary">⚙︎</ThemedText>}
            />
          </TouchableOpacity>
        </View>

        <View style={styles.content}>
          <BrandLogo size={56} />
          <ThemedText type="title">Hi, {staff?.fullName}</ThemedText>
          <TouchableOpacity onPress={signOut}>
            <ThemedText type="link">Sign out</ThemedText>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  safeArea: { flex: 1, padding: 24 },
  topBar: { flexDirection: "row", justifyContent: "flex-end" },
  content: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
});

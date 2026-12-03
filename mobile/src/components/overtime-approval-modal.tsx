import { useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { SignaturePad } from "@/components/signature-pad";
import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { useTheme } from "@/hooks/use-theme";

// Shown when an hourly shift reaches 7.5 paid hours. The supervisor fills it
// in on the team member's phone: Approve (overtime continues as a new
// shift) or Decline (the team member signs off). Name, email and a drawn
// signature are required either way.
export function OvertimeApprovalModal({
  visible,
  busy,
  onSubmit,
  onLater,
}: {
  visible: boolean;
  busy: boolean;
  onSubmit: (approved: boolean, name: string, email: string, signatureSvg: string) => Promise<string | null>;
  onLater: () => void;
}) {
  const theme = useTheme();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [signature, setSignature] = useState<string | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Changing the key remounts the pad, which clears it.
  const [padKey, setPadKey] = useState(0);

  async function submit(approved: boolean) {
    if (!name.trim()) return setError("Enter the supervisor's name.");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) return setError("Enter a valid supervisor email.");
    if (!signature) return setError("The supervisor needs to sign.");
    setError(null);
    const result = await onSubmit(approved, name.trim(), email.trim(), signature);
    if (result) {
      setError(result);
    } else {
      setName("");
      setEmail("");
      setSignature(null);
      setPadKey((k) => k + 1);
    }
  }

  const input = [styles.input, { borderColor: theme.border, color: theme.textPrimary }];

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onLater}>
      <ThemedView style={styles.flex}>
        <SafeAreaView style={styles.flex} edges={["top", "bottom"]}>
          <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
            <ScrollView
              contentContainerStyle={styles.content}
              scrollEnabled={!drawing}
              keyboardShouldPersistTaps="handled"
            >
              <ThemedText type="subtitle">Overtime approval</ThemedText>
              <ThemedText style={styles.centered}>
                You&apos;ve worked 7.5 hours, so your clock has stopped. Ask your supervisor to approve or decline
                overtime below.
              </ThemedText>

              <TextInput
                style={input}
                value={name}
                onChangeText={setName}
                placeholder="Supervisor name"
                placeholderTextColor={theme.textMuted}
                autoCapitalize="words"
              />
              <TextInput
                style={input}
                value={email}
                onChangeText={setEmail}
                placeholder="Supervisor email"
                placeholderTextColor={theme.textMuted}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
              />

              <SignaturePad key={padKey} onChange={setSignature} onDrawingChange={setDrawing} />

              {error && <ThemedText themeColor="dangerText">{error}</ThemedText>}

              <View style={styles.row}>
                <TouchableOpacity
                  style={[styles.button, styles.half, { borderColor: theme.border, borderWidth: 1 }]}
                  disabled={busy}
                  onPress={() => submit(false)}
                >
                  <ThemedText>No, decline</ThemedText>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.button, styles.half, { backgroundColor: theme.textPrimary }]}
                  disabled={busy}
                  onPress={() => submit(true)}
                >
                  <ThemedText style={{ color: theme.bg, fontWeight: "600" }}>
                    {busy ? "Saving…" : "Yes, approve"}
                  </ThemedText>
                </TouchableOpacity>
              </View>

              <TouchableOpacity onPress={onLater} disabled={busy}>
                <ThemedText type="small" themeColor="textSecondary">
                  Supervisor not here yet? Close for now
                </ThemedText>
              </TouchableOpacity>
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </ThemedView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 24, gap: 14, alignItems: "center" },
  centered: { textAlign: "center" },
  input: { width: "100%", borderWidth: 1, borderRadius: 8, padding: 12, fontSize: 16 },
  row: { flexDirection: "row", gap: 12, width: "100%" },
  button: { borderRadius: 8, paddingVertical: 14, alignItems: "center" },
  half: { flex: 1 },
});

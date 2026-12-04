import { useState } from "react";
import {
  ActivityIndicator,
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
import * as ImagePicker from "expo-image-picker";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";

import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { useTheme } from "@/hooks/use-theme";
import {
  checklistProgress,
  CHECKLIST_STEPS,
  resolveContainerNumber,
  saveContainerChecks,
  uploadContainerPhoto,
  type ContainerChecklist,
  type Job,
} from "@/lib/staff-api";

// Container checklist, filled in before a container job can be finalised
// (finalise_job enforces it too, 0019):
//   1. photo of the empty container
//   2. photo of the container number: read by AI on the server and compared
//      with the typed number; if they differ, a second check (retake, use the
//      number from the photo, or confirm the typed one with a note)
//   3. "empty and swept" tick
//   4. damage yes/no (notes required for yes)
// Anyone rostered on the shift can fill it in; only the manager finalises.

// Phone photos are several MB; shrink to ~1600px wide JPEG before upload.
// Plenty for reading a container number, and quick on mobile data.
async function takePhoto(): Promise<string | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) {
    throw new Error("Camera access is off. Turn it on for Octopus Labour in your phone's Settings.");
  }
  const result = await ImagePicker.launchCameraAsync({ mediaTypes: "images", quality: 0.5 });
  if (result.canceled || !result.assets?.[0]) return null;
  const asset = result.assets[0];
  const context = ImageManipulator.manipulate(asset.uri);
  if (!asset.width || asset.width > 1600) context.resize({ width: 1600, height: null });
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.6, base64: true });
  return saved.base64 ?? null;
}

export function ContainerChecklistModal({
  visible,
  job,
  checklist,
  token,
  onClose,
  onChanged,
}: {
  visible: boolean;
  job: Job | null;
  checklist: ContainerChecklist | null;
  token: string;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const theme = useTheme();
  // The parent remounts this (key = job id) for each job, so state starts
  // fresh from the saved checklist every time it opens.
  const [typedNumber, setTypedNumber] = useState(checklist?.container_number ?? job?.container_number ?? "");
  const [busy, setBusy] = useState<null | "empty" | "number" | "checks" | "resolve">(null);
  const [error, setError] = useState<string | null>(null);
  const [checkDigitOk, setCheckDigitOk] = useState<boolean | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [note, setNote] = useState("");
  const [damageNotes, setDamageNotes] = useState(checklist?.damage_notes ?? "");
  // "Yes" to damage is shown straight away but only saved once notes are in.
  const [damageYes, setDamageYes] = useState(checklist?.damage === true);


  if (!job) return null;

  async function run(kind: NonNullable<typeof busy>, action: () => Promise<unknown>) {
    setBusy(kind);
    setError(null);
    try {
      await action();
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(null);
    }
  }

  function photo(kind: "empty" | "number") {
    if (kind === "number" && !typedNumber.trim()) {
      setError("Enter the container number first.");
      return;
    }
    run(kind, async () => {
      const base64 = await takePhoto();
      if (!base64) return;
      const result = await uploadContainerPhoto(
        token,
        job!.job_id,
        kind,
        base64,
        kind === "number" ? typedNumber.trim() : undefined
      );
      if (kind === "number") {
        setCheckDigitOk(result.checkDigitOk);
        setConfirming(false);
        setNote("");
      }
    });
  }

  function saveChecks(swept: boolean, damage: boolean | null, notes: string) {
    run("checks", () => saveContainerChecks(token, job!.job_id, swept, damage, damage ? notes.trim() : null));
  }

  const c = checklist;
  const done = checklistProgress(c);
  const swept = c?.swept ?? false;
  const damage = c?.damage ?? null;
  const mismatch = c?.has_number_photo && c.number_matches !== true && !c.number_confirmed;
  const input = [styles.input, { borderColor: theme.border, color: theme.textPrimary }];

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <ThemedView style={styles.flex}>
        <SafeAreaView style={styles.flex} edges={["top", "bottom"]}>
          <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
            <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
              <View style={styles.header}>
                <ThemedText type="subtitle" style={styles.flex}>
                  Container checklist
                </ThemedText>
                <TouchableOpacity onPress={onClose} disabled={busy !== null}>
                  <ThemedText themeColor="textSecondary">Done</ThemedText>
                </TouchableOpacity>
              </View>
              <ThemedText type="small" themeColor="textSecondary">
                {job.type} ({job.size ?? "—"}) · {done}/{CHECKLIST_STEPS} done
              </ThemedText>

              {error && <ThemedText themeColor="dangerText">{error}</ThemedText>}

              {/* 1. Empty container */}
              <Step title="1. Photo of the empty container" done={!!c?.has_empty_photo} theme={theme}>
                <ActionButton
                  label={c?.has_empty_photo ? "Retake photo" : "Take photo"}
                  busyLabel="Uploading…"
                  busy={busy === "empty"}
                  disabled={busy !== null}
                  onPress={() => photo("empty")}
                  theme={theme}
                />
              </Step>

              {/* 2. Container number */}
              <Step
                title="2. Container number"
                done={!!c?.has_number_photo && (c.number_matches === true || c.number_confirmed)}
                theme={theme}
              >
                <TextInput
                  style={input}
                  value={typedNumber}
                  onChangeText={setTypedNumber}
                  placeholder="e.g. MSKU1234567"
                  placeholderTextColor={theme.textMuted}
                  autoCapitalize="characters"
                  autoCorrect={false}
                />
                <ActionButton
                  label={c?.has_number_photo ? "Retake number photo" : "Take photo of the number"}
                  busyLabel="Reading the number…"
                  busy={busy === "number"}
                  disabled={busy !== null}
                  onPress={() => photo("number")}
                  theme={theme}
                />
                {checkDigitOk === false && (
                  <ThemedText type="small" themeColor="warningText">
                    This number fails the container check digit — double-check it.
                  </ThemedText>
                )}
                {c?.has_number_photo && c.number_matches === true && (
                  <ThemedText type="small" themeColor="successText">
                    ✓ Photo matches {c.container_number}
                  </ThemedText>
                )}
                {c?.has_number_photo && c.number_matches !== true && c.number_confirmed && (
                  <ThemedText type="small" themeColor="successText">
                    ✓ {c.container_number} confirmed by hand (photo read {c.detected_number ?? "nothing"})
                  </ThemedText>
                )}
                {mismatch && (
                  <View style={[styles.mismatch, { borderColor: theme.warningText }]}>
                    <ThemedText type="smallBold" themeColor="warningText">
                      {c!.detected_number
                        ? `The photo reads ${c!.detected_number} but you entered ${c!.container_number}.`
                        : "Couldn't read a number from the photo."}
                    </ThemedText>
                    <ActionButton
                      label="Retake photo"
                      busy={busy === "number"}
                      busyLabel="Reading the number…"
                      disabled={busy !== null}
                      onPress={() => photo("number")}
                      theme={theme}
                    />
                    {c!.detected_number && (
                      <ActionButton
                        label={`Use ${c!.detected_number}`}
                        busy={busy === "resolve" && !confirming}
                        busyLabel="Saving…"
                        disabled={busy !== null}
                        onPress={() => run("resolve", () => resolveContainerNumber(token, job.job_id, true))}
                        theme={theme}
                      />
                    )}
                    {!confirming ? (
                      <ActionButton
                        label={`${c!.container_number} is correct`}
                        disabled={busy !== null}
                        onPress={() => setConfirming(true)}
                        theme={theme}
                      />
                    ) : (
                      <>
                        <TextInput
                          style={input}
                          value={note}
                          onChangeText={setNote}
                          placeholder="Why is the typed number right? e.g. number on door is faded"
                          placeholderTextColor={theme.textMuted}
                        />
                        <ActionButton
                          label="Confirm"
                          busy={busy === "resolve"}
                          busyLabel="Saving…"
                          disabled={busy !== null || !note.trim()}
                          onPress={() => run("resolve", () => resolveContainerNumber(token, job.job_id, false, note.trim()))}
                          theme={theme}
                        />
                      </>
                    )}
                  </View>
                )}
              </Step>

              {/* 3. Swept */}
              <Step title="3. Empty and swept" done={swept} theme={theme}>
                <TouchableOpacity
                  style={styles.checkRow}
                  disabled={busy !== null}
                  onPress={() => saveChecks(!swept, damage, damageNotes)}
                >
                  <View style={[styles.checkbox, { borderColor: theme.textPrimary }, swept && { backgroundColor: theme.textPrimary }]}>
                    {swept && <ThemedText style={{ color: theme.bg, fontWeight: "700" }}>✓</ThemedText>}
                  </View>
                  <ThemedText style={styles.flex}>Container is empty and swept</ThemedText>
                </TouchableOpacity>
              </Step>

              {/* 4. Damage */}
              <Step title="4. Any container or product damage?" done={damage !== null} theme={theme}>
                <View style={styles.row}>
                  <Choice
                    label="No"
                    selected={damage === false}
                    disabled={busy !== null}
                    onPress={() => {
                      setDamageYes(false);
                      setDamageNotes("");
                      saveChecks(swept, false, "");
                    }}
                    theme={theme}
                  />
                  <Choice
                    label="Yes"
                    selected={damageYes}
                    disabled={busy !== null}
                    onPress={() => setDamageYes(true)}
                    theme={theme}
                  />
                </View>
                {damageYes && (
                  <>
                    <TextInput
                      style={[input, styles.multiline]}
                      value={damageNotes}
                      onChangeText={setDamageNotes}
                      placeholder="Describe the damage"
                      placeholderTextColor={theme.textMuted}
                      multiline
                    />
                    <ActionButton
                      label={damage === true ? "Update damage notes" : "Save damage"}
                      busy={busy === "checks"}
                      busyLabel="Saving…"
                      disabled={busy !== null || !damageNotes.trim()}
                      onPress={() => saveChecks(swept, true, damageNotes)}
                      theme={theme}
                    />
                  </>
                )}
              </Step>

              {done === CHECKLIST_STEPS && (
                <ThemedText themeColor="successText">Checklist complete. The manager can now finalise.</ThemedText>
              )}
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </ThemedView>
    </Modal>
  );
}

function Step({
  title,
  done,
  theme,
  children,
}: {
  title: string;
  done: boolean;
  theme: Record<string, string>;
  children: React.ReactNode;
}) {
  return (
    <View style={[styles.step, { borderColor: done ? theme.successText : theme.border }]}>
      <View style={styles.header}>
        <ThemedText type="smallBold" style={styles.flex}>
          {title}
        </ThemedText>
        {done && <ThemedText themeColor="successText">✓</ThemedText>}
      </View>
      {children}
    </View>
  );
}

function ActionButton({
  label,
  busyLabel,
  busy,
  disabled,
  onPress,
  theme,
}: {
  label: string;
  busyLabel?: string;
  busy?: boolean;
  disabled?: boolean;
  onPress: () => void;
  theme: Record<string, string>;
}) {
  return (
    <TouchableOpacity
      style={[styles.button, { borderColor: theme.border }, disabled && !busy && styles.disabled]}
      disabled={disabled}
      onPress={onPress}
    >
      {busy && <ActivityIndicator color={theme.textPrimary} />}
      <ThemedText type="small">{busy && busyLabel ? busyLabel : label}</ThemedText>
    </TouchableOpacity>
  );
}

function Choice({
  label,
  selected,
  disabled,
  onPress,
  theme,
}: {
  label: string;
  selected: boolean;
  disabled?: boolean;
  onPress: () => void;
  theme: Record<string, string>;
}) {
  return (
    <TouchableOpacity
      style={[styles.choice, { borderColor: theme.border }, selected && { backgroundColor: theme.hoverBg, borderColor: theme.textPrimary }]}
      disabled={disabled}
      onPress={onPress}
    >
      <ThemedText>{label}</ThemedText>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 24, gap: 14 },
  header: { flexDirection: "row", alignItems: "center", gap: 8 },
  step: { borderWidth: 1, borderRadius: 12, padding: 14, gap: 10 },
  input: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 16 },
  multiline: { minHeight: 70, textAlignVertical: "top" },
  button: {
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 8,
  },
  disabled: { opacity: 0.5 },
  mismatch: { borderWidth: 1, borderRadius: 8, padding: 12, gap: 8 },
  checkRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  checkbox: { width: 26, height: 26, borderWidth: 2, borderRadius: 6, alignItems: "center", justifyContent: "center" },
  row: { flexDirection: "row", gap: 8 },
  choice: { borderWidth: 1, borderRadius: 8, paddingVertical: 10, paddingHorizontal: 24 },
});

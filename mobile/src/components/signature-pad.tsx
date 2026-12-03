import { useEffect, useRef, useState } from "react";
import { PanResponder, StyleSheet, TouchableOpacity, View, type LayoutChangeEvent } from "react-native";
import Svg, { Path } from "react-native-svg";

import { ThemedText } from "@/components/themed-text";
import { useTheme } from "@/hooks/use-theme";

// Finger-drawn signature. Each stroke is an SVG path; toSvg() turns the
// strokes into a standalone black-on-white SVG image for storage, so it
// looks the same in the web dashboard whatever theme the phone was in.

export function SignaturePad({
  onChange,
  onDrawingChange,
}: {
  onChange: (svg: string | null) => void;
  // true while a finger is down, so a surrounding ScrollView can stop scrolling
  onDrawingChange?: (drawing: boolean) => void;
}) {
  const theme = useTheme();
  const [strokes, setStrokes] = useState<string[]>([]);
  const [size, setSize] = useState({ width: 300, height: 160 });
  const current = useRef("");
  const strokesRef = useRef<string[]>([]);

  function emit(next: string[]) {
    strokesRef.current = next;
    setStrokes(next);
    onChange(next.length === 0 ? null : toSvg(next, size.width, size.height));
  }

  // The PanResponder is created once, so it calls emit through a ref that
  // always points at the latest version (current size / onChange).
  const emitRef = useRef(emit);
  useEffect(() => {
    emitRef.current = emit;
  });

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        const { locationX: x, locationY: y } = e.nativeEvent;
        current.current = `M${x.toFixed(1)} ${y.toFixed(1)}`;
        onDrawingChange?.(true);
        setStrokes([...strokesRef.current, current.current]);
      },
      onPanResponderMove: (e) => {
        const { locationX: x, locationY: y } = e.nativeEvent;
        current.current += ` L${x.toFixed(1)} ${y.toFixed(1)}`;
        setStrokes([...strokesRef.current, current.current]);
      },
      onPanResponderRelease: () => {
        onDrawingChange?.(false);
        // a tap with no movement still counts as a dot
        const stroke = current.current.includes("L") ? current.current : `${current.current} l0.1 0`;
        current.current = "";
        emitRef.current([...strokesRef.current, stroke]);
      },
      onPanResponderTerminate: () => onDrawingChange?.(false),
    })
  ).current;

  function onLayout(e: LayoutChangeEvent) {
    const { width, height } = e.nativeEvent.layout;
    setSize({ width, height });
  }

  return (
    <View style={styles.wrapper}>
      <View
        style={[styles.pad, { borderColor: theme.border }]}
        onLayout={onLayout}
        {...pan.panHandlers}
      >
        <Svg width="100%" height="100%">
          {strokes.map((d, i) => (
            <Path
              key={i}
              d={d}
              stroke={theme.textPrimary}
              strokeWidth={2.5}
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}
        </Svg>
        {strokes.length === 0 && (
          <View style={styles.placeholder} pointerEvents="none">
            <ThemedText type="small" themeColor="textMuted">
              Supervisor signs here
            </ThemedText>
          </View>
        )}
      </View>
      <TouchableOpacity onPress={() => emit([])} style={styles.clear}>
        <ThemedText type="small" themeColor="textSecondary">
          Clear signature
        </ThemedText>
      </TouchableOpacity>
    </View>
  );
}

function toSvg(strokes: string[], width: number, height: number) {
  const w = Math.round(width);
  const h = Math.round(height);
  const paths = strokes
    .map((d) => `<path d="${d}" stroke="#000" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#fff"/>${paths}</svg>`;
}

const styles = StyleSheet.create({
  wrapper: { width: "100%", gap: 4 },
  pad: { width: "100%", height: 170, borderWidth: 1, borderRadius: 8, overflow: "hidden" },
  placeholder: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center" },
  clear: { alignSelf: "flex-end", padding: 4 },
});

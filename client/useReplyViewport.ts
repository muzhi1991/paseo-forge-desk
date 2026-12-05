import { useCallback, useEffect, useRef, useState } from "react";
import { Keyboard, Platform, View, type KeyboardEvent } from "react-native";
import { ScrollView } from "@getpaseo/plugin/client/ui";

type VisualViewport = {
  offsetTop: number;
  height: number;
  addEventListener(event: string, handler: () => void): void;
  removeEventListener(event: string, handler: () => void): void;
};

// Measure the unpadded outer panel. Paseo or iOS may have already reduced
// its height, so only compensate for keyboard overlap still inside the panel.
export function useReplyViewport(scope: string) {
  const panel = useRef<View>(null),
    scroll = useRef<React.ElementRef<typeof ScrollView>>(null);
  const focused = useRef(false),
    keyboardTop = useRef<number | null>(null),
    generation = useRef(0);
  const [isFocused, setIsFocused] = useState(false);
  const [inset, setInset] = useState(0);
  const reveal = useCallback(() => {
    if (focused.current) scroll.current?.scrollToEnd({ animated: true });
  }, []);
  const measure = useCallback(() => {
    const ticket = ++generation.current,
      top = keyboardTop.current;
    if (!focused.current || top === null) {
      setInset(0);
      return;
    }
    panel.current?.measureInWindow((_x, y, _w, height) => {
      if (ticket !== generation.current || !focused.current) return;
      setInset(Math.min(height, Math.max(0, Math.round(y + height - top))));
    });
  }, []);
  const focusReply = useCallback(() => {
    focused.current = true;
    setIsFocused(true);
    measure();
    reveal();
  }, [measure, reveal]);
  const blurReply = useCallback(() => {
    focused.current = false;
    setIsFocused(false);
    ++generation.current;
    setInset(0);
  }, []);
  useEffect(() => {
    focused.current = false;
    setIsFocused(false);
    setInset(0);
    const clean = () => {
      focused.current = false;
      ++generation.current;
      keyboardTop.current = null;
    };
    if (Platform.OS === "web") {
      const viewport = (globalThis as { visualViewport?: VisualViewport })
        .visualViewport;
      const update = () => {
        keyboardTop.current = viewport
          ? viewport.offsetTop + viewport.height
          : null;
        measure();
      };
      update();
      viewport?.addEventListener("resize", update);
      viewport?.addEventListener("scroll", update);
      return () => {
        viewport?.removeEventListener("resize", update);
        viewport?.removeEventListener("scroll", update);
        clean();
      };
    }
    const frame = (event: KeyboardEvent) => {
      keyboardTop.current =
        event.endCoordinates.height > 0 ? event.endCoordinates.screenY : null;
      measure();
    };
    const hide = () => {
      keyboardTop.current = null;
      measure();
    };
    keyboardTop.current = Keyboard.metrics?.()?.screenY ?? null;
    const subscriptions = [
      Keyboard.addListener("keyboardDidShow", frame),
      Keyboard.addListener("keyboardDidHide", hide),
    ];
    if (Platform.OS === "ios") {
      const willChange = (event: KeyboardEvent) => {
        if (focused.current && event.duration > 0)
          Keyboard.scheduleLayoutAnimation(event);
        frame(event);
      };
      subscriptions.push(
        Keyboard.addListener("keyboardWillShow", willChange),
        Keyboard.addListener("keyboardWillChangeFrame", willChange),
        Keyboard.addListener("keyboardDidChangeFrame", frame),
        Keyboard.addListener("keyboardWillHide", hide),
      );
    }
    return () => {
      subscriptions.forEach((s) => s.remove());
      clean();
    };
  }, [measure, scope]);
  return {
    panel,
    scroll,
    inset,
    isFocused,
    measure,
    reveal,
    focusReply,
    blurReply,
  };
}

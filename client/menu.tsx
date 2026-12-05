import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { BackHandler, Pressable, StyleSheet, Text, View } from "react-native";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useColors } from "./ui";

type Entry = { label: string; icon: string; run: () => void; danger?: boolean };
type Reaction = { label: string; run: () => void };
type Options = { entries: Entry[]; reactions?: Reaction[] };
type Anchor = React.ElementRef<typeof View>;
const Open = createContext<(anchor: Anchor, actions: Options) => void>(
  () => {},
);
export function ActionMenu({
  label,
  icon,
  options,
}: {
  label: string;
  icon: string;
  options: () => Options;
}) {
  const anchor = useRef<Anchor>(null),
    open = useContext(Open),
    c = useColors();
  return (
    <View collapsable={false} ref={anchor}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => {
          if (anchor.current) open(anchor.current, options());
        }}
        style={({ pressed }) => ({
          width: 40,
          height: 40,
          borderRadius: 6,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: pressed ? c.surface2 : "transparent",
        })}
      >
        <Icon name={icon} size={18} color={c.foregroundMuted} />
      </Pressable>
    </View>
  );
}
export function MenuHost({ children }: { children: React.ReactNode }) {
  const root = useRef<Anchor>(null),
    c = useColors();
  const [menu, set] = useState<
    | (Options & {
        left: number;
        top?: number;
        bottom?: number;
        width: number;
        maxHeight: number;
      })
    | null
  >(null);
  useEffect(() => {
    if (!menu) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      set(null);
      return true;
    });
    type KeyHandler = (e: { key: string }) => void;
    const doc = (
      globalThis as {
        document?: {
          addEventListener: (type: string, fn: KeyHandler) => void;
          removeEventListener: (type: string, fn: KeyHandler) => void;
        };
      }
    ).document;
    const escape: KeyHandler = (e) => {
      if (e.key === "Escape") set(null);
    };
    doc?.addEventListener("keydown", escape);
    return () => {
      sub.remove();
      doc?.removeEventListener("keydown", escape);
    };
  }, [menu]);
  function open(anchor: Anchor, actions: Options) {
    anchor.measureInWindow((x, y, w, h) =>
      root.current?.measureInWindow((rx, ry, rw, rh) => {
        const width = Math.min(208, rw - 12),
          below = rh - (y - ry + h) - 8,
          above = y - ry - 8,
          up =
            below <
              actions.entries.length * 40 +
                (actions.reactions?.length ? 46 : 0) +
                8 && above > below;
        set({
          ...actions,
          width,
          left: Math.max(6, Math.min(rw - width - 6, x - rx + w - width)),
          ...(up ? { bottom: rh - (y - ry) + 3 } : { top: y - ry + h + 3 }),
          maxHeight: Math.max(40, up ? above : below),
        });
      }),
    );
  }
  function pick(run: () => void) {
    set(null);
    run();
  }
  return (
    <Open.Provider value={open}>
      <View
        ref={root}
        collapsable={false}
        onLayout={() => set(null)}
        style={{ flex: 1, minHeight: 0 }}
      >
        {children}
        {menu && (
          <View style={[StyleSheet.absoluteFill, { zIndex: 20 }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="关闭菜单"
              onPress={() => set(null)}
              style={StyleSheet.absoluteFill}
            />
            <View
              accessibilityViewIsModal
              style={{
                position: "absolute",
                left: menu.left,
                top: menu.top,
                bottom: menu.bottom,
                width: menu.width,
                maxHeight: menu.maxHeight,
                borderWidth: 1,
                borderColor: c.border,
                borderRadius: 9,
                backgroundColor: c.surface1,
                elevation: 6,
                shadowColor: "#000",
                shadowOpacity: 0.22,
                shadowRadius: 8,
                shadowOffset: { width: 0, height: 3 },
              }}
            >
              <ScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ padding: 4 }}
              >
                {menu.entries.map((e) => (
                  <Pressable
                    key={e.label}
                    accessibilityRole="button"
                    onPress={() => pick(e.run)}
                    style={({ pressed }) => ({
                      minHeight: 40,
                      borderRadius: 5,
                      paddingHorizontal: 10,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 11,
                      backgroundColor: pressed ? c.surface2 : "transparent",
                    })}
                  >
                    <Icon
                      name={e.icon}
                      size={15}
                      color={e.danger ? c.statusDanger : c.foregroundMuted}
                    />
                    <Text
                      style={{
                        color: e.danger ? c.statusDanger : c.foreground,
                        flexShrink: 1,
                        fontSize: 14,
                      }}
                    >
                      {e.label}
                    </Text>
                  </Pressable>
                ))}
                {menu.reactions && (
                  <View
                    style={{
                      flexDirection: "row",
                      borderTopWidth: 1,
                      borderColor: c.border,
                    }}
                  >
                    {menu.reactions.map((r) => (
                      <Pressable
                        key={r.label}
                        accessibilityRole="button"
                        accessibilityLabel={r.label}
                        onPress={() => pick(r.run)}
                        style={{
                          flex: 1,
                          alignItems: "center",
                          justifyContent: "center",
                          height: 40,
                        }}
                      >
                        <Text>{r.label}</Text>
                      </Pressable>
                    ))}
                  </View>
                )}
              </ScrollView>
            </View>
          </View>
        )}
      </View>
    </Open.Provider>
  );
}

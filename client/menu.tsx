import { SuggestionHost } from "./suggestions";
import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { BackHandler, Pressable, StyleSheet, Text, View } from "react-native";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { Action, Row, Txt, readCache, useColors } from "./ui";

type Entry = { label: string; icon: string; run: () => void; danger?: boolean };
type Reaction = { label: string; run: () => void };
type Options = {
  keepOnResize?: boolean;
  entries: Entry[];
  reactions?: Reaction[];
  content?: (close: () => void) => React.ReactNode;
};
type Anchor = React.ElementRef<typeof View>;
const Open = createContext<(anchor: Anchor, actions: Options) => void>(
  () => {},
);
export function ActionMenu({
  label,
  icon,
  options,
  caption,
  disabled = false,
}: {
  label: string;
  icon: string;
  options: () => Options;
  caption?: string;
  disabled?: boolean;
}) {
  const anchor = useRef<Anchor>(null),
    open = useContext(Open),
    c = useColors();
  return (
    <View
      collapsable={false}
      ref={anchor}
      style={{ maxWidth: "100%", flexShrink: 1 }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={disabled}
        onPress={() => {
          if (anchor.current) open(anchor.current, options());
        }}
        style={({ pressed }) => ({
          width: caption ? undefined : 40,
          paddingHorizontal: caption ? 8 : 0,
          flexDirection: "row",
          gap: 5,
          height: 40,
          borderRadius: 6,
          alignItems: "center",
          justifyContent: caption ? "flex-start" : "center",
          backgroundColor: pressed ? c.surface2 : "transparent",
        })}
      >
        <Icon name={icon} size={caption ? 15 : 18} color={c.foregroundMuted} />
        {caption && (
          <>
            <Text
              numberOfLines={1}
              ellipsizeMode="middle"
              style={{ flexShrink: 1, color: c.foreground, fontSize: 13 }}
            >
              {caption}
            </Text>
            <Icon name="ChevronDown" size={14} color={c.foregroundMuted} />
          </>
        )}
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
  const anchorRef = useRef<Anchor | null>(null);
  function open(anchor: Anchor, actions: Options) {
    anchorRef.current = anchor;
    anchor.measureInWindow((x, y, w, h) =>
      root.current?.measureInWindow((rx, ry, rw, rh) => {
        const width = Math.min(actions.content ? 340 : 208, rw - 12),
          below = rh - (y - ry + h) - 8,
          above = y - ry - 8,
          up =
            below <
              (actions.content ? 280 : actions.entries.length * 40) +
                (actions.reactions?.length ? 46 : 0) +
                8 && above > below;
        set({
          entries: actions.entries,
          reactions: actions.reactions,
          content: actions.content,
          keepOnResize: actions.keepOnResize,
          width,
          left: Math.max(6, Math.min(rw - width - 6, x - rx + w - width)),
          ...(up ? { bottom: rh - (y - ry) + 3 } : { top: y - ry + h + 3 }),
          maxHeight: Math.min(
            actions.content ? 320 : Infinity,
            Math.max(40, up ? above : below),
          ),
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
        onLayout={() => {
          if (menu?.keepOnResize && anchorRef.current)
            open(anchorRef.current, menu);
          else set(null);
        }}
        style={{ flex: 1, minHeight: 0 }}
      >
        <SuggestionHost>{children}</SuggestionHost>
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
                {menu.content?.(() => set(null))}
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

export function PickerPage<T>({
  initialPage = 1,
  queryKey,
  load,
  entry,
  select,
  clear,
  clearLabel = "移除里程碑",
  limit,
}: {
  initialPage?: number;
  queryKey: readonly unknown[];
  load: (page: number) => Promise<T[]>;
  entry: (value: T) => { id?: number; label: string; selected: boolean };
  select: (value: T, page: number) => void;
  clear?: () => void;
  clearLabel?: string;
  limit: number;
}) {
  const [page, setPage] = useState(initialPage),
    c = useColors();
  const q = useQuery({
    ...readCache,
    queryKey: [...queryKey, page],
    queryFn: () => load(page),
  });
  return (
    <View>
      {clear && <Action label={clearLabel} icon="X" onPress={clear} />}
      {q.isLoading && <Txt muted>加载中…</Txt>}
      {q.error && (
        <>
          <Txt>{String(q.error)}</Txt>
          <Action label="重试" onPress={() => void q.refetch()} />
        </>
      )}
      {q.data?.length === 0 && <Txt muted>本页没有可选项</Txt>}
      {q.data?.map((value) => {
        const choice = entry(value);
        return (
          <Pressable
            key={choice.id ?? choice.label}
            accessibilityRole="button"
            accessibilityState={{ selected: choice.selected }}
            onPress={() => select(value, page)}
            style={({ pressed }) => ({
              minHeight: 40,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 8,
              borderRadius: 5,
              backgroundColor:
                pressed || choice.selected ? c.surface2 : "transparent",
            })}
          >
            <View style={{ width: 16 }}>
              {choice.selected && (
                <Icon name="Check" size={15} color={c.accent} />
              )}
            </View>
            <Text style={{ flex: 1, color: c.foreground, fontSize: 13 }}>
              {choice.label}
            </Text>
          </Pressable>
        );
      })}
      <Row>
        {page > 1 && (
          <Action label="上一页" onPress={() => setPage(page - 1)} />
        )}
        {q.data && q.data.length >= limit && (
          <Action label="下一页" onPress={() => setPage(page + 1)} />
        )}
      </Row>
    </View>
  );
}

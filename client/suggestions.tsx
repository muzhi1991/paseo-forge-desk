import React, {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useColors } from "./ui";

type Events = {
  addEventListener: (type: string, fn: () => void, capture?: boolean) => void;
  removeEventListener: (
    type: string,
    fn: () => void,
    capture?: boolean,
  ) => void;
};
const web = globalThis as {
  visualViewport?: Events & { offsetTop: number; height: number };
  document?: Events;
};
type Box = React.ElementRef<typeof View>;
type Host = {
  root: React.RefObject<Box | null>;
  publish: React.Dispatch<React.SetStateAction<React.ReactNode>>;
};
const Portal = createContext<Host | null>(null);
export function SuggestionHost({ children }: { children: React.ReactNode }) {
  const root = useRef<Box>(null),
    [panel, publish] = useState<React.ReactNode>(null);
  const host = React.useMemo(() => ({ root, publish }), []);
  return (
    <Portal.Provider value={host}>
      <View ref={root} collapsable={false} style={{ flex: 1, minHeight: 0 }}>
        {children}
        {panel}
      </View>
    </Portal.Provider>
  );
}

export type Candidate = { insert: string; label: string };
type Props = {
  anchor: React.RefObject<Box | null>;
  type: "@" | "#";
  term: string;
  rows: Candidate[];
  choice: number;
  accept: (index: number) => void;
  status: string;
};
export function Suggestions(props: Props) {
  const host = useContext(Portal);
  useLayoutEffect(() => {
    host?.publish(<List {...props} root={host.root} />);
  }, [host, props]);
  useLayoutEffect(() => () => host?.publish(null), [host]);
  return null;
}
function List({
  anchor,
  root,
  type,
  rows,
  term,
  choice,
  accept,
  status,
}: Props & { root: Host["root"] }) {
  const c = useColors(),
    list = useRef<ScrollView>(null),
    box = useRef<Box>(null);
  const [pos, place] = useState<{
    top: number;
    left: number;
    width: number;
    height: number;
  } | null>(null);
  const height = Math.min(5, Math.max(rows.length, 1)) * 38 + 6;
  useLayoutEffect(() => {
    let live = true,
      pending = 0;
    const measure = () => {
      anchor.current?.measureInWindow((x, y, w, h) =>
        root.current?.measureInWindow((rx, ry, rw, rh) => {
          if (!live) return;
          const viewport = web.visualViewport;
          const ceiling = Math.max(ry, viewport?.offsetTop ?? 0);
          const floor = Math.min(
            ry + rh,
            viewport
              ? viewport.offsetTop + viewport.height
              : (Keyboard.metrics?.()?.screenY ?? ry + rh),
          );
          const below = floor - y - h - 4,
            above = y - ceiling - 4,
            up = below < height && above > below;
          const room = Math.min(height, Math.floor(up ? above : below));
          if (room < 36 || y + h < ceiling || y > floor) {
            place(null);
            return;
          }
          const width = Math.min(360, w, rw - 8);
          const next = {
            left: Math.max(4, Math.min(x - rx, rw - width - 4)),
            width,
            height: room,
            top: up ? y - ry - room - 4 : y + h - ry + 4,
          };
          place((prev) =>
            prev &&
            prev.left === next.left &&
            prev.width === width &&
            prev.height === room &&
            prev.top === next.top
              ? prev
              : next,
          );
        }),
      );
    };
    const update = () => {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(measure);
    };
    update();
    const viewport = web.visualViewport;
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    const doc = web.document;
    doc?.addEventListener("scroll", update, true);
    const timer = Platform.OS !== "web" ? setInterval(update, 200) : undefined;
    return () => {
      live = false;
      cancelAnimationFrame(pending);
      clearInterval(timer);
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
      doc?.removeEventListener("scroll", update, true);
    };
  }, [anchor, root, height]);
  useEffect(() => {
    // Keep the textarea focused when selecting or dragging the list on web.
    const node = box.current as unknown as {
      addEventListener?: (type: string, fn: (e: Event) => void) => void;
      removeEventListener?: (type: string, fn: (e: Event) => void) => void;
    } | null;
    const keep = (e: Event) => e.preventDefault();
    node?.addEventListener?.("mousedown", keep);
    return () => node?.removeEventListener?.("mousedown", keep);
  }, [!!pos]);
  const scrollY = useRef(0);
  useEffect(() => {
    if (!pos) return;
    const y = choice * 38,
      h = pos.height - 6;
    if (y < scrollY.current || y + 38 > scrollY.current + h)
      list.current?.scrollTo({
        y: Math.max(0, y < scrollY.current ? y : y + 38 - h),
        animated: false,
      });
  }, [choice, pos?.height, term]);
  if (!pos) return null;
  return (
    <View
      ref={box}
      collapsable={false}
      style={{
        position: "absolute",
        ...pos,
        zIndex: 30,
        elevation: 7,
        borderColor: c.border,
        borderWidth: 1,
        borderRadius: 8,
        backgroundColor: c.surface1,
        overflow: "hidden",
      }}
    >
      <ScrollView
        ref={list}
        nestedScrollEnabled
        keyboardShouldPersistTaps="always"
        onScroll={(e) => {
          scrollY.current = e.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={32}
        contentContainerStyle={{ padding: 2 }}
      >
        {rows.map((r, i) => {
          const account = type === "@",
            pr = r.label.startsWith("PR · "),
            secondary = account
              ? r.label.toLowerCase() === r.insert.slice(1).toLowerCase()
                ? ""
                : r.label
              : r.label.replace(/^(PR|Issue) · /, "");
          return (
            <Pressable
              key={r.insert}
              accessibilityRole="button"
              accessibilityLabel={[r.insert, secondary]
                .filter(Boolean)
                .join(" ")}
              onPress={() => accept(i)}
              style={({ pressed }) => ({
                height: 38,
                paddingHorizontal: 9,
                gap: 8,
                flexDirection: "row",
                alignItems: "center",
                borderRadius: 5,
                backgroundColor:
                  pressed || i === choice ? c.surface2 : "transparent",
              })}
            >
              <Icon
                name={account ? "AtSign" : pr ? "GitPullRequest" : "CircleDot"}
                size={15}
                color={c.foregroundMuted}
              />
              <Text
                numberOfLines={1}
                style={{ color: c.foreground, fontSize: 14, flexShrink: 1 }}
              >
                {account ? r.insert.slice(1) : r.insert}
              </Text>
              {!!secondary && (
                <Text
                  numberOfLines={1}
                  style={{ color: c.foregroundMuted, fontSize: 13, flex: 1 }}
                >
                  {secondary}
                </Text>
              )}
            </Pressable>
          );
        })}
        {!rows.length && (
          <Text style={{ color: c.foregroundMuted, fontSize: 13, padding: 8 }}>
            {status}
          </Text>
        )}
      </ScrollView>
    </View>
  );
}

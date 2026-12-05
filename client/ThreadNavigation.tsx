import React, { useEffect, useImperativeHandle, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useColors } from "./ui";

export type ThreadNavigationHandle = { onScroll: () => void };

export function ThreadNavigation({
  navigationRef,
  backLabel,
  back,
  top,
  bottom,
  loading,
}: {
  navigationRef: React.Ref<ThreadNavigationHandle>;
  backLabel: string;
  back: () => void;
  top: () => void;
  bottom: () => void;
  loading: boolean;
}) {
  const c = useColors(),
    [reading, setReading] = useState(false),
    [pinned, setPinned] = useState(false),
    timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function clearTimer() {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }
  useEffect(() => clearTimer, []);
  useImperativeHandle(
    navigationRef,
    () => ({
      onScroll() {
        setReading(true);
        clearTimer();
        timer.current = setTimeout(() => setReading(false), 1600);
      },
    }),
    [],
  );
  const expanded = pinned || reading || loading;
  const controls = [
    { label: backLabel, icon: "ChevronLeft", run: back },
    { label: "回到顶部", icon: "ArrowUpToLine", run: top },
    {
      label: loading ? "加载讨论中" : "跳到底部",
      icon: loading ? "Loader" : "ArrowDownToLine",
      run: bottom,
    },
  ];
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        right: 2,
        bottom: "22%",
        alignItems: "flex-end",
      }}
    >
      <View
        style={{
          borderRadius: 18,
          borderWidth: 1,
          borderColor: c.border,
          backgroundColor: c.surface1,
          opacity: expanded ? 0.98 : 0.78,
        }}
      >
        {expanded &&
          controls.map((item, i) => (
            <Pressable
              key={item.icon}
              accessibilityRole="button"
              accessibilityLabel={item.label}
              disabled={i === 2 && loading}
              onPress={() => {
                setPinned(false);
                item.run();
              }}
              style={({ pressed }) => ({
                width: 38,
                height: 40,
                alignItems: "center",
                justifyContent: "center",
                borderRadius: 18,
                backgroundColor: pressed ? c.surface2 : "transparent",
              })}
            >
              <Icon name={item.icon} size={16} color={c.foreground} />
            </Pressable>
          ))}
        {(!expanded || pinned) && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={expanded ? "收起阅读导航" : "展开阅读导航"}
            accessibilityState={{ expanded }}
            hitSlop={3}
            onPress={() => {
              clearTimer();
              setReading(false);
              setPinned(!expanded);
            }}
            style={{
              width: 34,
              height: 34,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon
              name={expanded ? "ChevronRight" : "ChevronsUpDown"}
              size={15}
              color={c.foregroundMuted}
            />
          </Pressable>
        )}
      </View>
    </View>
  );
}

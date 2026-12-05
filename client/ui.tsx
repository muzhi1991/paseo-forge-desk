import React, { createContext, useContext, useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Icon, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import {
  openExternalUrl,
  type PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
import type { Target } from "../shared/contracts";
export const readCache = {
  staleTime: 30_000,
  gcTime: 300_000,
  structuralSharing: true,
};
export const Palette = createContext<
  PluginWorkspacePanelProps["theme"]["colors"]
>(null!);
export const useColors = () => useContext(Palette);
export function Txt({
  children,
  muted = false,
  bold = false,
  size = 14,
}: {
  children: React.ReactNode;
  muted?: boolean;
  bold?: boolean;
  size?: number;
}) {
  const c = useColors();
  return (
    <Text
      selectable
      style={{
        color: muted ? c.foregroundMuted : c.foreground,
        fontSize: size,
        fontWeight: bold ? "600" : "400",
      }}
    >
      {children}
    </Text>
  );
}
export function Row({ children }: { children: React.ReactNode }) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 6,
      }}
    >
      {children}
    </View>
  );
}
export function Button({
  label,
  onPress,
  active = false,
  disabled = false,
  icon,
}: {
  label: string;
  onPress: () => void;
  active?: boolean;
  disabled?: boolean;
  icon?: string;
}) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, selected: active }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        maxWidth: "100%",
        minHeight: 44,
        justifyContent: "center",
        paddingHorizontal: 8,
        paddingVertical: 7,
        borderRadius: 5,
        borderColor: active ? c.accent : c.border,
        borderWidth: 1,
        backgroundColor: pressed || active ? c.surface2 : c.surface0,
        opacity: disabled ? 0.45 : 1,
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
      })}
    >
      {icon && (
        <Icon
          name={icon}
          size={15}
          color={active ? c.accent : c.foregroundMuted}
        />
      )}
      <Text
        style={{
          flexShrink: 1,
          color: active ? c.accent : c.foreground,
          fontSize: 13,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
export function Field(props: React.ComponentProps<typeof TextInput>) {
  const c = useColors();
  return (
    <TextInput
      {...props}
      placeholderTextColor={c.foregroundMuted}
      style={[
        {
          backgroundColor: c.surface0,
          color: c.foreground,
          borderWidth: 1,
          borderColor: c.border,
          borderRadius: 5,
          padding: 8,
          minWidth: 0,
        },
        props.style,
      ]}
    />
  );
}
export function useDebounce(value: string) {
  const [d, set] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => set(value), 220);
    return () => clearTimeout(t);
  }, [value]);
  return d;
}
export const cacheKey = (t: Target) =>
  ["forge-desk", t.workspaceId, t.connection, t.repo] as const;
export function useLink(repoUrl: string) {
  const toast = useToast();
  return async (raw: string, base = repoUrl) => {
    try {
      const url = new URL(raw, base || undefined);
      if (
        !["https:", "http:"].includes(url.protocol) ||
        url.username ||
        url.password
      )
        throw Error("无效的仓库链接");
      await openExternalUrl(url.href);
    } catch (e) {
      toast.error(String(e));
    }
  };
}

export const uncertainWrite = (error: unknown) =>
  /HTTP (408|5\d\d)|timeout|timed out|fetch failed|network|disconnect|connection lost|结果未知/i.test(
    String(error),
  );

export function Action({
  label,
  accessibilityLabel = label,
  icon,
  iconOnly = false,
  active = false,
  primary = false,
  disabled = false,
  onPress,
}: {
  label: string;
  accessibilityLabel?: string;
  icon?: string;
  iconOnly?: boolean;
  active?: boolean;
  primary?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const c = useColors(),
    ink =
      primary && !disabled ? c.surface0 : active ? c.accent : c.foregroundMuted;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled, selected: active }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 36,
        minWidth: iconOnly ? 38 : 0,
        maxWidth: "100%",
        flexShrink: iconOnly ? 0 : 1,
        paddingHorizontal: iconOnly ? 4 : 9,
        flexDirection: "row",
        gap: 5,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 5,
        backgroundColor: primary
          ? disabled
            ? c.surface2
            : c.accent
          : pressed
            ? c.surface2
            : "transparent",
      })}
    >
      {icon && <Icon name={icon} size={16} color={ink} />}
      {!iconOnly && (
        <Text
          numberOfLines={1}
          style={{
            flexShrink: 1,
            color: ink,
            fontSize: 13,
            fontWeight: active || primary ? "600" : "400",
          }}
        >
          {label}
        </Text>
      )}
    </Pressable>
  );
}

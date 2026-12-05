import React, { useLayoutEffect, useRef } from "react";
import { View } from "react-native";

export function ReadingBlock({
  children,
  id,
  observe,
  measure,
}: {
  children: React.ReactNode;
  id: string;
  observe: (key: string, node: View | null) => void | (() => void);
  measure: (key: string, height: number) => void;
}) {
  const node = useRef<View>(null);
  useLayoutEffect(() => observe(id, node.current), [id, observe]);
  return (
    <View
      ref={node}
      collapsable={false}
      onLayout={(e) => measure(id, e.nativeEvent.layout.height)}
    >
      {children}
    </View>
  );
}

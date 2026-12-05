// Keep the ScrollView owned by the panel. Only heavy block contents unmount.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  readingLayout,
  readingRange,
  readingMark,
} from "../shared/readingWindow";
import type { ReadingMark } from "../shared/readingWindow";
export type ReadingNavigation = {
  viewport: (y: number, height: number, direction?: number) => void;
  mark: () => ReadingMark | null;
  loadToEnd?: (current: () => boolean) => Promise<void>;
};
export type { ReadingMark } from "../shared/readingWindow";
type WebNode = {
  ownerDocument?: {
    defaultView?: {
      ResizeObserver?: new (
        callback: (
          entries: { target: WebNode; contentRect: { height: number } }[],
        ) => void,
      ) => Observer;
    };
  };
};
type Observer = {
  observe: (node: WebNode) => void;
  unobserve: (node: WebNode) => void;
};
export function useReadingWindow(
  keys: string[],
  gap: number,
  estimate: (key: string) => number,
  viewport: () => { y: number; height: number },
  scrollBy: (delta: number) => void,
  onFrame?: () => void,
) {
  const sizes = useRef(new Map<string, number>());
  const origin = useRef<number | null>(null);
  const last = useRef<ReturnType<typeof readingLayout> | null>(null);
  const hold = useRef<string | null>(null);
  const dirty = useRef(true);
  const order = useRef(keys);
  if (order.current !== keys) {
    order.current = keys;
    dirty.current = true;
  }
  const [range, setRange] = useState({ first: 0, end: 1 });
  const frame = useRef<number | null>(null);
  const active = useRef(true);
  const run = useRef(update);
  run.current = update;
  // Web layout callbacks can arrive after a paint. Batch visible block sizes
  // in one ResizeObserver delivery, before the browser paints an image resize.
  const observer = useRef<Observer | null>(null),
    observed = useRef(new WeakMap<WebNode, string>());
  const observe = useCallback((key: string, ref: unknown) => {
    const node = ref as WebNode | null;
    const ObserverClass = node?.ownerDocument?.defaultView?.ResizeObserver;
    if (!node || !ObserverClass) return;
    if (!observer.current)
      observer.current = new ObserverClass((entries) => {
        let changed = false;
        for (const entry of entries) {
          const id = observed.current.get(entry.target);
          if (
            id !== undefined &&
            sizes.current.get(id) !== entry.contentRect.height
          ) {
            sizes.current.set(id, entry.contentRect.height);
            changed = true;
          }
        }
        if (changed) {
          dirty.current = true;
          run.current();
        }
      });
    observed.current.set(node, key);
    observer.current.observe(node);
    return () => {
      observer.current?.unobserve(node);
      observed.current.delete(node);
    };
  }, []);
  function check() {
    if (!active.current || frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      run.current();
    });
  }
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    };
  }, []);
  useEffect(() => {
    check();
  }, [keys]);
  function update() {
    const { y, height } = viewport();
    if (origin.current === null || !height) return;
    const prev = last.current;
    let top = y;
    if (dirty.current || !prev) {
      const layout = readingLayout(
        keys,
        origin.current,
        gap,
        (k) => sizes.current.get(k) ?? estimate(k),
      );
      const mark =
        prev &&
        (readingMark(prev, y) ?? (hold.current ? { key: hold.current } : null));
      if (hold.current && prev?.keys[0] !== keys[0]) hold.current = null;
      if (mark && prev) {
        const updated = layout.offsets.get(mark.key);
        const original = prev.offsets.get(mark.key);
        if (updated !== undefined && original !== undefined) {
          const delta = updated - original;
          if (Math.abs(delta) >= 0.5) {
            scrollBy(delta);
            top += delta;
          }
        }
      }
      last.current = layout;
      dirty.current = false;
    }
    const next = readingRange(last.current!, top, height);
    setRange((r) => (r.first === next.first && r.end === next.end ? r : next));
    onFrame?.();
  }
  function setOrigin(y: number) {
    if (origin.current !== y) {
      origin.current = y;
      dirty.current = true;
    }
    check();
  }
  function measure(key: string, height: number) {
    if (sizes.current.get(key) === height) return;
    sizes.current.set(key, height);
    dirty.current = true;
    check();
  }
  return {
    range,
    observe,
    check,
    setOrigin,
    measure,
    measured: (key: string) => sizes.current.has(key),
    holdFirst: () => {
      hold.current = keys[0] ?? null;
    },
    height: (key: string) => sizes.current.get(key) ?? estimate(key),
    offset: (key: string) => last.current?.offsets.get(key),
    mark: () => last.current && readingMark(last.current, viewport().y),
  };
}

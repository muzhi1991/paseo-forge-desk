import React, { createContext, useContext, useMemo } from "react";
import { Text, View, ScrollView, Image, Pressable } from "react-native";
import { Markdown } from "@getpaseo/plugin/client/ui";
import type { Token, Tokens } from "marked";
import { Lexer } from "./vendor/marked";
import { commitLink, itemLink } from "../shared/links";
import { cacheKey, useColors } from "./ui";
import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { commentImage, type Target } from "../shared/contracts";

export const ForgeLinks = createContext({
  target: undefined as Target | undefined,
  repo: "",
  page: "",
  follow: (_url: string) => {},
});
function UploadedImage({
  target,
  name,
  href,
}: {
  target: Target;
  name: string;
  href: string;
}) {
  const read = useRpc(commentImage),
    { follow } = useContext(ForgeLinks),
    c = useColors();
  const q = useQuery({
    queryKey: [...cacheKey(target), "uploaded-image", name],
    queryFn: () => read({ ...target, name }),
    staleTime: 60_000,
    gcTime: 90_000,
  });
  const [failed, setFailed] = React.useState("");
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel="打开评论图片"
      onPress={() => follow(href)}
    >
      {q.data && failed !== q.data.url ? (
        <Image
          source={{ uri: q.data.url }}
          resizeMode="contain"
          style={{ width: "100%", height: 180 }}
          onError={() => setFailed(q.data!.url)}
        />
      ) : (
        <Text style={{ color: c.accent }}>
          {q.isLoading ? "图片载入中…" : "打开图片"}
        </Text>
      )}
    </Pressable>
  );
}
const shortRef = /(^|[^\p{L}\p{N}_/#\\])#(issuecomment-[1-9]\d*|[1-9]\d*)\b/gu;
export const ForgeMarkdown = React.memo(function ForgeMarkdown({
  children,
}: {
  children: string;
}) {
  const { repo, page, follow, target } = useContext(ForgeLinks),
    c = useColors();
  const tokens = useMemo(() => {
    if (
      !repo ||
      !/forge-desk-attachments\/images\/|#(?:\d|issuecomment-)|commit\/|issues\/|pulls?\/|\]\s*[(:\[]/i.test(
        children,
      )
    )
      return null;
    try {
      return Lexer.lex(children);
    } catch {
      return null;
    }
  }, [children, repo]);
  if (!tokens) return <Markdown>{children}</Markdown>;
  function link(label: React.ReactNode, href: string, key: string | number) {
    return (
      <Text
        key={key}
        accessibilityRole="link"
        onPress={() => follow(href)}
        style={{ color: c.accent }}
      >
        {label}
      </Text>
    );
  }
  function parts(t: Token): Token[] {
    return "tokens" in t && Array.isArray(t.tokens) ? t.tokens : [];
  }
  function storedImage(t: Token) {
    if (
      !target ||
      t.type !== "paragraph" ||
      t.tokens?.length !== 1 ||
      t.tokens[0].type !== "image"
    )
      return;
    const href = t.tokens[0].href;
    const prefix = repo + "/blob/forge-desk-attachments/images/";
    if (!repo.startsWith("https://github.com/") || !href.startsWith(prefix))
      return;
    const m = /^([a-f0-9]{64}\.(?:png|jpg|gif|webp))\?raw=true$/.exec(
      href.slice(prefix.length),
    );
    return m ? { href, name: m[1] } : undefined;
  }
  function needsRouting(t: Token): boolean {
    if (storedImage(t)) return true;
    if (t.type === "link")
      return !!itemLink(t.href, repo, page) || !!commitLink(t.href, repo, page);
    if (t.type === "text" && !parts(t).length)
      return Array.from(t.text.matchAll(shortRef)).length > 0;
    if (t.type === "list") return t.items.some(needsRouting);
    if (t.type === "table")
      return [...t.header, ...t.rows.flat()].some((cell) =>
        cell.tokens.some(needsRouting),
      );
    return parts(t).some(needsRouting);
  }
  if (!tokens.some(needsRouting)) return <Markdown>{children}</Markdown>;
  function inline(ts: Token[], insideLink = false): React.ReactNode {
    return ts.map((t, i) => {
      if (t.type === "link") return link(inline(parts(t), true), t.href, i);
      if (t.type === "br") return "\n";
      if (t.type === "codespan")
        return (
          <Text
            key={i}
            style={{ fontFamily: "monospace", backgroundColor: c.surface2 }}
          >
            {t.text}
          </Text>
        );
      if (t.type === "strong" || t.type === "em" || t.type === "del")
        return (
          <Text
            key={i}
            style={{
              fontWeight: t.type === "strong" ? "bold" : undefined,
              fontStyle: t.type === "em" ? "italic" : undefined,
              textDecorationLine: t.type === "del" ? "line-through" : undefined,
            }}
          >
            {inline(parts(t), insideLink)}
          </Text>
        );
      if (t.type === "text" && parts(t).length)
        return (
          <React.Fragment key={i}>
            {inline(parts(t), insideLink)}
          </React.Fragment>
        );
      if (t.type !== "text" || insideLink)
        return "text" in t ? String(t.text) : t.raw;
      const out: React.ReactNode[] = [];
      let start = 0;
      for (const m of t.text.matchAll(shortRef)) {
        const at = m.index! + m[1].length;
        out.push(
          t.text.slice(start, at),
          link(
            "#" + m[2],
            m[2].startsWith("issuecomment-")
              ? "#" + m[2]
              : repo.replace(/\/+$/, "") + "/issues/" + m[2],
            i + "-" + at,
          ),
        );
        start = at + 1 + m[2].length;
      }
      out.push(t.text.slice(start));
      return out;
    });
  }
  const definitions = Object.entries(tokens.links)
    .map(([name, v]) => "[" + name + "]: <" + v.href + ">")
    .join("\n");
  function native(raw: string) {
    return (
      <Markdown>{raw + (definitions ? "\n\n" + definitions : "")}</Markdown>
    );
  }
  function block(t: Token, key: number): React.ReactNode {
    if (t.type === "space") return null;
    const image = storedImage(t);
    if (image && target)
      return <UploadedImage key={key} target={target} {...image} />;
    let body: React.ReactNode;
    if (!needsRouting(t)) body = native(t.raw);
    else if (t.type === "list")
      body = t.items.map((li: Tokens.ListItem, i: number) => (
        <View key={i} style={{ flexDirection: "row", gap: 6 }}>
          <Text style={{ color: c.foreground }}>
            {li.task
              ? li.checked
                ? "☑"
                : "☐"
              : t.ordered
                ? String(Number(t.start) + i) + "."
                : "•"}
          </Text>
          <View style={{ flex: 1 }}>{li.tokens.map(block)}</View>
        </View>
      ));
    else if (t.type === "blockquote")
      body = (
        <View
          style={{ borderLeftWidth: 2, borderColor: c.border, paddingLeft: 10 }}
        >
          {parts(t).map(block)}
        </View>
      );
    else if (t.type === "table")
      body = (
        <ScrollView horizontal>
          <View>
            {[t.header, ...t.rows].map((r, i) => (
              <View key={i} style={{ flexDirection: "row" }}>
                {r.map((cell: Tokens.TableCell, j: number) => (
                  <Text
                    key={j}
                    style={{
                      width: 150,
                      color: c.foreground,
                      fontWeight: i === 0 ? "bold" : "normal",
                      borderWidth: 1,
                      borderColor: c.border,
                      padding: 5,
                    }}
                  >
                    {inline(cell.tokens)}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      );
    else if (
      (t.type === "text" || t.type === "paragraph" || t.type === "heading") &&
      !/!\[|<img\b|\$[^$]+\$/i.test(t.raw)
    )
      body = (
        <Text
          selectable
          style={{
            color: c.foreground,
            fontSize: t.type === "heading" ? Math.max(15, 23 - t.depth) : 15,
            lineHeight: t.type === "heading" ? 27 : 22,
            fontWeight: t.type === "heading" ? "600" : "400",
          }}
        >
          {inline(parts(t).length ? parts(t) : [t])}
        </Text>
      );
    else body = native(t.raw);
    return <View key={key}>{body}</View>;
  }
  return <View style={{ gap: 6 }}>{tokens.map(block)}</View>;
});

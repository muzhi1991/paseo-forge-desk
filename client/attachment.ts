// React Native Web exposes the input element via its ref. Native clients use
// daemon workspace files. No browser globals are evaluated on native clients.
export type Attachment = { name: string; base64?: string };
type WebFile = {
  name: string;
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
};
type WebEvent = {
  type: string;
  preventDefault(): void;
  clipboardData?: { files: ArrayLike<WebFile> };
  dataTransfer?: { files: ArrayLike<WebFile>; types: string[] };
};
type InputElement = {
  ownerDocument?: {
    createElement(t: "input"): {
      type: string;
      multiple: boolean;
      files: ArrayLike<WebFile>;
      onchange: (() => void) | null;
      click(): void;
    };
  };
  addEventListener?(type: string, fn: (e: WebEvent) => void): void;
  removeEventListener?(type: string, fn: (e: WebEvent) => void): void;
};
export async function loadFiles(
  files: ArrayLike<WebFile>,
  add: (a: Attachment) => void,
) {
  for (const file of Array.from(files)) {
    if (file.size > 2 * 1024 * 1024)
      throw Error("设备附件最大 2 MiB；大文件请使用工作区路径。");
    const bytes = new Uint8Array(await file.arrayBuffer());
    let s = "";
    for (let i = 0; i < bytes.length; i += 16384)
      s += String.fromCharCode(...bytes.subarray(i, i + 16384));
    add({ name: file.name, base64: btoa(s) });
  }
}
export function bindFiles(
  node: unknown,
  add: (a: Attachment) => void,
  error: (s: string) => void,
) {
  const input = node as InputElement | null;
  const event = (e: WebEvent) => {
    const d = e.clipboardData || e.dataTransfer;
    if (e.type === "dragover") {
      if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
      return;
    }
    if (!d?.files.length) return;
    e.preventDefault();
    void loadFiles(d.files, add).catch((err) => error(String(err)));
  };
  for (const k of ["dragover", "drop", "paste"])
    input?.addEventListener?.(k, event);
  return () => {
    for (const k of ["dragover", "drop", "paste"])
      input?.removeEventListener?.(k, event);
  };
}
export function pickFiles(
  node: unknown,
  add: (a: Attachment) => void,
  error: (s: string) => void,
) {
  const doc = (node as InputElement | null)?.ownerDocument;
  if (!doc) return false;
  const i = doc.createElement("input");
  i.type = "file";
  i.multiple = true;
  i.onchange = () => {
    void loadFiles(i.files, add).catch((e) => error(String(e)));
  };
  i.click();
  return true;
}

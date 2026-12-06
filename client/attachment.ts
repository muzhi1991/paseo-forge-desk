/// <reference lib="dom" />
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
  ownerDocument?: Document;
  addEventListener?(type: string, fn: (e: WebEvent) => void): void;
  removeEventListener?(type: string, fn: (e: WebEvent) => void): void;
};
const maxBytes = 2 * 1024 * 1024;
async function preparePhoto(file: File, doc: Document): Promise<WebFile> {
  if (file.size <= maxBytes && /\.(png|jpe?g|webp|gif)$/i.test(file.name))
    return file;
  if (file.size > 32 * 1024 * 1024 || /gif$/i.test(file.type))
    throw Error("此图片过大，请选择较小的图片。");
  const url = URL.createObjectURL(file),
    image = doc.createElement("img");
  try {
    await new Promise<void>((ok, fail) => {
      image.onload = () => ok();
      image.onerror = () => fail(Error("无法读取此照片，请选择 JPEG 或 PNG。"));
      image.src = url;
    });
    let edge = 2048;
    while (edge >= 512) {
      const scale = Math.min(
        1,
        edge / Math.max(image.naturalWidth, image.naturalHeight),
      );
      const canvas = doc.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw Error("设备无法缩小图片。");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((ok) =>
        canvas.toBlob(ok, "image/jpeg", 0.84),
      );
      if (blob && blob.size <= maxBytes)
        return {
          name: file.name.replace(/\.[^.]+$/, "") + ".jpg",
          size: blob.size,
          arrayBuffer: () => blob.arrayBuffer(),
        };
      edge = Math.floor(edge * 0.7);
    }
    throw Error("缩小后图片仍超过 2 MiB。");
  } finally {
    URL.revokeObjectURL(url);
  }
}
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
  accept?: string,
) {
  const doc = (node as InputElement | null)?.ownerDocument;
  if (!doc) return false;
  const i = doc.createElement("input");
  i.type = "file";
  if (accept) i.accept = accept;
  i.multiple = true;
  i.onchange = () => {
    const files = Array.from(i.files ?? []);
    void (async () => {
      for (const file of files) {
        const chosen = accept?.startsWith("image/")
          ? await preparePhoto(file, doc)
          : file;
        await loadFiles([chosen], add);
      }
    })().catch((e) => error(String(e)));
  };
  i.click();
  return true;
}

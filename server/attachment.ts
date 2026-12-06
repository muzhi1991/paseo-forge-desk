import { readFile, realpath, stat } from "node:fs/promises";
import { resolve, relative, isAbsolute, basename } from "node:path";
import type { Command } from "../shared/contracts.ts";
export async function readAttachment(
  cmd: Extract<Command, { op: "attach" }>,
  cwd?: string,
) {
  let bytes: Uint8Array<ArrayBuffer>;
  let filename: string;
  if (cmd.base64 !== undefined) {
    if (
      [".", ".."].includes(cmd.file) ||
      cmd.file !== basename(cmd.file) ||
      cmd.file.includes("\\")
    )
      throw Error("无效的附件名。");
    bytes = new Uint8Array(Buffer.from(cmd.base64, "base64"));
    if (bytes.length > 2 * 1024 * 1024) throw Error("设备附件超过 2 MiB。");
    filename = cmd.file;
  } else {
    if (
      !cwd ||
      isAbsolute(cmd.file) ||
      cmd.file.split(/[\\/]/).some((p) => p.startsWith("."))
    )
      throw Error("请选择工作区内的普通可见文件。");
    const root = await realpath(cwd),
      path = await realpath(resolve(root, cmd.file)),
      rel = relative(root, path);
    if (
      !rel ||
      rel.startsWith("..") ||
      isAbsolute(rel) ||
      rel.split(/[\\/]/).some((p) => p.startsWith("."))
    )
      throw Error("附件必须在当前工作区内。");
    const info = await stat(path);
    if (!info.isFile() || info.size > 10 * 1024 * 1024)
      throw Error("附件必须是 10 MiB 以内的普通文件。");
    bytes = new Uint8Array(await readFile(path));
    filename = basename(path);
  }
  return { bytes, filename };
}

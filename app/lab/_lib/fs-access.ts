/**
 * Tipos mínimos da File System Access API. O `lib.dom` do TypeScript não traz
 * `showDirectoryPicker`, `queryPermission` nem `requestPermission`.
 */
export type PermissionResult = "granted" | "denied" | "prompt";

export interface PermissionCapableHandle {
  queryPermission(descriptor?: { mode: "read" }): Promise<PermissionResult>;
  requestPermission(descriptor?: { mode: "read" }): Promise<PermissionResult>;
}

export type DirHandle = FileSystemDirectoryHandle & PermissionCapableHandle;

type WindowWithPickers = Window & {
  showDirectoryPicker?: (options?: { mode?: "read" }) => Promise<DirHandle>;
};

export function hasDirectoryPicker(): boolean {
  return (
    typeof (window as WindowWithPickers).showDirectoryPicker === "function"
  );
}

export async function pickDirectory(): Promise<DirHandle> {
  const picker = (window as WindowWithPickers).showDirectoryPicker;
  if (!picker) throw new Error("showDirectoryPicker indisponível");
  return picker.call(window, { mode: "read" });
}

/** Extensões de áudio aceitas no teste. */
const AUDIO_EXT = /\.(mp3|m4a|aac|ogg|oga|opus|flac|wav|webm)$/i;

export interface ScannedFile {
  path: string;
  handle: FileSystemFileHandle;
}

/** Varre a pasta (recursivo) e devolve só os arquivos de áudio. */
export async function scanDirectory(
  dir: FileSystemDirectoryHandle,
  prefix = "",
  limit = 500,
): Promise<ScannedFile[]> {
  const found: ScannedFile[] = [];
  for await (const entry of dir.values()) {
    if (found.length >= limit) break;
    if (entry.kind === "directory") {
      const nested = await scanDirectory(
        entry as FileSystemDirectoryHandle,
        `${prefix}${entry.name}/`,
        limit - found.length,
      );
      found.push(...nested);
    } else if (AUDIO_EXT.test(entry.name)) {
      found.push({
        path: `${prefix}${entry.name}`,
        handle: entry as FileSystemFileHandle,
      });
    }
  }
  return found;
}

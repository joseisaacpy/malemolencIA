export interface CapabilityRow {
  label: string;
  value: string;
  ok: boolean | null;
}

const CODECS: Array<[string, string]> = [
  ["MP3", "audio/mpeg"],
  ["AAC/M4A", 'audio/mp4; codecs="mp4a.40.2"'],
  ["OGG Vorbis", 'audio/ogg; codecs="vorbis"'],
  ["Opus", 'audio/ogg; codecs="opus"'],
  ["FLAC", "audio/flac"],
  ["WAV", "audio/wav"],
];

/** Lê o que o navegador atual suporta. Só chamar no cliente. */
export async function detectCapabilities(): Promise<CapabilityRow[]> {
  const rows: CapabilityRow[] = [];
  const yes = (label: string, ok: boolean) =>
    rows.push({ label, value: ok ? "sim" : "não", ok });

  rows.push({ label: "User agent", value: navigator.userAgent, ok: null });
  yes("Contexto seguro (HTTPS)", window.isSecureContext);
  yes(
    "Instalado (standalone)",
    window.matchMedia("(display-mode: standalone)").matches,
  );
  yes("showDirectoryPicker", "showDirectoryPicker" in window);
  yes("showOpenFilePicker", "showOpenFilePicker" in window);
  yes("Media Session", "mediaSession" in navigator);
  yes("Service Worker", "serviceWorker" in navigator);
  yes("Wake Lock", "wakeLock" in navigator);

  if (navigator.storage?.estimate) {
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    rows.push({
      label: "Armazenamento (usado / cota)",
      value: `${(usage / 1048576).toFixed(1)} MB / ${(quota / 1073741824).toFixed(1)} GB`,
      ok: null,
    });
  }
  if (navigator.storage?.persisted) {
    yes("Armazenamento persistente", await navigator.storage.persisted());
  }

  const audio = document.createElement("audio");
  for (const [label, type] of CODECS) {
    const answer = audio.canPlayType(type);
    rows.push({
      label: `Codec ${label}`,
      value: answer || "não",
      ok: answer !== "",
    });
  }
  return rows;
}

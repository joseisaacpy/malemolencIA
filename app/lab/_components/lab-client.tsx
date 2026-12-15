"use client";

import { useEffect, useRef, useState } from "react";
import { FolderOpenIcon, ShieldCheckIcon } from "lucide-react";

import { Button } from "@/components/ui/button";

import { detectCapabilities, type CapabilityRow } from "../_lib/capabilities";
import { applyMediaSession } from "../_lib/media-session";
import {
  hasDirectoryPicker,
  pickDirectory,
  scanDirectory,
  type DirHandle,
} from "../_lib/fs-access";
import { clearAll, getValue, putValue } from "../_lib/lab-store";

interface Track {
  id: string;
  name: string;
  load: () => Promise<File>;
}

const LOG_KEY = "malemolencia-lab-log";
const DIR_KEY = "dir";
const COPY_KEY = "copy";

function errorMessage(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : "erro";
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** Teste de viabilidade (Etapa 1). Descartável: nada daqui vai para o app final. */
export function LabClient() {
  const audioRef = useRef<HTMLAudioElement>(null);
  const urlRef = useRef<string | null>(null);

  const [caps, setCaps] = useState<CapabilityRow[]>([]);
  const [log, setLog] = useState<string[]>([]);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [index, setIndex] = useState(-1);
  const [dirHandle, setDirHandle] = useState<DirHandle | null>(null);
  const [permission, setPermission] = useState("—");

  function addLog(message: string) {
    const time = new Date().toLocaleTimeString("pt-BR");
    setLog((prev) => [`${time}  ${message}`, ...prev].slice(0, 200));
  }

  // Inicialização: capacidades, log salvo e handle guardado de sessões anteriores.
  useEffect(() => {
    async function init() {
      setCaps(await detectCapabilities());
      try {
        const saved = window.localStorage.getItem(LOG_KEY);
        if (saved) setLog(JSON.parse(saved) as string[]);
      } catch {
        // localStorage pode estar bloqueado; o log só não sobrevive ao reload.
      }
      try {
        const handle = await getValue<DirHandle>(DIR_KEY);
        if (handle) {
          setDirHandle(handle);
          const state = await handle.queryPermission({ mode: "read" });
          setPermission(state);
          addLog(`ao abrir: handle "${handle.name}" · permissão ${state}`);
        } else {
          addLog("ao abrir: nenhum handle salvo");
        }
      } catch (error) {
        addLog(`erro ao ler handle salvo: ${errorMessage(error)}`);
      }
    }
    void init();
  }, []);

  // O log sobrevive ao bloqueio de tela e ao reload (para ler depois).
  useEffect(() => {
    try {
      window.localStorage.setItem(LOG_KEY, JSON.stringify(log));
    } catch {
      // Sem localStorage, só não persiste.
    }
  }, [log]);

  // Registra quando o app vai para segundo plano / volta.
  useEffect(() => {
    function onVisibility() {
      addLog(`visibilidade: ${document.visibilityState}`);
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  // Libera a URL temporária ao sair da página.
  useEffect(() => {
    return () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, []);

  async function play(i: number, list: Track[]) {
    const track = list[i];
    if (!track) {
      addLog("fim da fila");
      return;
    }
    try {
      const file = await track.load();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      const url = URL.createObjectURL(file);
      urlRef.current = url;
      const audio = audioRef.current;
      if (!audio) return;
      audio.src = url;
      await audio.play();
      setIndex(i);
      addLog(`▶ ${i + 1}/${list.length}  ${track.name}`);

      applyMediaSession({
        title: track.name,
        onNext: () => void play(i + 1, list),
        onPrevious: () => void play(Math.max(0, i - 1), list),
      });
    } catch (error) {
      addLog(`✖ falha ao tocar "${track.name}": ${errorMessage(error)}`);
    }
  }

  async function loadFromDirectory(handle: DirHandle) {
    addLog("varrendo pasta…");
    const files = await scanDirectory(handle);
    const list = files.map<Track>((f) => ({
      id: f.path,
      name: f.path,
      load: () => f.handle.getFile(),
    }));
    setTracks(list);
    addLog(`${list.length} arquivo(s) de áudio encontrados`);
  }

  async function onPickFolder() {
    try {
      const handle = await pickDirectory();
      await putValue(DIR_KEY, handle);
      setDirHandle(handle);
      setPermission(await handle.queryPermission({ mode: "read" }));
      addLog(`pasta escolhida e handle salvo: ${handle.name}`);
      await loadFromDirectory(handle);
    } catch (error) {
      addLog(`✖ escolher pasta: ${errorMessage(error)}`);
    }
  }

  async function onReauthorize() {
    if (!dirHandle) return;
    try {
      const result = await dirHandle.requestPermission({ mode: "read" });
      setPermission(result);
      addLog(`permissão: ${result}`);
      if (result === "granted") await loadFromDirectory(dirHandle);
    } catch (error) {
      addLog(`✖ reautorizar: ${errorMessage(error)}`);
    }
  }

  function onPickFiles(
    label: string,
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const files = Array.from(event.target.files ?? []);
    addLog(`[${label}] change: ${files.length} arquivo(s)`);
    const sample = files
      .slice(0, 3)
      .map(
        (f) => `${f.webkitRelativePath || f.name} (${f.type || "sem tipo"})`,
      );
    if (sample.length) addLog(`[${label}] ex.: ${sample.join(" | ")}`);
    const list = files
      .filter(
        (f) =>
          f.type.startsWith("audio/") ||
          /\.(mp3|m4a|aac|ogg|opus|flac|wav)$/i.test(f.name),
      )
      .map<Track>((file, n) => ({
        id: `${n}-${file.webkitRelativePath || file.name}`,
        name: file.webkitRelativePath || file.name,
        load: async () => file,
      }));
    if (list.length !== files.length) {
      addLog(
        `[${label}] ${files.length - list.length} ignorado(s) (não é áudio)`,
      );
    }
    setTracks(list);
  }

  async function onSaveCopy() {
    const first = tracks[0];
    if (!first) return addLog("escolha arquivos antes");
    try {
      const file = await first.load();
      const start = performance.now();
      await putValue(COPY_KEY, file);
      addLog(
        `cópia salva (${(file.size / 1048576).toFixed(1)} MB) em ${Math.round(performance.now() - start)} ms`,
      );
    } catch (error) {
      addLog(`✖ salvar cópia: ${errorMessage(error)}`);
    }
  }

  async function onPlayCopy() {
    try {
      const blob = await getValue<Blob>(COPY_KEY);
      if (!blob) return addLog("nenhuma cópia salva");
      const list: Track[] = [
        { id: "copy", name: "cópia salva", load: async () => blob as File },
      ];
      setTracks(list);
      await play(0, list);
    } catch (error) {
      addLog(`✖ tocar cópia: ${errorMessage(error)}`);
    }
  }

  async function onPersist() {
    const granted = await navigator.storage?.persist?.();
    addLog(`storage.persist(): ${String(granted)}`);
    setCaps(await detectCapabilities());
  }

  async function onClear() {
    await clearAll();
    setDirHandle(null);
    setPermission("—");
    setTracks([]);
    addLog("IndexedDB do lab limpo");
  }

  return (
    <main className="mx-auto w-full max-w-xl space-y-8 px-4 py-8">
      <header className="space-y-1">
        <h1 className="font-display text-2xl font-semibold">
          Lab · viabilidade
        </h1>
        <p className="text-muted-foreground text-sm">
          Página descartável da Etapa 1. Teste no Android, instalado como PWA.
        </p>
      </header>

      <Section title="1. Capacidades">
        <ul className="divide-border divide-y rounded-lg border text-sm">
          {caps.map((row) => (
            <li key={row.label} className="flex justify-between gap-4 p-2">
              <span className="text-muted-foreground">{row.label}</span>
              <span
                className={
                  row.ok === null
                    ? "text-right break-all"
                    : row.ok
                      ? "text-emerald-400"
                      : "text-red-400"
                }
              >
                {row.value}
              </span>
            </li>
          ))}
        </ul>
        <Button variant="outline" onClick={() => void onPersist()}>
          <ShieldCheckIcon /> Pedir armazenamento persistente
        </Button>
      </Section>

      <Section title="2. Cenário B — pasta + handle (sem duplicar)">
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={!caps.length || !hasDirectoryPicker()}
            onClick={() => void onPickFolder()}
          >
            <FolderOpenIcon /> Escolher pasta
          </Button>
          <Button
            variant="outline"
            disabled={!dirHandle}
            onClick={() => void onReauthorize()}
          >
            Reautorizar e listar
          </Button>
        </div>
        <p className="text-muted-foreground text-sm">
          Handle salvo: <b>{dirHandle?.name ?? "nenhum"}</b> · permissão:{" "}
          <b>{permission}</b>
        </p>
      </Section>

      <Section title="3. Cenário A — arquivos + cópia no IndexedDB">
        <label className="block space-y-1 text-sm">
          <span className="text-muted-foreground">
            a) filtro audio/* (seletor de áudio do Android)
          </span>
          <input
            type="file"
            multiple
            accept="audio/*"
            onChange={(e) => onPickFiles("audio/*", e)}
            className="block"
          />
        </label>
        <label className="block space-y-1 text-sm">
          <span className="text-muted-foreground">
            b) sem filtro (todos os arquivos)
          </span>
          <input
            type="file"
            multiple
            onChange={(e) => onPickFiles("sem filtro", e)}
            className="block"
          />
        </label>
        <label className="block space-y-1 text-sm">
          <span className="text-muted-foreground">
            c) pasta (webkitdirectory)
          </span>
          <input
            type="file"
            multiple
            {...({ webkitdirectory: "" } as Record<string, string>)}
            onChange={(e) => onPickFiles("pasta", e)}
            className="block"
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void onSaveCopy()}>
            Guardar cópia do 1º arquivo
          </Button>
          <Button variant="outline" onClick={() => void onPlayCopy()}>
            Tocar cópia salva
          </Button>
        </div>
      </Section>

      <Section title="4. Player">
        <audio
          ref={audioRef}
          controls
          className="w-full"
          onEnded={() => {
            addLog(`⏹ faixa terminou (tela: ${document.visibilityState})`);
            void play(index + 1, tracks);
          }}
          onError={() =>
            addLog(`✖ <audio> erro código ${audioRef.current?.error?.code}`)
          }
        />
        <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
          {tracks.map((track, n) => (
            <li key={track.id}>
              <button
                className={`w-full truncate text-left ${n === index ? "text-primary font-medium" : "text-muted-foreground"}`}
                onClick={() => void play(n, tracks)}
              >
                {n + 1}. {track.name}
              </button>
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground text-xs">
          Tela bloqueada: toque uma faixa curta, bloqueie a tela, espere o fim
          dela e veja o log: avançou sozinha?
        </p>
      </Section>

      <Section title="Log">
        <Button variant="ghost" size="sm" onClick={() => void onClear()}>
          Limpar IndexedDB do lab
        </Button>
        <pre className="bg-muted max-h-64 overflow-auto rounded-lg p-3 text-xs whitespace-pre-wrap">
          {log.join("\n") || "—"}
        </pre>
      </Section>
    </main>
  );
}

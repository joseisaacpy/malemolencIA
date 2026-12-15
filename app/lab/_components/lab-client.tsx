"use client";

import { useEffect, useRef, useState } from "react";
import { FolderOpenIcon, ShieldCheckIcon } from "lucide-react";

import { Button } from "@/components/ui/button";

import { detectCapabilities, type CapabilityRow } from "../_lib/capabilities";
import { applyMediaSession } from "../_lib/media-session";
import { analyzeAudioFile, type AudioAnalysis } from "../_lib/audio-analysis";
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
const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2];

type AnalysisStatus = "idle" | "analyzing" | "ready" | "error";

function errorMessage(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : "erro";
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";

  const totalSeconds = Math.floor(seconds);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const remainingSeconds = totalSeconds % 60;

  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`
    : `${minutes}:${String(remainingSeconds).padStart(2, "0")}`;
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

/** Player local e ferramentas de validação das APIs de áudio do navegador. */
export function LabClient() {
  const audioRef = useRef<HTMLAudioElement>(null);
  const urlRef = useRef<string | null>(null);
  const waveformRef = useRef<HTMLCanvasElement>(null);
  const analysisControllerRef = useRef<AbortController | null>(null);

  const [caps, setCaps] = useState<CapabilityRow[]>([]);
  const [log, setLog] = useState<string[]>([]);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [index, setIndex] = useState(-1);
  const [analysis, setAnalysis] = useState<AudioAnalysis | null>(null);
  const [analysisStatus, setAnalysisStatus] = useState<AnalysisStatus>("idle");
  const [analysisProgress, setAnalysisProgress] = useState(0);
  const [analysisError, setAnalysisError] = useState("");
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [volume, setVolume] = useState(1);
  const [loopStart, setLoopStart] = useState<number | null>(null);
  const [loopEnd, setLoopEnd] = useState<number | null>(null);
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
      analysisControllerRef.current?.abort();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, []);

  useEffect(() => {
    const canvasElement = waveformRef.current;
    if (!canvasElement) return;

    function drawWaveform(canvas: HTMLCanvasElement) {
      const bounds = canvas.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;

      const pixelRatio = window.devicePixelRatio || 1;
      canvas.width = Math.round(bounds.width * pixelRatio);
      canvas.height = Math.round(bounds.height * pixelRatio);

      const context = canvas.getContext("2d");
      if (!context) return;
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      context.clearRect(0, 0, bounds.width, bounds.height);
      if (!analysis?.waveform.length) return;

      const colors = getComputedStyle(document.documentElement);
      const playedColor =
        colors.getPropertyValue("--primary").trim() || "#f4f4f5";
      const unplayedColor =
        colors.getPropertyValue("--muted-foreground").trim() || "#71717a";
      const markerColor =
        colors.getPropertyValue("--chart-4").trim() || "#f97316";
      const barWidth = bounds.width / analysis.waveform.length;
      const playedRatio = duration > 0 ? currentTime / duration : 0;

      analysis.waveform.forEach((value, i) => {
        const height = Math.max(2, value * bounds.height * 0.9);
        const x = i * barWidth;
        const y = (bounds.height - height) / 2;
        context.fillStyle =
          i / analysis.waveform.length < playedRatio
            ? playedColor
            : unplayedColor;
        context.fillRect(x, y, Math.max(1, barWidth * 0.7), height);
      });

      context.fillStyle = markerColor;
      context.globalAlpha = 0.35;
      for (const section of analysis.loudestSections) {
        const x = (section.start / analysis.duration) * bounds.width;
        const width =
          ((section.end - section.start) / analysis.duration) * bounds.width;
        context.fillRect(x, 0, Math.max(2, width), bounds.height);
      }
      context.globalAlpha = 1;

      if (duration > 0) {
        context.fillStyle = playedColor;
        context.fillRect(
          Math.min(bounds.width - 2, playedRatio * bounds.width),
          0,
          2,
          bounds.height,
        );
      }
    }

    const draw = () => drawWaveform(canvasElement);
    draw();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", draw);
      return () => window.removeEventListener("resize", draw);
    }

    const observer = new ResizeObserver(draw);
    observer.observe(canvasElement);
    return () => observer.disconnect();
  }, [analysis, currentTime, duration]);

  function startAnalysis(file: File) {
    analysisControllerRef.current?.abort();
    const controller = new AbortController();
    analysisControllerRef.current = controller;
    setAnalysis(null);
    setAnalysisStatus("analyzing");
    setAnalysisProgress(0);
    setAnalysisError("");

    void analyzeAudioFile(file, {
      signal: controller.signal,
      onProgress: (progress) => {
        if (!controller.signal.aborted) setAnalysisProgress(progress);
      },
    })
      .then((result) => {
        if (controller.signal.aborted) return;
        setAnalysis(result);
        setAnalysisStatus("ready");
        addLog(
          `análise pronta: ${result.waveform.length} pontos · ${result.loudestSections.length} trecho(s) intenso(s)`,
        );
      })
      .catch((error: unknown) => {
        if (
          controller.signal.aborted ||
          (error instanceof Error && error.name === "AbortError")
        ) {
          return;
        }
        const message = errorMessage(error);
        setAnalysisStatus("error");
        setAnalysisError(message);
        addLog(`✖ análise do áudio: ${message}`);
      });
  }

  function seekTo(time: number) {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(audio.duration)) return;
    const nextTime = Math.max(0, Math.min(time, audio.duration));
    audio.currentTime = nextTime;
    setCurrentTime(nextTime);
  }

  function seekFromPointer(event: React.PointerEvent<HTMLDivElement>) {
    if (duration <= 0) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (bounds.width <= 0) return;
    const ratio = Math.max(
      0,
      Math.min(1, (event.clientX - bounds.left) / bounds.width),
    );
    seekTo(ratio * duration);
  }

  function onWaveformKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      seekTo(currentTime - (event.shiftKey ? 10 : 5));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      seekTo(currentTime + (event.shiftKey ? 10 : 5));
    } else if (event.key === "Home") {
      event.preventDefault();
      seekTo(0);
    } else if (event.key === "End") {
      event.preventDefault();
      seekTo(duration);
    }
  }

  function setLoopPoint(which: "A" | "B") {
    if (which === "A") {
      setLoopStart(currentTime);
      if (loopEnd !== null && loopEnd <= currentTime) setLoopEnd(null);
      return;
    }
    if (loopStart === null || currentTime <= loopStart) {
      addLog("defina o ponto A antes do ponto B");
      return;
    }
    setLoopEnd(currentTime);
  }

  async function play(i: number, list: Track[]) {
    const track = list[i];
    if (!track) {
      addLog("fim da fila");
      return;
    }
    try {
      const file = await track.load();
      const audio = audioRef.current;
      if (!audio) return;
      audio.pause();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      const url = URL.createObjectURL(file);
      urlRef.current = url;
      audio.src = url;
      audio.playbackRate = playbackRate;
      audio.volume = volume;
      setCurrentTime(0);
      setDuration(0);
      setLoopStart(null);
      setLoopEnd(null);
      startAnalysis(file);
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
          Lab · player local
        </h1>
        <p className="text-muted-foreground text-sm">
          Selecione áudio para reproduzir e analisar no navegador. Os arquivos
          permanecem no dispositivo.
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
          aria-label="Controles de reprodução do áudio"
          onLoadedMetadata={(event) => {
            const nextDuration = event.currentTarget.duration;
            if (Number.isFinite(nextDuration)) setDuration(nextDuration);
          }}
          onDurationChange={(event) => {
            const nextDuration = event.currentTarget.duration;
            if (Number.isFinite(nextDuration)) setDuration(nextDuration);
          }}
          onVolumeChange={(event) => setVolume(event.currentTarget.volume)}
          onTimeUpdate={(event) => {
            const audio = event.currentTarget;
            if (
              loopStart !== null &&
              loopEnd !== null &&
              loopEnd > loopStart &&
              audio.currentTime >= loopEnd
            ) {
              audio.currentTime = loopStart;
            }
            setCurrentTime(audio.currentTime);
          }}
          onEnded={() => {
            addLog(`⏹ faixa terminou (tela: ${document.visibilityState})`);
            void play(index + 1, tracks);
          }}
          onError={() =>
            addLog(`✖ <audio> erro código ${audioRef.current?.error?.code}`)
          }
        />
        <div className="space-y-2">
          <div
            role="slider"
            aria-label="Posição da faixa"
            aria-orientation="horizontal"
            aria-valuemin={0}
            aria-valuemax={Math.floor(duration)}
            aria-valuenow={Math.min(
              Math.floor(currentTime),
              Math.floor(duration),
            )}
            aria-valuetext={`${formatTime(currentTime)} de ${formatTime(duration)}`}
            aria-disabled={duration <= 0}
            tabIndex={duration > 0 ? 0 : -1}
            className="bg-muted focus-visible:ring-ring h-24 overflow-hidden rounded-lg focus-visible:ring-2"
            style={{ touchAction: "pan-y" }}
            onPointerDown={(event) => {
              if (event.pointerType !== "mouse" || event.button === 0) {
                event.currentTarget.setPointerCapture(event.pointerId);
                seekFromPointer(event);
              }
            }}
            onPointerMove={(event) => {
              if (event.buttons === 1) seekFromPointer(event);
            }}
            onKeyDown={onWaveformKeyDown}
          >
            <canvas
              ref={waveformRef}
              aria-hidden="true"
              className="size-full"
            />
          </div>
          <div className="text-muted-foreground flex justify-between text-xs tabular-nums">
            <span>{formatTime(currentTime)}</span>
            <span>{formatTime(duration)}</span>
          </div>
          {analysisStatus === "analyzing" && (
            <p role="status" className="text-muted-foreground text-sm">
              Analisando áudio
              {analysisProgress > 0 ? ` · ${analysisProgress}%` : "…"}
            </p>
          )}
          {analysisStatus === "ready" && (
            <p role="status" className="text-muted-foreground text-sm">
              Forma de onda pronta · trechos mais intensos destacados.
            </p>
          )}
          {analysisStatus === "error" && (
            <p role="alert" className="text-destructive text-sm">
              Não foi possível analisar este áudio ({analysisError}). A
              reprodução continua disponível.
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={duration <= 0}
            onClick={() => seekTo(currentTime - 10)}
          >
            −10 s
          </Button>
          <Button
            variant="outline"
            disabled={duration <= 0}
            onClick={() => seekTo(currentTime + 10)}
          >
            +10 s
          </Button>
          <Button
            variant="outline"
            disabled={duration <= 0}
            onClick={() => setLoopPoint("A")}
          >
            Marcar A
          </Button>
          <Button
            variant="outline"
            disabled={duration <= 0}
            onClick={() => setLoopPoint("B")}
          >
            Marcar B
          </Button>
          <Button
            variant="ghost"
            disabled={loopStart === null && loopEnd === null}
            onClick={() => {
              setLoopStart(null);
              setLoopEnd(null);
            }}
          >
            Limpar trecho
          </Button>
        </div>
        {(loopStart !== null || loopEnd !== null) && (
          <p className="text-muted-foreground text-sm">
            Repetição: A {loopStart === null ? "—" : formatTime(loopStart)} · B{" "}
            {loopEnd === null ? "—" : formatTime(loopEnd)}
            {loopEnd !== null &&
              loopStart !== null &&
              loopEnd <= loopStart &&
              " · marque B depois de A"}
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground block">Velocidade</span>
            <select
              value={playbackRate}
              onChange={(event) => {
                const nextRate = Number(event.target.value);
                setPlaybackRate(nextRate);
                if (audioRef.current) audioRef.current.playbackRate = nextRate;
              }}
              className="bg-background h-9 w-full rounded-md border px-3"
            >
              {PLAYBACK_RATES.map((rate) => (
                <option key={rate} value={rate}>
                  {rate}×
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground flex justify-between">
              <span>Volume</span>
              <span>{Math.round(volume * 100)}%</span>
            </span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={volume}
              onChange={(event) => {
                const nextVolume = Number(event.target.value);
                setVolume(nextVolume);
                if (audioRef.current) audioRef.current.volume = nextVolume;
              }}
              aria-label="Volume"
              className="accent-primary w-full"
            />
          </label>
        </div>
        <div className="space-y-2">
          <h3 className="font-medium">Trechos mais intensos</h3>
          {!analysis && (
            <p className="text-muted-foreground text-sm">
              Selecione uma faixa para analisar o volume ao longo do áudio.
            </p>
          )}
          {analysis && analysis.loudestSections.length === 0 && (
            <p className="text-muted-foreground text-sm">
              Nenhum trecho com volume detectável.
            </p>
          )}
          {analysis && analysis.loudestSections.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {analysis.loudestSections.map((section) => (
                <li key={section.start}>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => seekTo(section.start)}
                  >
                    {formatTime(section.start)}–{formatTime(section.end)} ·{" "}
                    {section.loudnessDb.toFixed(1)} dBFS
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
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

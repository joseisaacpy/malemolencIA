export interface LoudestSection {
  start: number;
  end: number;
  loudnessDb: number;
}

export interface AudioAnalysis {
  duration: number;
  waveform: number[];
  loudestSections: LoudestSection[];
}

interface AnalysisOptions {
  signal?: AbortSignal;
  onProgress?: (progress: number) => void;
}

const MAX_WAVEFORM_BARS = 2400;
const WAVEFORM_BARS_PER_SECOND = 12;
const LOUDNESS_WINDOW_SECONDS = 3;
const MAX_LOUDEST_SECTIONS = 3;
const ANALYSIS_CHUNK_FRAMES = 32_768;

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException("Análise cancelada.", "AbortError");
  }
}

export async function analyzePcm(
  channels: readonly Float32Array[],
  sampleRate: number,
  { signal, onProgress }: AnalysisOptions = {},
): Promise<AudioAnalysis> {
  const frameCount = channels[0]?.length ?? 0;
  if (
    !channels.length ||
    !frameCount ||
    !Number.isFinite(sampleRate) ||
    sampleRate <= 0
  ) {
    throw new Error("O áudio não contém amostras válidas.");
  }
  if (channels.some((channel) => channel.length !== frameCount)) {
    throw new Error("Os canais de áudio têm comprimentos diferentes.");
  }

  const duration = frameCount / sampleRate;
  const barCount = Math.min(
    frameCount,
    MAX_WAVEFORM_BARS,
    Math.max(240, Math.ceil(duration * WAVEFORM_BARS_PER_SECOND)),
  );
  const waveform = new Float32Array(barCount);
  const windowSize = Math.max(
    1,
    Math.round(sampleRate * LOUDNESS_WINDOW_SECONDS),
  );
  const windowCount = Math.ceil(frameCount / windowSize);
  const squaredSums = new Float64Array(windowCount);
  const sampleCounts = new Uint32Array(windowCount);

  for (
    let chunkStart = 0;
    chunkStart < frameCount;
    chunkStart += ANALYSIS_CHUNK_FRAMES
  ) {
    throwIfAborted(signal);
    const chunkEnd = Math.min(frameCount, chunkStart + ANALYSIS_CHUNK_FRAMES);

    for (let frame = chunkStart; frame < chunkEnd; frame += 1) {
      const barIndex = Math.min(
        barCount - 1,
        Math.floor((frame / frameCount) * barCount),
      );
      const windowIndex = Math.min(
        windowCount - 1,
        Math.floor(frame / windowSize),
      );

      for (const channel of channels) {
        const sample = channel[frame] ?? 0;
        if (!Number.isFinite(sample)) continue;
        waveform[barIndex] = Math.max(
          waveform[barIndex] ?? 0,
          Math.min(1, Math.abs(sample)),
        );
        squaredSums[windowIndex] =
          (squaredSums[windowIndex] ?? 0) + sample * sample;
        sampleCounts[windowIndex] = (sampleCounts[windowIndex] ?? 0) + 1;
      }
    }

    onProgress?.(Math.round((chunkEnd / frameCount) * 100));
    if (chunkEnd < frameCount) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  throwIfAborted(signal);

  const totalSquared = squaredSums.reduce((sum, value) => sum + value, 0);
  const totalSamples = sampleCounts.reduce((sum, value) => sum + value, 0);
  const averageRms = totalSamples ? Math.sqrt(totalSquared / totalSamples) : 0;
  const loudnessThreshold = averageRms * 1.25;

  const candidates = Array.from({ length: windowCount }, (_, index) => {
    const count = sampleCounts[index] ?? 0;
    const rms = count ? Math.sqrt((squaredSums[index] ?? 0) / count) : 0;
    return {
      index,
      rms,
      loudnessDb: rms > 0 ? 20 * Math.log10(rms) : -Infinity,
    };
  })
    .filter(
      (window) =>
        Number.isFinite(window.loudnessDb) && window.rms >= loudnessThreshold,
    )
    .sort((a, b) => b.rms - a.rms);

  const loudestSections: LoudestSection[] = [];
  const selectedWindows: number[] = [];
  for (const window of candidates) {
    if (
      selectedWindows.some((selected) => Math.abs(selected - window.index) <= 1)
    ) {
      continue;
    }
    selectedWindows.push(window.index);
    loudestSections.push({
      start: window.index * LOUDNESS_WINDOW_SECONDS,
      end: Math.min(duration, (window.index + 1) * LOUDNESS_WINDOW_SECONDS),
      loudnessDb: window.loudnessDb,
    });
    if (loudestSections.length === MAX_LOUDEST_SECTIONS) break;
  }

  loudestSections.sort((a, b) => a.start - b.start);

  return {
    duration,
    waveform: Array.from(waveform),
    loudestSections,
  };
}

export async function analyzeAudioFile(
  file: File,
  options: AnalysisOptions = {},
): Promise<AudioAnalysis> {
  if (typeof window === "undefined" || !window.AudioContext) {
    throw new Error("Este navegador não oferece análise de áudio.");
  }

  throwIfAborted(options.signal);
  const context = new window.AudioContext();
  try {
    const decodedAudio = await context.decodeAudioData(
      await file.arrayBuffer(),
    );
    throwIfAborted(options.signal);
    const channels = Array.from(
      { length: decodedAudio.numberOfChannels },
      (_, i) => decodedAudio.getChannelData(i),
    );

    return await analyzePcm(channels, decodedAudio.sampleRate, options);
  } finally {
    if (context.state !== "closed") await context.close();
  }
}

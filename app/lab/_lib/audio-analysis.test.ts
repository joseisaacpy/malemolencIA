import { describe, expect, it } from "vitest";

import { analyzePcm } from "./audio-analysis";

describe("analyzePcm", () => {
  it("returns a flat waveform and no loud sections for silence", async () => {
    const result = await analyzePcm([new Float32Array(60)], 10);

    expect(result.duration).toBe(6);
    expect(result.waveform.every((value) => value === 0)).toBe(true);
    expect(result.loudestSections).toEqual([]);
  });

  it("does not mark uniform audio as a loud section", async () => {
    const result = await analyzePcm([new Float32Array(60).fill(0.5)], 10);

    expect(result.loudestSections).toEqual([]);
  });

  it("finds the louder window and measures stereo loudness", async () => {
    const left = new Float32Array(60).fill(0.1);
    const right = new Float32Array(60).fill(0.1);
    left.fill(0.8, 30);
    right.fill(0, 30);
    const result = await analyzePcm([left, right], 10);

    expect(result.loudestSections).toHaveLength(1);
    expect(result.loudestSections[0]?.start).toBe(3);
    expect(result.loudestSections[0]?.loudnessDb).toBeCloseTo(
      20 * Math.log10(0.8 / Math.sqrt(2)),
    );
    expect(Math.max(...result.waveform)).toBeCloseTo(0.8);
  });

  it("rejects channels with mismatched lengths", async () => {
    await expect(
      analyzePcm([new Float32Array(2), new Float32Array(3)], 10),
    ).rejects.toThrow("comprimentos diferentes");
  });

  it("stops analysis when its signal is aborted", async () => {
    const controller = new AbortController();
    const analysis = analyzePcm([new Float32Array(32_769)], 10, {
      signal: controller.signal,
      onProgress: () => controller.abort(),
    });

    await expect(analysis).rejects.toMatchObject({ name: "AbortError" });
  });
});

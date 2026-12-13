import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import pino from "../paseo/node_modules/pino/pino.js";
import type { TranscriptionResult } from "../paseo/packages/server/src/server/speech/speech-provider.ts";
import {
  SherpaOnnxParakeetSTT,
  type SherpaParakeetSttConfig,
} from "../paseo/packages/server/src/server/speech/providers/local/sherpa/sherpa-parakeet-stt.ts";
import { SherpaParakeetRealtimeTranscriptionSession } from "../paseo/packages/server/src/server/speech/providers/local/sherpa/sherpa-parakeet-realtime-session.ts";
import type { SherpaOfflineRecognizerEngine } from "../paseo/packages/server/src/server/speech/providers/local/sherpa/sherpa-offline-recognizer.ts";

// ---------------------------------------------------------------------------
// Pre-optimization O(C^2) Buffer.concat([pcm16, chunk]) baselines
// ---------------------------------------------------------------------------

function baselineAccumulatePcm16(chunks: readonly Buffer[]): Buffer {
  let pcm16: Buffer = Buffer.alloc(0);
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i]!;
    pcm16 = pcm16.length === 0 ? chunk : Buffer.concat([pcm16, chunk]);
  }
  return pcm16;
}

function baselineConvertPcmToWav(chunks: readonly Buffer[], sampleRate = 24000): Buffer {
  const pcmBuffer = baselineAccumulatePcm16(chunks);
  const headerSize = 44;
  const channels = 1;
  const bitsPerSample = 16;
  const wavBuffer = Buffer.alloc(headerSize + pcmBuffer.length);
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;

  wavBuffer.write("RIFF", 0);
  wavBuffer.writeUInt32LE(36 + pcmBuffer.length, 4);
  wavBuffer.write("WAVE", 8);
  wavBuffer.write("fmt ", 12);
  wavBuffer.writeUInt32LE(16, 16);
  wavBuffer.writeUInt16LE(1, 20);
  wavBuffer.writeUInt16LE(channels, 22);
  wavBuffer.writeUInt32LE(sampleRate, 24);
  wavBuffer.writeUInt32LE(byteRate, 28);
  wavBuffer.writeUInt16LE(blockAlign, 32);
  wavBuffer.writeUInt16LE(bitsPerSample, 34);
  wavBuffer.write("data", 36);
  wavBuffer.writeUInt32LE(pcmBuffer.length, 40);
  pcmBuffer.copy(wavBuffer, 44);
  return wavBuffer;
}

function optimizedConvertPcmChunksToWav(chunks: readonly Buffer[], sampleRate = 24000): Buffer {
  const pcmChunks: Buffer[] = [];
  let totalBytes = 0;
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i]!;
    if (chunk.length > 0) {
      pcmChunks.push(chunk);
      totalBytes += chunk.length;
    }
  }

  const headerSize = 44;
  const channels = 1;
  const bitsPerSample = 16;
  const wavBuffer = Buffer.alloc(headerSize + totalBytes);
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;

  wavBuffer.write("RIFF", 0);
  wavBuffer.writeUInt32LE(36 + totalBytes, 4);
  wavBuffer.write("WAVE", 8);
  wavBuffer.write("fmt ", 12);
  wavBuffer.writeUInt32LE(16, 16);
  wavBuffer.writeUInt16LE(1, 20);
  wavBuffer.writeUInt16LE(channels, 22);
  wavBuffer.writeUInt32LE(sampleRate, 24);
  wavBuffer.writeUInt32LE(byteRate, 28);
  wavBuffer.writeUInt16LE(blockAlign, 32);
  wavBuffer.writeUInt16LE(bitsPerSample, 34);
  wavBuffer.write("data", 36);
  wavBuffer.writeUInt32LE(totalBytes, 40);

  let offset = headerSize;
  for (let i = 0; i < pcmChunks.length; i++) {
    offset += pcmChunks[i]!.copy(wavBuffer, offset);
  }
  return wavBuffer;
}

// ---------------------------------------------------------------------------
// Real production session harnesses
// ---------------------------------------------------------------------------

const silentLogger = pino({ level: "silent" });

class BenchSherpaParakeetSTT extends SherpaOnnxParakeetSTT {
  public lastAudio: Buffer = Buffer.alloc(0);

  constructor() {
    super({ engine: { sampleRate: 16000 } } as unknown as SherpaParakeetSttConfig, silentLogger);
  }

  override async transcribeAudio(audioBuffer: Buffer): Promise<TranscriptionResult> {
    this.lastAudio = audioBuffer;
    return { text: "ok", duration: 0 };
  }
}

async function runSherpaParakeetSession(chunks: readonly Buffer[]): Promise<Buffer> {
  const provider = new BenchSherpaParakeetSTT();
  const session = provider.createSession({ logger: silentLogger });
  await session.connect();
  for (let i = 0; i < chunks.length; i++) {
    session.appendPcm16(chunks[i]!);
  }
  session.commit();
  return provider.lastAudio;
}

async function runSherpaRealtimeSession(chunks: readonly Buffer[]): Promise<Float32Array> {
  let lastSamples = new Float32Array(0);
  const engine = {
    sampleRate: 16000,
    createStream: () => ({ free: () => {} }),
    acceptWaveform: (_stream: unknown, _rate: number, samples: Float32Array) => {
      lastSamples = samples;
    },
    recognizer: {
      decode: () => {},
      getResult: () => ({ text: "ok" }),
    },
  } as unknown as SherpaOfflineRecognizerEngine;

  const session = new SherpaParakeetRealtimeTranscriptionSession({
    engine,
    minDecodeIntervalMs: 350,
  });
  await session.connect();
  for (let i = 0; i < chunks.length; i++) {
    session.appendPcm16(chunks[i]!);
  }
  const done = new Promise<void>((resolve) => {
    session.once("committed", () => resolve());
  });
  session.commit();
  await done;
  return lastSamples;
}

function makeChunks(count: number, bytesPerChunk = 640): Buffer[] {
  const chunks = Array.from<Buffer>({ length: count });
  for (let i = 0; i < count; i++) {
    const buf = Buffer.allocUnsafe(bytesPerChunk);
    for (let offset = 0; offset < bytesPerChunk; offset += 2) {
      const sample = (((i * 97 + offset * 13) % 24000) - 12000) | 0;
      buf.writeInt16LE(sample, offset);
    }
    chunks[i] = buf;
  }
  return chunks;
}

async function benchAsync(
  fn: () => Promise<unknown>,
  warmup: number,
  runs: number,
): Promise<number> {
  for (let i = 0; i < warmup; i++) {
    await fn();
  }
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    await fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

function benchSync(fn: () => unknown, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i++) {
    fn();
  }
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

// ---------------------------------------------------------------------------
// Scenarios: 500 / 2,000 / 4,000 x 640-byte PCM16 chunks (10s / 40s / 80s @ 16kHz 20ms)
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const chunkCounts = [500, 2_000, 4_000] as const;

  console.log("Server Speech STT Buffer Accumulation Benchmark (median ms, 640B PCM16 frames)");
  console.log("=".repeat(92));

  for (const count of chunkCounts) {
    const chunks = makeChunks(count, 640);
    const runs = count >= 4_000 ? 3 : 5;

    // 1. SherpaOnnxParakeetSTT session (PCM16 coalesce on commit)
    const basePcm = baselineAccumulatePcm16(chunks);
    const optPcm = await runSherpaParakeetSession(chunks);
    assert.deepEqual(optPcm, basePcm, `SherpaParakeetSTT byte mismatch for ${count} chunks`);

    const basePcmMs = benchSync(() => baselineAccumulatePcm16(chunks), 1, runs);
    const optPcmMs = await benchAsync(() => runSherpaParakeetSession(chunks), 1, runs);
    console.log(
      `${`SherpaParakeetSTT (${count} chunks)`.padEnd(36)} | base: ${basePcmMs
        .toFixed(2)
        .padStart(8)}ms | opt: ${optPcmMs.toFixed(2).padStart(7)}ms | ${(basePcmMs / optPcmMs)
        .toFixed(1)
        .padStart(6)}x`,
    );

    // 2. OpenAISTT WAV assembly
    const baseWav = baselineConvertPcmToWav(chunks);
    const optWav = optimizedConvertPcmChunksToWav(chunks);
    assert.deepEqual(optWav, baseWav, `OpenAISTT WAV byte mismatch for ${count} chunks`);

    const baseWavMs = benchSync(() => baselineConvertPcmToWav(chunks), 1, runs);
    const optWavMs = benchSync(() => optimizedConvertPcmChunksToWav(chunks), 1, runs);
    console.log(
      `${`OpenAISTT WAV (${count} chunks)`.padEnd(36)} | base: ${baseWavMs
        .toFixed(2)
        .padStart(8)}ms | opt: ${optWavMs.toFixed(2).padStart(7)}ms | ${(baseWavMs / optWavMs)
        .toFixed(1)
        .padStart(6)}x`,
    );

    // 3. SherpaParakeetRealtimeTranscriptionSession (throttled decode + commit)
    const optRealtimeSamples = await runSherpaRealtimeSession(chunks);
    assert.equal(
      optRealtimeSamples.length,
      basePcm.length / 2,
      `Realtime sample count mismatch for ${count} chunks`,
    );

    const optRealtimeMs = await benchAsync(() => runSherpaRealtimeSession(chunks), 1, runs);
    console.log(
      `${`SherpaRealtime (${count} chunks)`.padEnd(36)} | base: ${basePcmMs
        .toFixed(2)
        .padStart(8)}ms | opt: ${optRealtimeMs.toFixed(2).padStart(7)}ms | ${(
        basePcmMs / optRealtimeMs
      )
        .toFixed(1)
        .padStart(6)}x`,
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

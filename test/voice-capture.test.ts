/**
 * Microphone capture regression tests.
 *
 * The capture worklet posts its frames as a Float32Array (with the underlying
 * buffer transferred). A receiver that only accepted ArrayBuffer silently
 * dropped every frame, so the agent heard nothing while the call looked live.
 * These tests pin the frame contract and the fallback safety net.
 */

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { startVoiceCapture } from '../utils/voiceAudio';

let lastWorkletNode: FakeWorkletNode | null = null;

class FakeWorkletNode {
  port: { onmessage: ((event: { data: unknown }) => void) | null } = { onmessage: null };
  connect = vi.fn();
  disconnect = vi.fn();
  constructor(public ctx: unknown, public name: string, public options: unknown) {
    lastWorkletNode = this;
  }
}

function fakeContext() {
  const source = { connect: vi.fn(), disconnect: vi.fn() };
  const gain = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
  const processor = { onaudioprocess: null as any, connect: vi.fn(), disconnect: vi.fn() };
  const ctx: any = {
    sampleRate: 48000,
    destination: {},
    createMediaStreamSource: vi.fn(() => source),
    createGain: vi.fn(() => gain),
    createScriptProcessor: vi.fn(() => processor),
    audioWorklet: { addModule: vi.fn(async () => undefined) },
  };
  return { ctx, source, processor };
}

beforeEach(() => {
  lastWorkletNode = null;
  (globalThis as any).AudioWorkletNode = FakeWorkletNode;
});

afterEach(() => {
  delete (globalThis as any).AudioWorkletNode;
  vi.useRealTimers();
});

describe('startVoiceCapture frame contract', () => {
  it('delivers worklet frames posted as Float32Array', async () => {
    const { ctx } = fakeContext();
    const frames: Float32Array[] = [];

    const capture = await startVoiceCapture(ctx, {} as MediaStream, frame => frames.push(frame));
    expect(lastWorkletNode).not.toBeNull();

    lastWorkletNode!.port.onmessage!({ data: new Float32Array([0.5, -0.5]) });

    expect(frames).toHaveLength(1);
    expect(Array.from(frames[0])).toEqual([0.5, -0.5]);
    capture.stop();
  });

  it('also accepts a raw ArrayBuffer frame', async () => {
    const { ctx } = fakeContext();
    const frames: Float32Array[] = [];

    const capture = await startVoiceCapture(ctx, {} as MediaStream, frame => frames.push(frame));
    lastWorkletNode!.port.onmessage!({ data: new Float32Array([0.25, 0.75]).buffer });

    expect(frames).toHaveLength(1);
    expect(Array.from(frames[0])).toEqual([0.25, 0.75]);
    capture.stop();
  });

  it('falls back to ScriptProcessor when the worklet never delivers audio', async () => {
    vi.useFakeTimers();
    const { ctx } = fakeContext();
    const frames: Float32Array[] = [];

    const capture = await startVoiceCapture(ctx, {} as MediaStream, frame => frames.push(frame));
    expect(ctx.createScriptProcessor).not.toHaveBeenCalled();

    vi.advanceTimersByTime(2000);

    expect(ctx.createScriptProcessor).toHaveBeenCalledTimes(1);
    capture.stop();
  });

  it('does not fall back once frames are flowing', async () => {
    vi.useFakeTimers();
    const { ctx } = fakeContext();

    const capture = await startVoiceCapture(ctx, {} as MediaStream, () => undefined);
    lastWorkletNode!.port.onmessage!({ data: new Float32Array([0.1]) });

    vi.advanceTimersByTime(2000);

    expect(ctx.createScriptProcessor).not.toHaveBeenCalled();
    capture.stop();
  });
});

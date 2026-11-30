/**
 * Low-latency audio plumbing shared by the live voice hooks.
 *
 * Two sources of avoidable delay in a browser voice call:
 *
 *   1. Capture. ScriptProcessorNode renders in large blocks (1024–4096 samples,
 *      i.e. 20–85 ms at 48 kHz) and runs on the main thread. The AudioWorklet
 *      path below posts ~10 ms frames from the audio thread instead, so the
 *      provider hears the caller almost as they speak.
 *   2. Output. An AudioContext created with the default 'balanced' hint keeps a
 *      bigger output buffer than the device needs; 'interactive' asks for the
 *      smallest one, which removes tens of milliseconds from every reply.
 *
 * Both are progressive enhancements: if AudioWorklet is unavailable the capture
 * falls back to a ScriptProcessorNode with a smaller buffer than before.
 */

const CAPTURE_MODULE_URL = '/voice-capture-worklet.js';
const CAPTURE_FRAME_MS = 10;
const FALLBACK_BUFFER_SIZE = 1024;

export interface VoiceCapture {
  /** Detach the capture graph. Safe to call more than once. */
  stop: () => void;
}

const workletLoadedContexts = new WeakSet<AudioContext>();

/**
 * Create the playback AudioContext with the smallest practical output buffer.
 * `latencyHint` is the only option set — never pin `sampleRate`, because iOS
 * Safari rejects or mis-renders contexts that force it.
 */
export function createVoiceOutputContext(): AudioContext {
  const Ctor = (window.AudioContext || (window as any).webkitAudioContext) as typeof AudioContext;
  return new Ctor({ latencyHint: 'interactive' });
}

/**
 * Stream the microphone as small float frames.
 *
 * @param ctx    AudioContext the stream is being rendered in.
 * @param stream Microphone stream from getUserMedia.
 * @param onFrame Receives each frame (already detached from the worklet buffer).
 */
export async function startVoiceCapture(
  ctx: AudioContext,
  stream: MediaStream,
  onFrame: (frame: Float32Array) => void,
): Promise<VoiceCapture> {
  const source = ctx.createMediaStreamSource(stream);

  try {
    if (ctx.audioWorklet) {
      if (!workletLoadedContexts.has(ctx)) {
        await ctx.audioWorklet.addModule(CAPTURE_MODULE_URL);
        workletLoadedContexts.add(ctx);
      }

      const frameSize = Math.max(128, Math.round((ctx.sampleRate * CAPTURE_FRAME_MS) / 1000));
      const node = new AudioWorkletNode(ctx, 'voice-capture', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        channelCount: 1,
        processorOptions: { frameSize },
      });
      // The processor outputs silence; it only needs a downstream node so the
      // graph keeps rendering.
      const sink = ctx.createGain();
      sink.gain.value = 0;

      node.port.onmessage = (event: MessageEvent) => {
        if (event.data instanceof ArrayBuffer) onFrame(new Float32Array(event.data));
      };

      source.connect(node);
      node.connect(sink);
      sink.connect(ctx.destination);

      return {
        stop: () => {
          try { node.port.onmessage = null; } catch { /* noop */ }
          try { source.disconnect(); } catch { /* noop */ }
          try { node.disconnect(); } catch { /* noop */ }
          try { sink.disconnect(); } catch { /* noop */ }
        },
      };
    }
  } catch (err) {
    console.warn('[voice] worklet capture unavailable, falling back to ScriptProcessor:', err);
  }

  const processor = ctx.createScriptProcessor(FALLBACK_BUFFER_SIZE, 1, 1);
  processor.onaudioprocess = (e) => onFrame(e.inputBuffer.getChannelData(0).slice());
  source.connect(processor);
  processor.connect(ctx.destination);

  return {
    stop: () => {
      try { processor.onaudioprocess = null; } catch { /* noop */ }
      try { source.disconnect(); } catch { /* noop */ }
      try { processor.disconnect(); } catch { /* noop */ }
    },
  };
}

/**
 * Wrap a level setter so meter updates hit React at most every `intervalMs`.
 * Audio frames arrive every ~10 ms; re-rendering the call UI that often adds
 * main-thread jank exactly while audio is being scheduled.
 */
export function createLevelReporter(
  onLevel: (level: number) => void,
  intervalMs = 100,
): (level: number) => void {
  let lastAt = 0;
  return (level: number) => {
    const now = Date.now();
    if (now - lastAt < intervalMs) return;
    lastAt = now;
    onLevel(level);
  };
}

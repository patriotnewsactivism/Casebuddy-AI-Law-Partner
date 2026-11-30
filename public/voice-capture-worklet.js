/**
 * Low-latency microphone capture for the live voice hooks.
 *
 * ScriptProcessorNode only offers buffers of 256–16384 samples, so the old
 * 4096-sample graph handed the caller's voice to the agent in ~85 ms blocks.
 * That is dead time on every utterance, before the provider even starts
 * listening. This processor runs on the audio render thread and posts fixed
 * ~10 ms frames instead, so uplink latency is one frame plus the network.
 *
 * Loaded by utils/voiceAudio.ts through AudioContext.audioWorklet.addModule.
 */

class VoiceCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const requested = options && options.processorOptions && options.processorOptions.frameSize;
    this.frameSize = Number.isFinite(requested) && requested > 0 ? Math.floor(requested) : 480;
    this.frame = new Float32Array(this.frameSize);
    this.offset = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel || channel.length === 0) return true;

    let read = 0;
    while (read < channel.length) {
      const take = Math.min(this.frameSize - this.offset, channel.length - read);
      this.frame.set(channel.subarray(read, read + take), this.offset);
      this.offset += take;
      read += take;

      if (this.offset === this.frameSize) {
        // Transfer the buffer instead of copying it on the main thread.
        this.port.postMessage(this.frame, [this.frame.buffer]);
        this.frame = new Float32Array(this.frameSize);
        this.offset = 0;
      }
    }

    return true;
  }
}

registerProcessor('voice-capture', VoiceCaptureProcessor);

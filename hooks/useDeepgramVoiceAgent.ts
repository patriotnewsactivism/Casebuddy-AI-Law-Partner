import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getSession } from '../services/authService';
import { isSupabaseConfigured } from '../services/supabaseClient';
import { createLevelReporter, createVoiceOutputContext, startVoiceCapture, type VoiceCapture } from '../utils/voiceAudio';
import { CONVERSATION_STANDARD } from '../agents/conversationStandard';

// Live voice pipeline:
//   Deepgram Voice Agent (ears + managed LLM + Aura-2 mouth)
// Single WebSocket at wss://agent.deepgram.com/v1/agent/converse.
//
// Browser code never receives permanent provider credentials. Immediately before
// opening the WebSocket it requests a short-lived Deepgram bearer token from a
// same-origin server endpoint. The token is used only for the connection
// handshake and is not cached in window/localStorage/runtime key stores.

const AGENT_WS_URL = 'wss://agent.deepgram.com/v1/agent/converse';
const INPUT_RATE = 16000;
const OUTPUT_RATE = 24000;

// Turn-taking. We listen with Flux, Deepgram's conversational model, because
// Nova-3's turn detection cuts people off when they pause mid-thought. Flux lets
// us tune end-of-turn detection so a stressed, long-winded caller can gather
// their thoughts (or fully tell their story) without the agent jumping in.
const LISTEN_MODEL = 'flux-general-en';
const EOT_THRESHOLD = 0.8;
// Longest wait the shared conversation standard allows ("searching for a
// thought": 10 s). Flux only forces a turn end after this much silence, so a
// caller working through a thought is never cut off before the agent could
// reasonably answer.
const EOT_TIMEOUT_MS = 10000;
// Short fades only: long ones keep the agent's voice audible after the caller
// has already started talking over it.
const BARGE_FADE_MS = 50;
// How long caller speech must persist before we treat it as a barge-in. Every
// millisecond here is time the agent keeps talking over the caller.
const BARGE_IN_DELAY_MS = 60;
// Playback lead for the very first chunk of a reply. This is pure added
// latency, so it is only enough to avoid an audible click on the first sample.
const FIRST_CHUNK_LEAD_S = 0.02;
// A context that never leaves 'suspended' (no output device, autoplay policy)
// used to leave the caller on "Connecting…" indefinitely with no way forward.
const CONTEXT_START_TIMEOUT_MS = 3000;

const MAYA_PROCEDURE_GUARD = `
NON-NEGOTIABLE MAYA INTAKE PROCEDURE:
- Work from the entire conversation state, not only the caller's latest sentence.
- Never ask for a fact the caller already provided. If they volunteer multiple facts at once, retain all of them and advance to the next missing item.
- For a new prospect, gather in this order: (1) name, (2) BOTH phone number and email address, then (3) invite the full story.
- Do not ask "what's going on?" before name + both contact methods are known, unless the system context explicitly says those details are already on file.
- If client context already provides name, phone, or email, treat those fields as KNOWN and do not re-ask them unless the caller asks to update them.
- After the caller's uninterrupted story, collect only what is still missing: when it happened, opposing party, injuries/damages/financial impact, desired outcome, prior counsel if relevant, deadlines/court dates, urgency, and a consultation time.
- Ask one question at a time. Do not interrupt a caller who is still telling the story. Silence and pauses are acceptable.
- Confirm phone/email once, not repeatedly. Confirm the consultation time once at the end.
- Never give legal advice or invent facts.
- Keep the language of the active system prompt. If the intake is in Spanish, follow this exact procedure in Spanish.
`;

/**
 * Start an AudioContext, but never wait on it forever. Returns false only when
 * resume() has not settled after the timeout and the context is still not
 * running — i.e. this browser/device cannot play or capture audio at all.
 */
async function ensureAudioContextRunning(ctx: AudioContext): Promise<boolean> {
  if (ctx.state === 'running') return true;
  let settled = false;
  try {
    await Promise.race([
      ctx.resume().then(() => { settled = true; }),
      new Promise<void>(resolve => setTimeout(resolve, CONTEXT_START_TIMEOUT_MS)),
    ]);
  } catch { /* resume() rejects on some browsers; the state check decides */ }
  // The state can change while resume() is in flight, so read it fresh.
  return settled || (ctx.state as string) === 'running';
}

function resample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return input;
  const ratio = fromRate / toRate;
  const newLength = Math.round(input.length / ratio);
  const result = new Float32Array(newLength);
  for (let i = 0; i < newLength; i++) {
    const nextIndex = Math.floor(i * ratio);
    result[i] = input[nextIndex];
  }
  return result;
}

function currentPublicIntakeToken(): string | null {
  if (typeof window === 'undefined') return null;
  const match = window.location.pathname.match(/^\/intake\/([^/]+)\/?$/i);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]).trim() || null;
  } catch {
    return match[1].trim() || null;
  }
}

function resolveMayaGreeting(systemInstruction: string, fallback: string): string {
  const clientMatch = systemInstruction.match(/^Client name:\s*(.+)$/mi);
  if (!clientMatch?.[1]) return fallback;

  const fullName = clientMatch[1].trim();
  const firstName = fullName.split(/\s+/)[0] || fullName;
  const spanish = /^hola\b/i.test(fallback.trim()) || /\beres maya\b/i.test(systemInstruction);

  return spanish
    ? `Hola ${firstName}, soy Maya de CaseBuddy. Ya tengo tu información de contacto, así que podemos ir directo al tema. ¿Qué está pasando?`
    : `Hi ${firstName}, this is Maya over at CaseBuddy. I've already got your contact information on file, so we can get right into it — what's going on?`;
}

export type VoiceStatus = 'idle' | 'connecting' | 'live' | 'error';
export type Speaker = 'agent' | 'you';

export interface VoiceTurn {
  speaker: Speaker;
  text: string;
  timestamp: number;
}

export interface UseDeepgramVoiceAgentOptions {
  /** Aura-2 voice model id, e.g. "aura-2-thalia-en". */
  voiceModel: string;
  /** Agent id retained for UI/profile compatibility. */
  agentId?: string;
  /** System prompt (persona). */
  systemInstruction: string;
  /** First line the agent speaks on connect. */
  greeting: string;
  caseContext?: string;
  /** Use the public short-lived-token endpoint for unauthenticated intake. */
  publicEndpoint?: boolean;
  /** Playback speed multiplier. Reserved for provider-specific tuning. */
  speakingRate?: number;
  /** Retained for API compatibility. Permanent ElevenLabs keys are no longer sent to browsers. */
  useElevenLabs?: boolean;
  /**
   * Always spoken before `greeting`, and never replaced by greeting
   * personalization. Use it for anything that must be said on every call
   * regardless of who is calling — a recording disclosure, for instance.
   * Personalizing a greeting must not be able to silently drop it.
   */
  greetingPrefix?: string;
  /**
   * Receives a MediaStream carrying BOTH sides of the call — the caller's mic
   * and the agent's synthesized speech mixed together — once the audio graph is
   * live. Used to record the call. Not called unless supplied, so recording is
   * strictly opt-in at the call site and this hook never captures audio on its
   * own. The stream ends when stop() tears the graph down.
   */
  onRecordingStream?: (stream: MediaStream) => void;
}

export interface UseDeepgramVoiceAgentResult {
  status: VoiceStatus;
  error: string | null;
  activeSpeaker: Speaker | null;
  liveCaption: { speaker: Speaker; text: string } | null;
  transcript: VoiceTurn[];
  inputLevel: number;
  agentSpeaking: boolean;
  elevenLabsAvailable: boolean;
  outputSampleRate: number;
  start: () => Promise<void>;
  stop: () => void;
}

interface VoiceCredential {
  token: string;
  tokenType: 'bearer';
}

/**
 * A voice-credential broker failure. The HTTP status is kept so the caller can
 * tell "you may not use voice" (401/403) apart from "the server key cannot mint
 * browser tokens" — the latter is recoverable through the server-side relay.
 */
export class VoiceCredentialError extends Error {
  readonly status: number;
  readonly reason?: string;

  constructor(message: string, status: number, reason?: string) {
    super(message);
    this.name = 'VoiceCredentialError';
    this.status = status;
    this.reason = reason;
  }
}

/** Fetch a short-lived voice token. There is intentionally no VITE_* fallback. */
const fetchVoiceCredential = async (publicEndpoint = false): Promise<VoiceCredential> => {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (!publicEndpoint) {
    const session = await getSession();
    if (session?.access_token) {
      headers.Authorization = `Bearer ${session.access_token}`;
    } else if (isSupabaseConfigured) {
      // Signed-in firms: the browser must present a session before asking the
      // broker for a voice token.
      throw new Error('Sign in is required for voice access.');
    }
    // Local/demo mode (no Supabase configured, same gate as AuthGate) reaches
    // the dev token broker without a session. Deployed brokers still reject
    // unauthenticated callers server-side.
  } else {
    // Send the client/firm intake token explicitly when present. The broker still
    // supports same-origin /intake without a token for CaseBuddy's generic public
    // intake landing page, but client-specific sessions remain RPC-validated.
    const intakeToken = currentPublicIntakeToken();
    if (intakeToken) headers['X-Intake-Token'] = intakeToken;
  }

  const response = await fetch(
    publicEndpoint ? '/api/ai/voice-keys-public' : '/api/ai/voice-keys',
    { method: 'POST', headers }
  );
  if (!response.ok) {
    let detail = '';
    let reason = '';
    try {
      const body = await response.json() as { error?: string; reason?: string };
      detail = String(body?.error || '').trim();
      reason = String(body?.reason || '').trim();
    } catch { /* ignore */ }

    // The broker reports why a grant failed as a coarse code (not_configured,
    // provider_rejected, …). Surfacing it here means an operator can diagnose a
    // voice outage from the intake screen itself, without server-log access.
    // It is operational state, never credential material.
    const message = detail || 'Could not retrieve voice credentials.';
    throw new VoiceCredentialError(reason ? `${message} [${reason}]` : message, response.status, reason || undefined);
  }

  const data = await response.json() as { deepgramKey?: string; tokenType?: string };
  const token = String(data.deepgramKey || '').trim();
  if (!token || data.tokenType !== 'bearer') {
    throw new Error('Voice credential response was invalid.');
  }

  return { token, tokenType: 'bearer' };
};

/**
 * ElevenLabs BYO credentials are intentionally unavailable in the browser.
 * Re-enable this only through a server-side proxy or a provider-scoped ephemeral
 * credential flow that never exposes the account API key.
 */
export function shouldUseElevenLabs(_useElevenLabs: boolean = false, _elevenlabsAvailable: boolean = false): boolean {
  return false;
}

export function useDeepgramVoiceAgent(
  options: UseDeepgramVoiceAgentOptions
): UseDeepgramVoiceAgentResult {
  const [status, setStatusState] = useState<VoiceStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [activeSpeaker, setActiveSpeaker] = useState<Speaker | null>(null);
  const [liveCaption, setLiveCaption] = useState<{ speaker: Speaker; text: string } | null>(null);
  const [transcript, setTranscript] = useState<VoiceTurn[]>([]);
  const [inputLevel, setInputLevel] = useState(0);
  const [agentSpeaking, setAgentSpeaking] = useState(false);
  const [elevenLabsAvailable] = useState(false);
  const [outputSampleRate, setOutputSampleRate] = useState(OUTPUT_RATE);

  // Mirrors `status` synchronously. A socket close fires from a callback created
  // before the latest render, so reading the state variable there sees a stale
  // value — which used to reset a real error back to 'idle' and leave the caller
  // with a dead line and no explanation.
  const statusRef = useRef<VoiceStatus>('idle');
  const setStatus = useCallback((next: VoiceStatus) => {
    statusRef.current = next;
    setStatusState(next);
  }, []);
  // Last error the provider reported, so a close that follows it can show the
  // real reason instead of a generic "call dropped".
  const lastErrorRef = useRef<string | null>(null);
  // The agent closes a socket that goes silent, so an idle line needs KeepAlive.
  const keepAliveTimer = useRef<any>(null);
  const lastUplinkAt = useRef(0);

  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const captureRef = useRef<VoiceCapture | null>(null);
  const outGainRef = useRef<GainNode | null>(null);
  const mixDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const mixMicSrcRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const nextStartRef = useRef(0);
  const sourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const captionTimer = useRef<any>(null);
  const bargeInTimer = useRef<any>(null);
  const outputRateRef = useRef(OUTPUT_RATE);

  const optsRef = useRef(options);
  optsRef.current = options;

  const reportInputLevel = useMemo(() => createLevelReporter(setInputLevel), []);

  const clearPlayback = useCallback(() => {
    const outputCtx = outputCtxRef.current;
    const outGain = outGainRef.current;
    const toStop: AudioBufferSourceNode[] = [];
    sourcesRef.current.forEach(s => toStop.push(s));
    sourcesRef.current.clear();
    nextStartRef.current = 0;
    setAgentSpeaking(false);

    if (outputCtx && outGain) {
      const now = outputCtx.currentTime;
      try {
        outGain.gain.cancelScheduledValues(now);
        outGain.gain.setValueAtTime(outGain.gain.value, now);
        outGain.gain.linearRampToValueAtTime(0.0001, now + BARGE_FADE_MS / 1000);
      } catch { /* noop */ }
      setTimeout(() => {
        toStop.forEach(s => { try { s.stop(); } catch { /* noop */ } });
      }, BARGE_FADE_MS + 20);
    } else {
      toStop.forEach(s => { try { s.stop(); } catch { /* noop */ } });
    }
  }, []);

  const stop = useCallback(() => {
    try { captureRef.current?.stop(); } catch { /* noop */ }
    try { mixMicSrcRef.current?.disconnect(); } catch { /* noop */ }
    try { mixDestRef.current?.disconnect(); } catch { /* noop */ }
    captureRef.current = null;
    mixMicSrcRef.current = null;
    mixDestRef.current = null;
    streamRef.current?.getTracks().forEach(t => t.stop());
    streamRef.current = null;
    try { inputCtxRef.current?.close(); } catch { /* noop */ }
    try { outputCtxRef.current?.close(); } catch { /* noop */ }
    inputCtxRef.current = null;
    outputCtxRef.current = null;
    sourcesRef.current.forEach(s => { try { s.stop(); } catch { /* noop */ } });
    sourcesRef.current.clear();
    nextStartRef.current = 0;
    outputRateRef.current = OUTPUT_RATE;
    setOutputSampleRate(OUTPUT_RATE);
    clearTimeout(captionTimer.current);
    clearTimeout(bargeInTimer.current);
    clearInterval(keepAliveTimer.current);
    keepAliveTimer.current = null;
    if (wsRef.current) {
      // Clear the ref before closing: the close handler treats a socket that is
      // still referenced as an unexpected drop and reports it to the caller.
      const socket = wsRef.current;
      wsRef.current = null;
      try { socket.close(); } catch { /* noop */ }
    }
    setStatus('idle');
    setActiveSpeaker(null);
    setLiveCaption(null);
    setInputLevel(0);
    setAgentSpeaking(false);
  }, []);

  const playAudioChunk = useCallback(async (buffer: ArrayBuffer) => {
    const outputCtx = outputCtxRef.current;
    const outGain = outGainRef.current;
    if (!outputCtx || !outGain) return;
    if (outputCtx.state === 'suspended') await outputCtx.resume();

    const int16 = new Int16Array(buffer);
    if (int16.length === 0) return;

    const isFirstChunk = sourcesRef.current.size === 0;
    const outputRate = outputRateRef.current;

    const audioBuffer = outputCtx.createBuffer(1, int16.length, outputRate);
    const channel = audioBuffer.getChannelData(0);

    if (isFirstChunk) {
      const FADE_IN = Math.min(Math.floor(outputRate * 0.006), Math.floor(int16.length / 4));
      for (let i = 0; i < int16.length; i++) {
        let sample = int16[i] / 32768;
        if (i < FADE_IN) sample *= i / FADE_IN;
        channel[i] = sample;
      }
    } else {
      for (let i = 0; i < int16.length; i++) channel[i] = int16[i] / 32768;
    }

    if (sourcesRef.current.size === 0) {
      try {
        outGain.gain.cancelScheduledValues(outputCtx.currentTime);
        outGain.gain.setValueAtTime(1, outputCtx.currentTime);
      } catch { /* noop */ }
    }

    setAgentSpeaking(true);
    setActiveSpeaker('agent');
    const now = outputCtx.currentTime + (isFirstChunk ? FIRST_CHUNK_LEAD_S : 0);
    nextStartRef.current = Math.max(nextStartRef.current, now);
    const src = outputCtx.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(outGain);
    src.addEventListener('ended', () => {
      sourcesRef.current.delete(src);
      if (sourcesRef.current.size === 0) {
        setTimeout(() => { if (sourcesRef.current.size === 0) setAgentSpeaking(false); }, 350);
      }
    });
    src.start(nextStartRef.current);
    nextStartRef.current += audioBuffer.duration;
    sourcesRef.current.add(src);
  }, []);

  const handleServerMessage = useCallback((data: any) => {
    const type = data.type;
    if (type === 'Welcome' || type === 'SettingsApplied') return;
    if (type === 'UserStartedSpeaking') {
      clearTimeout(bargeInTimer.current);
      bargeInTimer.current = setTimeout(() => {
        clearPlayback();
        setActiveSpeaker('you');
      }, BARGE_IN_DELAY_MS);
      return;
    }
    if (type === 'AgentStartedSpeaking') {
      clearTimeout(bargeInTimer.current);
      setAgentSpeaking(true);
      setActiveSpeaker('agent');
      return;
    }
    if (type === 'AgentAudioDone') {
      setAgentSpeaking(false);
      return;
    }
    if (type === 'ConversationText') {
      const speaker: Speaker = data.role === 'user' ? 'you' : 'agent';
      const text = (data.content || '').trim();
      if (!text) return;
      setTranscript(prev => [...prev, { speaker, text, timestamp: Date.now() }]);
      setLiveCaption({ speaker, text });
      clearTimeout(captionTimer.current);
      captionTimer.current = setTimeout(() => setLiveCaption(null), 3000);
      return;
    }
    if (type === 'Warning') {
      console.warn('[VoiceAgent] Warning:', data.code || data.description || 'warning');
      return;
    }
    if (type === 'Error') {
      console.error('[VoiceAgent] Error event:', data.code || data.description || 'error');
      const message = data.description || data.message || 'Voice agent error.';
      lastErrorRef.current = message;
      setError(message);
      setStatus('error');
    }
  }, [clearPlayback]);

  const start = useCallback(async () => {
    setError(null);
    lastErrorRef.current = null;
    setStatus('connecting');
    setTranscript([]);

    const opts = optsRef.current;

    // The credential round trip and the microphone permission are slow and
    // independent of each other. Start both now, so the caller never waits for
    // one and then the other before the line opens.
    const credentialPromise = fetchVoiceCredential(opts.publicEndpoint ?? false);
    const requestMic = async (): Promise<MediaStream> => {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Microphone access is unavailable. Use HTTPS and a browser that supports it.');
      }
      return navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    };
    const micPromise = requestMic()
      .then(stream => ({ stream, error: null as Error | null }))
      .catch((error: unknown) => ({
        stream: null,
        error: error instanceof Error ? error : new Error('Microphone access denied.'),
      }));

    let credential: VoiceCredential | null = null;
    let credentialProblem: string | null = null;
    try {
      credential = await credentialPromise;
      outputRateRef.current = OUTPUT_RATE;
      setOutputSampleRate(OUTPUT_RATE);
    } catch (credentialError) {
      const status = credentialError instanceof VoiceCredentialError ? credentialError.status : 0;
      const message = credentialError instanceof Error
        ? credentialError.message
        : 'Could not retrieve voice credentials.';

      // 401/403 means this caller may not use voice at all — the relay must not
      // become a way around that. Every other failure means the server's
      // Deepgram key simply cannot mint browser tokens (Deepgram only issues
      // them to Member-level keys), so the same call is carried by our own
      // server-side relay instead.
      if (status === 401 || status === 403) {
        // Never leave a microphone open for a caller who may not use voice.
        const mic = await micPromise;
        mic.stream?.getTracks().forEach(track => track.stop());
        setError(message);
        setStatus('error');
        return;
      }
      credentialProblem = message;
      outputRateRef.current = OUTPUT_RATE;
      setOutputSampleRate(OUTPUT_RATE);
    }

    try {
      const inputCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const outputCtx = createVoiceOutputContext();
      const [inputRunning, outputRunning] = await Promise.all([
        ensureAudioContextRunning(inputCtx),
        ensureAudioContextRunning(outputCtx),
      ]);
      if (!inputRunning || !outputRunning) {
        try { await inputCtx.close(); } catch { /* noop */ }
        try { await outputCtx.close(); } catch { /* noop */ }
        throw new Error('Audio could not start in this browser. Check your sound output and try again — or continue by chat.');
      }
      inputCtxRef.current = inputCtx;
      outputCtxRef.current = outputCtx;
      const outGain = outputCtx.createGain();
      outGain.connect(outputCtx.destination);
      outGainRef.current = outGain;

      // Temporary Deepgram JWTs authenticate with the Bearer scheme. Without
      // one, the call is relayed through our own origin, which holds the key.
      const ws = credential
        ? new WebSocket(AGENT_WS_URL, ['bearer', credential.token])
        : new WebSocket(
            `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/api/voice/deepgram-agent`
          );
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;

      const basePrompt = opts.caseContext
        ? `${opts.systemInstruction}\n\nACTIVE CASE CONTEXT (use naturally if relevant):\n${opts.caseContext}`
        : opts.systemInstruction;
      // Every voice agent — Maya and every firm phone persona — inherits the
      // shared listening standard; only Maya adds her intake procedure.
      const prompt = [
        basePrompt,
        CONVERSATION_STANDARD,
        opts.agentId === 'maya' ? MAYA_PROCEDURE_GUARD : '',
      ].filter(Boolean).join('\n\n');
      const resolvedGreeting = opts.agentId === 'maya'
        ? resolveMayaGreeting(opts.systemInstruction, opts.greeting)
        : opts.greeting;
      // Applied after personalization on purpose: resolveMayaGreeting replaces
      // the greeting wholesale for a known client, so a prefix folded into
      // `greeting` upstream would be dropped for exactly the callers who are
      // already clients.
      const greeting = `${opts.greetingPrefix || ''}${resolvedGreeting}`;

      ws.onopen = () => {
        // Keep all permanent provider credentials server-side. Deepgram-managed
        // OpenAI and Aura-2 avoid placing OpenAI/Groq/Gemini/ElevenLabs secrets
        // in the browser or the Voice Agent Settings payload.
        const settings = {
          type: 'Settings',
          audio: {
            input: { encoding: 'linear16', sample_rate: INPUT_RATE },
            output: { encoding: 'linear16', sample_rate: OUTPUT_RATE, container: 'none' },
          },
          agent: {
            listen: {
              provider: {
                type: 'deepgram',
                model: LISTEN_MODEL,
                eot_threshold: EOT_THRESHOLD,
                eot_timeout_ms: EOT_TIMEOUT_MS,
              },
            },
            think: {
              provider: { type: 'open_ai', model: 'gpt-4o-mini', temperature: 0.7 },
              prompt,
            },
            speak: {
              provider: { type: 'deepgram', model: opts.voiceModel },
            },
            greeting,
          },
        };

        ws.send(JSON.stringify(settings));

        // Deepgram closes a socket that goes silent. The microphone streams
        // continuously while it works, but a stalled capture graph (a suspended
        // audio context in a background tab, an unplugged device) sends nothing
        // and the provider then drops the line mid-call. Hold the session open
        // whenever no audio has gone out for a while.
        clearInterval(keepAliveTimer.current);
        keepAliveTimer.current = setInterval(() => {
          if (ws.readyState !== WebSocket.OPEN) return;
          if (Date.now() - lastUplinkAt.current < 8000) return;
          try { ws.send(JSON.stringify({ type: 'KeepAlive' })); } catch { /* noop */ }
        }, 8000);

        setStatus('live');
      };

      ws.onmessage = (event) => {
        if (event.data instanceof ArrayBuffer) {
          playAudioChunk(event.data);
        } else {
          try { handleServerMessage(JSON.parse(event.data)); } catch { /* ignore non-JSON */ }
        }
      };

      ws.onerror = () => {
        const message = credential
          ? 'The voice line hit an error. Please try again.'
          : `The voice line could not connect.${credentialProblem ? ` (${credentialProblem})` : ''}`;
        lastErrorRef.current = message;
        setError(message);
        setStatus('error');
      };
      ws.onclose = (event) => {
        // stop() clears the ref before it closes the socket, so a close that
        // still finds this socket referenced means the line dropped on us.
        // Falling back to 'idle' here looked like the call was never placed and
        // erased any error the provider had already reported.
        if (wsRef.current !== ws) return;
        const message = lastErrorRef.current
          || (statusRef.current === 'error'
            ? 'The call dropped.'
            : event.code === 1000
              ? 'The call ended.'
              : 'The voice line dropped. Tap to call again — or continue by chat.');
        stop();
        setError(message);
        setStatus('error');
      };

      // The provider socket is already connecting — and the agent starts its
      // greeting — while the microphone finishes opening here. Awaiting the mic
      // before opening the socket would add the whole provider handshake to the
      // time a caller spends hearing silence.
      const mic = await micPromise;
      if (!mic.stream) {
        const detail = mic.error?.name === 'NotFoundError'
          ? 'No microphone was found on this device.'
          : 'Microphone access was blocked.';
        throw new Error(`${detail} Allow microphone access and try again, or continue by chat.`);
      }
      const micStream = mic.stream;
      streamRef.current = micStream;

      // Mix both sides of the call into one stream for recording. The mic has
      // echoCancellation on, so it does not pick the agent up from the
      // speakers — the agent's audio has to be mixed in deliberately or the
      // recording captures only the caller. Both nodes hang off outputCtx
      // because nodes cannot connect across AudioContexts.
      if (opts.onRecordingStream) {
        try {
          const mixDest = outputCtx.createMediaStreamDestination();
          outGain.connect(mixDest);
          const mixMicSrc = outputCtx.createMediaStreamSource(micStream);
          mixMicSrc.connect(mixDest);
          mixDestRef.current = mixDest;
          mixMicSrcRef.current = mixMicSrc;
          opts.onRecordingStream(mixDest.stream);
        } catch (err) {
          // Recording is never allowed to take the call down with it.
          console.warn('[voice] call recording unavailable:', err);
        }
      }

      // ~10 ms capture frames instead of a 4096-sample ScriptProcessor buffer:
      // the agent hears the caller as they speak, not a fifth of a second later.
      captureRef.current = await startVoiceCapture(inputCtx, micStream, (frame) => {
        const resampledInput = resample(frame, inputCtx.sampleRate, INPUT_RATE);
        let sum = 0;
        const int16 = new Int16Array(resampledInput.length);
        for (let i = 0; i < resampledInput.length; i++) {
          const s = Math.max(-1, Math.min(1, resampledInput[i]));
          int16[i] = s < 0 ? s * 32768 : s * 32767;
          sum += resampledInput[i] * resampledInput[i];
        }
        reportInputLevel(Math.min(100, Math.sqrt(sum / resampledInput.length) * 200));
        if (ws.readyState === WebSocket.OPEN) {
          lastUplinkAt.current = Date.now();
          ws.send(int16.buffer);
        }
      });
    } catch (e) {
      // If setup failed before the stream was adopted, make sure the microphone
      // does not stay open behind the error screen.
      void micPromise.then(mic => mic.stream?.getTracks().forEach(track => track.stop()));
      const message = e instanceof Error ? e.message : 'Could not connect the voice line.';
      // Tear down first: stop() resets status to 'idle', so setting the error
      // before it left the caller on a blank call screen with no explanation.
      stop();
      setError(message);
      setStatus('error');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handleServerMessage, playAudioChunk, reportInputLevel, stop]);

  useEffect(() => () => stop(), [stop]);

  return { status, error, activeSpeaker, liveCaption, transcript, inputLevel, agentSpeaking, elevenLabsAvailable, outputSampleRate, start, stop };
}

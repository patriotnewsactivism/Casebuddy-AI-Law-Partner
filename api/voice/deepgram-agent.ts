/**
 * Same-origin WebSocket relay for the Deepgram Voice Agent.
 *
 * The browser normally opens `wss://agent.deepgram.com/v1/agent/converse`
 * directly, authenticating with the short-lived bearer token issued by
 * `/api/ai/voice-keys`. Deepgram only mints those temporary tokens for a
 * Member-level API key, so a project-scoped key is refused at the broker even
 * though it can drive the agent perfectly well.
 *
 * When that happens the browser connects here instead and this relay opens the
 * provider socket with the server-held key. The permanent credential never
 * leaves the server: the browser only speaks the Voice Agent protocol (JSON
 * settings + binary PCM frames) through this pipe.
 *
 * Mounted at `/api/voice/deepgram-agent` by `server/index.ts` (Railway/Node) and
 * the Vite dev middleware. Vercel/Netlify cannot hold a WebSocket open, so
 * those deployments rely on the direct bearer-token path.
 */

import WebSocket from 'ws';

const DEEPGRAM_AGENT_URL = 'wss://agent.deepgram.com/v1/agent/converse';
const PROVIDER_READY_TIMEOUT_MS = 10_000;

function sendError(clientWs: WebSocket, description: string): void {
  try {
    if (clientWs.readyState === WebSocket.OPEN) {
      clientWs.send(JSON.stringify({ type: 'Error', description }));
    }
  } catch { /* the client may already be gone */ }
}

/**
 * Handle one upgraded browser WebSocket by relaying it to the Deepgram agent.
 */
export function handleDeepgramAgentRelay(clientWs: WebSocket): void {
  const apiKey = (process.env.DEEPGRAM_API_KEY || '').trim();
  if (!apiKey) {
    sendError(clientWs, 'Voice service is not configured on this server.');
    try { clientWs.close(1011, 'voice not configured'); } catch { /* noop */ }
    return;
  }

  const upstream = new WebSocket(DEEPGRAM_AGENT_URL, ['token', apiKey]);
  upstream.binaryType = 'arraybuffer';

  // The browser sends its Settings frame immediately; hold frames until the
  // provider socket is open so nothing is dropped during the handshake.
  const queued: { data: string | Buffer; isBinary: boolean }[] = [];
  let upstreamOpen = false;
  let finished = false;

  const shutdown = (code: number, reason: string): void => {
    if (finished) return;
    finished = true;
    clearTimeout(readyTimer);
    try { upstream.close(); } catch { /* noop */ }
    try { clientWs.close(code, reason); } catch { /* noop */ }
  };

  const readyTimer = setTimeout(() => {
    if (upstreamOpen) return;
    sendError(clientWs, 'The voice line could not reach the provider.');
    shutdown(1011, 'provider timeout');
  }, PROVIDER_READY_TIMEOUT_MS);

  upstream.on('open', () => {
    upstreamOpen = true;
    clearTimeout(readyTimer);
    for (const frame of queued.splice(0)) {
      upstream.send(frame.data, { binary: frame.isBinary });
    }
  });

  upstream.on('message', (data: Buffer, isBinary: boolean) => {
    if (clientWs.readyState !== WebSocket.OPEN) return;
    clientWs.send(data, { binary: isBinary });
  });

  upstream.on('error', () => {
    sendError(clientWs, 'The voice provider rejected the connection.');
    shutdown(1011, 'provider error');
  });

  upstream.on('close', (code: number, reason: Buffer) => {
    shutdown(code === 1000 ? 1000 : 1011, reason?.toString() || '');
  });

  clientWs.on('message', (data: Buffer, isBinary: boolean) => {
    const payload = isBinary ? data : data.toString('utf8');
    if (upstreamOpen && upstream.readyState === WebSocket.OPEN) {
      upstream.send(payload, { binary: isBinary });
      return;
    }
    if (!finished) queued.push({ data: payload, isBinary });
  });

  clientWs.on('close', () => {
    finished = true;
    clearTimeout(readyTimer);
    try { upstream.close(); } catch { /* noop */ }
  });

  clientWs.on('error', () => {
    finished = true;
    clearTimeout(readyTimer);
    try { upstream.close(); } catch { /* noop */ }
  });
}

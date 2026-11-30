import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');

  // Provider credentials are server-only in every environment. The Vite dev
  // server may use them inside middleware, but it must never define them into
  // the browser bundle or return permanent credentials to the browser.
  const grantDeepgramToken = async () => {
    // Read process.env as well as the .env files: deployed/containerized dev
    // servers receive provider keys as real environment variables.
    const apiKey = (env.DEEPGRAM_API_KEY || process.env.DEEPGRAM_API_KEY || '').trim();
    if (!apiKey) throw new Error('Voice service not configured');

    const response = await fetch('https://api.deepgram.com/v1/auth/grant', {
      method: 'POST',
      headers: {
        Authorization: `Token ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ttl_seconds: 60 }),
      signal: AbortSignal.timeout(5_000),
    });

    if (!response.ok) throw new Error('Voice credential service unavailable');
    const payload = await response.json() as { access_token?: string; expires_in?: number };
    if (!payload.access_token) throw new Error('Voice credential service returned no token');
    return {
      deepgramKey: payload.access_token,
      tokenType: 'bearer' as const,
      expiresIn: Number(payload.expires_in) || 60,
    };
  };

  return {
    // Critical boundary: Vite must NOT automatically expose every VITE_* value.
    // Public browser configuration is allow-listed explicitly in `define` below.
    envPrefix: ['PUBLIC_'],
    server: {
      port: 5000,
    },
    plugins: [
      react(),
      {
        name: 'api-middleware',
        configureServer(server) {
          // Fetch-style API handlers read process.env just as they do on
          // Railway/Vercel. loadEnv() does not populate process.env, so copy
          // only the server runtime values needed by local API middleware.
          for (const key of [
            'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY',
            'CASEBUDDY_CANONICAL_FIRM_ID', 'CRON_SECRET', 'ALLOWED_ORIGIN',
            // Outbound intake notifications (see api/intake/_shared/notify.ts).
            'SENDGRID_API_KEY', 'RESEND_API_KEY',
          ]) {
            if (env[key] && !process.env[key]) process.env[key] = env[key];
          }

          server.middlewares.use((req, res, next) => {
            const pathname = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`).pathname;
            const intakeHandler = {
              '/api/intake/session': () => import('./api/intake/session'),
              '/api/intake/document-upload': () => import('./api/intake/document-upload'),
              '/api/intake/document-download': () => import('./api/intake/document-download'),
              '/api/intake/recording-upload': () => import('./api/intake/recording-upload'),
              '/api/intake/recording-playback': () => import('./api/intake/recording-playback'),
              '/api/intake/recording-retention': () => import('./api/intake/recording-retention'),
            }[pathname as '/api/intake/session'];

            if (intakeHandler) {
              const chunks: Buffer[] = [];
              req.on('data', chunk => chunks.push(Buffer.from(chunk)));
              req.on('end', async () => {
                try {
                  const headers = new Headers();
                  for (const [key, value] of Object.entries(req.headers)) {
                    if (value == null) continue;
                    headers.set(key, Array.isArray(value) ? value.join(',') : String(value));
                  }
                  const raw = Buffer.concat(chunks);
                  const request = new Request(
                    `http://${req.headers.host || 'localhost'}${req.url || pathname}`,
                    {
                      method: req.method,
                      headers,
                      body: req.method !== 'GET' && req.method !== 'HEAD' && raw.length ? raw : undefined,
                    },
                  );
                  const { default: handler } = await intakeHandler();
                  const response = await handler(request);
                  res.statusCode = response.status;
                  response.headers.forEach((value, key) => res.setHeader(key, value));
                  res.end(Buffer.from(await response.arrayBuffer()));
                } catch (error) {
                  console.error(`[vite-dev] ${pathname} failed:`, error);
                  res.writeHead(500, { 'Content-Type': 'application/json' });
                  res.end(JSON.stringify({ error: 'Local intake API failed.' }));
                }
              });
              return;
            }

            if (req.method === 'POST' && req.url === '/api/ai/gemini') {
              const geminiKey = (env.GEMINI_API_KEY || process.env.GEMINI_API_KEY || '').trim();
              if (!geminiKey) {
                res.writeHead(503, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Gemini API key not configured' }));
                return;
              }

              let bodyText = '';
              req.on('data', chunk => { bodyText += chunk; });
              req.on('end', async () => {
                try {
                  const body = JSON.parse(bodyText || '{}');
                  const model = body.model || 'gemini-2.5-flash';
                  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`;
                  const geminiBody: any = { contents: body.contents };
                  if (body.systemInstruction) geminiBody.systemInstruction = body.systemInstruction;
                  if (body.config) geminiBody.generationConfig = body.config;

                  const response = await fetch(url, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(geminiBody),
                    signal: AbortSignal.timeout(30_000),
                  });
                  const data = await response.json();
                  res.writeHead(response.ok ? 200 : response.status, { 'Content-Type': 'application/json' });
                  res.end(JSON.stringify(data));
                } catch {
                  res.writeHead(502, { 'Content-Type': 'application/json' });
                  res.end(JSON.stringify({ error: 'Gemini API unavailable' }));
                }
              });
              req.on('error', () => {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Request stream error' }));
              });
              return;
            }

            if (
              req.method === 'POST' &&
              (req.url === '/api/ai/voice-keys' || req.url === '/api/ai/voice-keys-public')
            ) {
              grantDeepgramToken()
                .then(token => {
                  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
                  res.end(JSON.stringify(token));
                })
                .catch(() => {
                  res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
                  res.end(JSON.stringify({ error: 'Voice credential service unavailable' }));
                });
              return;
            }

            // Live voice session token (dev mode)
            if (req.method === 'POST' && req.url === '/api/ai/live-token') {
              const geminiKey = (env.GEMINI_API_KEY || process.env.GEMINI_API_KEY || '').trim();
              if (!geminiKey) {
                res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
                res.end(JSON.stringify({ error: 'GEMINI_API_KEY not configured for live voice' }));
                return;
              }
              // Dynamic import to avoid pulling server-only code into the Vite bundle
              import('./api/ai/_shared/liveSession').then(({ createSession }) => {
                const session = createSession({
                  channel: 'browser',
                  firmId: env.VITE_FIRM_ID || 'dev-firm',
                  callerId: 'dev-user',
                  systemInstruction: 'You are Maya, legal intake partner at CaseBuddy. (Dev mode)',
                });
                res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
                res.end(JSON.stringify({
                  sessionId: session.sessionId,
                  wsUrl: '/api/voice/client-stream',
                  tools: ['check_conflict', 'verify_court_jurisdiction', 'record_case_fact', 'schedule_attorney_consultation'],
                  expiresIn: 1800,
                }));
              }).catch(() => {
                res.writeHead(503, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Session manager unavailable' }));
              });
              return;
            }

            if (req.method === 'POST' && req.url === '/api/ai/orchestrate') {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ runId: 'dev-run-' + Date.now(), status: 'queued' }));
              return;
            }

            next();
          });

          // WebSocket upgrade for live voice in dev mode
          server.httpServer?.on('upgrade', async (request, socket, head) => {
            const url = new URL(request.url || '', `http://${request.headers.host}`);
            const pathname = url.pathname;

            if (pathname === '/api/voice/client-stream') {
              try {
                const { WebSocketServer } = await import('ws');
                const wss = new WebSocketServer({ noServer: true });
                wss.handleUpgrade(request, socket, head, async (ws) => {
                  const sessionId = url.searchParams.get('session') || '';
                  const { handleClientStream } = await import('./api/voice/client-stream');
                  handleClientStream(ws, sessionId);
                });
              } catch (err) {
                console.error('[vite-dev] WebSocket upgrade failed:', err);
                socket.destroy();
              }
              return;
            }

            if (pathname === '/api/voice/twilio-media') {
              try {
                const { WebSocketServer } = await import('ws');
                const wss = new WebSocketServer({ noServer: true });
                wss.handleUpgrade(request, socket, head, async (ws) => {
                  const { handleTwilioMedia } = await import('./api/voice/twilio-media');
                  handleTwilioMedia(ws);
                });
              } catch (err) {
                console.error('[vite-dev] Twilio WS upgrade failed:', err);
                socket.destroy();
              }
              return;
            }

            // Same-origin relay for the Deepgram voice agent. Used when the
            // server key cannot mint short-lived browser tokens.
            if (pathname === '/api/voice/deepgram-agent') {
              try {
                const { WebSocketServer } = await import('ws');
                const wss = new WebSocketServer({ noServer: true });
                wss.handleUpgrade(request, socket, head, async (ws) => {
                  const { handleDeepgramAgentRelay } = await import('./api/voice/deepgram-agent');
                  handleDeepgramAgentRelay(ws);
                });
              } catch (err) {
                console.error('[vite-dev] Deepgram agent WS upgrade failed:', err);
                socket.destroy();
              }
              return;
            }
          });
        },
      },
    ],
    define: {
      // Explicit allow-list of public browser configuration.
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(env.VITE_SUPABASE_URL || env.SUPABASE_URL || ''),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(env.VITE_SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY || ''),
      'import.meta.env.VITE_FIRM_ID': JSON.stringify(env.VITE_FIRM_ID || ''),
      'import.meta.env.VITE_AZURE_VISION_ENDPOINT': JSON.stringify(env.VITE_AZURE_VISION_ENDPOINT || env.AZURE_VISION_ENDPOINT || ''),
      'import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY': JSON.stringify(env.VITE_STRIPE_PUBLISHABLE_KEY || ''),

      // Legacy direct-provider references fail closed instead of inheriting Vercel env.
      'import.meta.env.VITE_API_KEY': JSON.stringify(''),
      'import.meta.env.VITE_GEMINI_API_KEY': JSON.stringify(''),
      'import.meta.env.VITE_GEMINI_KEY': JSON.stringify(''),
      'import.meta.env.VITE_GROQ_API_KEY': JSON.stringify(''),
      'import.meta.env.VITE_DEEPGRAM_API_KEY': JSON.stringify(''),
      'import.meta.env.VITE_DEEPGRAM_KEY': JSON.stringify(''),
      'import.meta.env.VITE_ELEVENLABS_API_KEY': JSON.stringify(''),
      'import.meta.env.VITE_OPENAI_API_KEY': JSON.stringify(''),
      'import.meta.env.VITE_DEEPSEEK_API_KEY': JSON.stringify(''),
      'import.meta.env.VITE_COHERE_API_KEY': JSON.stringify(''),
      'import.meta.env.VITE_MISTRAL_API_KEY': JSON.stringify(''),
      'import.meta.env.VITE_OPENROUTER_API_KEY': JSON.stringify(''),
      'import.meta.env.VITE_AZURE_VISION_KEY': JSON.stringify(''),
      'import.meta.env.VITE_COURTLISTENER_API_KEY': JSON.stringify(''),
      'import.meta.env.VITE_GITHUB_TOKEN': JSON.stringify(''),
      'process.env.API_KEY': JSON.stringify(''),
      'process.env.GEMINI_API_KEY': JSON.stringify(''),
      'process.env.GROQ_API_KEY': JSON.stringify(''),
      'process.env.DEEPGRAM_API_KEY': JSON.stringify(''),
      'process.env.ELEVENLABS_API_KEY': JSON.stringify(''),
      'process.env.OPENAI_API_KEY': JSON.stringify(''),
      'process.env.DEEPSEEK_API_KEY': JSON.stringify(''),
      'process.env.GITHUB_TOKEN': JSON.stringify(''),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            lucide: ['lucide-react'],
            'framer-motion': ['framer-motion'],
            vendor: ['react', 'react-dom', 'react-router-dom', 'react-toastify'],
            'ai-services': ['@google/genai'],
            recharts: ['recharts'],
            supabase: ['@supabase/supabase-js'],
          },
        },
      },
    },
  };
});

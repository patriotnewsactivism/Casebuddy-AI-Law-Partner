/**
 * Intake completion, notification and document-upload tests.
 *
 * Covers the three failures behind "the intake never saved, the email never
 * arrived, and the upload link didn't work":
 *   1. A completed intake sends the caller confirmation + firm handoff once,
 *      server-side, and reports what was actually delivered.
 *   2. A mail outage never fails the intake save.
 *   3. A save the server cannot take is kept on the device and delivered later.
 *   4. The public upload link only authorizes the intake its token belongs to.
 *
 * Supabase and the mail providers are mocked — no network, no keys.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// ── Supabase client mock (chainable PostgREST-shaped builder) ────────────────

const h = vi.hoisted(() => {
  const state: {
    resolve: (ctx: { table: string; method: string; payload: any; filters: [string, any][]; terminal: string }) => any;
    queries: { table: string; method: string; payload: any }[];
    storage: { createSignedUploadUrl: ReturnType<typeof vi.fn>; createSignedUrl: ReturnType<typeof vi.fn> };
  } = {
    resolve: () => ({ data: null, error: null }),
    queries: [],
    storage: { createSignedUploadUrl: vi.fn(), createSignedUrl: vi.fn() },
  };

  const builder = (table: string) => {
    const ctx = { table, method: 'select', payload: null as any, filters: [] as [string, any][], terminal: 'many' };
    const b: any = {
      select() { if (ctx.method === 'select') ctx.method = 'select'; return b; },
      insert(payload: any) { ctx.method = 'insert'; ctx.payload = payload; return b; },
      update(payload: any) { ctx.method = 'update'; ctx.payload = payload; return b; },
      eq(column: string, value: any) { ctx.filters.push([column, value]); return b; },
      limit() { return b; },
      single() { ctx.terminal = 'single'; return Promise.resolve(state.resolve(ctx)); },
      maybeSingle() { ctx.terminal = 'maybeSingle'; return Promise.resolve(state.resolve(ctx)); },
      then(resolve: any, reject: any) {
        state.queries.push({ table: ctx.table, method: ctx.method, payload: ctx.payload });
        return Promise.resolve(state.resolve(ctx)).then(resolve, reject);
      },
    };
    return b;
  };

  const client = {
    from: (table: string) => builder(table),
    storage: { from: () => state.storage },
    rpc: async () => ({ data: null, error: null }),
  };

  return { state, client };
});

vi.mock('@supabase/supabase-js', () => ({ createClient: () => h.client }));

import sessionHandler from '../api/intake/session';
import documentUploadHandler from '../api/intake/document-upload';
import { notifyIntakeCompleted } from '../api/intake/_shared/notify';
import { saveIntakeProgress, saveIntakeProgressDetailed, flushPendingIntakeSaves } from '../services/intakeStore';

// ── helpers ─────────────────────────────────────────────────────────────────

const RESUME = 'resume-token-with-enough-entropy';

function post(body: unknown, headers: Record<string, string> = {}) {
  return new Request('https://casebuddy.test/api/intake/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

function completePayload() {
  return {
    resumeToken: RESUME,
    completion: 'complete',
    payload: {
      full_name: 'Jane Doe',
      contact: 'jane@example.com',
      matter_type: 'Personal Injury',
      jurisdiction: 'Cook County, IL',
      summary: 'Rear-ended at a stop light on March 3rd.',
      score: 72,
      disposition: 'accepted',
      status: 'routed',
      urgency: 'high',
      recommended_agent_id: 'personal-injury',
      intake: {
        fullName: 'Jane Doe',
        email: 'jane@example.com',
        phone: '(312) 555-0198',
        matterType: 'Personal Injury',
        summary: 'Rear-ended at a stop light on March 3rd.',
      },
      transcript: [{ speaker: 'you', text: 'My name is Jane Doe.' }],
    },
  };
}

let sentEmails: { to: string[]; subject: string }[] = [];

function stubMailFetch(outcome: 'ok' | 'fail' = 'ok') {
  sentEmails = [];
  vi.stubGlobal('fetch', vi.fn(async (url: any, init: any) => {
    const body = JSON.parse(String(init?.body || '{}'));
    if (String(url).includes('sendgrid')) {
      if (outcome === 'fail') return { ok: false, status: 500, text: async () => 'sendgrid down' };
      sentEmails.push({
        to: (body.personalizations?.[0]?.to || []).map((r: any) => r.email),
        subject: body.subject,
      });
      return { ok: true, status: 202, text: async () => '' };
    }
    if (String(url).includes('resend')) {
      if (outcome === 'fail') return { ok: false, status: 500, text: async () => 'resend down' };
      sentEmails.push({ to: body.to || [], subject: body.subject });
      return { ok: true, status: 200, text: async () => '' };
    }
    throw new Error(`unexpected fetch ${url}`);
  }));
}

beforeEach(() => {
  process.env.SUPABASE_URL = 'https://sb.test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
  process.env.CASEBUDDY_CANONICAL_FIRM_ID = 'firm-1';
  process.env.SENDGRID_API_KEY = 'sg-key';
  delete process.env.RESEND_API_KEY;
  h.state.queries = [];
  h.state.resolve = () => ({ data: null, error: null });
  h.state.storage.createSignedUploadUrl = vi.fn(async () => ({ data: { token: 'upload-token' }, error: null }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ── 1. Completion sends both emails, once ───────────────────────────────────

describe('intake completion notifications', () => {
  it('emails the caller and the firm on the save that completes the intake', async () => {
    stubMailFetch();
    h.state.resolve = (ctx) => {
      if (ctx.table === 'intake_cases' && ctx.method === 'select') return { data: null, error: null };
      if (ctx.table === 'intake_cases' && ctx.method === 'insert') return { data: { id: 'intake-1' }, error: null };
      if (ctx.table === 'agent_tasks' && ctx.method === 'select') return { data: [], error: null };
      return { data: null, error: null };
    };

    const response = await sessionHandler(post(completePayload()));
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.intakeId).toBe('intake-1');
    expect(body.notifications.clientEmail).toBe('sent');
    expect(body.notifications.clientEmailTo).toBe('jane@example.com');
    expect(body.notifications.firmEmail).toBe('sent');

    const recipients = sentEmails.flatMap(e => e.to);
    expect(recipients).toContain('jane@example.com');
    expect(recipients).toContain('firm@casebuddy.live');
    expect(sentEmails).toHaveLength(2);
  });

  it('does not re-send when the intake is already complete', async () => {
    stubMailFetch();
    h.state.resolve = (ctx) => {
      if (ctx.table === 'intake_cases' && ctx.method === 'select') {
        return { data: { id: 'intake-1', firm_id: 'firm-1', completion_state: 'complete' }, error: null };
      }
      if (ctx.table === 'agent_tasks') return { data: [], error: null };
      return { data: null, error: null };
    };

    const response = await sessionHandler(post(completePayload()));
    const body = await response.json();

    expect(body.immutable).toBe(true);
    expect(sentEmails).toHaveLength(0);
  });

  it('still saves the intake when every mail provider fails', async () => {
    stubMailFetch('fail');
    h.state.resolve = (ctx) => {
      if (ctx.table === 'intake_cases' && ctx.method === 'select') return { data: null, error: null };
      if (ctx.table === 'intake_cases' && ctx.method === 'insert') return { data: { id: 'intake-2' }, error: null };
      if (ctx.table === 'agent_tasks') return { data: [], error: null };
      return { data: null, error: null };
    };

    const response = await sessionHandler(post(completePayload()));
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.intakeId).toBe('intake-2');
    expect(body.notifications.clientEmail).toBe('failed');
    expect(body.notifications.firmEmail).toBe('failed');
  });

  it('reports email as unconfigured rather than silently succeeding', async () => {
    stubMailFetch();
    delete process.env.SENDGRID_API_KEY;

    const result = await notifyIntakeCompleted({
      intake: { email: 'jane@example.com', fullName: 'Jane Doe' },
      fullName: 'Jane Doe',
      matterType: 'Personal Injury',
      score: 72,
      disposition: 'accepted',
      urgency: 'high',
      recommendedAgentId: 'personal-injury',
    });

    expect(result.clientEmail).toBe('unconfigured');
    expect(result.firmEmail).toBe('unconfigured');
    expect(sentEmails).toHaveLength(0);
  });
});

// ── 2. Public document upload authorization ─────────────────────────────────

describe('public document upload', () => {
  const uploadRequest = (body: Record<string, unknown>) => new Request('https://casebuddy.test/api/intake/document-upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  it('refuses an intake whose resume token does not match', async () => {
    h.state.resolve = () => ({ data: null, error: null });

    const response = await documentUploadHandler(uploadRequest({
      action: 'authorize',
      intakeId: 'intake-1',
      resumeToken: RESUME,
      fileName: 'police-report.pdf',
      mimeType: 'application/pdf',
      size: 1024,
    }));

    expect(response.status).toBe(403);
    expect(h.state.storage.createSignedUploadUrl).not.toHaveBeenCalled();
  });

  it('authorizes a signed upload inside the firm/intake prefix', async () => {
    h.state.resolve = () => ({ data: { id: 'intake-1', firm_id: 'firm-1', resume_token: RESUME, intake: {} }, error: null });

    const response = await documentUploadHandler(uploadRequest({
      action: 'authorize',
      intakeId: 'intake-1',
      resumeToken: RESUME,
      fileName: 'police-report.pdf',
      mimeType: 'application/pdf',
      size: 1024,
    }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.bucket).toBe('case-documents');
    expect(body.path.startsWith('firm-1/intake-1/documents/')).toBe(true);
    expect(body.path.endsWith('.pdf')).toBe(true);
    expect(body.token).toBe('upload-token');
  });

  it('refuses to attach a file stored outside this intake', async () => {
    h.state.resolve = () => ({ data: { id: 'intake-1', firm_id: 'firm-1', resume_token: RESUME, intake: {} }, error: null });

    const response = await documentUploadHandler(uploadRequest({
      action: 'record',
      intakeId: 'intake-1',
      resumeToken: RESUME,
      path: 'firm-1/some-other-intake/documents/x.pdf',
      fileName: 'x.pdf',
    }));

    expect(response.status).toBe(400);
  });
});

// ── 3. An intake the server cannot take is never lost ───────────────────────

describe('durable intake save', () => {
  const memoryStorage = () => {
    const store = new Map<string, string>();
    return {
      store,
      api: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => { store.set(key, String(value)); },
        removeItem: (key: string) => { store.delete(key); },
      },
    };
  };

  it('keeps the intake on the device when the service is unreachable, then delivers it', async () => {
    const memory = memoryStorage();
    vi.stubGlobal('localStorage', memory.api);
    vi.stubGlobal('sessionStorage', memoryStorage().api);
    vi.stubGlobal('window', { location: { pathname: '/intake/firm-link-token' } });

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));

    await expect(saveIntakeProgressDetailed({
      resumeToken: RESUME,
      completion: 'complete',
      intake: { fullName: 'Jane Doe', email: 'jane@example.com' },
      transcript: [{ speaker: 'you', text: 'My name is Jane Doe.' }],
    })).rejects.toThrow(/saved on this device/i);

    const queued = JSON.parse(memory.store.get('casebuddy_intake_pending_saves') || '[]');
    expect(queued).toHaveLength(1);
    expect(queued[0].resumeToken).toBe(RESUME);
    expect(queued[0].payload.full_name).toBe('Jane Doe');

    const localRows = JSON.parse(memory.store.get('casebuddy_intake_cases') || '[]');
    expect(localRows).toHaveLength(1);
    expect(localRows[0].full_name).toBe('Jane Doe');

    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 201,
      json: async () => ({ intakeId: 'intake-9' }),
    })));

    const delivered = await flushPendingIntakeSaves();
    expect(delivered).toBe(1);
    expect(JSON.parse(memory.store.get('casebuddy_intake_pending_saves') || '[]')).toHaveLength(0);
  });

  it('keeps the caller-facing contract of saveIntakeProgress (intake id only)', async () => {
    vi.stubGlobal('window', { location: { pathname: '/intake/firm-link-token' } });
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ intakeId: 'intake-7', notifications: { clientEmail: 'sent' } }),
    })));

    await expect(saveIntakeProgress({ resumeToken: RESUME, completion: 'complete' })).resolves.toBe('intake-7');
  });
});

/**
 * Open-redirect and wildcard-CORS regression tests.
 *
 * Pure unit tests: no network, no Supabase, no Stripe keys, no filesystem.
 * They pin the contract that the checkout handlers must honour once wired:
 *   - only allow-listed origins survive as successUrl / cancelUrl
 *   - everything else is rejected as a 400 with a specific reason
 *   - the CORS helper never answers with `Access-Control-Allow-Origin: *`
 */

import { describe, it, expect } from 'vitest';
import {
  allowedOriginsFromEnv,
  corsDecision,
  DEFAULT_ALLOWED_ORIGIN,
  isAllowedOrigin,
  MAX_REDIRECT_URL_LENGTH,
  normalizeOrigin,
  parseAllowedOrigins,
  resolveRedirectUrl,
} from '../api/billing/_shared/redirectAllowlist';

const ALLOWED = parseAllowedOrigins('https://casebuddy.live,https://app.casebuddy.live');

const BASE = 'https://casebuddy.live';

describe('normalizeOrigin', () => {
  it('canonicalises http(s) origins and drops everything else', () => {
    expect(normalizeOrigin('https://casebuddy.live')).toBe('https://casebuddy.live');
    expect(normalizeOrigin('https://CaseBuddy.Live/app/x?y=1#z')).toBe('https://casebuddy.live');
    expect(normalizeOrigin('http://localhost:5000')).toBe('http://localhost:5000');

    expect(normalizeOrigin('//evil.test')).toBe(null);
    expect(normalizeOrigin('casebuddy.live')).toBe(null);
    expect(normalizeOrigin('javascript:alert(1)')).toBe(null);
    expect(normalizeOrigin('data:text/html,<script>')).toBe(null);
    expect(normalizeOrigin('file:///etc/passwd')).toBe(null);
    expect(normalizeOrigin(null)).toBe(null);
    expect(normalizeOrigin(undefined)).toBe(null);
    expect(normalizeOrigin(42)).toBe(null);
  });
});

describe('parseAllowedOrigins', () => {
  it('reads the comma-separated configuration', () => {
    expect(parseAllowedOrigins('https://a.test, https://b.test ')).toEqual([
      'https://a.test',
      'https://b.test',
    ]);
  });

  it('deduplicates and drops wildcards and junk', () => {
    expect(parseAllowedOrigins('*,https://a.test,https://a.test,not-a-url')).toEqual([
      'https://a.test',
    ]);
  });

  it('falls back to the documented production origin when unset', () => {
    expect(parseAllowedOrigins(undefined)).toEqual([DEFAULT_ALLOWED_ORIGIN]);
    expect(parseAllowedOrigins('   ')).toEqual([DEFAULT_ALLOWED_ORIGIN]);
  });
});

describe('isAllowedOrigin', () => {
  it('matches exact origins only', () => {
    expect(isAllowedOrigin('https://casebuddy.live', ALLOWED)).toBe(true);
    expect(isAllowedOrigin('https://app.casebuddy.live', ALLOWED)).toBe(true);
    expect(isAllowedOrigin('https://casebuddy.live.evil.test', ALLOWED)).toBe(false);
    expect(isAllowedOrigin('https://evil.test/casebuddy.live', ALLOWED)).toBe(false);
    expect(isAllowedOrigin('http://casebuddy.live', ALLOWED)).toBe(false);
  });
});

describe('resolveRedirectUrl', () => {
  it('accepts an allow-listed absolute URL and preserves path/query/hash', () => {
    const result = resolveRedirectUrl('https://casebuddy.live/app/billing?session_id=cs_1#top', {
      allowedOrigins: ALLOWED,
      baseUrl: BASE,
    });
    expect(result).toEqual({
      ok: true,
      url: 'https://casebuddy.live/app/billing?session_id=cs_1#top',
    });
  });

  it('accepts a root-relative path resolved against the request origin', () => {
    const result = resolveRedirectUrl('/app/billing?status=cancelled', {
      allowedOrigins: ALLOWED,
      baseUrl: BASE,
    });
    expect(result).toEqual({ ok: true, url: 'https://casebuddy.live/app/billing?status=cancelled' });
  });

  it('uses the fallback path when the client sends no redirect', () => {
    const result = resolveRedirectUrl('', {
      allowedOrigins: ALLOWED,
      baseUrl: BASE,
      fallbackPath: '/app/billing?status=cancelled',
    });
    expect(result).toEqual({ ok: true, url: 'https://casebuddy.live/app/billing?status=cancelled' });
  });

  it('rejects a non-allow-listed origin with 400', () => {
    for (const candidate of [
      'https://evil.test/phish',
      'https://casebuddy.live.evil.test/phish',
      'https://evil.test/#https://casebuddy.live',
      'https://casebuddy.live@evil.test/',
    ]) {
      const result = resolveRedirectUrl(candidate, { allowedOrigins: ALLOWED, baseUrl: BASE });
      expect(result).toEqual({ ok: false, status: 400, reason: 'origin_not_allowed' });
    }
  });

  it('rejects protocol-relative and non-http(s) targets', () => {
    expect(resolveRedirectUrl('//evil.test/x', { allowedOrigins: ALLOWED, baseUrl: BASE })).toEqual({
      ok: false,
      status: 400,
      reason: 'origin_not_allowed',
    });

    expect(resolveRedirectUrl('javascript:alert(1)', { allowedOrigins: ALLOWED, baseUrl: BASE })).toEqual({
      ok: false,
      status: 400,
      reason: 'invalid_protocol',
    });

    expect(resolveRedirectUrl('data:text/html,hi', { allowedOrigins: ALLOWED, baseUrl: BASE })).toEqual({
      ok: false,
      status: 400,
      reason: 'invalid_protocol',
    });
  });

  it('rejects URLs that embed credentials and absurdly long URLs', () => {
    expect(
      resolveRedirectUrl('https://user:pass@casebuddy.live/app', { allowedOrigins: ALLOWED, baseUrl: BASE }),
    ).toEqual({ ok: false, status: 400, reason: 'credentials_in_url' });

    const long = `https://casebuddy.live/app?pad=${'a'.repeat(MAX_REDIRECT_URL_LENGTH)}`;
    expect(resolveRedirectUrl(long, { allowedOrigins: ALLOWED, baseUrl: BASE })).toEqual({
      ok: false,
      status: 400,
      reason: 'too_long',
    });
  });

  it('reports a missing redirect when no fallback is configured', () => {
    expect(resolveRedirectUrl(null, { allowedOrigins: ALLOWED, baseUrl: BASE })).toEqual({
      ok: false,
      status: 400,
      reason: 'missing',
    });
  });

  it('never accepts a redirect when the allow-list is empty of valid origins', () => {
    const result = resolveRedirectUrl('https://casebuddy.live/app', {
      allowedOrigins: [],
      baseUrl: BASE,
    });
    expect(result.ok).toBe(false);
  });
});

describe('corsDecision', () => {
  it('echoes an explicit allow-listed origin and never a wildcard', () => {
    const decision = corsDecision('https://casebuddy.live', ALLOWED);
    expect(decision.allowed).toBe(true);
    expect(decision.headers['Access-Control-Allow-Origin']).toBe('https://casebuddy.live');
    expect(decision.headers['Access-Control-Allow-Origin']).not.toBe('*');
    expect(decision.headers['Access-Control-Allow-Credentials']).toBe('true');
    expect(decision.headers.Vary).toBe('Origin');
  });

  it('omits the ACAO header entirely for an unknown origin', () => {
    const decision = corsDecision('https://evil.test', ALLOWED);
    expect(decision.allowed).toBe(false);
    expect(decision.headers['Access-Control-Allow-Origin']).toBeUndefined();
    expect(Object.values(decision.headers)).not.toContain('*');
  });

  it('preserves extra headers such as cache or content-type settings', () => {
    const decision = corsDecision('https://casebuddy.live', ALLOWED, { 'Cache-Control': 'no-store' });
    expect(decision.headers['Cache-Control']).toBe('no-store');
  });
});

describe('allowedOriginsFromEnv', () => {
  it('reads ALLOWED_ORIGIN from the supplied environment', () => {
    expect(allowedOriginsFromEnv({ ALLOWED_ORIGIN: 'https://casebuddy.live' })).toEqual([
      'https://casebuddy.live',
    ]);
    expect(allowedOriginsFromEnv({})).toEqual([DEFAULT_ALLOWED_ORIGIN]);
  });
});

/**
 * Server-only helpers for the Stripe checkout routes.
 *
 * Two accepted security findings are addressed here:
 *
 *   1. `successUrl` / `cancelUrl` arriving from the browser must not be echoed
 *      back into a Stripe Checkout session unvalidated. An unvalidated redirect
 *      is an open redirector: the attacker-controlled destination inherits the
 *      trust of the payment completion page and can be used to phish after a
 *      purchase. Every candidate is therefore origin-normalised and compared
 *      against an exact allow-list derived from `ALLOWED_ORIGIN`.
 *
 *   2. Checkout endpoints must not answer with `Access-Control-Allow-Origin: *`.
 *      A wildcard origin combined with credentials is a browser-enforced
 *      credential-exposure bug; `corsDecision()` can only ever return an explicit
 *      origin, and never `*`.
 *
 * These helpers are dependency-free, perform no I/O, and read nothing but the
 * arguments they are given, so they are safe to call from any runtime (Vercel
 * routes, Netlify functions, the long-running Node adapter).
 *
 * NOTE: wiring these into the checkout handlers is a deliberate follow-up step.
 * The handler bodies were not part of the inspected surface, and guessing their
 * shape would be worse than leaving a single, tested seam behind.
 */

/** Origins are compared as exact `scheme://host[:port]` strings. */
export type Origin = string;

export type RedirectRejectionReason =
  | 'missing'
  | 'too_long'
  | 'malformed_url'
  | 'invalid_protocol'
  | 'credentials_in_url'
  | 'origin_not_allowed';

export type RedirectDecision =
  | { ok: true; url: string }
  | { ok: false; status: 400; reason: RedirectRejectionReason };

export type CorsDecision =
  | { allowed: true; headers: Record<string, string> }
  | { allowed: false; headers: Record<string, string> };

/** Upper bound for a redirect target; generous for real app URLs. */
export const MAX_REDIRECT_URL_LENGTH = 2048;

/** Fallback used when `ALLOWED_ORIGIN` is unset in a deployed environment. */
export const DEFAULT_ALLOWED_ORIGIN = 'https://casebuddy.live';

/**
 * Normalise a raw value to a canonical origin, or return null.
 *
 * Rejects anything that is not an absolute http(s) URL: protocol-relative
 * (`//evil.test`), `javascript:`, `data:`, `file:`, and bare hostnames.
 */
export function normalizeOrigin(value: unknown): Origin | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (!parsed.hostname) return null;

  return parsed.origin;
}

/**
 * Parse the comma-separated `ALLOWED_ORIGIN` list into unique canonical origins.
 *
 * Wildcards and malformed entries are dropped rather than honoured: a stray `*`
 * in configuration must never silently re-open the endpoint.
 */
export function parseAllowedOrigins(raw?: string | null): Origin[] {
  if (typeof raw !== 'string' || !raw.trim()) return [DEFAULT_ALLOWED_ORIGIN];

  const seen = new Set<Origin>();
  for (const part of raw.split(',')) {
    const origin = normalizeOrigin(part);
    if (!origin) continue;
    seen.add(origin);
  }

  return seen.size ? [...seen] : [DEFAULT_ALLOWED_ORIGIN];
}

export function isAllowedOrigin(origin: unknown, allowedOrigins: Origin[]): boolean {
  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;
  return allowedOrigins.some(allowed => allowed === normalized);
}

export interface ResolveRedirectOptions {
  /** Exact origins a redirect may point at. */
  allowedOrigins: Origin[];
  /** Resolved against the request origin; used when `candidate` is empty. */
  fallbackPath?: string | null;
  /** Request origin (e.g. `https://casebuddy.live`) used as the URL base. */
  baseUrl?: string | null;
}

/**
 * Validate a browser-supplied redirect target.
 *
 * Returns `{ ok: false, status: 400, reason }` for anything not on the allow
 * list. The returned URL preserves the original path/query/hash; it is rebuilt
 * from parsed components so that no normalisation step can smuggle in a
 * different origin.
 */
export function resolveRedirectUrl(
  candidate: unknown,
  options: ResolveRedirectOptions,
): RedirectDecision {
  const { allowedOrigins, fallbackPath, baseUrl } = options;

  const base = normalizeOrigin(baseUrl) || normalizeOrigin(allowedOrigins[0]);

  const raw = typeof candidate === 'string' ? candidate.trim() : '';

  if (!raw) {
    if (!fallbackPath || !base) {
      return { ok: false, status: 400, reason: 'missing' };
    }
    return resolveAgainstBase(fallbackPath, base, allowedOrigins);
  }

  if (raw.length > MAX_REDIRECT_URL_LENGTH) {
    return { ok: false, status: 400, reason: 'too_long' };
  }

  if (!base) {
    return { ok: false, status: 400, reason: 'missing' };
  }

  return resolveAgainstBase(raw, base, allowedOrigins);
}

function resolveAgainstBase(
  value: string,
  base: Origin,
  allowedOrigins: Origin[],
): RedirectDecision {
  let parsed: URL;
  try {
    parsed = new URL(value, base);
  } catch {
    return { ok: false, status: 400, reason: 'malformed_url' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, status: 400, reason: 'invalid_protocol' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, status: 400, reason: 'credentials_in_url' };
  }

  if (!allowedOrigins.some(allowed => allowed === parsed.origin)) {
    return { ok: false, status: 400, reason: 'origin_not_allowed' };
  }

  const rebuilt = `${parsed.origin}${parsed.pathname}${parsed.search}${parsed.hash}`;
  return { ok: true, url: rebuilt };
}

/**
 * Decide the CORS response for a request origin.
 *
 * Never emits `*`. When the origin is not allow-listed no
 * `Access-Control-Allow-Origin` header is set at all, which makes the browser
 * block the response instead of trusting it.
 */
export function corsDecision(
  requestOrigin: unknown,
  allowedOrigins: Origin[],
  extraHeaders: Record<string, string> = {},
): CorsDecision {
  const baseHeaders: Record<string, string> = {
    Vary: 'Origin',
    ...extraHeaders,
  };

  if (!isAllowedOrigin(requestOrigin, allowedOrigins)) {
    return { allowed: false, headers: baseHeaders };
  }

  return {
    allowed: true,
    headers: {
      ...baseHeaders,
      'Access-Control-Allow-Origin': normalizeOrigin(requestOrigin) as string,
      'Access-Control-Allow-Credentials': 'true',
      'Vary': 'Origin',
    },
  };
}

/** Convenience: read and normalise the configured origins from process.env. */
export function allowedOriginsFromEnv(env: Record<string, string | undefined> = {}): Origin[] {
  return parseAllowedOrigins(env.ALLOWED_ORIGIN);
}

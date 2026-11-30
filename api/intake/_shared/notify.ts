/**
 * Server-side intake notifications.
 *
 * Maya tells every caller she will send a written confirmation, and the firm
 * expects the handoff report on its desk. Both emails must therefore be sent by
 * the server when the intake completes — a public intake caller has no
 * Supabase session, so the browser-facing /api/email/send (firm-member only)
 * can never carry them, and a caller who closes the tab must still get them.
 *
 * Best-effort by design: a mail outage must never cost the intake itself. The
 * outcome is reported back to the caller so the confirmation screen can be
 * honest about what was actually delivered.
 */

import { agentEmail, FIRM_EMAIL } from '../../../agents/firmEmail';

export type EmailOutcome = 'sent' | 'skipped' | 'failed' | 'unconfigured';

export interface IntakeNotificationResult {
  clientEmail: EmailOutcome;
  clientEmailTo: string;
  firmEmail: EmailOutcome;
  provider?: string;
  detail?: string;
}

const FIRM_NAME = 'CaseBuddy Law';

const esc = (s: unknown): string =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const isEmail = (value: string): boolean => /.+@.+\..+/.test(value);

interface SendArgs {
  to: string[];
  subject: string;
  html: string;
  replyTo?: string;
}

async function sendViaSendgrid(args: SendArgs): Promise<{ ok: boolean; detail?: string }> {
  const key = (process.env.SENDGRID_API_KEY || '').trim();
  if (!key) return { ok: false, detail: 'SendGrid not configured' };
  try {
    const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        personalizations: [{ to: args.to.map(email => ({ email })) }],
        from: { email: FIRM_EMAIL, name: FIRM_NAME },
        reply_to: args.replyTo ? { email: args.replyTo } : undefined,
        subject: args.subject,
        content: [{ type: 'text/html', value: args.html }],
      }),
      signal: AbortSignal.timeout(8_000),
    });
    if (res.ok) return { ok: true };
    return { ok: false, detail: (await res.text().catch(() => '')).slice(0, 200) || `status ${res.status}` };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : 'SendGrid request failed' };
  }
}

async function sendViaResend(args: SendArgs): Promise<{ ok: boolean; detail?: string }> {
  const key = (process.env.RESEND_API_KEY || '').trim();
  if (!key) return { ok: false, detail: 'Resend not configured' };
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: `${FIRM_NAME} <${FIRM_EMAIL}>`,
        to: args.to,
        subject: args.subject,
        html: args.html,
        reply_to: args.replyTo,
      }),
      signal: AbortSignal.timeout(8_000),
    });
    if (res.ok) return { ok: true };
    return { ok: false, detail: (await res.text().catch(() => '')).slice(0, 200) || `status ${res.status}` };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : 'Resend request failed' };
  }
}

async function deliver(args: SendArgs): Promise<{ outcome: EmailOutcome; provider?: string; detail?: string }> {
  if (!args.to.length) return { outcome: 'skipped' };
  const hasSendgrid = !!(process.env.SENDGRID_API_KEY || '').trim();
  const hasResend = !!(process.env.RESEND_API_KEY || '').trim();
  if (!hasSendgrid && !hasResend) {
    console.warn('[intake/notify] no email provider configured (SENDGRID_API_KEY / RESEND_API_KEY)');
    return { outcome: 'unconfigured' };
  }

  const primary = await sendViaSendgrid(args);
  if (primary.ok) return { outcome: 'sent', provider: 'sendgrid' };

  const fallback = await sendViaResend(args);
  if (fallback.ok) return { outcome: 'sent', provider: 'resend' };

  console.warn('[intake/notify] email delivery failed:', primary.detail, '|', fallback.detail);
  return { outcome: 'failed', detail: fallback.detail || primary.detail };
}

// ── Templates ───────────────────────────────────────────────────────────────

const row = (label: string, value?: string): string =>
  value && value.trim()
    ? `<tr><td style="padding:4px 12px 4px 0;color:#666;vertical-align:top;white-space:nowrap;font-size:13px;">${esc(label)}</td><td style="padding:4px 0;color:#1a1a1a;font-size:13px;">${esc(value)}</td></tr>`
    : '';

const list = (heading: string, items?: string[]): string =>
  items && items.length
    ? `<h3 style="font-size:14px;color:#333;margin:18px 0 6px;">${esc(heading)}</h3><ul style="margin:0;padding-left:18px;font-size:13px;color:#1a1a1a;">${items
        .map(i => `<li style="margin:2px 0;">${esc(i)}</li>`)
        .join('')}</ul>`
    : '';

const shell = (title: string, body: string, footer: string): string => `
  <div style="font-family:Georgia,serif;max-width:620px;margin:0 auto;color:#1a1a1a;line-height:1.6;">
    <h2 style="color:#333;border-bottom:2px solid #c9a84c;padding-bottom:8px;">${esc(title)}</h2>
    ${body}
    <hr style="margin-top:28px;border-color:#eee;" />
    <p style="font-size:11px;color:#999;">${footer}</p>
  </div>`;

interface NotifyInput {
  /** The intake JSONB captured during the call. */
  intake: Record<string, any>;
  fullName: string;
  matterType: string;
  score: number;
  disposition: string;
  urgency: string;
  recommendedAgentId: string;
}

function clientConfirmationHtml(input: NotifyInput, firstName: string): string {
  const intake = input.intake;
  const recap: string[] = [];
  if (input.matterType) recap.push(`a <strong>${esc(input.matterType)}</strong> matter`);
  if (intake.incidentDate) recap.push(`from around <strong>${esc(intake.incidentDate)}</strong>`);
  if (intake.opposingParties) recap.push(`involving ${esc(intake.opposingParties)}`);
  const openLine = recap.length
    ? `Here's a quick recap of what you shared with Maya: you reached out about ${recap.join(', ')}.`
    : `Here's a quick recap of what you shared with Maya.`;
  const narrative = intake.detailedNarrative || intake.summary || '';

  const body = `
    <p style="font-size:14px;">Hi ${esc(firstName)}, thanks for taking the time to speak with Maya. Your intake is now with our team for review, and one of our attorneys will follow up with you soon${intake.phone ? ` at ${esc(intake.phone)}` : ''}.</p>
    <p style="font-size:14px;">${openLine}</p>
    ${narrative ? `<div style="background:#faf8f2;border:1px solid #e7e0cf;border-radius:8px;padding:14px 16px;margin:16px 0;"><p style="font-size:13px;color:#1a1a1a;white-space:pre-line;margin:0;">${esc(narrative)}</p></div>` : ''}
    ${intake.desiredOutcome ? `<p style="font-size:13px;color:#444;">You mentioned you're hoping for: <strong>${esc(intake.desiredOutcome)}</strong>.</p>` : ''}
    <p style="font-size:13px;color:#444;">If anything above doesn't look right, or you'd like to add more detail, just reply to this email.</p>`;

  return shell(`We've got your intake, ${firstName}`, body,
    '— Maya, Case Intake · CaseBuddy Law. This confirms receipt only and is not legal advice.');
}

function firmHandoffHtml(input: NotifyInput, greetingName: string): string {
  const intake = input.intake;
  const body = `
    <p style="font-size:14px;">Hi ${esc(greetingName)}, I just finished an intake call and it's routing to your desk. Full report below — ${input.urgency === 'high' ? '<strong>flagged high urgency.</strong>' : 'please review when you can.'}</p>
    <div style="background:#faf8f2;border:1px solid #e7e0cf;border-radius:8px;padding:14px 16px;margin-bottom:16px;">
      <span style="font-size:12px;color:#8a6d1b;font-weight:bold;text-transform:uppercase;letter-spacing:.04em;">
        Score ${input.score}/100 · ${esc(input.disposition)} · ${esc(input.urgency)} urgency
      </span>
    </div>
    <table style="border-collapse:collapse;margin-bottom:8px;">
      ${row('Client', input.fullName)}
      ${row('Contact', intake.contact)}
      ${row('Email', intake.email)}
      ${row('Phone', intake.phone)}
      ${row('Matter', input.matterType)}
      ${row('Jurisdiction', intake.jurisdiction)}
      ${row('Incident date', intake.incidentDate)}
      ${row('Opposing', intake.opposingParties)}
      ${row('Deadlines', intake.deadlines)}
      ${row('Injuries / damages', intake.injuriesOrDamages)}
      ${row('Financial impact', intake.financialImpact)}
      ${row('Desired outcome', intake.desiredOutcome)}
      ${row('Prior counsel', intake.priorCounsel)}
      ${row('Witnesses', intake.witnesses)}
      ${row('Evidence', intake.evidenceMentioned)}
    </table>
    ${intake.detailedNarrative ? `<h3 style="font-size:14px;color:#333;margin:18px 0 6px;">Narrative</h3><p style="font-size:13px;color:#1a1a1a;white-space:pre-line;">${esc(intake.detailedNarrative)}</p>` : ''}
    ${list('Key facts', intake.keyFacts)}
    ${list('Follow-up needed', intake.openQuestions)}`;

  return shell(`New client intake — ${input.fullName}`, body,
    '— Maya, Case Intake · CaseBuddy Law. Attorney-client privileged &amp; confidential.');
}

/**
 * Send the caller confirmation and the firm handoff for a completed intake.
 * Never throws — the caller's save must not depend on the mail providers.
 */
export async function notifyIntakeCompleted(input: NotifyInput): Promise<IntakeNotificationResult> {
  const clientEmail = String(input.intake.email || (isEmail(String(input.intake.contact || '')) ? input.intake.contact : '') || '').trim().toLowerCase();
  const firstName = (input.fullName || 'there').split(' ')[0] || 'there';
  const specialist = input.recommendedAgentId ? agentEmail(input.recommendedAgentId) : '';
  const firmTo = Array.from(new Set([specialist || FIRM_EMAIL, FIRM_EMAIL]));
  const greetingName = specialist && specialist !== FIRM_EMAIL ? specialist.split('@')[0] : 'team';

  const result: IntakeNotificationResult = {
    clientEmail: 'skipped',
    clientEmailTo: clientEmail,
    firmEmail: 'skipped',
  };

  const hasClientEmail = !!clientEmail && isEmail(clientEmail);

  // Both sends run together: the caller's save is waiting on this response, so
  // one slow provider must not double the wait.
  const [sent, handoff] = await Promise.all([
    hasClientEmail
      ? deliver({
          to: [clientEmail],
          subject: `We've received your intake, ${firstName} — here's a recap`,
          html: clientConfirmationHtml(input, firstName),
          replyTo: FIRM_EMAIL,
        })
      : Promise.resolve(null),
    deliver({
      to: firmTo,
      subject: `New intake — ${input.fullName} · ${input.matterType} (score ${input.score})`,
      html: firmHandoffHtml(input, greetingName),
      replyTo: FIRM_EMAIL,
    }),
  ]);

  if (sent) {
    result.clientEmail = sent.outcome;
    if (sent.provider) result.provider = sent.provider;
    if (sent.detail) result.detail = sent.detail;
  }
  result.firmEmail = handoff.outcome;
  if (handoff.provider) result.provider = handoff.provider;
  if (!result.detail && handoff.detail) result.detail = handoff.detail;

  return result;
}

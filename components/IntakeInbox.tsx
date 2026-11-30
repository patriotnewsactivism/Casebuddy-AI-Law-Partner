import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import {
  Inbox, Copy, Check, ExternalLink, ChevronDown, Scale,
  CircleDot, ThumbsUp, ThumbsDown, ArrowRightCircle, RefreshCw,
  Share2, UserPlus, Link2, Trash2, Clock, CheckCircle2, Eye, Loader2,
} from 'lucide-react';
import { AppContext } from '../App';
import { Case, CaseStatus, IntakeCase, IntakeStatus } from '../types';
import { fetchIntakes, subscribeIntakes, updateIntakeStatus, intakeBackendLabel, assignIntake } from '../services/intakeStore';
import { drainAssignmentQueue } from '../services/intakeAutoWork';
import { createClientInvite, fetchClientInvites, deleteClientInvite, ClientInvite } from '../services/clientInviteStore';
import { getSpecialistById } from '../agents/personas';
import { onIntakeReceived } from '../services/caseEventHooks';
import { orchestrator } from '../services/agentOrchestrator';
import { createWorkflow } from '../services/workflows';
import { convertIntakeToCase, populateCaseFromIntake, generateEngagementLetter, generateIntakeConfirmation } from '../services/intakePipelineService';
import { saveIntakeTranscript } from '../services/caseContext';
import { requestIntakeDocumentUrl, type IntakeDocument } from '../services/intakeDocuments';

// ── Helpers ───────────────────────────────────────────────────────────────────
const scoreColor = (s: number) =>
  s >= 65 ? 'text-green-400 border-green-500/40 bg-green-500/10'
  : s >= 45 ? 'text-amber-400 border-amber-500/40 bg-amber-500/10'
  : 'text-rose-400 border-rose-500/40 bg-rose-500/10';

const dispositionBadge: Record<string, { label: string; cls: string }> = {
  accepted: { label: 'Accepted',      cls: 'bg-green-500/15 text-green-300 border-green-500/40' },
  review:   { label: 'Needs Review',  cls: 'bg-amber-500/15 text-amber-300 border-amber-500/40' },
  denied:   { label: 'Declined',      cls: 'bg-slate-600/30 text-slate-300 border-slate-500/40' },
};

const urgencyDot: Record<string, string> = {
  high:   'text-rose-400',
  medium: 'text-amber-400',
  low:    'text-slate-500',
};

const statusBadge: Record<ClientInvite['status'], { label: string; icon: React.ReactNode; cls: string }> = {
  pending:   { label: 'Sent',      icon: <Clock size={11} />,        cls: 'bg-slate-700/60 text-slate-300 border-slate-600/60' },
  opened:    { label: 'Opened',    icon: <Eye size={11} />,          cls: 'bg-blue-500/15 text-blue-300 border-blue-500/40' },
  completed: { label: 'Completed', icon: <CheckCircle2 size={11} />, cls: 'bg-green-500/15 text-green-300 border-green-500/40' },
  expired:   { label: 'Expired',   icon: <CircleDot size={11} />,    cls: 'bg-slate-600/30 text-slate-400 border-slate-600/40' },
};

// ── Generic shareable link banner ─────────────────────────────────────────────
const GenericLinkBanner: React.FC = () => {
  const [copied, setCopied] = useState(false);
  const [mode, setMode] = useState<'voice' | 'chat' | 'form'>('voice');

  const getUrl = () => {
    const base = `${window.location.origin}/intake`;
    return mode === 'voice' ? base : `${base}?mode=${mode}`;
  };

  const copy = async () => {
    try { await navigator.clipboard.writeText(getUrl()); } catch { /* noop */ }
    setCopied(true);
    toast.success('Generic intake link copied');
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="bg-slate-800/50 border border-slate-700/60 rounded-xl px-4 py-3 flex flex-col md:flex-row md:items-center gap-3">
      <div className="flex items-center gap-2">
        <Share2 size={15} className="text-slate-400 shrink-0" />
        <span className="text-xs text-slate-400">Generic link:</span>
      </div>

      <div className="flex items-center gap-1 bg-slate-900/60 p-0.5 rounded-lg border border-slate-700/40 shrink-0">
        {(['voice', 'chat', 'form'] as const).map(m => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={`text-[10px] font-bold px-2.5 py-1 rounded-md transition-colors ${
              mode === m
                ? 'bg-violet-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {m === 'voice' ? '🎙️ Voice' : m === 'chat' ? '💬 Chat' : '📝 Form'}
          </button>
        ))}
      </div>

      <code className="flex-1 text-xs text-slate-300 truncate font-mono">{getUrl()}</code>
      <button onClick={copy}
        className="shrink-0 flex items-center gap-1.5 text-xs text-slate-400 hover:text-white transition-colors px-2 py-1 rounded-lg hover:bg-slate-700">
        {copied ? <Check size={13} className="text-green-400" /> : <Copy size={13} />}
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
};

// ── Generate Client Link panel ────────────────────────────────────────────────
const GenerateLinkPanel: React.FC<{ onCreated: (invite: ClientInvite) => void }> = ({ onCreated }) => {
  const [open, setOpen]       = useState(false);
  const [name, setName]       = useState('');
  const [email, setEmail]     = useState('');
  const [phone, setPhone]     = useState('');
  const [notes, setNotes]     = useState('');
  const [mode, setMode]       = useState<'voice' | 'chat' | 'form'>('voice');
  const [saving, setSaving]   = useState(false);
  const [newLink, setNewLink] = useState<string | null>(null);
  const [copied, setCopied]   = useState(false);

  const canSave = name.trim().length > 0;

  const handleCreate = async () => {
    if (!canSave) return;
    setSaving(true);
    const finalNotes = notes.trim() + (mode === 'voice' ? '' : `\n[mode:${mode}]`);
    const invite = await createClientInvite({
      clientName: name.trim(),
      clientEmail: email.trim(),
      clientPhone: phone.trim(),
      notes: finalNotes,
    });
    setSaving(false);
    if (!invite) { toast.error('Could not create link — check Supabase connection'); return; }
    const url = `${window.location.origin}/intake/${invite.token}${mode === 'voice' ? '' : `?mode=${mode}`}`;
    setNewLink(url);
    onCreated(invite);
  };

  const copyLink = async () => {
    if (!newLink) return;
    try { await navigator.clipboard.writeText(newLink); } catch { /* noop */ }
    setCopied(true);
    toast.success(`Intake link for ${name} copied!`);
    setTimeout(() => setCopied(false), 2500);
  };

  const reset = () => { setOpen(false); setName(''); setEmail(''); setPhone(''); setNotes(''); setMode('voice'); setNewLink(null); setCopied(false); };

  return (
    <div className="border border-violet-500/30 bg-violet-500/5 rounded-2xl overflow-hidden">
      {/* Header row */}
      <button onClick={() => setOpen(o => !o)}
        className="w-full flex items-center gap-3 px-5 py-4 hover:bg-violet-500/10 transition-colors text-left">
        <div className="w-9 h-9 rounded-xl bg-violet-500/20 border border-violet-500/40 flex items-center justify-center shrink-0">
          <UserPlus size={16} className="text-violet-400" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="font-bold text-white text-sm">Generate Client Intake Link</div>
          <div className="text-xs text-slate-400 mt-0.5">Create a personal link for a specific client — Maya will greet them by name</div>
        </div>
        <ChevronDown size={16} className={`text-slate-400 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="px-5 pb-5 border-t border-violet-500/20">
          {newLink ? (
            /* ── Success state ── */
            <div className="pt-4 space-y-3">
              <div className="flex items-center gap-2 text-green-400 text-sm font-semibold">
                <CheckCircle2 size={16} /> Link created for {name}
              </div>
              <div className="flex gap-2">
                <code className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2.5 text-xs text-violet-300 truncate font-mono">
                  {newLink}
                </code>
                <button onClick={copyLink}
                  className="shrink-0 flex items-center gap-1.5 bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold px-3 py-2 rounded-xl transition-colors">
                  {copied ? <Check size={13} /> : <Copy size={13} />}
                  {copied ? 'Copied!' : 'Copy'}
                </button>
              </div>
              <p className="text-xs text-slate-500">
                Send this link to <strong className="text-slate-300">{name}</strong>. When they open it, Maya will greet them by name and their intake will appear here automatically.
              </p>
              <button onClick={reset}
                className="text-xs text-slate-400 hover:text-white transition-colors underline underline-offset-2">
                Generate another link
              </button>
            </div>
          ) : (
            /* ── Form state ── */
            <div className="pt-4 space-y-3">
              <div>
                <label className="text-xs text-slate-400 font-medium block mb-1">Client name <span className="text-rose-400">*</span></label>
                <input value={name} onChange={e => setName(e.target.value)}
                  placeholder="e.g. John Smith"
                  className="w-full bg-slate-900 border border-slate-700 focus:border-violet-500 rounded-xl px-3 py-2.5 text-sm text-white placeholder-slate-600 outline-none transition-colors" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-400 font-medium block mb-1">Email <span className="text-slate-600">(optional)</span></label>
                  <input value={email} onChange={e => setEmail(e.target.value)}
                    placeholder="client@email.com" type="email"
                    className="w-full bg-slate-900 border border-slate-700 focus:border-violet-500 rounded-xl px-3 py-2.5 text-sm text-white placeholder-slate-600 outline-none transition-colors" />
                </div>
                <div>
                  <label className="text-xs text-slate-400 font-medium block mb-1">Phone <span className="text-slate-600">(optional)</span></label>
                  <input value={phone} onChange={e => setPhone(e.target.value)}
                    placeholder="(555) 000-0000" type="tel"
                    className="w-full bg-slate-900 border border-slate-700 focus:border-violet-500 rounded-xl px-3 py-2.5 text-sm text-white placeholder-slate-600 outline-none transition-colors" />
                </div>
              </div>
              <div>
                <label className="text-xs text-slate-400 font-medium block mb-1">Internal notes <span className="text-slate-600">(given to Maya as context — not shown to client)</span></label>
                <textarea value={notes} onChange={e => setNotes(e.target.value)}
                  placeholder="e.g. Potential PI case, car accident on I-90, referred by Jones & Co."
                  rows={2}
                  className="w-full bg-slate-900 border border-slate-700 focus:border-violet-500 rounded-xl px-3 py-2.5 text-sm text-white placeholder-slate-600 outline-none transition-colors resize-none" />
              </div>
              <div>
                <label className="text-xs text-slate-400 font-medium block mb-1">Intake Format</label>
                <div className="flex items-center gap-2 bg-slate-900 border border-slate-700 p-1 rounded-xl">
                  {(['voice', 'chat', 'form'] as const).map(m => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMode(m)}
                      className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold transition-all ${
                        mode === m
                          ? 'bg-violet-600 text-white shadow-lg shadow-violet-500/20'
                          : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
                      }`}
                    >
                      {m === 'voice' ? '🎙️ Voice Agent' : m === 'chat' ? '💬 AI Chatbot' : '📝 Structured Form'}
                    </button>
                  ))}
                </div>
              </div>
              <button onClick={handleCreate} disabled={!canSave || saving}
                className="w-full flex items-center justify-center gap-2 bg-violet-600 hover:bg-violet-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold py-3 rounded-xl text-sm transition-colors">
                {saving ? <Loader2 size={15} className="animate-spin" /> : <Link2 size={15} />}
                {saving ? 'Creating…' : 'Generate Intake Link'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// ── Client Invites tracker ─────────────────────────────────────────────────────
const InviteTracker: React.FC<{ invites: ClientInvite[]; onDelete: (id: string) => void }> = ({ invites, onDelete }) => {
  const [expanded, setExpanded] = useState(false);
  if (invites.length === 0) return null;

  const shown = expanded ? invites : invites.slice(0, 5);

  const copyLink = async (token: string, name: string, notesText: string) => {
    const match = (notesText || '').match(/\[mode:(voice|chat|form)\]/);
    const mode = match ? match[1] : 'voice';
    const base = `${window.location.origin}/intake/${token}`;
    const url = mode === 'voice' ? base : `${base}?mode=${mode}`;
    
    try { await navigator.clipboard.writeText(url); } catch { /* noop */ }
    toast.success(`Link for ${name} copied`);
  };

  return (
    <div className="border border-slate-700/60 rounded-2xl overflow-hidden">
      <div className="px-5 py-3 border-b border-slate-700/60 flex items-center justify-between">
        <span className="text-sm font-bold text-white">Sent Invites</span>
        <span className="text-xs text-slate-500">{invites.length} total</span>
      </div>
      <div className="divide-y divide-slate-800/60">
        {shown.map(inv => {
          const badge = statusBadge[inv.status];
          const match = (inv.notes || '').match(/\[mode:(voice|chat|form)\]/);
          const mode = match ? match[1] : 'voice';
          return (
            <div key={inv.id} className="px-5 py-3 flex items-center gap-3 hover:bg-slate-800/30 transition-colors">
              {/* Status dot */}
              <div className={`w-2 h-2 rounded-full shrink-0 ${
                inv.status === 'completed' ? 'bg-green-400' :
                inv.status === 'opened'    ? 'bg-blue-400'  :
                inv.status === 'expired'   ? 'bg-slate-600' : 'bg-slate-500'
              }`} />
              {/* Name + meta */}
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-white truncate">{inv.client_name}</div>
                <div className="text-xs text-slate-500 truncate">
                  {inv.client_email || inv.client_phone || <span className="italic">No contact info</span>}
                </div>
              </div>
              {/* Status badge */}
              <span className={`shrink-0 flex items-center gap-1 border text-xs font-medium px-2 py-0.5 rounded-full ${badge.cls}`}>
                {badge.icon} {badge.label}
              </span>
              {/* Format Badge */}
              <span className="shrink-0 text-[10px] px-2 py-0.5 rounded-full bg-slate-900 border border-slate-800 text-slate-400 font-bold">
                {mode === 'voice' ? '🎙️ Voice' : mode === 'chat' ? '💬 Chat' : '📝 Form'}
              </span>
              {/* Token chip */}
              <code className="text-xs text-slate-500 font-mono shrink-0 hidden sm:block">/{inv.token}</code>
              {/* Actions */}
              <button onClick={() => copyLink(inv.token, inv.client_name, inv.notes)}
                className="shrink-0 p-1.5 rounded-lg text-slate-500 hover:text-white hover:bg-slate-700 transition-colors" title="Copy link">
                <Copy size={13} />
              </button>
              <button onClick={() => onDelete(inv.id)}
                className="shrink-0 p-1.5 rounded-lg text-slate-600 hover:text-rose-400 hover:bg-rose-500/10 transition-colors" title="Delete invite">
                <Trash2 size={13} />
              </button>
            </div>
          );
        })}
      </div>
      {invites.length > 5 && (
        <button onClick={() => setExpanded(e => !e)}
          className="w-full py-2.5 text-xs text-slate-500 hover:text-slate-300 border-t border-slate-800/60 transition-colors">
          {expanded ? 'Show less' : `Show ${invites.length - 5} more`}
        </button>
      )}
    </div>
  );
};

// ── Main component ────────────────────────────────────────────────────────────
// Intakes scoring at/above this (or flagged high-urgency) are automatically
// converted into cases and handed to the agent team — no human click needed.
// Weaker leads stay in the inbox for manual review.
const AUTO_ACCEPT_MIN_SCORE = 40;

const matterWorkflowKey = (matterType: string): string => {
  const mt = (matterType || '').toLowerCase();
  if (mt.includes('personal injury') || mt.includes('pi') || mt.includes('car accident')) return 'medical-records-demand';
  if (mt.includes('immigration') || mt.includes('deportation') || mt.includes('removal')) return 'immigration-petition-prep';
  if (mt.includes('estate') || mt.includes('probate') || mt.includes('trust')) return 'estate-inventory';
  return 'client-onboarding';
};

const IntakeInbox: React.FC = () => {
  const { cases, addCase, setActiveCase } = useContext(AppContext) as any;
  const navigate = useNavigate();
  const [intakes,  setIntakes]  = useState<IntakeCase[]>([]);
  const [invites,  setInvites]  = useState<ClientInvite[]>([]);
  const [loading,  setLoading]  = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);
  // Guards double-processing when realtime + refresh race each other.
  const processedRef = useRef<Set<string>>(new Set());

  const handleStatusChange = async (id: string, status: IntakeStatus) => {
    await updateIntakeStatus(id, status);
    setIntakes(prev => prev.map(r => r.id === id ? { ...r, status } : r));
  };

  /** Open a document the client uploaded through their intake upload link. */
  const openDocument = useCallback(async (intakeId: string, doc: IntakeDocument) => {
    if (!doc.storagePath) return;
    const url = await requestIntakeDocumentUrl(intakeId, doc.storagePath);
    if (url) window.open(url, '_blank', 'noopener');
    else toast.error('That document could not be opened. Sign in again and retry.');
  }, []);

  /**
   * The single intake→case pipeline (used by Accept, Convert, and auto-accept):
   *  1. Build the case from the full intake extraction (rich path) or the
   *     summary row (legacy fallback).
   *  2. Persist Maya's detailed intake + call transcript to the shared case
   *     file BEFORE the case is announced, so the kicked-off agent workflows
   *     read the complete picture.
   *  3. addCase() → cloud sync + onCaseCreated → 'new-case-intake' workflow.
   *  4. Matter-specific workflow, engagement letter, client confirmation.
   */
  const acceptIntake = useCallback(async (intake: IntakeCase, opts: { auto?: boolean } = {}) => {
    if (processedRef.current.has(intake.id)) return;
    processedRef.current.add(intake.id);

    try {
      const hasRichIntake = !!(intake.intake && intake.score_detail);
      const newCase: Case = hasRichIntake
        ? convertIntakeToCase(intake.intake, intake.score_detail)
        : ({
            id: `case_${Date.now()}`,
            title: `${intake.full_name} — ${intake.matter_type}`,
            client: intake.full_name,
            status: CaseStatus.PRE_TRIAL,
            caseType: intake.matter_type,
            summary: intake.summary,
            winProbability: Math.min(Math.round((intake.score ?? 40) * 0.7), 95),
            opposingCounsel: 'Unknown',
            judge: 'TBD',
            assignedSpecialistId: intake.recommended_agent_id || 'criminal-defense',
            updatedAt: new Date().toISOString(),
          } as unknown as Case);
      (newCase as any).intakeId = intake.id;

      // Hand off everything Maya collected — details first, then transcript.
      if (intake.intake) populateCaseFromIntake(newCase.id, intake.intake);
      if (intake.transcript?.length) saveIntakeTranscript(newCase.id, intake.transcript);

      // Creates the case everywhere (state, localStorage, cloud) and fires
      // onCaseCreated → the 'new-case-intake' agent workflow with the full brief.
      addCase(newCase);
      await handleStatusChange(intake.id, 'accepted');

      // Routing to a specialist IS the assignment. assign_intake records it and
      // queues the four workstreams (limitations, precedent, case prep,
      // conflicts) in one transaction, so work can never be lost by an
      // assignment that lands without it. Kick the drain rather than waiting
      // for its next tick — the deadline analysis is the point of doing this
      // early, and it is worth nothing if it arrives late.
      const assignee = (newCase as any).assignedSpecialistId || intake.recommended_agent_id || '';
      if (assignee) {
        void assignIntake(intake.id, assignee, intake.recommended_department || '')
          .then(ok => { if (ok) void drainAssignmentQueue().catch(() => {}); })
          .catch(() => {});
      }

      // Matter-specific follow-on workflow (medical records, immigration, …)
      const wf = createWorkflow(matterWorkflowKey(intake.matter_type), newCase.id);
      if (wf) orchestrator.executeWorkflowAsync(wf);

      // Engagement letter + warm client confirmation (best-effort)
      if (intake.intake) {
        generateEngagementLetter(intake.intake, newCase).then(letter => {
          localStorage.setItem(`casebuddy_engagement_${newCase.id}`, letter);
        }).catch(() => {});
        if (intake.score_detail) {
          generateIntakeConfirmation(intake.intake, intake.score_detail).then(msg => {
            localStorage.setItem(`casebuddy_intake_confirm_${intake.id}`, msg);
          }).catch(() => {});
        }
      }

      if (opts.auto) {
        toast.success(`🤖 Case auto-created from ${intake.full_name}'s intake — agent team briefed and working`, { autoClose: 6000 });
      } else {
        setActiveCase(newCase);
        toast.success(`Case created: ${newCase.title}`);
        navigate('/app/cases');
      }
      return newCase;
    } catch (err) {
      processedRef.current.delete(intake.id);
      console.error('[acceptIntake] failed:', err);
      throw err;
    }
  }, [addCase, setActiveCase, navigate]);

  const shouldAutoAccept = useCallback((r: IntakeCase) =>
    r.status === 'new' &&
    !!r.intake &&
    ((r.score ?? 0) >= AUTO_ACCEPT_MIN_SCORE || r.urgency === 'high') &&
    !processedRef.current.has(r.id)
  , []);

  // Load intakes + invites on mount
  useEffect(() => {
    (async () => {
      setLoading(true);
      const [ins, invs] = await Promise.all([fetchIntakes(), fetchClientInvites()]);
      setIntakes(ins);
      setInvites(invs);
      setLoading(false);

      // Process qualified intakes that arrived while nobody was watching —
      // the firm keeps working even if the attorney was offline.
      const existingIntakeIds = new Set(
        (cases ?? []).map((c: any) => c.intakeId).filter(Boolean)
      );
      for (const r of ins) {
        if (shouldAutoAccept(r) && !existingIntakeIds.has(r.id)) {
          acceptIntake(r, { auto: true }).catch(() => {});
        }
      }
    })();

    // Live subscription for new intakes — qualified ones flow straight
    // through to a case + agent workflows, no human click required.
    const unsub = subscribeIntakes(row => {
      setIntakes(prev => [row, ...prev.filter(r => r.id !== row.id)]);
      onIntakeReceived(row).catch(() => {});
      if (shouldAutoAccept(row)) {
        toast.info(`New intake from ${row.full_name || 'unknown'} — auto-processing…`, { autoClose: 4000 });
        acceptIntake(row, { auto: true }).catch(() => {});
      } else {
        toast.info(`New intake from ${row.full_name || 'unknown'} — needs review`, { autoClose: 4000 });
      }
    });
    return unsub;
  }, []);

  const handleConvertToCase = (intake: IntakeCase) => {
    acceptIntake(intake).catch((err) => {
      console.error('[handleConvertToCase] failed:', err);
      toast.error(`Failed to convert intake to case: ${err?.message || String(err)}`);
    });
  };

  const handleDeleteInvite = async (id: string) => {
    if (!window.confirm('Delete this invite link? This cannot be undone.')) return;
    await deleteClientInvite(id);
    setInvites(prev => prev.filter(i => i.id !== id));
    toast.success('Invite deleted');
  };

  const newCount = useMemo(() => intakes.filter(r => r.status === 'new').length, [intakes]);

  return (
    <div className="max-w-3xl mx-auto px-4 py-8 space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-violet-500/20 border border-violet-500/40 flex items-center justify-center">
            <Inbox size={18} className="text-violet-400" />
          </div>
          <div>
            <h1 className="text-xl font-black text-white">Intake Inbox</h1>
            <p className="text-xs text-slate-500 mt-0.5">{intakeBackendLabel}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {newCount > 0 && (
            <span className="bg-rose-500 text-white text-xs font-bold px-2.5 py-1 rounded-full">
              {newCount} new
            </span>
          )}
          <button onClick={async () => {
            setLoading(true);
            const [ins, invs] = await Promise.all([fetchIntakes(), fetchClientInvites()]);
            setIntakes(ins); setInvites(invs); setLoading(false);
          }} className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors" title="Refresh">
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Generic link banner */}
      <GenericLinkBanner />

      {/* Generate client-specific link */}
      <GenerateLinkPanel onCreated={inv => setInvites(prev => [inv, ...prev])} />

      {/* Sent invites tracker */}
      <InviteTracker invites={invites} onDelete={handleDeleteInvite} />

      {/* Intake submissions */}
      {loading ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 size={24} className="animate-spin text-violet-400" />
        </div>
      ) : intakes.length === 0 ? (
        <div className="text-center py-16 text-slate-600">
          <Inbox size={40} className="mx-auto mb-3 opacity-30" />
          <p className="text-sm">No intakes yet. Share your link to get started.</p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-white">Submissions</h2>
            <span className="text-xs text-slate-500">{intakes.length} total</span>
          </div>
          {intakes.map(intake => {
            const isOpen = expanded === intake.id;
            const uploadedDocs: IntakeDocument[] = Array.isArray((intake.intake as any)?.documents)
              ? (intake.intake as any).documents
              : [];
            const badge  = dispositionBadge[intake.disposition] ?? dispositionBadge.review;
            const agent  = getSpecialistById(intake.recommended_agent_id);
            const isConverted = (cases ?? []).some((c: any) => c.intakeId === intake.id);
            return (
              <div key={intake.id}
                className="border border-slate-700/60 rounded-2xl overflow-hidden hover:border-slate-600/60 transition-colors">
                {/* Summary row */}
                <button className="w-full text-left px-5 py-4 flex items-center gap-4"
                  onClick={() => setExpanded(isOpen ? null : intake.id)}>
                  {/* Score */}
                  <div className={`w-12 h-12 rounded-xl border flex flex-col items-center justify-center shrink-0 ${scoreColor(intake.score)}`}>
                    <span className="text-lg font-black leading-none">{intake.score}</span>
                    <span className="text-[9px] uppercase tracking-widest opacity-70 mt-0.5">score</span>
                  </div>
                  {/* Meta */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-white text-sm truncate">{intake.full_name || 'Unknown'}</span>
                      <span className={`text-xs border px-2 py-0.5 rounded-full font-medium ${badge.cls}`}>
                        {badge.label}
                      </span>
                      {intake.urgency === 'high' && (
                        <span className="text-xs text-rose-400 font-bold">⚡ Urgent</span>
                      )}
                    </div>
                    <div className="text-xs text-slate-400 mt-0.5 truncate">
                      {intake.matter_type}{intake.contact ? ` · ${intake.contact}` : ''}
                    </div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      {new Date(intake.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </div>
                  </div>
                  <ChevronDown size={16} className={`text-slate-500 shrink-0 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} />
                </button>

                {/* Expanded detail */}
                {isOpen && (
                  <div className="px-5 pb-5 border-t border-slate-800/60 space-y-4 pt-4">
                    {/* Summary */}
                    <p className="text-sm text-slate-300 leading-relaxed">{intake.summary}</p>
                    {/* Documents the client uploaded through their upload link */}
                    {uploadedDocs.length > 0 && (
                      <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 px-3 py-2.5">
                        <div className="text-xs text-blue-300 font-semibold mb-1">
                          Client documents ({uploadedDocs.length})
                        </div>
                        <div className="space-y-1">
                          {uploadedDocs.map((doc, index) => (
                            <button
                              key={`${doc.storagePath || doc.name}-${index}`}
                              onClick={() => void openDocument(intake.id, doc)}
                              className="flex items-center gap-1.5 text-xs text-slate-300 hover:text-white max-w-full"
                            >
                              <Eye size={12} className="shrink-0" />
                              <span className="truncate">{doc.name}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    {/* Recommended agent */}
                    {agent && (
                      <div className="flex items-center gap-2 bg-slate-800/60 rounded-xl px-3 py-2.5">
                        <span className="text-lg">{agent.emoji}</span>
                        <div>
                          <div className="text-xs text-slate-400">Recommended for</div>
                          <div className="text-sm font-semibold text-white">{agent.name}</div>
                        </div>
                      </div>
                    )}
                    {/* Actions */}
                    <div className="flex flex-wrap gap-2">
                      {isConverted ? (
                        <span className="flex items-center gap-1.5 text-green-400 bg-green-900/20 border border-green-500/30 text-xs font-bold px-3 py-2 rounded-xl">
                          <CheckCircle2 size={13} /> Converted to Case
                        </span>
                      ) : (
                        <button onClick={() => handleConvertToCase(intake)}
                          className="flex items-center gap-1.5 bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold px-3 py-2 rounded-xl transition-colors">
                          <ArrowRightCircle size={13} /> Convert to Case
                        </button>
                      )}
                      
                      {!isConverted && intake.status !== 'denied' && (
                        <button onClick={() => handleStatusChange(intake.id, 'denied')}
                          className="flex items-center gap-1.5 bg-slate-700/50 hover:bg-slate-700 border border-slate-600/40 text-slate-400 text-xs font-semibold px-3 py-2 rounded-xl transition-colors">
                          <ThumbsDown size={13} /> Decline
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default IntakeInbox;

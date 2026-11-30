import React, { useContext, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Phone, MessageSquare, Search, Briefcase, PhoneCall, Headphones, Hash } from 'lucide-react';
import { AppContext } from '../App';
import { OPERATIONAL_AGENTS, LEGAL_SPECIALISTS, OperationalAgent } from '../agents/personas';
import {
  FIRM_DIRECTORY, FIRM_DEPARTMENTS, FirmDepartment, FirmMember, findFirmMemberByDial, getFirmMember,
} from '../agents/firmDirectory';
import VoiceRoom from './VoiceRoom';
import AgentChat from './AgentChat';

const DirectoryRow: React.FC<{
  member: FirmMember;
  onCall: (m: FirmMember) => void;
  onMessage: (m: FirmMember) => void;
}> = ({ member, onCall, onMessage }) => (
  <div className="flex items-center gap-3 p-3 rounded-xl border border-slate-800 bg-slate-900/60 hover:border-slate-700 hover:bg-slate-900 transition-colors">
    <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-xl shrink-0 border ${member.bgClass} ${member.borderClass}`}>
      {member.emoji}
    </div>
    <div className="flex-1 min-w-0">
      <div className="flex items-center gap-2">
        <p className={`text-sm font-semibold truncate ${member.colorClass}`}>{member.name}</p>
        <span className="text-[10px] font-mono text-slate-500 shrink-0">Ext. {member.extension}</span>
      </div>
      <p className="text-xs text-slate-400 truncate">
        {member.title}
        {member.supervisorName ? ` · for ${member.supervisorName}` : ''}
      </p>
      <p className="text-[10px] text-slate-600 truncate mt-0.5">{member.voiceLabel}</p>
    </div>
    <div className="flex items-center gap-1.5 shrink-0">
      <button
        onClick={() => onMessage(member)}
        title={`Message ${member.name}`}
        aria-label={`Message ${member.name}`}
        className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-700 transition-colors"
      >
        <MessageSquare size={15} />
      </button>
      <button
        onClick={() => onCall(member)}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-green-600/90 hover:bg-green-500 text-white text-xs font-semibold transition-colors"
      >
        <Phone size={13} /> Call
      </button>
    </div>
  </div>
);

const FirmPhone: React.FC = () => {
  const { activeCase } = useContext(AppContext);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTab] = useState<FirmDepartment>('attorney');
  const [query, setQuery] = useState('');
  const [dialError, setDialError] = useState('');
  const [call, setCall] = useState<FirmMember | null>(null);
  const [messageAgent, setMessageAgent] = useState<OperationalAgent | null>(null);

  // Deep link from a case file: /app/firm?call=<member id>
  const requestedCall = searchParams.get('call');
  useEffect(() => {
    if (!requestedCall) return;
    const member = getFirmMember(requestedCall);
    if (member) setCall(member);
    const next = new URLSearchParams(searchParams);
    next.delete('call');
    setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedCall]);

  const startMessage = (member: FirmMember) => {
    if (member.department === 'operations') {
      const agent = OPERATIONAL_AGENTS.find(a => a.id === member.id);
      if (agent) { setMessageAgent(agent); return; }
    }
    navigate(`/app/ai-team?tab=specialists&agent=${encodeURIComponent(member.id)}`);
  };

  const startCall = (member: FirmMember) => {
    setDialError('');
    setCall(member);
  };

  const dial = () => {
    const member = findFirmMemberByDial(query);
    if (member) { startCall(member); return; }
    setDialError(query.trim() ? 'No line matches that name or extension.' : 'Enter an extension or a name.');
  };

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q) {
      return FIRM_DIRECTORY.filter(m =>
        m.name.toLowerCase().includes(q) ||
        m.extension.startsWith(q) ||
        m.discipline.toLowerCase().includes(q)
      );
    }
    return FIRM_DIRECTORY.filter(m => m.department === tab);
  }, [query, tab]);

  // Group paralegals under the attorney whose desk they cover.
  const paralegalGroups = useMemo(() => {
    if (query.trim() || tab !== 'paralegal') return null;
    return LEGAL_SPECIALISTS
      .map(attorney => ({
        attorney,
        members: visible.filter(m => m.supervisorName === attorney.name),
      }))
      .filter(group => group.members.length > 0);
  }, [query, tab, visible]);

  if (call) {
    return (
      <VoiceRoom
        member={call}
        onBack={() => setCall(null)}
        onMessage={() => { const member = call; setCall(null); startMessage(member); }}
      />
    );
  }

  if (messageAgent) {
    return <AgentChat agent={messageAgent} onBack={() => setMessageAgent(null)} />;
  }

  const activeTab = FIRM_DEPARTMENTS.find(d => d.id === tab)!;
  const count = (department: FirmDepartment) => FIRM_DIRECTORY.filter(m => m.department === department).length;

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-gold-500/10 border border-gold-500/30 text-gold-400 text-xs font-bold uppercase tracking-wider mb-3">
            <Headphones size={13} /> Firm Phone
          </div>
          <h1 className="text-3xl sm:text-4xl font-serif font-bold text-white">Call Anyone in the Firm</h1>
          <p className="text-slate-400 mt-2 max-w-2xl">
            Dial an extension or pick a name. Every attorney and paralegal answers their own line, in their own voice,
            with the active case file in front of them.
          </p>
        </div>
        <div className="shrink-0 flex items-center gap-2 text-xs px-3 py-2 rounded-lg bg-slate-800/70 border border-slate-700">
          <Briefcase size={13} className={activeCase ? 'text-gold-400' : 'text-slate-500'} />
          {activeCase ? (
            <span className="text-slate-300 max-w-[200px] truncate">
              On the line: <span className="text-gold-400 font-semibold">{activeCase.title}</span>
            </span>
          ) : (
            <span className="text-slate-500">No active case — calls still connect</span>
          )}
        </div>
      </div>

      {/* Dial pad */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="flex-1 flex items-center gap-2 bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 focus-within:border-gold-500/60">
            <Hash size={15} className="text-slate-500 shrink-0" />
            <input
              value={query}
              onChange={e => { setQuery(e.target.value); setDialError(''); }}
              onKeyDown={e => { if (e.key === 'Enter') dial(); }}
              placeholder="Dial an extension (101) or search a name…"
              aria-label="Dial an extension or search the firm directory"
              className="flex-1 bg-transparent text-sm text-white placeholder-slate-500 outline-none"
            />
            <Search size={15} className="text-slate-600 shrink-0" />
          </div>
          <button
            onClick={dial}
            className="flex items-center justify-center gap-2 px-5 py-2 rounded-xl bg-green-600 hover:bg-green-500 text-white text-sm font-semibold transition-colors"
          >
            <PhoneCall size={15} /> Dial
          </button>
        </div>
        {dialError && <p className="text-xs text-red-400 mt-2">{dialError}</p>}
        {!query && (
          <p className="text-[11px] text-slate-500 mt-2">
            {count('attorney')} attorney lines · {count('operations')} operations lines · {count('paralegal')} paralegal lines
          </p>
        )}
      </div>

      {/* Department tabs */}
      {!query.trim() && (
        <div className="flex gap-1 p-1 bg-slate-800/70 rounded-xl">
          {FIRM_DEPARTMENTS.map(department => (
            <button
              key={department.id}
              onClick={() => setTab(department.id)}
              className={`flex-1 text-xs sm:text-sm py-2 rounded-lg font-medium transition-all ${
                tab === department.id ? 'bg-slate-700 text-white shadow' : 'text-slate-500 hover:text-slate-300'
              }`}
            >
              {department.label} ({count(department.id)})
            </button>
          ))}
        </div>
      )}

      <div>
        <p className="text-xs text-slate-500 mb-3">
          {query.trim()
            ? `${visible.length} line${visible.length === 1 ? '' : 's'} matching “${query.trim()}”`
            : activeTab.blurb}
        </p>

        {visible.length === 0 && (
          <div className="text-center py-12 text-slate-500 text-sm">
            No line matches that name or extension.
          </div>
        )}

        {paralegalGroups ? (
          <div className="space-y-5">
            {paralegalGroups.map(({ attorney, members }) => (
              <div key={attorney.id}>
                <p className={`text-[10px] font-bold uppercase tracking-widest px-1 mb-2 ${attorney.colorClass}`}>
                  {attorney.emoji} {attorney.name} — {attorney.practiceArea}
                </p>
                <div className="space-y-2">
                  {members.map(member => (
                    <DirectoryRow key={member.id} member={member} onCall={startCall} onMessage={startMessage} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-2">
            {visible.map(member => (
              <DirectoryRow key={member.id} member={member} onCall={startCall} onMessage={startMessage} />
            ))}
          </div>
        )}
      </div>

      <div className="bg-slate-800/50 border border-slate-700 rounded-2xl p-4 text-xs text-slate-400">
        Each line is a live AI call: the person greets you, works the matter with you, and tells you the next concrete
        step. If a line can't connect, use <span className="text-gold-400 font-semibold">Message</span> to reach the same
        person in writing.
      </div>
    </div>
  );
};

export default FirmPhone;

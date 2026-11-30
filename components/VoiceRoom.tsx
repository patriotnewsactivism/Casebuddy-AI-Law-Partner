import React, { useContext, useEffect, useRef, useState } from 'react';
import { Phone, PhoneOff, ArrowLeft, Mic, Volume2, AlertCircle, MessageSquare, Briefcase, RotateCcw } from 'lucide-react';
import { FirmMember } from '../agents/firmDirectory';
import { getVoiceProfile } from '../agents/voiceProfiles';
import { useDeepgramVoiceAgent } from '../hooks/useDeepgramVoiceAgent';
import { AppContext } from '../App';

interface VoiceRoomProps {
  member: FirmMember;
  onBack: () => void;
  /** Offered when the voice line can't connect — hand off to the same person's chat. */
  onMessage?: () => void;
}

const buildCaseContext = (c: any): string | undefined => {
  if (!c) return undefined;
  return [
    `Title: ${c.title}`,
    `Client: ${c.client}`,
    `Status: ${c.status}`,
    `Case type: ${c.caseType ?? 'unspecified'}`,
    `Opposing Counsel: ${c.opposingCounsel}`,
    `Judge: ${c.judge}`,
    `Next Court Date: ${c.nextCourtDate}`,
    `Summary: ${c.summary}`,
  ].join('\n');
};

const formatClock = (seconds: number): string =>
  `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;

const VoiceRoom: React.FC<VoiceRoomProps> = ({ member, onBack, onMessage }) => {
  const { activeCase } = useContext(AppContext);
  const profile = getVoiceProfile(member.id);
  const [elapsed, setElapsed] = useState(0);

  const voice = useDeepgramVoiceAgent({
    voiceModel: profile?.auraVoice ?? 'aura-2-orion-en',
    agentId: member.id,
    systemInstruction: profile?.systemInstruction ?? `You are ${member.name}, ${member.title} at the firm.`,
    greeting: profile?.greeting ?? `This is ${member.name}. What do you need?`,
    caseContext: buildCaseContext(activeCase),
  });

  const { status, error, liveCaption, transcript, inputLevel, agentSpeaking, start, stop } = voice;
  const transcriptEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcript, liveCaption]);

  useEffect(() => {
    if (status !== 'live') {
      setElapsed(0);
      return;
    }
    const id = setInterval(() => setElapsed(prev => prev + 1), 1000);
    return () => clearInterval(id);
  }, [status]);

  const statusLine =
    status === 'connecting'
      ? `Calling ${member.name}… ringing`
      : status === 'error'
        ? 'Line dropped'
        : agentSpeaking
          ? `${member.name} is speaking…`
          : status === 'live'
            ? 'Listening — go ahead and talk'
            : `Tap to call ${member.name}`;

  return (
    <div className="max-w-3xl mx-auto">
      <button
        onClick={() => { stop(); onBack(); }}
        className="flex items-center gap-2 text-slate-400 hover:text-white transition-colors mb-6 text-sm"
      >
        <ArrowLeft size={16} /> Back to the switchboard
      </button>

      <div className="bg-slate-900 border border-slate-800 rounded-3xl overflow-hidden shadow-2xl">
        {/* Stage */}
        <div className="relative flex flex-col items-center justify-center px-6 pt-12 pb-8 bg-gradient-to-b from-slate-900 to-slate-950 min-h-[22rem]">
          <div className="relative mb-6">
            {(agentSpeaking || status === 'connecting') && (
              <>
                <span className={`absolute inset-0 rounded-full ${member.bgClass} animate-ping opacity-40`} />
                <span className={`absolute -inset-3 rounded-full border ${member.borderClass} animate-pulse`} />
              </>
            )}
            <div
              className={`relative w-32 h-32 rounded-full flex items-center justify-center text-6xl border-2 transition-transform duration-300 ${member.bgClass} ${member.borderClass} ${
                agentSpeaking ? 'scale-110' : 'scale-100'
              }`}
            >
              {member.emoji}
            </div>
            {status === 'connecting' && (
              <div className="absolute -bottom-1 -right-1 w-9 h-9 rounded-full flex items-center justify-center border-2 border-slate-900 bg-green-600 text-white animate-pulse">
                <Phone size={16} />
              </div>
            )}
            {status === 'live' && (
              <div className={`absolute -bottom-1 -right-1 w-9 h-9 rounded-full flex items-center justify-center border-2 border-slate-900 ${agentSpeaking ? 'bg-gold-500 text-slate-950' : 'bg-slate-700 text-slate-300'}`}>
                {agentSpeaking ? <Volume2 size={16} /> : <Mic size={16} />}
              </div>
            )}
          </div>

          <h2 className={`text-2xl font-serif font-bold ${member.colorClass}`}>{member.name}</h2>
          <p className="text-slate-400 text-sm mt-0.5">{member.title}</p>
          <p className="text-slate-500 text-xs mt-1">Ext. {member.extension} · {member.voiceLabel}</p>
          <p className="text-slate-500 text-sm mt-4 italic h-5">{statusLine}</p>
          {status === 'live' && (
            <p className="text-green-400/80 text-xs font-mono mt-1">{formatClock(elapsed)}</p>
          )}

          {status === 'live' && !agentSpeaking && (
            <div className="flex items-end gap-1 h-6 mt-3">
              {[0, 1, 2, 3, 4].map(i => (
                <span
                  key={i}
                  className="w-1.5 bg-gold-500/70 rounded-full transition-all duration-100"
                  style={{ height: `${Math.max(4, Math.min(24, (inputLevel - i * 8) * 1.2))}px` }}
                />
              ))}
            </div>
          )}

          {activeCase && (
            <div className="mt-4 flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-800/80 border border-slate-700 text-[11px] text-slate-300 max-w-[90%]">
              <Briefcase size={11} className="text-gold-400 shrink-0" />
              <span className="truncate">On the line about: <span className="text-gold-400 font-semibold">{activeCase.title}</span></span>
            </div>
          )}

          <div className="absolute bottom-3 left-0 right-0 px-4 pointer-events-none">
            {liveCaption && (
              <div
                className={`mx-auto max-w-lg px-4 py-2.5 rounded-2xl backdrop-blur-md border text-sm leading-snug ${
                  liveCaption.speaker === 'you'
                    ? 'bg-blue-950/70 border-blue-500/40 text-blue-50'
                    : 'bg-slate-800/80 border-gold-500/30 text-slate-50'
                }`}
              >
                <span className={`text-[10px] font-bold uppercase tracking-wider mr-2 ${liveCaption.speaker === 'you' ? 'text-blue-400' : 'text-gold-400'}`}>
                  {liveCaption.speaker === 'you' ? 'You' : member.name}
                </span>
                {liveCaption.text}
              </div>
            )}
          </div>
        </div>

        {/* Transcript */}
        {transcript.length > 0 && (
          <div className="max-h-56 overflow-y-auto px-5 py-4 space-y-3 border-t border-slate-800 bg-slate-950/50">
            {transcript.map((t, i) => (
              <div key={i} className={`flex ${t.speaker === 'you' ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[80%] px-3.5 py-2 rounded-2xl text-sm ${
                    t.speaker === 'you'
                      ? 'bg-blue-600/20 border border-blue-500/30 text-blue-50 rounded-br-sm'
                      : 'bg-slate-800 border border-slate-700 text-slate-100 rounded-bl-sm'
                  }`}
                >
                  <span className={`block text-[10px] font-bold uppercase tracking-wider mb-0.5 ${t.speaker === 'you' ? 'text-blue-400' : member.colorClass}`}>
                    {t.speaker === 'you' ? 'You' : member.name}
                  </span>
                  {t.text}
                </div>
              </div>
            ))}
            <div ref={transcriptEndRef} />
          </div>
        )}

        {/* Error / line unavailable */}
        {error && (
          <div className="px-5 py-4 bg-red-950/40 border-t border-red-500/30 space-y-3">
            <div className="flex items-start gap-2 text-sm text-red-200">
              <AlertCircle size={16} className="shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">The line to {member.name} isn't connected right now.</p>
                <p className="text-xs text-red-300/70 mt-1 break-words">{error}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={start}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 text-xs font-semibold transition-colors"
              >
                <RotateCcw size={13} /> Try the line again
              </button>
              {onMessage && (
                <button
                  onClick={() => { stop(); onMessage(); }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gold-500 hover:bg-gold-400 text-slate-900 text-xs font-semibold transition-colors"
                >
                  <MessageSquare size={13} /> Message {member.name} instead
                </button>
              )}
            </div>
          </div>
        )}

        {/* Call control */}
        <div className="px-6 py-6 border-t border-slate-800 bg-slate-900 flex items-center justify-center">
          {status === 'idle' || status === 'error' ? (
            <button
              onClick={start}
              className="flex items-center gap-3 px-8 py-4 rounded-full bg-green-600 hover:bg-green-500 text-white font-bold text-lg shadow-lg hover:scale-105 transition-all"
            >
              <Phone size={22} /> Call {member.name}
            </button>
          ) : (
            <button
              onClick={stop}
              className="flex items-center gap-3 px-8 py-4 rounded-full bg-red-600 hover:bg-red-500 text-white font-bold text-lg shadow-lg hover:scale-105 transition-all"
            >
              <PhoneOff size={22} /> End call
            </button>
          )}
        </div>
      </div>

      <p className="text-center text-xs text-slate-600 mt-4 max-w-md mx-auto">
        Live voice call. {member.name} picks up in their own voice and has the active case file in front of them — talk back naturally.
      </p>
    </div>
  );
};

export default VoiceRoom;

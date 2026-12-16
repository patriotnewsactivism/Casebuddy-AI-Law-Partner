import React from 'react';
import { PhoneCall } from 'lucide-react';

/** Public CaseBuddy contact line. Separate from in-app AI Firm Phone extensions. */
export const CASEBUDDY_CALL_NUMBER = '+13467174539';
export const CASEBUDDY_VANITY_NUMBER = '346-717-4LAW';
export const CASEBUDDY_NUMERIC_NUMBER = '346-717-4539';

type Variant = 'hero' | 'nav' | 'mobile' | 'footer' | 'app' | 'banner' | 'header';

const CaseBuddyPhoneCTA: React.FC<{ variant?: Variant }> = ({ variant = 'hero' }) => {
  const href = `tel:${CASEBUDDY_CALL_NUMBER}`;
  const ariaLabel = `Call CaseBuddy at ${CASEBUDDY_NUMERIC_NUMBER}`;

  if (variant === 'hero') {
    return (
      <a
        href={href}
        aria-label={ariaLabel}
        className="group mx-auto mb-8 flex max-w-md items-center justify-center gap-4 rounded-2xl border border-gold-500/50 bg-gold-500/10 px-5 py-4 text-left shadow-[0_0_34px_rgba(212,175,55,0.12)] transition-colors hover:bg-gold-500/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-400"
      >
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gold-500/20 text-gold-400">
          <PhoneCall aria-hidden="true" size={23} />
        </span>
        <span className="min-w-0">
          <span className="block text-[10px] font-bold uppercase tracking-[0.18em] text-gold-400">CaseBuddy 24/7 call line</span>
          <span className="block text-2xl font-black tracking-[0.08em] text-white sm:text-3xl">
            346-717-<span className="text-gold-400">4LAW</span>
          </span>
          <span className="block text-xs text-slate-300">346-717-4539 · Tap to call · Prefer the app? Everything here works in-app.</span>
        </span>
      </a>
    );
  }

  if (variant === 'header') {
    return (
      <a
        href={href}
        aria-label={ariaLabel}
        className="group flex items-center gap-2.5 rounded-xl border border-gold-500/30 bg-gold-500/[0.08] px-3 py-1.5 transition-colors hover:border-gold-500/60 hover:bg-gold-500/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-400"
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gold-500/15 text-gold-400">
          <PhoneCall size={16} aria-hidden="true" />
        </span>
        <span className="leading-tight">
          <span className="hidden text-[9px] font-bold uppercase tracking-[0.16em] text-gold-400 xl:block">24/7 call line</span>
          <span className="block whitespace-nowrap text-sm font-black tracking-[0.08em] text-white transition-colors group-hover:text-gold-200">346-717-4LAW</span>
        </span>
      </a>
    );
  }

  if (variant === 'nav') {
    return (
      <a href={href} aria-label={ariaLabel} className="hidden xl:inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-gold-500/30 bg-gold-500/10 px-3 py-2 text-xs font-bold text-gold-400 transition-colors hover:bg-gold-500/20">
        <PhoneCall size={15} aria-hidden="true" /> 346-717-4LAW
      </a>
    );
  }

  if (variant === 'mobile') {
    return (
      <a href={href} aria-label={ariaLabel} className="flex items-center justify-center gap-2 rounded-lg border border-gold-500/40 bg-gold-500/10 px-4 py-3 text-base font-bold text-gold-400">
        <PhoneCall size={17} aria-hidden="true" /> Call 346-717-4LAW
      </a>
    );
  }

  if (variant === 'app') {
    return (
      <a href={href} aria-label={ariaLabel} className="flex items-center justify-center gap-2 text-sm font-semibold text-gold-400 hover:text-gold-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold-400">
        <PhoneCall size={16} aria-hidden="true" />
        <span>Call CaseBuddy: <strong>346-717-4LAW</strong> <span className="hidden sm:inline font-normal text-slate-400">(4539)</span></span>
      </a>
    );
  }

  if (variant === 'banner') {
    return (
      <div className="relative overflow-hidden rounded-2xl border border-gold-500/40 bg-gradient-to-br from-gold-500/15 via-slate-900/70 to-violet-500/10 p-5 sm:p-6">
        <div className="absolute -top-12 -right-12 h-36 w-36 rounded-full bg-gold-500/10 blur-3xl pointer-events-none" />
        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
          <div className="flex items-center gap-3 sm:gap-4 min-w-0">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-gold-500/40 bg-gold-500/20 text-gold-400">
              <PhoneCall aria-hidden="true" size={22} />
            </span>
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-gold-400">CaseBuddy is one call away</p>
              <a href={href} aria-label={ariaLabel} className="block text-2xl sm:text-3xl font-black tracking-[0.08em] text-white transition-colors hover:text-gold-300">
                <span className="whitespace-nowrap">346-717-<span className="text-gold-400">4LAW</span></span>
                <span className="block text-sm font-semibold tracking-normal text-slate-400 sm:ml-2 sm:inline sm:align-middle">({CASEBUDDY_NUMERIC_NUMBER})</span>
              </a>
              <p className="mt-1 text-xs sm:text-sm text-slate-400 leading-relaxed">
                Call any time for intake, case questions, and next steps. When you can, use the app — everything here works in-app and is usually the fastest path.
              </p>
            </div>
          </div>
          <a href={href} aria-label={ariaLabel} className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-gold-500 px-5 py-3 text-sm font-bold text-slate-950 transition-colors hover:bg-gold-400">
            <PhoneCall size={16} aria-hidden="true" /> Call 346-717-4LAW
          </a>
        </div>
      </div>
    );
  }

  return (
    <a href={href} aria-label={ariaLabel} className="inline-flex items-center gap-2 font-semibold text-gold-400 hover:text-gold-300">
      <PhoneCall size={15} aria-hidden="true" /> 346-717-4LAW (4539)
    </a>
  );
};

export default CaseBuddyPhoneCTA;

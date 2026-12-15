import React from 'react';
import { PhoneCall } from 'lucide-react';

/** Public CaseBuddy contact line. Separate from in-app AI Firm Phone extensions. */
export const CASEBUDDY_CALL_NUMBER = '+13467714529';
export const CASEBUDDY_VANITY_NUMBER = '346-771-4LAW';
export const CASEBUDDY_NUMERIC_NUMBER = '346-771-4529';

type Variant = 'hero' | 'nav' | 'mobile' | 'footer' | 'app';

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
          <span className="block text-[10px] font-bold uppercase tracking-[0.18em] text-gold-400">New CaseBuddy call line</span>
          <span className="block text-2xl font-black tracking-tight text-white sm:text-3xl">
            346-771-<span className="text-gold-400">4LAW</span>
          </span>
          <span className="block text-xs text-slate-300">346-771-4529 · Tap to call</span>
        </span>
      </a>
    );
  }

  if (variant === 'nav') {
    return (
      <a href={href} aria-label={ariaLabel} className="hidden xl:inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-gold-500/30 bg-gold-500/10 px-3 py-2 text-xs font-bold text-gold-400 transition-colors hover:bg-gold-500/20">
        <PhoneCall size={15} aria-hidden="true" /> 346-771-4LAW
      </a>
    );
  }

  if (variant === 'mobile') {
    return (
      <a href={href} aria-label={ariaLabel} className="flex items-center justify-center gap-2 rounded-lg border border-gold-500/40 bg-gold-500/10 px-4 py-3 text-base font-bold text-gold-400">
        <PhoneCall size={17} aria-hidden="true" /> Call 346-771-4LAW
      </a>
    );
  }

  if (variant === 'app') {
    return (
      <a href={href} aria-label={ariaLabel} className="flex items-center justify-center gap-2 text-sm font-semibold text-gold-400 hover:text-gold-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold-400">
        <PhoneCall size={16} aria-hidden="true" />
        <span>Call CaseBuddy: <strong>346-771-4LAW</strong> <span className="hidden sm:inline font-normal text-slate-400">(4529)</span></span>
      </a>
    );
  }

  return (
    <a href={href} aria-label={ariaLabel} className="inline-flex items-center gap-2 font-semibold text-gold-400 hover:text-gold-300">
      <PhoneCall size={15} aria-hidden="true" /> 346-771-4LAW (4529)
    </a>
  );
};

export default CaseBuddyPhoneCTA;

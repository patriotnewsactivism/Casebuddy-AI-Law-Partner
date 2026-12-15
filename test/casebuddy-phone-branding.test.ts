import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import CaseBuddyPhoneCTA, {
  CASEBUDDY_CALL_NUMBER,
  CASEBUDDY_NUMERIC_NUMBER,
  CASEBUDDY_VANITY_NUMBER,
} from '../components/CaseBuddyPhoneCTA';

describe('CaseBuddy public calling brand', () => {
  it('uses an actual numeric E.164 dial target, not the mnemonic', () => {
    expect(CASEBUDDY_CALL_NUMBER).toBe('+13467714529');
    expect(CASEBUDDY_NUMERIC_NUMBER).toBe('346-771-4529');
    expect(CASEBUDDY_VANITY_NUMBER).toBe('346-771-4LAW');
  });

  it.each(['hero', 'nav', 'mobile', 'footer', 'app'] as const)(
    '%s CTA dials the same number and has an accessible numeric label',
    (variant) => {
      const html = renderToStaticMarkup(React.createElement(CaseBuddyPhoneCTA, { variant }));
      expect(html).toContain('href="tel:+13467714529"');
      expect(html).toContain('aria-label="Call CaseBuddy at 346-771-4529"');
      expect(html).toContain('4LAW');
    },
  );

  it('shows the mnemonic and fully dialable digits prominently on the landing hero', () => {
    const html = renderToStaticMarkup(React.createElement(CaseBuddyPhoneCTA, { variant: 'hero' }));
    expect(html).toContain('New CaseBuddy call line');
    expect(html).toContain('346-771-4529');
    expect(html).toContain('Tap to call');
  });
});

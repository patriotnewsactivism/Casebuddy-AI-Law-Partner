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
    expect(CASEBUDDY_CALL_NUMBER).toBe('+13467174539');
    expect(CASEBUDDY_NUMERIC_NUMBER).toBe('346-717-4539');
    expect(CASEBUDDY_VANITY_NUMBER).toBe('346-717-4LAW');
  });

  it.each(['hero', 'nav', 'mobile', 'footer', 'app', 'banner', 'header'] as const)(
    '%s CTA dials the same number and has an accessible numeric label',
    (variant) => {
      const html = renderToStaticMarkup(React.createElement(CaseBuddyPhoneCTA, { variant }));
      expect(html).toContain('href="tel:+13467174539"');
      expect(html).toContain('aria-label="Call CaseBuddy at 346-717-4539"');
      expect(html).toContain('4LAW');
    },
  );

  it('shows the mnemonic and fully dialable digits prominently on the landing hero', () => {
    const html = renderToStaticMarkup(React.createElement(CaseBuddyPhoneCTA, { variant: 'hero' }));
    expect(html).toContain('CaseBuddy 24/7 call line');
    expect(html).toContain('346-717-4539');
    expect(html).toContain('Tap to call');
  });

  it('pushes the call line on banners while still advising the app', () => {
    const html = renderToStaticMarkup(React.createElement(CaseBuddyPhoneCTA, { variant: 'banner' }));
    expect(html).toContain('CaseBuddy is one call away');
    expect(html).toContain('346-717-4539');
    expect(html).toContain('Call 346-717-4LAW');
    expect(html).toContain('use the app');
  });
});

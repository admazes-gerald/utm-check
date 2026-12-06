import { describe, expect, it } from 'vitest';
import { fixUrl, lintUrl } from '../src/core';

describe('lintUrl & fixUrl', () => {
  it('passes a clean, GA4-valid campaign URL with zero errors and zero warnings', () => {
    const url =
      'https://example.com/pricing?utm_source=google&utm_medium=cpc&utm_campaign=spring_2026';
    const result = lintUrl(url);

    expect(result.valid).toBe(true);
    expect(result.ok).toBe(true);
    expect(result.errorCount).toBe(0);
    expect(result.warningCount).toBe(0);
    expect(result.issues).toEqual([]);
    expect(result.ga4?.channel).toBe('Paid Search');
    expect(result.fixedUrl).toBe(url);
    expect(result.fixesApplied).toEqual([]);
  });

  it('reports INVALID_URL error and returns null ga4/fixedUrl for unparseable or non-http URLs', () => {
    const res1 = lintUrl('not-a-url');
    expect(res1.valid).toBe(false);
    expect(res1.ok).toBe(false);
    expect(res1.ga4).toBeNull();
    expect(res1.fixedUrl).toBeNull();
    expect(res1.issues).toHaveLength(1);
    expect(res1.issues[0]?.code).toBe('INVALID_URL');
    expect(res1.issues[0]?.severity).toBe('error');

    const res2 = lintUrl('ftp://example.com/?utm_source=google');
    expect(res2.valid).toBe(false);
    expect(res2.issues[0]?.code).toBe('INVALID_URL');
  });

  it('reports HASH_BEFORE_UTM error and auto-fixes by moving UTMs before the fragment', () => {
    const result = lintUrl(
      'https://example.com/landing#pricing?utm_source=google&utm_medium=cpc&utm_campaign=spring',
    );

    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.code === 'HASH_BEFORE_UTM' && i.severity === 'error')).toBe(
      true,
    );
    expect(result.ga4?.channel).toBe('Paid Search');
    expect(result.fixedUrl).toBe(
      'https://example.com/landing?utm_source=google&utm_medium=cpc&utm_campaign=spring#pricing',
    );
  });

  it('reports DUPLICATE_QUESTION_MARK error and auto-fixes ? to &', () => {
    const result = lintUrl(
      'https://example.com/shop?ref=1?utm_source=google&utm_medium=cpc&utm_campaign=spring',
    );

    expect(result.ok).toBe(false);
    expect(
      result.issues.some((i) => i.code === 'DUPLICATE_QUESTION_MARK' && i.severity === 'error'),
    ).toBe(true);
    expect(result.fixedUrl).toBe(
      'https://example.com/shop?ref=1&utm_source=google&utm_medium=cpc&utm_campaign=spring',
    );
  });

  it('reports DUPLICATE_PARAM error and auto-fixes by keeping the first occurrence', () => {
    const result = lintUrl(
      'https://example.com/?utm_source=google&utm_medium=cpc&utm_medium=email&utm_campaign=spring',
    );

    expect(result.ok).toBe(false);
    const dup = result.issues.find((i) => i.code === 'DUPLICATE_PARAM');
    expect(dup?.severity).toBe('error');
    expect(dup?.param).toBe('utm_medium');
    expect(result.fixedUrl).toBe(
      'https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=spring',
    );
  });

  it('reports INTERNAL_DOMAIN_UTM error on configured ownDomains and strips UTMs in fixedUrl', () => {
    const config = { ownDomains: ['mysite.com', '*.internal.org'] };

    const exact = lintUrl(
      'https://mysite.com/pricing?ref=nav&utm_source=hero&utm_medium=banner&utm_campaign=cta#plans',
      config,
    );
    expect(exact.ok).toBe(false);
    expect(
      exact.issues.some((i) => i.code === 'INTERNAL_DOMAIN_UTM' && i.severity === 'error'),
    ).toBe(true);
    expect(exact.fixedUrl).toBe('https://mysite.com/pricing?ref=nav#plans');

    const sub = lintUrl(
      'https://blog.mysite.com/post?utm_source=homepage&utm_medium=referral',
      config,
    );
    expect(sub.issues.some((i) => i.code === 'INTERNAL_DOMAIN_UTM')).toBe(true);

    const wildcard = lintUrl('https://app.internal.org/?utm_source=sidebar', config);
    expect(wildcard.issues.some((i) => i.code === 'INTERNAL_DOMAIN_UTM')).toBe(true);

    // Internal domain WITHOUT UTMs should pass without INTERNAL_DOMAIN_UTM or MISSING_REQUIRED_PARAM
    const cleanInternal = lintUrl('https://mysite.com/about', config);
    expect(cleanInternal.ok).toBe(true);
    expect(cleanInternal.issues).toEqual([]);

    // Non-matching domain suffix must not falsely trigger
    const lookalike = lintUrl(
      'https://notmysite.com/?utm_source=google&utm_medium=cpc&utm_campaign=spring',
      config,
    );
    expect(lookalike.issues.some((i) => i.code === 'INTERNAL_DOMAIN_UTM')).toBe(false);
  });

  it('reports MISSING_REQUIRED_PARAM for default and custom requiredParams', () => {
    const missingDefault = lintUrl('https://example.com/?utm_source=google&utm_medium=cpc');
    expect(missingDefault.ok).toBe(false);
    expect(missingDefault.issues).toHaveLength(1);
    expect(missingDefault.issues[0]?.code).toBe('MISSING_REQUIRED_PARAM');
    expect(missingDefault.issues[0]?.param).toBe('utm_campaign');

    const missingCustom = lintUrl(
      'https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=spring',
      { requiredParams: ['utm_source', 'utm_medium', 'utm_campaign', 'utm_id'] },
    );
    expect(missingCustom.ok).toBe(false);
    expect(missingCustom.issues[0]?.code).toBe('MISSING_REQUIRED_PARAM');
    expect(missingCustom.issues[0]?.param).toBe('utm_id');

    const noRequired = lintUrl('https://example.com/about', { requiredParams: [] });
    expect(noRequired.ok).toBe(true);
    expect(noRequired.ga4?.channel).toBe('Direct');
  });

  it('reports EMPTY_PARAM_VALUE warning (not MISSING_REQUIRED_PARAM) and strips empty params in auto-fix', () => {
    const result = lintUrl(
      'https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=&utm_term=',
    );

    expect(result.ok).toBe(true);
    expect(result.errorCount).toBe(0);
    expect(result.issues.filter((i) => i.code === 'EMPTY_PARAM_VALUE')).toHaveLength(2);
    expect(result.issues.some((i) => i.code === 'MISSING_REQUIRED_PARAM')).toBe(false);
    expect(result.fixedUrl).toBe('https://example.com/?utm_source=google&utm_medium=cpc');
  });

  it('reports UPPERCASE_DETECTED warning and lowercases only UTM params while preserving gclid and path casing', () => {
    const result = lintUrl(
      'https://example.com/LandingPage?gclid=EAIaIQobChMI123&UTM_SOURCE=Facebook&utm_medium=Paid_Social&utm_campaign=SpringLaunch',
    );

    expect(result.ok).toBe(true);
    const upperIssues = result.issues.filter((i) => i.code === 'UPPERCASE_DETECTED');
    expect(upperIssues.length).toBeGreaterThanOrEqual(4); // UTM_SOURCE key + 3 values
    expect(upperIssues.every((i) => i.severity === 'warning')).toBe(true);
    expect(result.fixedUrl).toBe(
      'https://example.com/LandingPage?gclid=EAIaIQobChMI123&utm_source=facebook&utm_medium=paid_social&utm_campaign=springlaunch',
    );
  });

  it('reports WHITESPACE_DETECTED warning and auto-fixes spaces while keeping GA4-valid social-media hyphenated', () => {
    const rawSpaceResult = lintUrl(
      'https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=spring%20sale+2026',
    );
    expect(
      rawSpaceResult.issues.some(
        (i) => i.code === 'WHITESPACE_DETECTED' && i.severity === 'warning',
      ),
    ).toBe(true);
    expect(rawSpaceResult.fixedUrl).toBe(
      'https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=spring_sale_2026',
    );

    const hyphenConfigResult = lintUrl(
      'https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=spring%20sale',
      { whitespaceReplacement: '-' },
    );
    expect(hyphenConfigResult.fixedUrl).toBe(
      'https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=spring-sale',
    );

    // GA4 Organic Social recognizes "social-media" (hyphen) but NOT "social_media" (underscore)
    const socialSpaceResult = lintUrl(
      'https://example.com/?utm_source=partner&utm_medium=social%20media&utm_campaign=launch',
    );
    expect(socialSpaceResult.fixedUrl).toBe(
      'https://example.com/?utm_source=partner&utm_medium=social-media&utm_campaign=launch',
    );
    expect(lintUrl(socialSpaceResult.fixedUrl!).ga4?.channel).toBe('Organic Social');
  });

  it('reports DOUBLE_ENCODED_VALUE warning and cleanly decodes + normalizes in auto-fix', () => {
    const result = lintUrl(
      'https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=spring%2520sale',
    );

    expect(result.ok).toBe(true);
    expect(
      result.issues.some((i) => i.code === 'DOUBLE_ENCODED_VALUE' && i.severity === 'warning'),
    ).toBe(true);
    expect(result.fixedUrl).toBe(
      'https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=spring_sale',
    );
  });

  it('reports DISALLOWED_VALUE errors for allowedSources and allowedMediums config', () => {
    const config = {
      allowedSources: ['google', 'facebook', 'newsletter'],
      allowedMediums: ['cpc', 'paid_social', 'email'],
    };

    const bad = lintUrl(
      'https://example.com/?utm_source=tiktok&utm_medium=banner&utm_campaign=q1',
      config,
    );
    expect(bad.ok).toBe(false);
    const disallowed = bad.issues.filter((i) => i.code === 'DISALLOWED_VALUE');
    expect(disallowed).toHaveLength(2);
    expect(disallowed.every((i) => i.severity === 'error')).toBe(true);

    const caseMismatch = lintUrl(
      'https://example.com/?utm_source=Google&utm_medium=cpc&utm_campaign=q1',
      config,
    );
    const srcDisallowed = caseMismatch.issues.find(
      (i) => i.code === 'DISALLOWED_VALUE' && i.param === 'utm_source',
    );
    expect(srcDisallowed).toBeDefined();
    expect(srcDisallowed?.suggestion).toContain('"google"');

    const good = lintUrl(
      'https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=q1',
      config,
    );
    expect(good.ok).toBe(true);
  });

  it('reports GA4_UNASSIGNED_RISK warning with fix hint when valid UTMs map to Unassigned', () => {
    const result = lintUrl(
      'https://example.com/?utm_source=klaviyo&utm_medium=newsletter&utm_campaign=weekly',
    );

    expect(result.ok).toBe(true);
    expect(result.ga4?.channel).toBe('Unassigned');
    const unassignedIssue = result.issues.find((i) => i.code === 'GA4_UNASSIGNED_RISK');
    expect(unassignedIssue?.severity).toBe('warning');
    expect(unassignedIssue?.suggestion).toContain('email');
  });

  it('sorts error issues before warning issues and fixes compound broken URLs cleanly', () => {
    const broken =
      '  https://example.com/Promo#hero?ref=1?utm_source=Google&utm_medium=CPC&utm_medium=email&utm_campaign=Spring%2520Sale&utm_term=  ';
    const result = lintUrl(broken);

    expect(result.ok).toBe(false);
    expect(result.errorCount).toBeGreaterThanOrEqual(3);
    expect(result.warningCount).toBeGreaterThanOrEqual(3);

    // Errors must always precede warnings
    const firstWarningIdx = result.issues.findIndex((i) => i.severity === 'warning');
    const lastErrorIdx = result.issues.map((i) => i.severity).lastIndexOf('error');
    expect(lastErrorIdx).toBeLessThan(firstWarningIdx);

    // Re-linting the auto-fixed URL should have zero errors and zero warnings
    expect(result.fixedUrl).toBe(
      'https://example.com/Promo?utm_source=google&utm_medium=cpc&utm_campaign=spring_sale#hero?ref=1',
    );
    const afterFix = lintUrl(result.fixedUrl!);
    expect(afterFix.ok).toBe(true);
    expect(afterFix.issues).toEqual([]);
    expect(afterFix.ga4?.channel).toBe('Paid Search');
  });

  it('fixUrl returns changed=false for already clean URLs without modifying trailing slashes', () => {
    const clean = 'https://example.com?utm_source=google&utm_medium=cpc&utm_campaign=launch';
    const fix = fixUrl(clean);
    expect(fix.changed).toBe(false);
    expect(fix.fixedUrl).toBe(clean);
    expect(fix.changes).toEqual([]);
  });

  it('does not falsely flag uppercase hex digits in double-encoded escapes or literal %2B plus signs', () => {
    const doubleSlash = lintUrl(
      'https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=a%252Fb',
    );
    expect(doubleSlash.issues.map((i) => i.code)).toEqual(['DOUBLE_ENCODED_VALUE']);
    expect(doubleSlash.fixedUrl).toBe(
      'https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=a%2Fb',
    );

    const literalPlus = lintUrl(
      'https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=a%2Bb',
    );
    expect(literalPlus.issues).toEqual([]);

    const utf8 = lintUrl(
      'https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=caf%C3%A9',
    );
    expect(utf8.issues).toEqual([]);
  });

  it('merges misplaced hash UTMs cleanly with existing pre-hash query params', () => {
    const res = lintUrl(
      'https://example.com/pricing?ref=nav#plans?utm_source=google&utm_medium=cpc&utm_campaign=spring',
    );
    expect(res.issues.some((i) => i.code === 'HASH_BEFORE_UTM')).toBe(true);
    expect(res.fixedUrl).toBe(
      'https://example.com/pricing?ref=nav&utm_source=google&utm_medium=cpc&utm_campaign=spring#plans',
    );
    expect(lintUrl(res.fixedUrl!).issues).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import { parseUrl } from '../src/core';

describe('parseUrl', () => {
  it('parses a clean HTTPS URL with all 9 standard GA4 UTM parameters', () => {
    const url =
      'https://example.com/landing?utm_source=google&utm_medium=cpc&utm_campaign=spring_2026&utm_term=running_shoes&utm_content=banner_a&utm_id=cmp_123&utm_source_platform=google_ads&utm_creative_format=display&utm_marketing_tactic=remarketing#cta';
    const parsed = parseUrl(url);

    expect(parsed.isValid).toBe(true);
    expect(parsed.protocol).toBe('https:');
    expect(parsed.hostname).toBe('example.com');
    expect(parsed.pathname).toBe('/landing');
    expect(parsed.hash).toBe('#cta');
    expect(parsed.hasUtms).toBe(true);
    expect(parsed.hasHashBeforeUtm).toBe(false);
    expect(parsed.hasDuplicateQuestionMark).toBe(false);
    expect(parsed.duplicateUtmParams).toEqual({});
    expect(parsed.doubleEncodedParams).toEqual([]);
    expect(parsed.utmParams).toEqual({
      utm_source: 'google',
      utm_medium: 'cpc',
      utm_campaign: 'spring_2026',
      utm_term: 'running_shoes',
      utm_content: 'banner_a',
      utm_id: 'cmp_123',
      utm_source_platform: 'google_ads',
      utm_creative_format: 'display',
      utm_marketing_tactic: 'remarketing',
    });
  });

  it('parses a valid HTTP URL without any query parameters', () => {
    const parsed = parseUrl('http://example.com/about');
    expect(parsed.isValid).toBe(true);
    expect(parsed.protocol).toBe('http:');
    expect(parsed.hasUtms).toBe(false);
    expect(parsed.utmParams).toEqual({});
    expect(parsed.params).toEqual([]);
  });

  it('preserves non-UTM parameters alongside UTM parameters', () => {
    const parsed = parseUrl(
      'https://example.com/shop?ref=nav&gclid=AbCdEf123&utm_source=google&utm_medium=cpc&debug',
    );
    expect(parsed.isValid).toBe(true);
    expect(parsed.utmParams).toEqual({
      utm_source: 'google',
      utm_medium: 'cpc',
    });
    expect(parsed.params.map((p) => p.key)).toEqual([
      'ref',
      'gclid',
      'utm_source',
      'utm_medium',
      'debug',
    ]);
    const debugParam = parsed.params.find((p) => p.key === 'debug');
    expect(debugParam?.hasEquals).toBe(false);
  });

  it('rejects invalid URLs and non-http(s) protocols without throwing', () => {
    expect(parseUrl('').isValid).toBe(false);
    expect(parseUrl('   ').isValid).toBe(false);
    expect(parseUrl('example.com/?utm_source=google').isValid).toBe(false);
    expect(parseUrl('ftp://example.com/?utm_source=google').isValid).toBe(false);
    expect(parseUrl('mailto:team@example.com').isValid).toBe(false);
    expect(parseUrl('javascript:alert(1)').isValid).toBe(false);
    expect(parseUrl('https://exa mple.com/?utm_source=google').isValid).toBe(false);
  });

  it('detects #fragment placed before ?utm_* and recovers the UTM values', () => {
    const parsed = parseUrl(
      'https://example.com/pricing#plans?utm_source=google&utm_medium=cpc&utm_campaign=spring',
    );
    expect(parsed.isValid).toBe(true);
    expect(parsed.hasHashBeforeUtm).toBe(true);
    expect(parsed.hash).toBe('#plans');
    expect(parsed.utmParams).toEqual({
      utm_source: 'google',
      utm_medium: 'cpc',
      utm_campaign: 'spring',
    });
    expect(parsed.params.every((p) => p.fromHash)).toBe(true);
  });

  it('detects UTMs placed directly in the hash fragment without ?', () => {
    const parsed = parseUrl('https://example.com/#utm_source=newsletter&utm_medium=email');
    expect(parsed.isValid).toBe(true);
    expect(parsed.hasHashBeforeUtm).toBe(true);
    expect(parsed.hash).toBe('');
    expect(parsed.utmParams).toEqual({
      utm_source: 'newsletter',
      utm_medium: 'email',
    });
  });

  it('lifts UTMs out of SPA hash routes while keeping non-UTM hash route params', () => {
    const parsed = parseUrl(
      'https://example.com/app/#/dashboard?tab=billing&utm_source=google&utm_medium=cpc',
    );
    expect(parsed.isValid).toBe(true);
    expect(parsed.hasHashBeforeUtm).toBe(true);
    expect(parsed.hash).toBe('#/dashboard?tab=billing');
    expect(parsed.utmParams).toEqual({
      utm_source: 'google',
      utm_medium: 'cpc',
    });
  });

  it('does not falsely flag SPA hash query strings that contain no UTMs', () => {
    const parsed = parseUrl(
      'https://example.com/app/?utm_source=google&utm_medium=cpc#/dashboard?tab=2',
    );
    expect(parsed.isValid).toBe(true);
    expect(parsed.hasHashBeforeUtm).toBe(false);
    expect(parsed.hasDuplicateQuestionMark).toBe(false);
    expect(parsed.hash).toBe('#/dashboard?tab=2');
  });

  it('detects duplicate ? characters and still extracts subsequent UTM params', () => {
    const parsed = parseUrl(
      'https://example.com?a=1?utm_source=google&utm_medium=cpc&utm_campaign=launch',
    );
    expect(parsed.isValid).toBe(true);
    expect(parsed.hasDuplicateQuestionMark).toBe(true);
    expect(parsed.utmParams).toEqual({
      utm_source: 'google',
      utm_medium: 'cpc',
      utm_campaign: 'launch',
    });
  });

  it('detects multiple duplicate ? separators across UTM params', () => {
    const parsed = parseUrl(
      'https://example.com/?utm_source=google?utm_medium=cpc?utm_campaign=launch',
    );
    expect(parsed.isValid).toBe(true);
    expect(parsed.hasDuplicateQuestionMark).toBe(true);
    expect(parsed.utmParams).toEqual({
      utm_source: 'google',
      utm_medium: 'cpc',
      utm_campaign: 'launch',
    });
  });

  it('detects duplicate UTM keys while ignoring duplicate non-UTM keys', () => {
    const parsed = parseUrl(
      'https://example.com/?tag=a&tag=b&utm_source=google&utm_medium=cpc&utm_medium=email&utm_campaign=spring',
    );
    expect(parsed.isValid).toBe(true);
    expect(parsed.duplicateUtmParams).toEqual({
      utm_medium: ['cpc', 'email'],
    });
    expect(parsed.utmParams.utm_medium).toBe('cpc');
  });

  it('detects double-encoded values (%2520) without falsely flagging single-encoded % (%25)', () => {
    const doubleEnc = parseUrl(
      'https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=spring%2520sale',
    );
    expect(doubleEnc.doubleEncodedParams).toEqual([
      {
        param: 'utm_campaign',
        rawValue: 'spring%2520sale',
        decodedValue: 'spring%20sale',
      },
    ]);

    const singleEnc = parseUrl(
      'https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=50%25_off',
    );
    expect(singleEnc.doubleEncodedParams).toEqual([]);
    expect(singleEnc.utmParams.utm_campaign).toBe('50%_off');
  });

  it('handles malformed percent sequences gracefully without crashing', () => {
    const parsed = parseUrl(
      'https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=50%_off_%E0%A4%A',
    );
    expect(parsed.isValid).toBe(true);
    expect(parsed.utmParams.utm_campaign).toBe('50%_off_%E0%A4%A');
  });

  it('detects raw spaces, %20, and + as whitespace in UTM values', () => {
    const rawSpace = parseUrl(
      'https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=spring sale',
    );
    const pct20 = parseUrl(
      'https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=spring%20sale',
    );
    const plus = parseUrl(
      'https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=spring+sale',
    );

    expect(rawSpace.params.find((p) => p.key === 'utm_campaign')?.hasWhitespace).toBe(true);
    expect(pct20.params.find((p) => p.key === 'utm_campaign')?.hasWhitespace).toBe(true);
    expect(plus.params.find((p) => p.key === 'utm_campaign')?.hasWhitespace).toBe(true);
  });

  it('tracks uppercase UTM keys and custom non-standard utm_* parameters', () => {
    const parsed = parseUrl(
      'https://example.com/?UTM_SOURCE=Google&utm_medium=cpc&utm_region=apac',
    );
    expect(parsed.uppercaseUtmKeys).toEqual(['UTM_SOURCE']);
    expect(parsed.utmParams.utm_source).toBe('Google');
    expect(parsed.customUtmParams).toEqual({ utm_region: 'apac' });
  });
});

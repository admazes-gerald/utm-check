import { decodeDoubleEncoded, fixParsedUrl, isOwnDomain } from './fixer';
import { classifyGA4Channel } from './ga4-channels';
import { parseUrl } from './parser';
import {
  DEFAULT_REQUIRED_PARAMS,
  type LintIssue,
  type LintResult,
  type UtmConfig,
} from './types';

function formatSuggestedSlug(value: string, param: string, defaultSep: '_' | '-'): string {
  const lower = value.trim().toLowerCase();
  const sep =
    param === 'utm_medium' && (lower === 'social media' || lower === 'social network')
      ? '-'
      : defaultSep;
  return lower.replace(/\s+/g, sep);
}

/**
 * Lints a URL for UTM structural bugs, hygiene issues, governance rules,
 * and GA4 Default Channel Grouping classification.
 */
export function lintUrl(rawUrl: string, config?: UtmConfig): LintResult {
  const parsed = parseUrl(rawUrl);

  if (!parsed.isValid) {
    const issue: LintIssue = {
      code: 'INVALID_URL',
      severity: 'error',
      message: parsed.invalidReason ?? 'URL cannot be parsed or lacks an http(s) protocol.',
      suggestion: 'Provide a valid URL starting with "https://" or "http://".',
    };

    return {
      url: rawUrl,
      valid: false,
      ok: false,
      parsed,
      utms: {},
      ga4: null,
      issues: [issue],
      errorCount: 1,
      warningCount: 0,
      fixedUrl: null,
      fixesApplied: [],
    };
  }

  const issues: LintIssue[] = [];
  const defaultSep = config?.whitespaceReplacement ?? '_';
  const ownDomain = isOwnDomain(parsed.hostname, config?.ownDomains);

  // 1. Structural URL edge cases
  if (parsed.hasHashBeforeUtm) {
    issues.push({
      code: 'HASH_BEFORE_UTM',
      severity: 'error',
      message:
        'URL fragment ("#...") appears before UTM parameters, preventing GA4 from reading attribution tags.',
      suggestion: 'Move UTM query parameters before the "#" fragment (e.g., "?utm_source=...#section").',
    });
  }

  if (parsed.hasDuplicateQuestionMark) {
    issues.push({
      code: 'DUPLICATE_QUESTION_MARK',
      severity: 'error',
      message: 'Multiple "?" characters found in the URL query string.',
      suggestion: 'Replace every "?" after the first query separator with "&".',
    });
  }

  for (const [param, values] of Object.entries(parsed.duplicateUtmParams)) {
    issues.push({
      code: 'DUPLICATE_PARAM',
      severity: 'error',
      param,
      message: `Duplicate UTM parameter "${param}" found (${values.length} times: ${values.map((v) => `"${v}"`).join(', ')}).`,
      suggestion: `Keep only a single "${param}" parameter in the URL.`,
    });
  }

  // 2. Internal domain UTM check
  if (ownDomain && parsed.hasUtms) {
    issues.push({
      code: 'INTERNAL_DOMAIN_UTM',
      severity: 'error',
      message: `UTM parameters detected on internal domain "${parsed.hostname}", which overwrites original attribution and breaks GA4 sessions.`,
      suggestion: `Remove all utm_* parameters from internal links pointing to ${parsed.hostname}.`,
    });
  }

  // 3. Required parameters check (skipped on internal ownDomains where UTMs are forbidden)
  if (!ownDomain) {
    const requiredParams = config?.requiredParams ?? DEFAULT_REQUIRED_PARAMS;
    for (const reqParam of requiredParams) {
      if (!(reqParam in parsed.utmParams)) {
        issues.push({
          code: 'MISSING_REQUIRED_PARAM',
          severity: 'error',
          param: reqParam,
          message: `Missing required UTM parameter "${reqParam}".`,
          suggestion: `Add "${reqParam}=<value>" to the URL query string.`,
        });
      }
    }
  }

  // 4. Per-parameter hygiene checks (empty values, double encoding, uppercase, whitespace)
  const seenKeysForHygiene = new Set<string>();

  for (const upperKey of parsed.uppercaseUtmKeys) {
    issues.push({
      code: 'UPPERCASE_DETECTED',
      severity: 'warning',
      param: upperKey,
      message: `UTM parameter key "${upperKey}" contains uppercase characters. GA4 expects lowercase parameter names.`,
      suggestion: `Rename parameter key "${upperKey}" to "${upperKey.toLowerCase()}".`,
    });
  }

  for (const param of parsed.params) {
    if (!param.isUtm) continue;
    // Run hygiene checks once per canonical UTM key (first occurrence, matching utmParams).
    if (seenKeysForHygiene.has(param.canonicalKey)) continue;
    seenKeysForHygiene.add(param.canonicalKey);

    const trimmedValue = param.value.trim();

    if (trimmedValue === '') {
      issues.push({
        code: 'EMPTY_PARAM_VALUE',
        severity: 'warning',
        param: param.canonicalKey,
        message: `UTM parameter "${param.canonicalKey}" is present but has an empty value.`,
        suggestion: `Provide a value for "${param.canonicalKey}" or remove the empty parameter.`,
      });
      continue;
    }

    if (param.isDoubleEncoded) {
      issues.push({
        code: 'DOUBLE_ENCODED_VALUE',
        severity: 'warning',
        param: param.canonicalKey,
        message: `UTM parameter "${param.canonicalKey}" contains double-encoded characters ("${param.rawValue}").`,
        suggestion: `Decode "${param.canonicalKey}" once so literal "%20" or "%25" sequences are not recorded in GA4.`,
      });
    }

    // Check uppercase after decoding double-encoded escapes (and stripping any malformed %XX)
    // so hex digits like `%2F` in `a%252Fb` do not trigger false uppercase warnings.
    const valueForCaseCheck = (
      param.isDoubleEncoded ? decodeDoubleEncoded(param.rawValue) : param.value
    ).replace(/%[0-9a-fA-F]{2}/g, '');

    if (valueForCaseCheck !== valueForCaseCheck.toLowerCase()) {
      const lowerExample = (
        param.isDoubleEncoded ? decodeDoubleEncoded(param.rawValue) : param.value
      ).toLowerCase();
      issues.push({
        code: 'UPPERCASE_DETECTED',
        severity: 'warning',
        param: param.canonicalKey,
        message: `UTM parameter "${param.canonicalKey}" contains uppercase characters ("${param.value}"). GA4 reporting is case-sensitive and splits casing into separate rows.`,
        suggestion: `Use lowercase "${lowerExample}".`,
      });
    }

    if (param.hasWhitespace) {
      const suggested = formatSuggestedSlug(param.value, param.canonicalKey, defaultSep);
      issues.push({
        code: 'WHITESPACE_DETECTED',
        severity: 'warning',
        param: param.canonicalKey,
        message: `UTM parameter "${param.canonicalKey}" contains spaces or space-encoding ("${param.rawValue}").`,
        suggestion: `Replace spaces with "${defaultSep}" or "-" (e.g., "${suggested}").`,
      });
    }
  }

  // 5. Team governance allowlists (skipped on internal ownDomains where UTMs are forbidden)
  const sourceVal = parsed.utmParams.utm_source?.trim();
  const mediumVal = parsed.utmParams.utm_medium?.trim();
  const campaignVal = parsed.utmParams.utm_campaign?.trim();

  if (!ownDomain) {
    if (config?.allowedSources && config.allowedSources.length > 0 && sourceVal) {
      if (!config.allowedSources.includes(sourceVal)) {
        const caseMatch = config.allowedSources.find(
          (allowed) => allowed.toLowerCase() === sourceVal.toLowerCase(),
        );
        issues.push({
          code: 'DISALLOWED_VALUE',
          severity: 'error',
          param: 'utm_source',
          message: `utm_source "${sourceVal}" is not in allowedSources.`,
          suggestion: caseMatch
            ? `Use exact allowed value "${caseMatch}".`
            : `Use one of the allowed utm_source values: ${config.allowedSources.join(', ')}.`,
        });
      }
    }

    if (config?.allowedMediums && config.allowedMediums.length > 0 && mediumVal) {
      if (!config.allowedMediums.includes(mediumVal)) {
        const caseMatch = config.allowedMediums.find(
          (allowed) => allowed.toLowerCase() === mediumVal.toLowerCase(),
        );
        issues.push({
          code: 'DISALLOWED_VALUE',
          severity: 'error',
          param: 'utm_medium',
          message: `utm_medium "${mediumVal}" is not in allowedMediums.`,
          suggestion: caseMatch
            ? `Use exact allowed value "${caseMatch}".`
            : `Use one of the allowed utm_medium values: ${config.allowedMediums.join(', ')}.`,
        });
      }
    }

    if (config?.allowedCampaigns && config.allowedCampaigns.length > 0 && campaignVal) {
      if (!config.allowedCampaigns.includes(campaignVal)) {
        const caseMatch = config.allowedCampaigns.find(
          (allowed) => allowed.toLowerCase() === campaignVal.toLowerCase(),
        );
        issues.push({
          code: 'DISALLOWED_VALUE',
          severity: 'error',
          param: 'utm_campaign',
          message: `utm_campaign "${campaignVal}" is not in allowedCampaigns.`,
          suggestion: caseMatch
            ? `Use exact allowed value "${caseMatch}".`
            : `Use one of the allowed utm_campaign values: ${config.allowedCampaigns.join(', ')}.`,
        });
      }
    }
  }

  // 6. GA4 Default Channel Grouping evaluation
  const ga4 = classifyGA4Channel(parsed.utmParams);

  if (!ownDomain && parsed.hasUtms && ga4.channel === 'Unassigned') {
    issues.push({
      code: 'GA4_UNASSIGNED_RISK',
      severity: 'warning',
      param: mediumVal ? 'utm_medium' : 'utm_source',
      message: `UTM combination (utm_source="${sourceVal || '(not set)'}", utm_medium="${mediumVal || '(not set)'}") resolves to GA4 "Unassigned" channel.`,
      suggestion: ga4.fixHint,
    });
  }

  // Sort errors before warnings while preserving rule order within each severity.
  issues.sort((a, b) => {
    if (a.severity === b.severity) return 0;
    return a.severity === 'error' ? -1 : 1;
  });

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.length - errorCount;

  const fixResult = fixParsedUrl(parsed, config);

  return {
    url: rawUrl,
    valid: true,
    ok: errorCount === 0,
    parsed,
    utms: parsed.utmParams,
    ga4,
    issues,
    errorCount,
    warningCount,
    fixedUrl: fixResult.fixedUrl,
    fixesApplied: fixResult.changes,
  };
}

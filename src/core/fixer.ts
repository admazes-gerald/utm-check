import { parseUrl, safeDecodePercent, safeDecodeQueryComponent } from './parser';
import type { FixResult, ParsedUrl, UtmConfig } from './types';

const DOUBLE_ENCODED_REGEX = /%25[0-9a-fA-F]{2}/i;
const MAX_DECODE_ROUNDS = 5;

/**
 * Normalizes a configured domain entry (strips scheme, path, port, and leading wildcard `*.`).
 */
export function normalizeDomain(entry: string): string {
  let domain = entry.trim().toLowerCase();
  domain = domain.replace(/^https?:\/\//, '');
  const pathIdx = domain.search(/[/?#]/);
  if (pathIdx !== -1) {
    domain = domain.slice(0, pathIdx);
  }
  const portIdx = domain.indexOf(':');
  if (portIdx !== -1) {
    domain = domain.slice(0, portIdx);
  }
  domain = domain.replace(/^\*\./, '').replace(/^\./, '');
  return domain;
}

/**
 * Checks whether a hostname matches any domain in `ownDomains` (exact match or subdomain).
 */
export function isOwnDomain(hostname: string, ownDomains?: string[]): boolean {
  if (!hostname || !ownDomains || ownDomains.length === 0) {
    return false;
  }
  const normalizedHost = hostname.trim().toLowerCase();
  return ownDomains.some((raw) => {
    const domain = normalizeDomain(raw);
    if (!domain) return false;
    return normalizedHost === domain || normalizedHost.endsWith(`.${domain}`);
  });
}

/**
 * Recursively decodes double-encoded sequences (`%2520`, `%252520`, etc.) up to a safe cap.
 */
export function decodeDoubleEncoded(rawValue: string): string {
  let current = rawValue;
  let rounds = 0;
  while (DOUBLE_ENCODED_REGEX.test(current) && rounds < MAX_DECODE_ROUNDS) {
    const next = safeDecodePercent(current);
    if (next === current) break;
    current = next;
    rounds++;
  }
  return safeDecodeQueryComponent(current);
}

/**
 * Auto-fixes a pre-parsed URL according to UTM hygiene best practices:
 * - Trims surrounding whitespace
 * - Moves misplaced `#fragment` UTMs before `#`
 * - Replaces duplicate `?` with `&`
 * - Removes UTMs on internal domains (`config.ownDomains`)
 * - Lowercases UTM keys & values
 * - Deduplicates repeated UTM keys (keeps first occurrence)
 * - Removes empty UTM parameters
 * - Decodes double-encoded characters
 * - Replaces whitespace with `_` or `-` (while preserving GA4-valid `social-media` / `social-network`)
 * - Leaves non-UTM query parameters (e.g. `gclid`, `fbclid`) and URL path casing intact
 */
export function fixParsedUrl(parsed: ParsedUrl, config?: UtmConfig): FixResult {
  if (!parsed.isValid) {
    return {
      originalUrl: parsed.rawUrl,
      fixedUrl: null,
      changed: false,
      changes: [],
    };
  }

  const changes: string[] = [];
  const defaultSep = config?.whitespaceReplacement ?? '_';

  if (parsed.hadSurroundingWhitespace) {
    changes.push('Trimmed leading/trailing whitespace from URL.');
  }

  if (parsed.hasHashBeforeUtm) {
    changes.push('Moved UTM parameters before the "#" URL fragment.');
  }

  if (parsed.hasDuplicateQuestionMark) {
    changes.push('Replaced duplicate "?" with "&" in query string.');
  }

  const stripInternalUtms = isOwnDomain(parsed.hostname, config?.ownDomains) && parsed.hasUtms;
  if (stripInternalUtms) {
    changes.push(`Removed UTM parameters from internal domain "${parsed.hostname}".`);
  }

  const rebuiltParams: string[] = [];
  const seenUtmKeys = new Set<string>();
  const reportedDuplicates = new Set<string>();

  for (const param of parsed.params) {
    if (!param.isUtm) {
      rebuiltParams.push(param.hasEquals ? `${param.rawKey}=${param.rawValue}` : param.rawKey);
      continue;
    }

    if (stripInternalUtms) {
      continue;
    }

    if (seenUtmKeys.has(param.canonicalKey)) {
      if (!reportedDuplicates.has(param.canonicalKey)) {
        reportedDuplicates.add(param.canonicalKey);
        changes.push(`Removed duplicate "${param.canonicalKey}" parameter.`);
      }
      continue;
    }
    seenUtmKeys.add(param.canonicalKey);

    if (param.key !== param.canonicalKey) {
      changes.push(`Lowercased UTM key "${param.key}" to "${param.canonicalKey}".`);
    }

    let value: string;
    if (param.isDoubleEncoded) {
      value = decodeDoubleEncoded(param.rawValue);
      changes.push(`Decoded double-encoded characters in "${param.canonicalKey}".`);
    } else {
      value = param.value;
    }

    const trimmed = value.trim();
    if (trimmed === '') {
      changes.push(`Removed empty UTM parameter "${param.canonicalKey}".`);
      continue;
    }

    if (trimmed !== value) {
      changes.push(`Trimmed surrounding whitespace in "${param.canonicalKey}".`);
    }

    let normalized = trimmed;
    if (normalized !== normalized.toLowerCase()) {
      normalized = normalized.toLowerCase();
      changes.push(`Lowercased "${param.canonicalKey}" value.`);
    }

    if (/\s/.test(normalized)) {
      // Preserve GA4 Organic Social compatibility: GA4 recognizes `social-media` and
      // `social-network` (hyphenated), but not `social_media` or `social_network`.
      const sep =
        param.canonicalKey === 'utm_medium' &&
        (normalized === 'social media' || normalized === 'social network')
          ? '-'
          : defaultSep;
      normalized = normalized.replace(/\s+/g, sep);
      changes.push(`Replaced whitespace in "${param.canonicalKey}" with "${sep}".`);
    }

    rebuiltParams.push(`${param.canonicalKey}=${encodeURIComponent(normalized)}`);
  }

  if (changes.length === 0) {
    return {
      originalUrl: parsed.rawUrl,
      fixedUrl: parsed.rawUrl,
      changed: false,
      changes: [],
    };
  }

  const queryString = rebuiltParams.join('&');
  const fixedUrl = `${parsed.baseUrl}${queryString ? `?${queryString}` : ''}${parsed.hash}`;

  return {
    originalUrl: parsed.rawUrl,
    fixedUrl,
    changed: fixedUrl !== parsed.rawUrl,
    changes,
  };
}

/**
 * Parses and auto-fixes a raw URL string.
 */
export function fixUrl(rawUrl: string, config?: UtmConfig): FixResult {
  return fixParsedUrl(parseUrl(rawUrl), config);
}

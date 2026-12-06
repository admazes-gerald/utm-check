import {
  STANDARD_UTM_PARAMS,
  type DoubleEncodedParam,
  type ParsedQueryParam,
  type ParsedUrl,
  type StandardUtmParam,
  type UtmParams,
} from './types';

const STANDARD_UTM_SET: ReadonlySet<string> = new Set<string>(STANDARD_UTM_PARAMS);

/** Matches double-encoded percent sequences such as `%2520`, `%252B`, `%252F`. */
const DOUBLE_ENCODED_REGEX = /%25[0-9a-fA-F]{2}/i;

/** Matches raw whitespace, `+`, `%20`, or `%09` in a raw query value. */
const RAW_WHITESPACE_REGEX = /[\s+]|%20|%09/i;

/** Matches any percent-encoded byte sequence for safe fallback decoding. */
const PERCENT_SEQUENCE_REGEX = /(?:%[0-9a-fA-F]{2})+/g;

/**
 * Safely decodes a query component (`+` -> space, valid `%XX` sequences -> UTF-8)
 * without ever throwing a `URIError` on malformed percent encodings such as `50%_off`.
 */
export function safeDecodeQueryComponent(raw: string): string {
  const plusAsSpace = raw.replace(/\+/g, ' ');
  try {
    return decodeURIComponent(plusAsSpace);
  } catch {
    // Decode only well-formed UTF-8 percent sequences; leave stray `%` intact.
    return plusAsSpace.replace(PERCENT_SEQUENCE_REGEX, (seq) => {
      try {
        return decodeURIComponent(seq);
      } catch {
        return seq;
      }
    });
  }
}

/**
 * Safely decodes a single URL percent-encoded string (without converting `+` to space).
 */
export function safeDecodePercent(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw.replace(PERCENT_SEQUENCE_REGEX, (seq) => {
      try {
        return decodeURIComponent(seq);
      } catch {
        return seq;
      }
    });
  }
}

function isUtmKey(key: string): boolean {
  return key.toLowerCase().startsWith('utm_');
}

function parseQueryString(query: string, fromHash: boolean): ParsedQueryParam[] {
  if (!query) {
    return [];
  }

  // Treat any duplicate `?` inside a query segment as `&` so parameters can still be recovered.
  const normalized = query.replace(/\?/g, '&');
  const segments = normalized.split('&');
  const results: ParsedQueryParam[] = [];

  for (const segment of segments) {
    if (segment === '') {
      continue;
    }

    const eqIdx = segment.indexOf('=');
    const hasEquals = eqIdx !== -1;
    const rawKey = hasEquals ? segment.slice(0, eqIdx) : segment;
    const rawValue = hasEquals ? segment.slice(eqIdx + 1) : '';

    const key = safeDecodeQueryComponent(rawKey);
    const canonicalKey = key.toLowerCase();
    const value = safeDecodeQueryComponent(rawValue);
    const isUtm = isUtmKey(key);
    const isStandardUtm = STANDARD_UTM_SET.has(canonicalKey);
    const isDoubleEncoded = DOUBLE_ENCODED_REGEX.test(rawValue);
    const hasWhitespace = RAW_WHITESPACE_REGEX.test(rawValue) || /\s/.test(value);

    results.push({
      key,
      canonicalKey,
      rawKey,
      value,
      rawValue,
      hasEquals,
      isUtm,
      isStandardUtm,
      fromHash,
      isDoubleEncoded,
      hasWhitespace,
    });
  }

  return results;
}

function buildInvalidResult(rawUrl: string, invalidReason: string, hadSurroundingWhitespace: boolean): ParsedUrl {
  return {
    rawUrl,
    isValid: false,
    invalidReason,
    hadSurroundingWhitespace,
    protocol: '',
    hostname: '',
    origin: '',
    pathname: '',
    baseUrl: '',
    hash: '',
    rawHash: '',
    params: [],
    utmParams: {},
    customUtmParams: {},
    hasUtms: false,
    hasHashBeforeUtm: false,
    hasDuplicateQuestionMark: false,
    duplicateUtmParams: {},
    doubleEncodedParams: [],
    uppercaseUtmKeys: [],
  };
}

/**
 * Parses an HTTP(S) URL and extracts UTM parameters while detecting real-world
 * structural edge cases without crashing:
 * - `#fragment` placed before `?utm_*`
 * - Duplicate `?` characters in the query string
 * - Duplicate `utm_*` keys
 * - Double-encoded characters (e.g. `%2520`)
 * - Malformed percent sequences (e.g. `50%_off`)
 */
export function parseUrl(rawUrl: string): ParsedUrl {
  const trimmed = rawUrl.trim();
  const hadSurroundingWhitespace = trimmed !== rawUrl;

  if (!trimmed) {
    return buildInvalidResult(rawUrl, 'URL is empty.', hadSurroundingWhitespace);
  }

  let urlObj: URL;
  try {
    urlObj = new URL(trimmed);
  } catch {
    const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
    const reason = hasScheme
      ? 'URL has malformed syntax and cannot be parsed.'
      : 'URL is missing an http:// or https:// protocol.';
    return buildInvalidResult(rawUrl, reason, hadSurroundingWhitespace);
  }

  if (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') {
    return buildInvalidResult(
      rawUrl,
      `Unsupported protocol "${urlObj.protocol}". Only http:// and https:// URLs are supported.`,
      hadSurroundingWhitespace,
    );
  }

  if (!urlObj.hostname) {
    return buildInvalidResult(rawUrl, 'URL is missing a hostname.', hadSurroundingWhitespace);
  }

  // Split the trimmed string directly (after `scheme://`) so raw spaces, `%20`, `+`,
  // duplicate `?`, and raw `#` fragments are preserved before WHATWG URL normalization.
  const schemeSepIdx = trimmed.indexOf('://');
  const afterSchemeIdx = schemeSepIdx === -1 ? 0 : schemeSepIdx + 3;

  const hashIdx = trimmed.indexOf('#', afterSchemeIdx);
  const beforeHash = hashIdx === -1 ? trimmed : trimmed.slice(0, hashIdx);
  const rawHash = hashIdx === -1 ? '' : trimmed.slice(hashIdx);
  const hashContent = hashIdx === -1 ? '' : trimmed.slice(hashIdx + 1);

  const queryIdx = beforeHash.indexOf('?', afterSchemeIdx);
  const baseUrl = queryIdx === -1 ? beforeHash : beforeHash.slice(0, queryIdx);
  const rawQuery = queryIdx === -1 ? '' : beforeHash.slice(queryIdx + 1);

  let hasDuplicateQuestionMark = rawQuery.includes('?');
  const params: ParsedQueryParam[] = parseQueryString(rawQuery, false);

  // Inspect fragment for misplaced UTM parameters (`#section?utm_*` or `#utm_*=...`).
  let hasHashBeforeUtm = false;
  let cleanHash = rawHash;

  if (hashContent) {
    const hashQueryIdx = hashContent.indexOf('?');
    if (hashQueryIdx !== -1) {
      const hashPrefix = hashContent.slice(0, hashQueryIdx);
      const hashQuery = hashContent.slice(hashQueryIdx + 1);
      const hashParams = parseQueryString(hashQuery, true);
      const hasUtmInHash = hashParams.some((p) => p.isUtm);

      if (hasUtmInHash) {
        hasHashBeforeUtm = true;
        if (hashQuery.includes('?')) {
          hasDuplicateQuestionMark = true;
        }

        // Preserve any non-UTM SPA route params inside the hash while lifting UTMs out.
        const remainingHashSegments: string[] = [];
        for (const p of hashParams) {
          if (p.isUtm) {
            params.push(p);
          } else {
            remainingHashSegments.push(
              p.hasEquals ? `${p.rawKey}=${p.rawValue}` : p.rawKey,
            );
          }
        }

        const rebuiltHashQuery = remainingHashSegments.join('&');
        if (hashPrefix && rebuiltHashQuery) {
          cleanHash = `#${hashPrefix}?${rebuiltHashQuery}`;
        } else if (hashPrefix) {
          cleanHash = `#${hashPrefix}`;
        } else if (rebuiltHashQuery) {
          cleanHash = `#?${rebuiltHashQuery}`;
        } else {
          cleanHash = '';
        }
      }
    } else {
      // Handle `#utm_source=google&utm_medium=cpc` or `#section&utm_source=google` (no `?`).
      const segments = hashContent.split('&').filter((s) => s !== '');
      const utmSegments: string[] = [];
      const nonUtmSegments: string[] = [];

      for (const seg of segments) {
        const eqIdx = seg.indexOf('=');
        const keyCandidate = eqIdx === -1 ? '' : safeDecodeQueryComponent(seg.slice(0, eqIdx));
        if (eqIdx !== -1 && isUtmKey(keyCandidate)) {
          utmSegments.push(seg);
        } else {
          nonUtmSegments.push(seg);
        }
      }

      if (utmSegments.length > 0) {
        hasHashBeforeUtm = true;
        const hashUtmParams = parseQueryString(utmSegments.join('&'), true);
        params.push(...hashUtmParams);
        cleanHash = nonUtmSegments.length > 0 ? `#${nonUtmSegments.join('&')}` : '';
      }
    }
  }

  // Aggregate UTM parameters, duplicates, double-encodings, and non-lowercase keys.
  const utmParams: UtmParams = {};
  const customUtmParams: Record<string, string> = {};
  const utmOccurrences = new Map<string, string[]>();
  const doubleEncodedParams: DoubleEncodedParam[] = [];
  const uppercaseUtmKeySet = new Set<string>();

  for (const param of params) {
    if (!param.isUtm) {
      continue;
    }

    if (param.key !== param.canonicalKey) {
      uppercaseUtmKeySet.add(param.key);
    }

    const existing = utmOccurrences.get(param.canonicalKey);
    if (existing) {
      existing.push(param.value);
    } else {
      utmOccurrences.set(param.canonicalKey, [param.value]);
      if (param.isStandardUtm) {
        utmParams[param.canonicalKey as StandardUtmParam] = param.value;
      } else {
        customUtmParams[param.canonicalKey] = param.value;
      }
    }

    if (param.isDoubleEncoded) {
      doubleEncodedParams.push({
        param: param.canonicalKey,
        rawValue: param.rawValue,
        decodedValue: param.value,
      });
    }
  }

  const duplicateUtmParams: Record<string, string[]> = {};
  for (const [key, values] of utmOccurrences.entries()) {
    if (values.length > 1) {
      duplicateUtmParams[key] = values;
    }
  }

  return {
    rawUrl,
    isValid: true,
    hadSurroundingWhitespace,
    protocol: urlObj.protocol,
    hostname: urlObj.hostname.toLowerCase(),
    origin: urlObj.origin,
    pathname: urlObj.pathname,
    baseUrl,
    hash: cleanHash,
    rawHash,
    params,
    utmParams,
    customUtmParams,
    hasUtms: utmOccurrences.size > 0,
    hasHashBeforeUtm,
    hasDuplicateQuestionMark,
    duplicateUtmParams,
    doubleEncodedParams,
    uppercaseUtmKeys: Array.from(uppercaseUtmKeySet),
  };
}

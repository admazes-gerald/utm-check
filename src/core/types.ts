/**
 * Standard Google Analytics 4 UTM parameter names.
 */
export const STANDARD_UTM_PARAMS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'utm_source_platform',
  'utm_creative_format',
  'utm_marketing_tactic',
] as const;

export type StandardUtmParam = (typeof STANDARD_UTM_PARAMS)[number];

/**
 * Default required UTM parameters when not overridden in configuration.
 */
export const DEFAULT_REQUIRED_PARAMS: readonly StandardUtmParam[] = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
] as const;

/**
 * Map of standard UTM parameters extracted from a URL.
 */
export type UtmParams = Partial<Record<StandardUtmParam, string>>;

/**
 * A single parsed query parameter occurrence, retaining raw representation
 * for accurate structural and encoding diagnostics.
 */
export interface ParsedQueryParam {
  /** Decoded parameter key. */
  key: string;
  /** Lowercased canonical key (useful for case-insensitive UTM matching). */
  canonicalKey: string;
  /** Raw parameter key as it appeared in the URL. */
  rawKey: string;
  /** Decoded parameter value. */
  value: string;
  /** Raw parameter value as it appeared in the URL. */
  rawValue: string;
  /** Whether an `=` separator was present in the raw parameter segment. */
  hasEquals: boolean;
  /** Whether the key starts with `utm_` (case-insensitive). */
  isUtm: boolean;
  /** Whether the canonical key is one of the standard GA4 UTM parameters. */
  isStandardUtm: boolean;
  /** Whether this parameter was recovered from after a `#` fragment. */
  fromHash: boolean;
  /** Whether the raw value contains double-encoded sequences such as `%2520`. */
  isDoubleEncoded: boolean;
  /** Whether the value contains raw whitespace, `%20`, `%09`, or `+`. */
  hasWhitespace: boolean;
}

/**
 * Details of a double-encoded UTM parameter detected during parsing.
 */
export interface DoubleEncodedParam {
  param: string;
  rawValue: string;
  decodedValue: string;
}

/**
 * Result of parsing a URL and extracting UTM parameters and structural anomalies.
 */
export interface ParsedUrl {
  /** Original input string passed to `parseUrl`. */
  rawUrl: string;
  /** Whether the URL is a valid `http://` or `https://` URL. */
  isValid: boolean;
  /** Reason the URL failed validation, when `isValid` is false. */
  invalidReason?: string;
  /** Whether the original input had leading or trailing whitespace. */
  hadSurroundingWhitespace: boolean;
  /** URL protocol (e.g. `https:`), empty when invalid. */
  protocol: string;
  /** Lowercased hostname (e.g. `example.com`), empty when invalid. */
  hostname: string;
  /** Origin (e.g. `https://example.com`), empty when invalid. */
  origin: string;
  /** URL pathname (e.g. `/landing`), empty when invalid. */
  pathname: string;
  /** Base URL before query string and fragment (preserves original trailing slash). */
  baseUrl: string;
  /** Hash fragment with leading `#` (cleaned of misplaced UTM params when applicable). */
  hash: string;
  /** Raw hash fragment as originally present in the URL. */
  rawHash: string;
  /** All parsed query parameters in order of appearance (including misplaced hash UTMs). */
  params: ParsedQueryParam[];
  /** Standard UTM parameter values (first occurrence wins when duplicated). */
  utmParams: UtmParams;
  /** Any non-standard `utm_*` parameters extracted from the URL. */
  customUtmParams: Record<string, string>;
  /** True if at least one `utm_*` parameter was found in the URL. */
  hasUtms: boolean;
  /** True if `#fragment` appeared before `?utm_*` (or UTMs were placed inside `#`). */
  hasHashBeforeUtm: boolean;
  /** True if multiple `?` characters appeared in the query string. */
  hasDuplicateQuestionMark: boolean;
  /** Map of duplicated `utm_*` canonical keys to all observed values. */
  duplicateUtmParams: Record<string, string[]>;
  /** List of `utm_*` parameters containing double-encoded percent sequences. */
  doubleEncodedParams: DoubleEncodedParam[];
  /** Non-lowercase `utm_*` parameter keys observed (e.g. `UTM_SOURCE`). */
  uppercaseUtmKeys: string[];
}

/**
 * GA4 source category classifications from Google's Default Channel Grouping source list.
 */
export type GA4SourceCategory = 'shopping' | 'search' | 'social' | 'video';

/**
 * All 19 official GA4 Default Channel Groupings (including Unassigned fallback).
 */
export type GA4Channel =
  | 'Cross-network'
  | 'Paid Shopping'
  | 'Paid Search'
  | 'Paid Social'
  | 'Paid Video'
  | 'Display'
  | 'Paid Other'
  | 'Organic Shopping'
  | 'Organic Social'
  | 'Organic Video'
  | 'Organic Search'
  | 'Email'
  | 'Affiliates'
  | 'Audio'
  | 'SMS'
  | 'Mobile Push Notifications'
  | 'Referral'
  | 'Direct'
  | 'Unassigned';

/**
 * Result of classifying UTM parameters into a GA4 Default Channel Grouping.
 */
export interface GA4ChannelResult {
  /** Predicted GA4 Default Channel Grouping name. */
  channel: GA4Channel;
  /** Human-readable explanation of which GA4 rule matched. */
  matchedRule: string;
  /** Actionable guidance when the channel resolves to `Unassigned` (or a risky mismatch). */
  fixHint?: string;
}

/**
 * Severity level for a lint diagnostic.
 */
export type LintSeverity = 'error' | 'warning';

/**
 * Machine-readable lint rule codes.
 */
export type LintIssueCode =
  | 'INVALID_URL'
  | 'HASH_BEFORE_UTM'
  | 'DUPLICATE_QUESTION_MARK'
  | 'DUPLICATE_PARAM'
  | 'INTERNAL_DOMAIN_UTM'
  | 'MISSING_REQUIRED_PARAM'
  | 'EMPTY_PARAM_VALUE'
  | 'DOUBLE_ENCODED_VALUE'
  | 'UPPERCASE_DETECTED'
  | 'WHITESPACE_DETECTED'
  | 'DISALLOWED_VALUE'
  | 'GA4_UNASSIGNED_RISK';

/**
 * A single lint diagnostic produced for a URL.
 */
export interface LintIssue {
  code: LintIssueCode;
  severity: LintSeverity;
  param?: string;
  message: string;
  suggestion?: string;
}

/**
 * Optional team governance configuration (`utm.config.json` / `utm.config.yaml`).
 */
export interface UtmConfig {
  /** Domains owned by your site; UTMs pointing to these domains trigger `INTERNAL_DOMAIN_UTM`. */
  ownDomains?: string[];
  /** Required UTM parameters. Defaults to `['utm_source', 'utm_medium', 'utm_campaign']`. */
  requiredParams?: StandardUtmParam[];
  /** Optional allowlist of permitted `utm_source` values. */
  allowedSources?: string[];
  /** Optional allowlist of permitted `utm_medium` values. */
  allowedMediums?: string[];
  /** Optional allowlist of permitted `utm_campaign` values. */
  allowedCampaigns?: string[];
  /** Preferred separator when auto-fixing whitespace in UTM values. Defaults to `'_'`. */
  whitespaceReplacement?: '_' | '-';
}

/**
 * Result of auto-fixing a URL.
 */
export interface FixResult {
  /** Original URL string. */
  originalUrl: string;
  /** Auto-fixed URL string, or `null` when the input URL is invalid. */
  fixedUrl: string | null;
  /** True when at least one fix transformation was applied. */
  changed: boolean;
  /** Human-readable descriptions of each fix applied. */
  changes: string[];
}

/**
 * Complete result of linting and classifying a URL.
 */
export interface LintResult {
  /** Original input URL string. */
  url: string;
  /** True when the input is a syntactically valid `http(s)` URL. */
  valid: boolean;
  /** True when zero `error`-level issues were reported. */
  ok: boolean;
  /** Detailed parse result including structural anomalies. */
  parsed: ParsedUrl;
  /** Standard UTM parameter values extracted from the URL. */
  utms: UtmParams;
  /** Predicted GA4 Default Channel Grouping, or `null` if the URL is invalid. */
  ga4: GA4ChannelResult | null;
  /** All lint issues sorted with errors before warnings. */
  issues: LintIssue[];
  /** Number of `error`-level issues. */
  errorCount: number;
  /** Number of `warning`-level issues. */
  warningCount: number;
  /** Auto-fixed URL suggestion, or `null` if the URL is invalid. */
  fixedUrl: string | null;
  /** Descriptions of transformations applied to produce `fixedUrl`. */
  fixesApplied: string[];
}

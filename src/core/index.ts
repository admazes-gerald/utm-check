export {
  DEFAULT_REQUIRED_PARAMS,
  STANDARD_UTM_PARAMS,
  type DoubleEncodedParam,
  type FixResult,
  type GA4Channel,
  type GA4ChannelResult,
  type GA4SourceCategory,
  type LintIssue,
  type LintIssueCode,
  type LintResult,
  type LintSeverity,
  type ParsedQueryParam,
  type ParsedUrl,
  type StandardUtmParam,
  type UtmConfig,
  type UtmParams,
} from './types';

export { parseUrl, safeDecodePercent, safeDecodeQueryComponent } from './parser';

export {
  GA4_SEARCH_SOURCES,
  GA4_SHOPPING_SOURCES,
  GA4_SOCIAL_SOURCES,
  GA4_VIDEO_SOURCES,
  getGA4SourceCategory,
  isSearchSource,
  isShoppingSource,
  isSocialSource,
  isVideoSource,
  normalizeGA4Source,
} from './ga4-sources';

export { classifyGA4Channel } from './ga4-channels';

export { fixParsedUrl, fixUrl, isOwnDomain, normalizeDomain } from './fixer';

export { lintUrl } from './linter';

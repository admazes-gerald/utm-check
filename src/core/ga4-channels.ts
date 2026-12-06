import {
  isSearchSource,
  isShoppingSource,
  isSocialSource,
  isVideoSource,
} from './ga4-sources';
import type { GA4ChannelResult, UtmParams } from './types';

/** Official GA4 regex identifying paid traffic mediums. */
const PAID_MEDIUM_REGEX = /^(.*cp.*|ppc|retargeting|paid.*)$/;

/** Official GA4 regex identifying shopping campaign names (`eshop`, `shop`, `shopping`, excluding words like `workshop`). */
const SHOPPING_CAMPAIGN_REGEX = /^(.*(([^a-df-z]|^)shop|shopping).*)$/;

const DISPLAY_MEDIUMS: ReadonlySet<string> = new Set([
  'display',
  'banner',
  'expandable',
  'interstitial',
  'cpm',
]);

const ORGANIC_SOCIAL_MEDIUMS: ReadonlySet<string> = new Set([
  'social',
  'social-network',
  'social-media',
  'sm',
  'social network',
  'social media',
]);

const EMAIL_VALUES: ReadonlySet<string> = new Set([
  'email',
  'e-mail',
  'e_mail',
  'e mail',
]);

const REFERRAL_MEDIUMS: ReadonlySet<string> = new Set([
  'referral',
  'app',
  'link',
]);

/**
 * Generates an actionable fix hint when a UTM combination falls into GA4 `Unassigned`.
 */
function buildUnassignedFixHint(rawSource: string, rawMedium: string): string {
  const source = rawSource.trim().toLowerCase();
  const medium = rawMedium.trim().toLowerCase();

  // Case 1: utm_source is missing or only utm_source is set without utm_medium.
  if (!medium && source) {
    if (source === 'meta' || source === 'meta_ads' || source === 'fb_ads') {
      return `utm_source "${rawSource}" is not in GA4's built-in social list and utm_medium is missing. Use utm_source="facebook" (or "instagram") with utm_medium="paid_social" or "cpc" for Paid Social, or utm_medium="social" for Organic Social.`;
    }
    if (/(newsletter|mail|klaviyo|mailchimp|hubspot|sendgrid|braze|iterable|edm)/.test(source)) {
      return `utm_medium is missing and utm_source "${rawSource}" is not recognized as Email by GA4. Add utm_medium="email" to map to Email.`;
    }
    return `utm_medium is missing and utm_source "${rawSource}" does not match a built-in GA4 source category. Add a standard utm_medium such as "cpc", "email", "referral", "display", or "social".`;
  }

  const isMetaAlias =
    source === 'meta' || source === 'meta_ads' || source === 'fb_ads' || source === 'ig_ads';
  const metaSourceNote = isMetaAlias
    ? ` Note: GA4 does not recognize utm_source "${rawSource}" as a social platform — use "facebook" or "instagram" instead.`
    : '';

  // Case 2: Medium contains "paid" not at the beginning (e.g. "social_paid" instead of "paid_social").
  if (medium.includes('paid') && !medium.startsWith('paid')) {
    return `Your utm_medium "${rawMedium}" contains "paid", but GA4's paid regex requires it to start with "paid" (e.g., "paid_social", "paid_search", or "paid") or use "cpc".${metaSourceNote}`;
  }

  // Case 3: Common Meta / Facebook / Instagram ad medium traps.
  if (isMetaAlias || /(^|_|-)(fb|ig|insta|meta)(_|-)?ads?$/.test(medium)) {
    return `Your utm_medium "${rawMedium}" is not recognized by GA4. Change it to "paid_social" or "cpc" to map to Paid Social.${metaSourceNote}`;
  }

  // Case 4: Common email-like mediums.
  if (/(newsletter|mail|edm|eblast|blast|drip|crm|promo_email|digest)/.test(medium)) {
    return `Your utm_medium "${rawMedium}" is not recognized by GA4. Change utm_medium to "email" to map to Email.`;
  }

  // Case 5: Plural "affiliates" or partner/influencer mediums.
  if (/(^affiliates?$|^aff$|influencer|creator)/.test(medium)) {
    return `Your utm_medium "${rawMedium}" is not recognized by GA4. Change utm_medium to singular "affiliate" to map to Affiliates.`;
  }

  // Case 6: Social-like mediums with underscores or custom names (e.g. "social_media", "organic_social", "post", "story").
  if (/(social|post|story|reel|bio|feed|community)/.test(medium)) {
    return `Your utm_medium "${rawMedium}" is not recognized by GA4. Use "social" or "social-media" for Organic Social, or "paid_social" / "cpc" (with a recognized social source) for Paid Social.`;
  }

  // Case 7: Ad / sponsored / boosted / SEM mediums.
  if (/(^ads?$|_ad$|_ads$|-ad$|-ads$|sem|sea|sponsor|boost|promoted|remarket)/.test(medium)) {
    return `Your utm_medium "${rawMedium}" is not recognized by GA4. Change it to "cpc", "ppc", "paid_social", "display", or a value starting with "paid" so GA4 classifies it as paid traffic.`;
  }

  // Case 8: SMS / text messaging mediums.
  if (/(^text$|text_?msg|mms|whatsapp|messaging)/.test(medium)) {
    return `Your utm_medium "${rawMedium}" is not recognized by GA4. Change utm_medium to "sms" to map to SMS.`;
  }

  // Case 9: Podcast / radio / audio mediums.
  if (/(podcast|radio|spotify|sound)/.test(medium)) {
    return `Your utm_medium "${rawMedium}" is not recognized by GA4. Change utm_medium to "audio" to map to Audio.`;
  }

  // Case 10: Partner / blog / PR / QR / offline / PDF mediums.
  if (/(partner|blog|press|pr|qr|pdf|ebook|webinar|event|offline|print|flyer)/.test(medium)) {
    return `Your utm_medium "${rawMedium}" is not recognized by GA4 Default Channel Grouping. Use utm_medium="referral" to map to Referral, or configure a GA4 Custom Channel Group for "${rawMedium}".`;
  }

  return `Your utm_medium "${rawMedium}" is not recognized by GA4. Use a GA4-compatible medium such as "cpc", "paid_social", "display", "organic", "social", "email", "affiliate", "audio", "sms", "push", or "referral".`;
}

/**
 * Classifies manual UTM parameters according to Google's official GA4
 * Default Channel Grouping evaluation order (19 rules, case-insensitive).
 */
export function classifyGA4Channel(params: UtmParams): GA4ChannelResult {
  const rawSource = params.utm_source?.trim() ?? '';
  const rawMedium = params.utm_medium?.trim() ?? '';
  const rawCampaign = params.utm_campaign?.trim() ?? '';

  const source = rawSource.toLowerCase();
  const medium = rawMedium.toLowerCase();
  const campaign = rawCampaign.toLowerCase();

  const isPaidMedium = medium !== '' && PAID_MEDIUM_REGEX.test(medium);
  const shoppingSourceMatch = isShoppingSource(source);
  const shoppingCampaignMatch = campaign !== '' && SHOPPING_CAMPAIGN_REGEX.test(campaign);
  const searchSourceMatch = isSearchSource(source);
  const socialSourceMatch = isSocialSource(source);
  const videoSourceMatch = isVideoSource(source);

  // 1. Cross-network
  if (campaign.includes('cross-network')) {
    return {
      channel: 'Cross-network',
      matchedRule: `utm_campaign "${rawCampaign}" contains "cross-network".`,
    };
  }

  // 2. Paid Shopping
  if ((shoppingSourceMatch || shoppingCampaignMatch) && isPaidMedium) {
    const shoppingReason = shoppingSourceMatch
      ? `utm_source "${rawSource}" matches GA4 Shopping sources`
      : `utm_campaign "${rawCampaign}" matches GA4 shopping pattern`;
    return {
      channel: 'Paid Shopping',
      matchedRule: `${shoppingReason} and utm_medium "${rawMedium}" matches paid medium pattern.`,
    };
  }

  // 3. Paid Search
  if (searchSourceMatch && isPaidMedium) {
    return {
      channel: 'Paid Search',
      matchedRule: `utm_source "${rawSource}" matches GA4 Search sources and utm_medium "${rawMedium}" matches paid medium pattern.`,
    };
  }

  // 4. Paid Social
  if (socialSourceMatch && isPaidMedium) {
    return {
      channel: 'Paid Social',
      matchedRule: `utm_source "${rawSource}" matches GA4 Social sources and utm_medium "${rawMedium}" matches paid medium pattern.`,
    };
  }

  // 5. Paid Video
  if (videoSourceMatch && isPaidMedium) {
    return {
      channel: 'Paid Video',
      matchedRule: `utm_source "${rawSource}" matches GA4 Video sources and utm_medium "${rawMedium}" matches paid medium pattern.`,
    };
  }

  // 6. Display
  if (DISPLAY_MEDIUMS.has(medium)) {
    return {
      channel: 'Display',
      matchedRule: `utm_medium "${rawMedium}" is in GA4 Display mediums (display, banner, expandable, interstitial, cpm).`,
    };
  }

  // 7. Paid Other
  if (isPaidMedium) {
    return {
      channel: 'Paid Other',
      matchedRule: `utm_medium "${rawMedium}" matches paid medium pattern, and utm_source "${rawSource || '(not set)'}" is not in GA4 Shopping, Search, Social, or Video source lists.`,
    };
  }

  // 8. Organic Shopping
  if (shoppingSourceMatch || shoppingCampaignMatch) {
    const reason = shoppingSourceMatch
      ? `utm_source "${rawSource}" matches GA4 Shopping sources.`
      : `utm_campaign "${rawCampaign}" matches GA4 shopping pattern.`;
    return {
      channel: 'Organic Shopping',
      matchedRule: reason,
    };
  }

  // 9. Organic Social
  if (socialSourceMatch || ORGANIC_SOCIAL_MEDIUMS.has(medium)) {
    const reason = socialSourceMatch
      ? `utm_source "${rawSource}" matches GA4 Social sources.`
      : `utm_medium "${rawMedium}" is in GA4 Organic Social mediums.`;
    return {
      channel: 'Organic Social',
      matchedRule: reason,
    };
  }

  // 10. Organic Video
  if (videoSourceMatch || medium.includes('video')) {
    const reason = videoSourceMatch
      ? `utm_source "${rawSource}" matches GA4 Video sources.`
      : `utm_medium "${rawMedium}" contains "video".`;
    return {
      channel: 'Organic Video',
      matchedRule: reason,
    };
  }

  // 11. Organic Search
  if (searchSourceMatch || medium === 'organic') {
    const reason = searchSourceMatch
      ? `utm_source "${rawSource}" matches GA4 Search sources.`
      : `utm_medium "${rawMedium}" equals "organic".`;
    return {
      channel: 'Organic Search',
      matchedRule: reason,
    };
  }

  // 12. Email
  if (EMAIL_VALUES.has(source) || EMAIL_VALUES.has(medium)) {
    const reason = EMAIL_VALUES.has(medium)
      ? `utm_medium "${rawMedium}" matches GA4 Email values (email, e-mail, e_mail, e mail).`
      : `utm_source "${rawSource}" matches GA4 Email values (email, e-mail, e_mail, e mail).`;
    return {
      channel: 'Email',
      matchedRule: reason,
    };
  }

  // 13. Affiliates
  if (medium === 'affiliate') {
    return {
      channel: 'Affiliates',
      matchedRule: `utm_medium "${rawMedium}" equals "affiliate".`,
    };
  }

  // 14. Audio
  if (medium === 'audio') {
    return {
      channel: 'Audio',
      matchedRule: `utm_medium "${rawMedium}" equals "audio".`,
    };
  }

  // 15. SMS
  if (source === 'sms' || medium === 'sms') {
    const reason =
      medium === 'sms'
        ? `utm_medium "${rawMedium}" equals "sms".`
        : `utm_source "${rawSource}" equals "sms".`;
    return {
      channel: 'SMS',
      matchedRule: reason,
    };
  }

  // 16. Mobile Push Notifications
  if (
    medium.endsWith('push') ||
    medium.includes('mobile') ||
    medium.includes('notification')
  ) {
    let condition: string;
    if (medium.endsWith('push')) {
      condition = 'ends with "push"';
    } else if (medium.includes('mobile')) {
      condition = 'contains "mobile"';
    } else {
      condition = 'contains "notification"';
    }
    return {
      channel: 'Mobile Push Notifications',
      matchedRule: `utm_medium "${rawMedium}" ${condition}.`,
    };
  }

  // 17. Referral
  if (REFERRAL_MEDIUMS.has(medium)) {
    return {
      channel: 'Referral',
      matchedRule: `utm_medium "${rawMedium}" is in GA4 Referral mediums (referral, app, link).`,
    };
  }

  // 18. Direct
  const isNoSourceOrMedium = !source && !medium;
  const isExplicitDirect =
    source === '(direct)' &&
    (medium === '(none)' || medium === '(not set)' || medium === '');
  if (isNoSourceOrMedium || isExplicitDirect) {
    return {
      channel: 'Direct',
      matchedRule: isExplicitDirect
        ? `utm_source is "${rawSource}" and utm_medium is "${rawMedium || '(none)'}".`
        : 'No utm_source and no utm_medium are present.',
    };
  }

  // 19. Unassigned
  return {
    channel: 'Unassigned',
    matchedRule: `UTM combination (utm_source="${rawSource || '(not set)'}", utm_medium="${rawMedium || '(not set)'}") matched none of GA4's Default Channel Grouping rules.`,
    fixHint: buildUnassignedFixHint(rawSource, rawMedium),
  };
}

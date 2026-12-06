import { describe, expect, it } from 'vitest';
import { classifyGA4Channel, getGA4SourceCategory } from '../src/core';

describe('classifyGA4Channel — all 19 GA4 Default Channel Groupings', () => {
  it('1. classifies Cross-network when utm_campaign contains "cross-network"', () => {
    const res = classifyGA4Channel({
      utm_source: 'google',
      utm_medium: 'cpc',
      utm_campaign: 'pmax_cross-network_q2',
    });
    expect(res.channel).toBe('Cross-network');
    expect(res.matchedRule).toContain('cross-network');
  });

  it('2. classifies Paid Shopping via GA4 Shopping source + paid medium', () => {
    const res = classifyGA4Channel({
      utm_source: 'amazon',
      utm_medium: 'cpc',
      utm_campaign: 'q4_promo',
    });
    expect(res.channel).toBe('Paid Shopping');
  });

  it('2b. classifies Paid Shopping via shopping campaign regex + paid medium', () => {
    expect(
      classifyGA4Channel({
        utm_source: 'google',
        utm_medium: 'paid_shopping',
        utm_campaign: 'spring_shopping_2026',
      }).channel,
    ).toBe('Paid Shopping');

    expect(
      classifyGA4Channel({
        utm_source: 'custom_partner',
        utm_medium: 'ppc',
        utm_campaign: 'eshop_launch',
      }).channel,
    ).toBe('Paid Shopping');

    expect(
      classifyGA4Channel({
        utm_source: 'custom_partner',
        utm_medium: 'retargeting',
        utm_campaign: 'shop_now',
      }).channel,
    ).toBe('Paid Shopping');
  });

  it('2c. does NOT misclassify "workshop" or "photoshop" campaigns as Shopping', () => {
    expect(
      classifyGA4Channel({
        utm_source: 'google',
        utm_medium: 'cpc',
        utm_campaign: 'design_workshop',
      }).channel,
    ).toBe('Paid Search');

    expect(
      classifyGA4Channel({
        utm_source: 'custom_site',
        utm_medium: 'referral',
        utm_campaign: 'photoshop_guide',
      }).channel,
    ).toBe('Referral');
  });

  it('3. classifies Paid Search via GA4 Search source + paid medium', () => {
    expect(
      classifyGA4Channel({
        utm_source: 'google',
        utm_medium: 'cpc',
        utm_campaign: 'brand_terms',
      }).channel,
    ).toBe('Paid Search');

    expect(
      classifyGA4Channel({
        utm_source: 'bing',
        utm_medium: 'ppc',
      }).channel,
    ).toBe('Paid Search');

    expect(
      classifyGA4Channel({
        utm_source: 'www.google.co.uk',
        utm_medium: 'paid_search',
      }).channel,
    ).toBe('Paid Search');
  });

  it('4. classifies Paid Social via GA4 Social source + paid medium', () => {
    expect(
      classifyGA4Channel({
        utm_source: 'facebook',
        utm_medium: 'paid_social',
        utm_campaign: 'retarget_cart',
      }).channel,
    ).toBe('Paid Social');

    expect(
      classifyGA4Channel({
        utm_source: 'instagram',
        utm_medium: 'cpc',
      }).channel,
    ).toBe('Paid Social');

    expect(
      classifyGA4Channel({
        utm_source: 'linkedin',
        utm_medium: 'retargeting',
      }).channel,
    ).toBe('Paid Social');

    expect(
      classifyGA4Channel({
        utm_source: 'm.facebook.com',
        utm_medium: 'cpm',
      }).channel,
    ).toBe('Paid Social');
  });

  it('5. classifies Paid Video via GA4 Video source + paid medium', () => {
    expect(
      classifyGA4Channel({
        utm_source: 'youtube',
        utm_medium: 'cpv',
        utm_campaign: 'brand_film',
      }).channel,
    ).toBe('Paid Video');

    expect(
      classifyGA4Channel({
        utm_source: 'tiktok',
        utm_medium: 'paid_video',
      }).channel,
    ).toBe('Paid Video');

    expect(
      classifyGA4Channel({
        utm_source: 'vimeo',
        utm_medium: 'cpc',
      }).channel,
    ).toBe('Paid Video');
  });

  it('6. classifies Display for display, banner, expandable, interstitial, and cpm (non-categorized source)', () => {
    for (const medium of ['display', 'banner', 'expandable', 'interstitial', 'cpm']) {
      expect(
        classifyGA4Channel({
          utm_source: 'nytimes',
          utm_medium: medium,
        }).channel,
      ).toBe('Display');
    }

    // Display overrides Organic Search when source is google and medium is display
    expect(
      classifyGA4Channel({
        utm_source: 'google',
        utm_medium: 'display',
      }).channel,
    ).toBe('Display');
  });

  it('7. classifies Paid Other for paid medium with unrecognized source', () => {
    expect(
      classifyGA4Channel({
        utm_source: 'taboola',
        utm_medium: 'cpc',
      }).channel,
    ).toBe('Paid Other');

    // Famous GA4 trap: "meta" is not on Google's official social source list
    expect(
      classifyGA4Channel({
        utm_source: 'meta',
        utm_medium: 'paid_social',
      }).channel,
    ).toBe('Paid Other');
  });

  it('8. classifies Organic Shopping via Shopping source or shopping campaign regex', () => {
    expect(
      classifyGA4Channel({
        utm_source: 'etsy',
        utm_medium: 'referral',
      }).channel,
    ).toBe('Organic Shopping');

    expect(
      classifyGA4Channel({
        utm_source: 'partner_blog',
        utm_medium: 'referral',
        utm_campaign: 'holiday_shopping',
      }).channel,
    ).toBe('Organic Shopping');

    expect(
      classifyGA4Channel({
        utm_source: 'shopping.google.com',
        utm_medium: 'organic',
      }).channel,
    ).toBe('Organic Shopping');
  });

  it('9. classifies Organic Social via GA4 Social source or social mediums', () => {
    expect(
      classifyGA4Channel({
        utm_source: 'linkedin',
        utm_medium: 'organic',
      }).channel,
    ).toBe('Organic Social');

    for (const medium of [
      'social',
      'social-network',
      'social-media',
      'sm',
      'social network',
      'social media',
    ]) {
      expect(
        classifyGA4Channel({
          utm_source: 'custom_community',
          utm_medium: medium,
        }).channel,
      ).toBe('Organic Social');
    }
  });

  it('10. classifies Organic Video via GA4 Video source or medium containing "video"', () => {
    expect(
      classifyGA4Channel({
        utm_source: 'youtube',
        utm_medium: 'organic',
      }).channel,
    ).toBe('Organic Video');

    expect(
      classifyGA4Channel({
        utm_source: 'partner_site',
        utm_medium: 'embedded_video',
      }).channel,
    ).toBe('Organic Video');
  });

  it('11. classifies Organic Search via GA4 Search source or medium "organic"', () => {
    expect(
      classifyGA4Channel({
        utm_source: 'duckduckgo',
      }).channel,
    ).toBe('Organic Search');

    expect(
      classifyGA4Channel({
        utm_source: 'custom_search_engine',
        utm_medium: 'organic',
      }).channel,
    ).toBe('Organic Search');
  });

  it('12. classifies Email via source or medium matching email variants', () => {
    for (const value of ['email', 'e-mail', 'e_mail', 'e mail']) {
      expect(
        classifyGA4Channel({
          utm_source: 'klaviyo',
          utm_medium: value,
        }).channel,
      ).toBe('Email');

      expect(
        classifyGA4Channel({
          utm_source: value,
          utm_medium: 'newsletter',
        }).channel,
      ).toBe('Email');
    }
  });

  it('13. classifies Affiliates when utm_medium is "affiliate" (and flags plural "affiliates" as Unassigned)', () => {
    expect(
      classifyGA4Channel({
        utm_source: 'impact',
        utm_medium: 'affiliate',
      }).channel,
    ).toBe('Affiliates');

    const plural = classifyGA4Channel({
      utm_source: 'impact',
      utm_medium: 'affiliates',
    });
    expect(plural.channel).toBe('Unassigned');
    expect(plural.fixHint).toContain('affiliate');
  });

  it('14. classifies Audio when utm_medium is "audio"', () => {
    expect(
      classifyGA4Channel({
        utm_source: 'spotify',
        utm_medium: 'audio',
      }).channel,
    ).toBe('Audio');
  });

  it('15. classifies SMS when utm_source or utm_medium is "sms"', () => {
    expect(
      classifyGA4Channel({
        utm_source: 'twilio',
        utm_medium: 'sms',
      }).channel,
    ).toBe('SMS');

    expect(
      classifyGA4Channel({
        utm_source: 'sms',
        utm_medium: 'blast',
      }).channel,
    ).toBe('SMS');
  });

  it('16. classifies Mobile Push Notifications (endsWith push, contains mobile or notification)', () => {
    expect(
      classifyGA4Channel({
        utm_source: 'onesignal',
        utm_medium: 'web_push',
      }).channel,
    ).toBe('Mobile Push Notifications');

    expect(
      classifyGA4Channel({
        utm_source: 'braze',
        utm_medium: 'mobile_alert',
      }).channel,
    ).toBe('Mobile Push Notifications');

    expect(
      classifyGA4Channel({
        utm_source: 'firebase',
        utm_medium: 'in_app_notification',
      }).channel,
    ).toBe('Mobile Push Notifications');

    // "push_alert" does NOT end with "push" and does not contain "mobile" or "notification"
    expect(
      classifyGA4Channel({
        utm_source: 'onesignal',
        utm_medium: 'push_alert',
      }).channel,
    ).toBe('Unassigned');
  });

  it('17. classifies Referral when utm_medium is referral, app, or link', () => {
    for (const medium of ['referral', 'app', 'link']) {
      expect(
        classifyGA4Channel({
          utm_source: 'partner_blog',
          utm_medium: medium,
        }).channel,
      ).toBe('Referral');
    }
  });

  it('18. classifies Direct when no source/medium or explicit (direct)/(none)', () => {
    expect(classifyGA4Channel({}).channel).toBe('Direct');
    expect(
      classifyGA4Channel({
        utm_source: '(direct)',
        utm_medium: '(none)',
      }).channel,
    ).toBe('Direct');
    expect(
      classifyGA4Channel({
        utm_source: '(direct)',
        utm_medium: '(not set)',
      }).channel,
    ).toBe('Direct');
  });

  it('19. classifies Unassigned with actionable fixHint for unrecognized UTM combinations', () => {
    const metaFbAd = classifyGA4Channel({
      utm_source: 'meta',
      utm_medium: 'fb_ad',
      utm_campaign: 'spring',
    });
    expect(metaFbAd.channel).toBe('Unassigned');
    expect(metaFbAd.fixHint).toContain('paid_social');
    expect(metaFbAd.fixHint).toContain('facebook');

    const newsletter = classifyGA4Channel({
      utm_source: 'klaviyo',
      utm_medium: 'newsletter',
      utm_campaign: 'weekly_digest',
    });
    expect(newsletter.channel).toBe('Unassigned');
    expect(newsletter.fixHint).toContain('email');

    const socialPaid = classifyGA4Channel({
      utm_source: 'meta',
      utm_medium: 'social_paid',
    });
    expect(socialPaid.channel).toBe('Unassigned');
    expect(socialPaid.fixHint).toContain('start with "paid"');

    const qrCode = classifyGA4Channel({
      utm_source: 'brochure',
      utm_medium: 'qr',
    });
    expect(qrCode.channel).toBe('Unassigned');
    expect(qrCode.fixHint).toContain('referral');
  });

  it('treats GA4 channel rules as case-insensitive (matching Google Analytics 4 docs)', () => {
    expect(
      classifyGA4Channel({
        utm_source: 'GOOGLE',
        utm_medium: 'CPC',
        utm_campaign: 'Spring',
      }).channel,
    ).toBe('Paid Search');

    expect(
      classifyGA4Channel({
        utm_source: 'Klaviyo',
        utm_medium: 'Email',
      }).channel,
    ).toBe('Email');
  });

  it('resolves GA4 source categories accurately via getGA4SourceCategory', () => {
    expect(getGA4SourceCategory('shopping.google.com')).toBe('shopping');
    expect(getGA4SourceCategory('google.de')).toBe('search');
    expect(getGA4SourceCategory('facebook.com')).toBe('social');
    expect(getGA4SourceCategory('tiktok')).toBe('video');
    expect(getGA4SourceCategory('meta')).toBeNull();
    expect(getGA4SourceCategory('mail.google.com')).toBeNull();
  });
});

/**
 * KCLMC Portal — Central Club Configuration
 *
 * Single source of truth for domain, contact details, academic season,
 * membership pricing, KCLSU shop product IDs, and BMC insurance form settings.
 *
 * Future committee maintainers:
 *   When the club domain, committee email, academic year, prices, or BMC
 *   Google Form changes, update environment variables (preferred) or this
 *   single file — no need to hunt across pages, API routes, or email templates.
 */

export const CLUB_CONFIG = {
  /** Short club name used in UI badges and headers */
  shortName: 'KCLMC',

  /** Full official club name */
  fullName: "King's College London Mountaineering Club",

  /** Canonical committee contact email (override via NEXT_PUBLIC_COMMITTEE_EMAIL / COMMITTEE_EMAIL) */
  committeeEmail:
    process.env.NEXT_PUBLIC_COMMITTEE_EMAIL ||
    process.env.COMMITTEE_EMAIL ||
    'kclmc.committee@gmail.com',

  /** Default portal sender email address for transactional auth emails */
  defaultFromEmail:
    process.env.EMAIL_FROM ||
    process.env.NEXT_PUBLIC_FROM_EMAIL ||
    'portal@kclmc.org',

  /** External club links */
  urls: {
    kclsuShop:
      process.env.NEXT_PUBLIC_KCLSU_SHOP_URL ||
      'https://www.kclsu.org/groups/sports/join/mountaineerclimbsoc/',
    kclsuPolicyZone: 'https://www.kclsu.org/policyzone/',
    instagram:
      process.env.NEXT_PUBLIC_INSTAGRAM_URL ||
      'https://www.instagram.com/kclmc/',
    bmcParticipationStatement:
      'https://www.thebmc.co.uk/en/bmc-participation-statement',
    bmcRad: 'https://services.thebmc.co.uk/modules/rad/',
  },

  /** Current membership season (update each September or via env vars) */
  season: {
    academicYear: process.env.NEXT_PUBLIC_ACADEMIC_YEAR || '2026/27',
    validFrom: process.env.NEXT_PUBLIC_MEMBERSHIP_VALID_FROM || '2026-09-01',
    validUntil: process.env.NEXT_PUBLIC_MEMBERSHIP_VALID_UNTIL || '2027-08-31',
  },

  /** Annual membership tier pricing in GBP (display only; KCLSU is source of truth for checkout) */
  pricing: {
    socialGbp: Number(process.env.NEXT_PUBLIC_SOCIAL_PRICE_GBP || 15),
    recreationalGbp: Number(process.env.NEXT_PUBLIC_RECREATIONAL_PRICE_GBP || 45),
    lccDiscountedEntryGbp: '9.50',
    standardShoeHireGbp: '4',
  },

  /** KCLSU shop product IDs used to classify uploaded CSV roster exports */
  kclsuProductIds: {
    recreational: process.env.KCLSU_PRODUCT_ID_REC || '10002480',
    social: process.env.KCLSU_PRODUCT_ID_SOCIAL || '10166870',
    socToRecUpgrade: process.env.KCLSU_PRODUCT_ID_UPGRADE || '10188720',
    associate: process.env.KCLSU_PRODUCT_ID_ASSOCIATE || '10002490',
  },

  /** BMC Insurance Google Form (override via env vars when the form is replaced) */
  bmcForm: {
    googleFormId:
      process.env.BMC_GOOGLE_FORM_ID ||
      '1FAIpQLSekfG2gtiKdh2WQiAkBQpbkgrm3gFBQzkD37bDRJTsVMsDK-Q',
    fieldForename: process.env.BMC_FORM_FIELD_FORENAME || 'entry.2046598546',
    fieldSurname: process.env.BMC_FORM_FIELD_SURNAME || 'entry.1697412362',
    fieldMembershipType: process.env.BMC_FORM_FIELD_MEMBERSHIP_TYPE || 'entry.812283993',
  },
} as const;

const DEFAULT_FALLBACK_SITE_URL = 'https://kclmc.org';

/**
 * Returns the canonical site URL without a trailing slash.
 * Reads from NEXT_PUBLIC_SITE_URL / NEXT_PUBLIC_APP_URL / BETTER_AUTH_URL so the
 * club domain can be changed without editing application code.
 */
export function getSiteUrl(env?: Record<string, any>): string {
  const raw =
    env?.NEXT_PUBLIC_SITE_URL ||
    env?.BETTER_AUTH_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.BETTER_AUTH_URL ||
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : DEFAULT_FALLBACK_SITE_URL);

  return String(raw).trim().replace(/\/+$/, '');
}

/**
 * Returns the bare hostname (e.g. `kclmc.org`) for display in emails and UI.
 */
export function getSiteHost(env?: Record<string, any>): string {
  const url = getSiteUrl(env);
  try {
    return new URL(url).hostname;
  } catch {
    return url.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  }
}

/**
 * Returns the configured BMC insurance form URL.
 */
export function getBmcFormUrl(env?: Record<string, any>): string {
  const explicit = env?.BMC_FORM_URL || process.env.BMC_FORM_URL;
  if (explicit && String(explicit).trim()) {
    return String(explicit).trim();
  }
  const formId = env?.BMC_GOOGLE_FORM_ID || CLUB_CONFIG.bmcForm.googleFormId;
  return `https://docs.google.com/forms/d/e/${formId}/viewform`;
}

/**
 * Returns the full product name used when generating KCLSU roster descriptions.
 */
export function getMembershipProductLabel(
  tier: 'recreational' | 'social',
  isAssociate = false
): string {
  const year = CLUB_CONFIG.season.academicYear;
  const tierLabel = tier === 'recreational' ? 'Recreational' : 'Social';
  return isAssociate
    ? `KCL Mountaineering Associate ${tierLabel} Membership ${year}`
    : `KCL Mountaineering Club ${tierLabel} Membership ${year}`;
}

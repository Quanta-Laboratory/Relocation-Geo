/**
 * The year the site presents as "current" (page titles, holiday calendar,
 * property-tax calculator). It never goes below SITE_YEAR_MIN, so a build made
 * in late December already shows the coming year; after that it follows the
 * clock. Bump SITE_YEAR_MIN when the site is prepared for a new year.
 */
export const SITE_YEAR_MIN = 2027;
export const SITE_YEAR = Math.max(new Date().getUTCFullYear(), SITE_YEAR_MIN);

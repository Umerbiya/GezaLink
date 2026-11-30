/**
 * Final-release sunset notice (v2 plan S1.2, decision D3). GezaLink Partner is retired; brokers
 * manage their listings in the main GezaLink app with the same account. This module only builds the
 * store links the notice screen offers, so the logic is testable without React Native.
 */

/** The main app's identifiers (`marketplace-app/app.json`). */
export const MAIN_APP_ANDROID_PACKAGE = 'com.Gezalink.app';

/**
 * The main app's numeric App Store id (the digits in `apps.apple.com/app/id<digits>`).
 * TODO(owner): fill in once the main app has an App Store listing; until then the iOS button is
 * hidden and iOS users get the website link instead.
 */
export const MAIN_APP_IOS_APP_ID: string | null = null;

/** Where a user with no store button is sent. */
export const FALLBACK_URL = 'https://gezalink.com';

export type SunsetLink = { kind: 'ios' | 'android' | 'web'; url: string };

/** `market://` opens the Play Store app directly; the https form is the fallback for a device without it. */
export function androidLinks(pkg: string = MAIN_APP_ANDROID_PACKAGE): { native: string; web: string } {
  return {
    native: `market://details?id=${pkg}`,
    web: `https://play.google.com/store/apps/details?id=${pkg}`,
  };
}

export function iosLink(appId: string | null = MAIN_APP_IOS_APP_ID): string | null {
  return appId && /^\d+$/.test(appId) ? `https://apps.apple.com/app/id${appId}` : null;
}

/** The one primary link for a platform: the store when it has a listing, otherwise the website. */
export function primaryLink(
  os: string,
  opts: { iosAppId?: string | null; androidPackage?: string } = {},
): SunsetLink {
  if (os === 'android') {
    return { kind: 'android', url: androidLinks(opts.androidPackage).native };
  }
  if (os === 'ios') {
    const url = iosLink(opts.iosAppId === undefined ? MAIN_APP_IOS_APP_ID : opts.iosAppId);
    if (url) return { kind: 'ios', url };
  }
  return { kind: 'web', url: FALLBACK_URL };
}

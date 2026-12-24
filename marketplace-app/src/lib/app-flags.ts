/**
 * Which paid features are open, as pure functions of the flags, so the app and the web ask the same questions (dec-23 5.1). The server
 * refuses a purchase on its own (`assertBillingOpen`); these only decide what is worth offering.
 */

type IsOn = (key: string) => boolean;

/** Plans are sold only when billing and subscriptions are both on (the web's `/dashboard/plan`). */
export const plansOpen = (isOn: IsOn): boolean => isOn('v2_billing') && isOn('v2_subscriptions');

/** A boost is on offer only when billing and boosts are both on. */
export const boostOffered = (isOn: IsOn): boolean => isOn('v2_billing') && isOn('v2_boosts');

import { messageSafety } from '@Gezalink/api-client';

/**
 * The gentle safety hint (never a block) for a text that holds a phone number or a payment request: "For your safety, never pay before
 * viewing the property." The detector is the portal's and the server's, copied to the app and held equal by a fixture.
 */
export const detectHint = (text: string | null | undefined): 'phone' | 'payment' | null => messageSafety.detectSafetyHint(text);

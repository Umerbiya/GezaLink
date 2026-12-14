/**
 * Strings of the Delete account screen (dec-13 R3.2, finding AUD-005). Merged into the catalog in `messages.ts`. The facts are the web
 * dialog's (`profileForm.delete*` in the portal catalog); the English follows the copy rules (sentence case, no exclamation mark, no emoji,
 * start with the fact and end with the action). Every Amharic string is a draft that wants a native read (`docs/dec_13/deviations.md`, R3.2).
 *
 * The error lines are keyed `accountDelete.error.<code>`: the codes `identity.deleteMyAccount` answers (`forbidden`, `account_deleted`,
 * `reauth_required`), the ones every call can meet (`rate_limited`, `network_error`, `account_suspended`) and the screen's own
 * (`reauth_failed`, `generic`). `account-delete.test.ts` holds this set to the contract's error list.
 */

export const accountDeleteEn = {
  'account.deleteAccount': 'Delete account',
  'account.deleteAccountHint': 'Remove your account and personal details',

  'accountDelete.title': 'Delete account',
  'accountDelete.intro': 'Deleting your account is immediate and cannot be undone.',
  'accountDelete.what1': 'Your listings are archived and taken down, and their open offers and viewings are closed.',
  'accountDelete.what2': 'Your plan ends now, with no refund. Orders still awaiting payment are cancelled.',
  'accountDelete.what3': 'Your name, email, phone number and photo are removed, and you can no longer sign in.',
  'accountDelete.what4': 'Invoices already issued are kept for tax records.',
  'accountDelete.continue': 'Continue',
  'accountDelete.keep': 'Keep my account',

  'accountDelete.reauth.title': 'Confirm it is you',
  'accountDelete.reauth.body': 'Sign in again to delete your account. It keeps someone else who picks up your phone from doing it.',
  'accountDelete.reauth.choose': 'How do you want to confirm?',
  'accountDelete.method.password': 'Use my password',
  'accountDelete.method.otp': 'Send me a code',
  'accountDelete.method.google': 'Continue with Google',
  'accountDelete.password.submit': 'Confirm',
  'accountDelete.otp.send': 'Send code',
  'accountDelete.otp.sending': 'Sending…',
  'accountDelete.otp.sent': 'We sent a 6-digit code to {phone}.',
  'accountDelete.otp.submit': 'Confirm code',
  'accountDelete.otp.resend': 'Send a new code',
  'accountDelete.reauth.checking': 'Checking…',

  'accountDelete.confirm.title': 'Delete your account?',
  'accountDelete.confirm.body': 'Your listings come down now and you will be signed out. Delete your account only if you are sure.',
  'accountDelete.confirm.button': 'Delete my account',
  'accountDelete.deleting': 'Deleting…',
  'accountDelete.done': 'Your account was deleted. Signing you out…',

  'accountDelete.error.reauth_failed': 'That did not match. Check it and try again.',
  'accountDelete.error.reauth_required': 'Confirm it is you again. It must be within the last 5 minutes.',
  'accountDelete.error.rate_limited': 'Too many tries. Wait a few minutes and try again.',
  'accountDelete.error.account_suspended': 'Your account is suspended, so the app cannot delete it right now. Contact support and we will do it for you.',
  'accountDelete.error.forbidden': 'This account cannot be deleted from the app. Contact support.',
  'accountDelete.error.account_deleted': 'This account is already deleted.',
  'accountDelete.error.network_error': 'We could not reach the server. Your account was not deleted. Check your connection and try again.',
  'accountDelete.error.generic': 'We could not delete your account. Please try again, or contact support if it keeps failing.',
} as const;

export const accountDeleteAm: Record<keyof typeof accountDeleteEn, string> = {
  'account.deleteAccount': 'አካውንት ሰርዝ',
  'account.deleteAccountHint': 'አካውንትዎንና የግል መረጃዎን ያስወግዱ',

  'accountDelete.title': 'አካውንት ሰርዝ',
  'accountDelete.intro': 'አካውንትዎን መሰረዝ ወዲያውኑ ይፈጸማል፣ ሊመለስም አይችልም።',
  'accountDelete.what1': 'ማስታወቂያዎችዎ ተመዝግበው ይነሳሉ፣ ክፍት ቅናሾቻቸውና የጉብኝት ጥያቄዎቻቸውም ይዘጋሉ።',
  'accountDelete.what2': 'እቅድዎ አሁን ያበቃል፣ ገንዘብ አይመለስም። ክፍያ እየተጠባበቁ ያሉ ትዕዛዞች ይሰረዛሉ።',
  'accountDelete.what3': 'ስምዎ፣ ኢሜይልዎ፣ ስልክ ቁጥርዎና ፎቶዎ ይወገዳሉ፣ ከዚያ በኋላ መግባት አይችሉም።',
  'accountDelete.what4': 'ቀደም ሲል የተሰጡ ደረሰኞች ለግብር ሲባል ይቆያሉ።',
  'accountDelete.continue': 'ቀጥል',
  'accountDelete.keep': 'አካውንቴን አቆይ',

  'accountDelete.reauth.title': 'እርስዎ መሆንዎን ያረጋግጡ',
  'accountDelete.reauth.body': 'አካውንትዎን ለመሰረዝ እንደገና ይግቡ። ስልክዎን የያዘ ሌላ ሰው እንዳይሰርዘው ይጠብቃል።',
  'accountDelete.reauth.choose': 'እንዴት ማረጋገጥ ይፈልጋሉ?',
  'accountDelete.method.password': 'የይለፍ ቃሌን ልጠቀም',
  'accountDelete.method.otp': 'ኮድ ላኩልኝ',
  'accountDelete.method.google': 'በGoogle ቀጥል',
  'accountDelete.password.submit': 'አረጋግጥ',
  'accountDelete.otp.send': 'ኮድ ላክ',
  'accountDelete.otp.sending': 'በመላክ ላይ…',
  'accountDelete.otp.sent': 'ባለ 6 አሃዝ ኮድ ወደ {phone} ልከናል።',
  'accountDelete.otp.submit': 'ኮዱን አረጋግጥ',
  'accountDelete.otp.resend': 'አዲስ ኮድ ላክ',
  'accountDelete.reauth.checking': 'በማረጋገጥ ላይ…',

  'accountDelete.confirm.title': 'አካውንትዎን ይሰረዝ?',
  'accountDelete.confirm.body': 'ማስታወቂያዎችዎ አሁን ይነሳሉ፣ እርስዎም ከመለያዎ ይወጣሉ። እርግጠኛ ከሆኑ ብቻ አካውንትዎን ይሰርዙ።',
  'accountDelete.confirm.button': 'አካውንቴን ሰርዝ',
  'accountDelete.deleting': 'በመሰረዝ ላይ…',
  'accountDelete.done': 'አካውንትዎ ተሰርዟል። በመውጣት ላይ…',

  'accountDelete.error.reauth_failed': 'አልተመሳሰለም። ይፈትሹና እንደገና ይሞክሩ።',
  'accountDelete.error.reauth_required': 'እርስዎ መሆንዎን እንደገና ያረጋግጡ። ከመጨረሻዎቹ 5 ደቂቃዎች ውስጥ መሆን አለበት።',
  'accountDelete.error.rate_limited': 'ብዙ ጊዜ ሞክረዋል። ጥቂት ደቂቃ ቆይተው እንደገና ይሞክሩ።',
  'accountDelete.error.account_suspended': 'አካውንትዎ ታግዷል፣ ስለዚህ መተግበሪያው አሁን ሊሰርዘው አይችልም። ድጋፍን ያነጋግሩ፣ እኛ እንሰርዝልዎታለን።',
  'accountDelete.error.forbidden': 'ይህ አካውንት ከመተግበሪያው መሰረዝ አይችልም። ድጋፍን ያነጋግሩ።',
  'accountDelete.error.account_deleted': 'ይህ አካውንት ቀድሞ ተሰርዟል።',
  'accountDelete.error.network_error': 'አገልጋዩን ማግኘት አልቻልንም። አካውንትዎ አልተሰረዘም። ግንኙነትዎን ይፈትሹ እና እንደገና ይሞክሩ።',
  'accountDelete.error.generic': 'አካውንትዎን መሰረዝ አልተቻለም። እባክዎ እንደገና ይሞክሩ፣ ከቀጠለ ድጋፍን ያነጋግሩ።',
};

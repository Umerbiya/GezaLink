# Amharic review sheet: v2

New or changed Amharic strings added by each v2 phase, for a native-speaker pass. The format follows `docs/oct_19/amharic_review_guestoffer.md`: key, English, Amharic draft, reviewer note.

Priority areas: badge names and tooltips (they must not imply that a paid badge is a verification), payment instructions, rejection reasons, notification templates.

| Phase | Key | English | Amharic (draft) | Reviewer note |
|---|---|---|---|---|
| S1.2 | `sunset.title` (partner-app) | GezaLink Partner has moved | GezaLink Partner ተዛውሯል | |
| S1.2 | `sunset.body` | Manage your listings in the GezaLink app. Sign in with the same phone number or email and password you use here. | ዝርዝሮችዎን በGezaLink መተግበሪያ ያስተዳድሩ። እዚህ የሚጠቀሙትን ተመሳሳይ ስልክ ቁጥር ወይም ኢሜይል እና የይለፍ ቃል ይጠቀሙ። | |
| S1.2 | `sunset.openStore` | Get the GezaLink app | የGezaLink መተግበሪያን ያግኙ | |
| S1.2 | `sunset.openWebsite` | Open gezalink.com | gezalink.com ን ይክፈቱ | |
| S1.2 | `sunset.help` | Need help? Contact {email} | እርዳታ ይፈልጋሉ? {email} ን ያግኙ | |
| S1.2 | `v1_partner_sunset_notice` email subject | GezaLink Partner has moved to the GezaLink app | GezaLink Partner ወደ GezaLink መተግበሪያ ተዛውሯል | Draft in `partner_sunset.md`; not sent |
| S1.2 | `v1_partner_sunset_notice` email body | (see `partner_sunset.md`) | (see `partner_sunset.md`) | Check "ተዛውሯል" reads as "moved to another place", not "was transferred" |
| S1.2 | `v1_partner_sunset_notice` SMS | GezaLink Partner has moved. Manage your listings in the GezaLink app with the same phone number or email and password: {app_link} | GezaLink Partner ተዛውሯል። ዝርዝሮችዎን በGezaLink መተግበሪያ በተመሳሳይ ስልክ ቁጥር ወይም ኢሜይል እና የይለፍ ቃል ያስተዳድሩ፦ {app_link} | SMS length |
| S2.3 | `owner.statusPendingPayment` | Waiting for payment | ክፍያ ይጠበቃል | Listing status label (lister's own page) |
| S2.3 | `owner.statusPendingReview` | In review | በግምገማ ላይ | Same text as the v1 `statusPendingVerification` it replaces |
| S2.3 | `owner.statusPaused` | Paused | ለጊዜው ቆሟል | "Hidden by you, can be resumed"; check it does not read as "stopped for good" |
| S2.3 | `owner.statusRemoved` | Removed | ተወግዷል | A moderator take-down: must read as final |
| S2.3 | `owner.statusArchived` | Archived | በማህደር ተቀምጧል | The lister deleted it |
| S2.4 | `card.underOffer` | Under offer | ቅድመ ስምምነት ላይ | Card pill on a listing with an accepted offer. The existing `owner.statusUnderOffer` says "በቅናሽ ላይ", but "ቅናሽ" usually means "discount": decide one wording for both |
| S2.4 | `listingDetail.underOffer` | Under offer | ቅድመ ስምምነት ላይ | Badge on the listing page, same text as `card.underOffer` |
| S2.6 | `v2_staff_role_changed` email subject | Your GezaLink admin role has changed | የGezaLink አስተዳዳሪ ሚናዎ ተቀይሯል | Draft in `s2_6_notifications.md`; not sent |
| S2.6 | `v2_staff_role_changed` role names | Admin / Moderator / Finance | አስተዳዳሪ / ሞደሬተር / ፋይናንስ | Decide whether "Moderator" is transliterated or translated (e.g. "ገምጋሚ"); keep one term across the admin console |
| S2.6 | `v2_staff_access_removed` email subject | Your GezaLink staff access has ended | የGezaLink የሠራተኛ መዳረሻዎ አብቅቷል | Must read as the role ending, not the account being closed |
| S2.6 | `v2_staff_access_removed` body line | Your account is still yours: you keep your sign-in and can use GezaLink as a normal user. | መለያዎ አሁንም የእርስዎ ነው፤ መግቢያዎን ይዘው እንደ ተራ ተጠቃሚ GezaLink መጠቀም ይችላሉ። | Reassurance line; check tone |
| S2.6 | `v2_agency_welcome` email subject | Your GezaLink agency account is ready | የGezaLink ኤጀንሲ መለያዎ ተዘጋጅቷል | "Agency account" term: keep the same word the app uses for the account type |
| S2.6 | `v2_agency_welcome` SMS | Your GezaLink broker account is now an Agency account. Your listings stay live for 60 more days free of charge. Sign in with the same details: {app_link} | የGezaLink ደላላ መለያዎ አሁን የኤጀንሲ መለያ ሆኗል። ዝርዝሮችዎ ለ60 ተጨማሪ ቀናት በነጻ ይቆያሉ። በተመሳሳይ መረጃ ይግቡ፦ {app_link} | SMS length; "free of charge" must not read as a promise beyond 60 days |
| S3.2 | `system_configuration.banned_words_am` (default) | Western Union | ዌስተርን ዩኒየን | A scam-phrase blocklist (hit = the automated text check FAILS). Amharic terms match anywhere inside a word, so avoid a term that is a common syllable string. Admin-editable, so this only seeds it |
| S3.2 | `system_configuration.banned_words_am` (default) | advance payment | ቅድሚያ ክፍያ | Same list. Is this the phrase scammers actually use ("ቀድሞ ክፍያ", "በቅድሚያ የሚከፈል")? Add the variants |
| S3.2 | `system_configuration.banned_words_am` (default) | send money | ገንዘብ ላኩ | Same list. Imperative plural; "ላክ" / "ላኩልኝ" are other forms |
| S3.2 | `system_configuration.banned_words_am` (default) | bitcoin | ቢትኮይን | Same list |
| S3.2 | `system_configuration.flagged_words_am` (default) | commission | ኮሚሽን | A WARNING list (the lister is asked to take the word out; a moderator decides). Matches inside words, so "በኮሚሽን" is caught |
| S3.2 | `system_configuration.flagged_words_am` (default) | broker | ደላላ | Same list. Check it does not warn on a lister who writes "ያለ ደላላ" (no broker): that is allowed copy, and the check warns on it anyway, as the English "no commission" does |

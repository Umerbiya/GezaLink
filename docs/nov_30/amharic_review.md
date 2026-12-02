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
| S3.3 | `listing.approved` title | Your listing is live | ዝርዝርዎ ታትሟል | Push and in-app title; "ታትሟል" is "published". Check it does not read as "printed" |
| S3.3 | `listing.approved` body | Your listing {listing_title} was approved and is now live. Open it to check how it appears in search. | ዝርዝርዎ {listing_title} ጸድቆ አሁን ለእይታ ቀርቧል። በፍለጋ ውስጥ እንዴት እንደሚታይ ለማየት ይክፈቱት። | The listing title is the lister's own text, inserted as is (no quotation marks: Amharic and English titles both read badly inside them) |
| S3.3 | `listing.rejected` title | Your listing needs changes | ዝርዝርዎ ማስተካከያ ይፈልጋል | Must read as "fix and resubmit", not "you are banned" |
| S3.3 | `listing.rejected` body | Your listing {listing_title} was not approved because {reason}. Moderator note: {note}. Edit the listing and submit it again. | ዝርዝርዎ {listing_title} {reason} አልጸደቀም። የገምጋሚ ማስታወሻ፦ {note}። ዝርዝሩን አስተካክለው እንደገና ያቅርቡ። | The reason is a clause that must fit before "አልጸደቀም" (below). "ገምጋሚ" for moderator is a stand-in: decide the term with `v2_staff_role_changed` |
| S3.3 | rejection reason: incomplete_info | some required information is missing | አስፈላጊ መረጃ ስለጎደለ | Clause ("because ..."), ends in "ስለ..." |
| S3.3 | rejection reason: poor_photos | the photos do not meet our quality standards | ፎቶዎቹ የጥራት መስፈርታችንን ስለማያሟሉ | |
| S3.3 | rejection reason: duplicate | it duplicates another listing | ከሌላ ዝርዝር ጋር ተመሳሳይ ስለሆነ | |
| S3.3 | rejection reason: misleading_price | the price does not match the property | ዋጋው ከንብረቱ ጋር ስለማይጣጣም | Must not read as an accusation of lying |
| S3.3 | rejection reason: prohibited_content | it contains content that is not allowed | ያልተፈቀደ ይዘት ስላለው | |
| S3.3 | rejection reason: wrong_category | it is in the wrong category | በተሳሳተ ምድብ ውስጥ ስለሆነ | |
| S3.3 | rejection reason: suspected_fraud | we could not confirm that it is genuine | እውነተኛ መሆኑን ማረጋገጥ ስላልቻልን | Deliberately soft: the lister reads this. Check it is not an accusation |
| S3.3 | rejection reason: other | of the moderator note below | ከዚህ በታች ባለው የገምጋሚው ማስታወሻ ምክንያት | Used only with a note, which is required for `other`; the note follows in the same message |
| S3.3 | `listing.removed` title | Your listing was removed | ዝርዝርዎ ተወግዷል | Same word as `owner.statusRemoved`: a take-down, final |
| S3.3 | `listing.removed` body | Your listing {listing_title} was removed by a moderator. Reason: {reason}. Review the reason before you post again. | ዝርዝርዎ {listing_title} በገምጋሚ ተወግዷል። ምክንያት፦ {reason}። እንደገና ከማውጣትዎ በፊት ምክንያቱን ይመልከቱ። | {reason} is the moderator's free text in whatever language they wrote it |

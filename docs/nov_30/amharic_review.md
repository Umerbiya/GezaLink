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
| S3.4 | `badges.trust.verified_owner.label` | Verified Owner | የተረጋገጠ ባለቤት | Trust badge (an ID a moderator checked). "ተረጋገጠ" = verified. Only trust badges may use this word; check it reads as "checked", not "guaranteed" |
| S3.4 | `badges.trust.verified_owner.tooltip` | ID checked by Gezalink | መታወቂያው በGezalink ተረጋግጧል | Says what was checked and by whom |
| S3.4 | `badges.trust.verified_agency.label` | Verified Agency | የተረጋገጠ ኤጀንሲ | Trust badge (a business licence a moderator checked). Same word as the Verified Owner badge |
| S3.4 | `badges.trust.verified_agency.tooltip` | Business license checked by Gezalink | የንግድ ፈቃዱ በGezalink ተረጋግጧል | Says what was checked and by whom |
| S3.4 | `badges.trust.phone_verified.label` | Phone verified | ስልክ ተረጋግጧል | Trust badge, profile only (never on a listing card) |
| S3.4 | `badges.trust.phone_verified.tooltip` | Phone number confirmed with a one-time code | ስልክ ቁጥሩ በአንድ ጊዜ ኮድ ተረጋግጧል | Says what was checked and by whom |
| S3.4 | `badges.status.pro_member.label` | Pro member | የፕሮ አባል | Status badge (a paid plan). Must NOT use "የተረጋገጠ" or "ተረጋገጠ": a plan is not a check |
| S3.4 | `badges.status.pro_member.tooltip` | Has an active Pro plan | ንቁ የፕሮ ዕቅድ አለው |  |
| S3.4 | `badges.status.agency_member.label` | Agency member | የኤጀንሲ አባል | Status badge (a paid plan). Same rule |
| S3.4 | `badges.status.agency_member.tooltip` | Has an active Agency plan | ንቁ የኤጀንሲ ዕቅድ አለው |  |
| S3.4 | `badges.status.responds_quickly.label` | Responds quickly | በፍጥነት ይመልሳል | Status badge (activity, recomputed daily). Same rule |
| S3.4 | `badges.status.responds_quickly.tooltip` | Usually replies within a few hours | ብዙውን ጊዜ በጥቂት ሰዓታት ውስጥ ይመልሳል |  |
| S3.4 | `badges.status.member_since.label` | Member since {year} | ከ{year} ጀምሮ አባል | Status badge; {year} is a Gregorian year. Check the Ethiopian calendar is not wanted here |
| S3.4 | `badges.status.member_since.tooltip` | Joined Gezalink in {year} | በ{year} ወደ Gezalink ተቀላቅሏል |  |
| S3.4 | `card.priceReduced` / `listingDetail.priceReduced` / app `listing.priceReduced` | Price reduced | ዋጋ ቀንሷል | Status label on a listing whose price dropped 5% or more in 14 days (R4); a plain fact, not a promotion |
| S3.4 | `verification.approved` title (ID) | Your ID check was approved | የመታወቂያ ማረጋገጫዎ ጸድቋል | Push and in-app title |
| S3.4 | `verification.approved` body (ID) | Your ID check was approved and the Verified Owner badge now shows on your profile and listings. Open your profile to see it. | የመታወቂያ ማረጋገጫዎ ጸድቆ የተረጋገጠ ባለቤት ምልክት አሁን በመገለጫዎና በዝርዝሮችዎ ላይ ይታያል። ለማየት መገለጫዎን ይክፈቱ። | The badge name "የተረጋገጠ ባለቤት" already starts with "የ", so no extra "የ" is added before it |
| S3.4 | `verification.approved` title (licence) | Your business licence was approved | የንግድ ፈቃድ ማረጋገጫዎ ጸድቋል | Same pattern as the ID one |
| S3.4 | `verification.rejected` title | Your ID check was not approved | የመታወቂያ ማረጋገጫዎ አልጸደቀም | Must read as "fix and submit again", not "you are banned" |
| S3.4 | `verification.rejected` body | Your ID check was not approved because {reason}. Moderator note: {note}. Check the details and submit it again. | የመታወቂያ ማረጋገጫዎ {reason} አልጸደቀም። የገምጋሚ ማስታወሻ፦ {note}። ዝርዝሮቹን ይመልከቱና እንደገና ያቅርቡ። | Same shape as `listing.rejected`; the note part is left out when there is none |
| S3.4 | `verification.revoked` title | Your Verified Owner badge was removed | የተረጋገጠ ባለቤት ምልክትዎ ተወግዷል | A take-down of a badge, final; same word as `listing.removed` |
| S3.4 | `verification.revoked` body | The Verified Owner badge was removed from your profile and listings because {reason}. Moderator note: {note}. Your listings stay live. Submit a new document to earn the badge again. | የተረጋገጠ ባለቤት ምልክት {reason} ተወግዷል። የገምጋሚ ማስታወሻ፦ {note}። ዝርዝሮችዎ እንደተለመደው ይታያሉ። ምልክቱን መልሰው ለማግኘት አዲስ ሰነድ ያቅርቡ። | The listings staying live is the thing a lister worries about first, so it is said plainly |
| S3.4 | `verification.expiring` title | Your Verified Owner badge ends soon | የተረጋገጠ ባለቤት ምልክትዎ ሊያበቃ ነው | Sent at 30 and 7 days before the document ends |
| S3.4 | `verification.expiring` body | The document behind your Verified Owner badge expires in {days} days. Submit the renewed document before then to keep the badge. | ከየተረጋገጠ ባለቤት ምልክትዎ ጀርባ ያለው ሰነድ በ{days} ቀን ውስጥ ጊዜው ያበቃል። ምልክቱን ለማቆየት የታደሰውን ሰነድ ከዚያ በፊት ያቅርቡ። | "ዛሬ" (today) replaces "በ{days} ቀን ውስጥ" on the last day |
| S3.4 | `verification.expired` title | Your Verified Owner badge has ended | የተረጋገጠ ባለቤት ምልክትዎ አብቅቷል | Sent when the cron revokes an ended document |
| S3.4 | `verification.expired` body | The document behind your Verified Owner badge has expired, so the badge was removed. Your listings stay live. Submit the renewed document to earn it back. | ከየተረጋገጠ ባለቤት ምልክትዎ ጀርባ ያለው ሰነድ ጊዜው ስላለፈ ምልክቱ ተወግዷል። ዝርዝሮችዎ እንደተለመደው ይታያሉ። ምልክቱን መልሰው ለማግኘት የታደሰውን ሰነድ ያቅርቡ። |  |
| S3.4 | verification rejection reason: unreadable | the document could not be read | ሰነዱ ሊነበብ ስላልቻለ | Clause ("because ..."), ends in "ስለ..." |
| S3.4 | verification rejection reason: document_mismatch | the document does not match the details you entered | ሰነዱ ካስገቡት ዝርዝር ጋር ስለማይጣጣም | Clause ("because ..."), ends in "ስለ..." |
| S3.4 | verification rejection reason: name_mismatch | the name on the document does not match your account | በሰነዱ ላይ ያለው ስም ከመለያዎ ስም ጋር ስለማይጣጣም | Clause ("because ..."), ends in "ስለ..." |
| S3.4 | verification rejection reason: expired_document | the document has expired | ሰነዱ ጊዜው ስላለፈበት | Clause ("because ..."), ends in "ስለ..." |
| S3.4 | verification rejection reason: document_not_accepted | this type of document is not accepted | የሰነዱ ዓይነት ተቀባይነት ስለሌለው | Clause ("because ..."), ends in "ስለ..." |
| S3.4 | verification rejection reason: suspected_fraud | we could not confirm that the document is genuine | ሰነዱ እውነተኛ መሆኑን ማረጋገጥ ስላልቻልን | Clause ("because ..."); `suspected_fraud` is deliberately soft: the lister reads it |
| S3.4 | verification revocation reason: document_invalid | the document is no longer valid | ሰነዱ ከእንግዲህ ተቀባይነት ስለሌለው | Clause ("because ...") |
| S3.4 | verification revocation reason: licence_lapsed | the licence is no longer in force | ፈቃዱ ከእንግዲህ ሥራ ላይ ስለሌለ | Clause ("because ...") |
| S3.4 | verification revocation reason: details_changed | the details on your account no longer match the document | የመለያዎ ዝርዝር ከሰነዱ ጋር ስለማይጣጣም | Clause ("because ...") |
| S3.4 | verification revocation reason: requested_by_user | you asked us to remove it | እርስዎ እንዲወገድ ስለጠየቁ | Clause ("because ...") |

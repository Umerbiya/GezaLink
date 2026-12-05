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
| S3.5 | `account.navMyListings` | My listings | የእኔ ዝርዝሮች |  |
| S3.5 | `dashboard.title` | My listings | የእኔ ዝርዝሮች |  |
| S3.5 | `dashboard.subtitle` | Create, edit and renew your listings. Changes to a live listing that matter to buyers wait for review while the current version stays visible. | ዝርዝሮችዎን ይፍጠሩ፣ ያስተካክሉ እና ያድሱ። በቀጥታ ላይ ባለ ዝርዝር ላይ ለገዢዎች አስፈላጊ የሆኑ ለውጦች ግምገማ ሲጠብቁ አሁን ያለው ስሪት እንደታየ ይቆያል። |  |
| S3.5 | `dashboard.createListing` | Create a listing | ዝርዝር ፍጠር |  |
| S3.5 | `dashboard.becomeAgency` | Become an agency | ኤጀንሲ ይሁኑ |  |
| S3.5 | `dashboard.editAgency` | Edit agency page | የኤጀንሲ ገጽ አስተካክል |  |
| S3.5 | `dashboard.viewAgency` | View agency page | የኤጀንሲ ገጽ ይመልከቱ |  |
| S3.5 | `dashboard.overviewLabel` | Listings by status | ዝርዝሮች በሁኔታ |  |
| S3.5 | `dashboard.stats.live` | Live | በቀጥታ ላይ |  |
| S3.5 | `dashboard.stats.inReview` | In review | በግምገማ ላይ |  |
| S3.5 | `dashboard.stats.drafts` | Drafts | ረቂቆች |  |
| S3.5 | `dashboard.stats.needsAction` | Need your action | የእርስዎን እርምጃ የሚሹ |  |
| S3.5 | `dashboard.expiringTitle` | Ending soon | በቅርቡ የሚያልቁ |  |
| S3.5 | `dashboard.expiringNone` | Nothing ends in the next 7 days. | በሚቀጥሉት 7 ቀናት ውስጥ የሚያልቅ የለም። |  |
| S3.5 | `dashboard.daysLeft` | {days, plural, =0 {Ends today} one {# day left} other {# days left}} | {days, plural, =0 {ዛሬ ያልቃል} one {# ቀን ቀርቷል} other {# ቀናት ቀርተዋል}} |  |
| S3.5 | `dashboard.attentionTitle` | Needs your attention | ትኩረትዎን የሚሻ |  |
| S3.5 | `dashboard.attentionNone` | Everything is in order. | ሁሉም ነገር በሥርዓት ነው። |  |
| S3.5 | `dashboard.attention.changes_requested` | Changes requested: {reason} | ለውጦች ተጠይቀዋል፦ {reason} |  |
| S3.5 | `dashboard.attention.expired` | Expired. Renew it to put it back in search. | ጊዜው አልፏል። ወደ ፍለጋ ለመመለስ ያድሱት። |  |
| S3.5 | `dashboard.attention.stale_draft` | A draft you have not finished. | ያልጨረሱት ረቂቅ። |  |
| S3.5 | `dashboard.attention.revision_waiting` | Your edit is waiting for review. The current version stays live. | ያስተካከሉት ግምገማ እየጠበቀ ነው። አሁን ያለው ስሪት በቀጥታ ላይ ይቆያል። |  |
| S3.5 | `dashboard.reasons.incomplete_info` | Information is missing | መረጃ ጎድሏል | Rejection reason shown to the lister; same codes as the notice templates |
| S3.5 | `dashboard.reasons.poor_photos` | Photos need improving | ፎቶዎች መሻሻል አለባቸው | Rejection reason shown to the lister; same codes as the notice templates |
| S3.5 | `dashboard.reasons.duplicate` | Looks like a duplicate | ተባዝቶ ይመስላል | Rejection reason shown to the lister; same codes as the notice templates |
| S3.5 | `dashboard.reasons.misleading_price` | The price looks misleading | ዋጋው አሳሳች ይመስላል | Rejection reason shown to the lister; same codes as the notice templates |
| S3.5 | `dashboard.reasons.prohibited_content` | Contains content we do not allow | የማንፈቅደው ይዘት አለው | Rejection reason shown to the lister; same codes as the notice templates |
| S3.5 | `dashboard.reasons.wrong_category` | Wrong type or purpose | የተሳሳተ ዓይነት ወይም ዓላማ | Rejection reason shown to the lister; same codes as the notice templates |
| S3.5 | `dashboard.reasons.suspected_fraud` | We could not confirm this listing | ይህን ዝርዝር ማረጋገጥ አልቻልንም | Rejection reason shown to the lister; same codes as the notice templates |
| S3.5 | `dashboard.reasons.other` | See the reviewer note | የገምጋሚውን ማስታወሻ ይመልከቱ | Rejection reason shown to the lister; same codes as the notice templates |
| S3.5 | `dashboard.account.phoneTitle` | Verify your phone to publish | ለማተም ስልክዎን ያረጋግጡ |  |
| S3.5 | `dashboard.account.phoneBody` | You can write drafts now. A listing can be submitted once your phone number is confirmed with a one-time code. Verify it in the Gezalink app. | አሁን ረቂቆችን መጻፍ ይችላሉ። ስልክ ቁጥርዎ በአንድ ጊዜ ኮድ ከተረጋገጠ በኋላ ዝርዝር ማስገባት ይችላሉ። በGezalink መተግበሪያ ያረጋግጡት። |  |
| S3.5 | `dashboard.account.verifyTitle` | Get verified | ይረጋገጡ |  |
| S3.5 | `dashboard.account.verifyBodyOwner` | Verified owners skip the manual review when every automatic check passes. Submit your ID in the Gezalink app. | የተረጋገጡ ባለቤቶች ሁሉም አውቶማቲክ ፍተሻዎች ሲያልፉ የእጅ ግምገማን ይዘላሉ። መታወቂያዎን በGezalink መተግበሪያ ያስገቡ። |  |
| S3.5 | `dashboard.account.verifyBodyAgency` | Verified agencies skip the manual review when every automatic check passes. Submit your business licence in the Gezalink app. | የተረጋገጡ ኤጀንሲዎች ሁሉም አውቶማቲክ ፍተሻዎች ሲያልፉ የእጅ ግምገማን ይዘላሉ። የንግድ ፈቃድዎን በGezalink መተግበሪያ ያስገቡ። |  |
| S3.5 | `dashboard.account.verified` | Your badges | የእርስዎ ባጆች |  |
| S3.5 | `dashboard.filters.all` | All | ሁሉም |  |
| S3.5 | `dashboard.filters.active` | Live | በቀጥታ ላይ |  |
| S3.5 | `dashboard.filters.draft` | Drafts | ረቂቆች |  |
| S3.5 | `dashboard.filters.pending_review` | In review | በግምገማ ላይ |  |
| S3.5 | `dashboard.filters.paused` | Paused | ቆሟል |  |
| S3.5 | `dashboard.filters.expired` | Expired | ጊዜው ያለፈ |  |
| S3.5 | `dashboard.filters.rejected` | Changes requested | ለውጦች ተጠይቀዋል |  |
| S3.5 | `dashboard.filters.closed` | Rented or sold | የተከራየ ወይም የተሸጠ |  |
| S3.5 | `dashboard.filtersLabel` | Filter by status | በሁኔታ አጣራ |  |
| S3.5 | `dashboard.searchLabel` | Search your listings | ዝርዝሮችዎን ይፈልጉ |  |
| S3.5 | `dashboard.searchPlaceholder` | Search by title | በርዕስ ይፈልጉ |  |
| S3.5 | `dashboard.table.listing` | Listing | ዝርዝር |  |
| S3.5 | `dashboard.table.status` | Status | ሁኔታ |  |
| S3.5 | `dashboard.table.price` | Price | ዋጋ |  |
| S3.5 | `dashboard.table.ends` | Ends | ያበቃል |  |
| S3.5 | `dashboard.table.actions` | Actions | እርምጃዎች |  |
| S3.5 | `dashboard.table.selectAll` | Select all on this page | በዚህ ገጽ ያሉትን ሁሉ ምረጥ |  |
| S3.5 | `dashboard.table.selectRow` | Select {title} | {title}ን ምረጥ |  |
| S3.5 | `dashboard.table.caption` | Your listings | ዝርዝሮችዎ |  |
| S3.5 | `dashboard.untitled` | Untitled draft | ርዕስ የሌለው ረቂቅ |  |
| S3.5 | `dashboard.photoCount` | {count, plural, one {# photo} other {# photos}} | {count, plural, one {# ፎቶ} other {# ፎቶዎች}} |  |
| S3.5 | `dashboard.revisionBadge` | Edit in review | ማስተካከያ በግምገማ ላይ |  |
| S3.5 | `dashboard.empty` | No listings yet | እስካሁን ዝርዝር የለም |  |
| S3.5 | `dashboard.emptyBody` | Create your first listing. It takes about five minutes, and you can save a draft and come back. | የመጀመሪያ ዝርዝርዎን ይፍጠሩ። አምስት ደቂቃ ያህል ይወስዳል፤ ረቂቅ አስቀምጠው መመለስ ይችላሉ። |  |
| S3.5 | `dashboard.noMatches` | No listings match | ምንም ዝርዝር አልተገኘም |  |
| S3.5 | `dashboard.noMatchesBody` | Try another status or a different search. | ሌላ ሁኔታ ወይም ሌላ ፍለጋ ይሞክሩ። |  |
| S3.5 | `dashboard.pagePrev` | Previous | ቀዳሚ |  |
| S3.5 | `dashboard.pageNext` | Next | ቀጣይ |  |
| S3.5 | `dashboard.pageOf` | Page {page} of {count} | ገጽ {page} ከ{count} |  |
| S3.5 | `dashboard.row.edit` | Edit | አስተካክል |  |
| S3.5 | `dashboard.row.view` | View | ይመልከቱ |  |
| S3.5 | `dashboard.row.pause` | Pause | አቁም |  |
| S3.5 | `dashboard.row.resume` | Resume | ቀጥል |  |
| S3.5 | `dashboard.row.renew` | Renew | አድስ |  |
| S3.5 | `dashboard.row.markRented` | Mark as rented | እንደተከራየ ምልክት አድርግ |  |
| S3.5 | `dashboard.row.markSold` | Mark as sold | እንደተሸጠ ምልክት አድርግ |  |
| S3.5 | `dashboard.row.reopen` | Back to live | ወደ ቀጥታ መልስ |  |
| S3.5 | `dashboard.row.archive` | Delete | ሰርዝ |  |
| S3.5 | `dashboard.row.more` | More actions for {title} | ለ{title} ተጨማሪ እርምጃዎች |  |
| S3.5 | `dashboard.row.cancelSubmission` | Back to draft | ወደ ረቂቅ መልስ |  |
| S3.5 | `dashboard.bulk.selected` | {count, plural, one {# listing selected} other {# listings selected}} | {count, plural, one {# ዝርዝር ተመርጧል} other {# ዝርዝሮች ተመርጠዋል}} |  |
| S3.5 | `dashboard.bulk.pause` | Pause | አቁም |  |
| S3.5 | `dashboard.bulk.resume` | Resume | ቀጥል |  |
| S3.5 | `dashboard.bulk.renew` | Renew | አድስ |  |
| S3.5 | `dashboard.bulk.archive` | Delete | ሰርዝ |  |
| S3.5 | `dashboard.bulk.clear` | Clear selection | ምርጫን አጽዳ |  |
| S3.5 | `dashboard.bulk.done` | {ok} of {total} updated. | ከ{total} ውስጥ {ok} ተዘምኗል። |  |
| S3.5 | `dashboard.bulk.skipped` | {count, plural, one {# listing was not in a state this applies to.} other {# listings were not in a state this applies to.}} | {count, plural, one {# ዝርዝር ይህ የሚተገበርበት ሁኔታ ላይ አልነበረም።} other {# ዝርዝሮች ይህ የሚተገበርበት ሁኔታ ላይ አልነበሩም።}} |  |
| S3.5 | `dashboard.bulk.confirmArchive` | Delete the selected listings? This cannot be undone. | የተመረጡትን ዝርዝሮች ይሰርዙ? ይህ ሊመለስ አይችልም። |  |
| S3.5 | `dashboard.bulk.confirm` | Yes, delete | አዎ፣ ሰርዝ |  |
| S3.5 | `dashboard.bulk.cancel` | Cancel | ተው |  |
| S3.5 | `dashboard.closeTitle` | How did it end? | እንዴት ተጠናቀቀ? |  |
| S3.5 | `dashboard.toastDone` | Done. | ተጠናቀቀ። |  |
| S3.5 | `dashboard.errors.generic` | Something went wrong. Please try again. | የሆነ ችግር ተፈጥሯል። እባክዎ እንደገና ይሞክሩ። |  |
| S3.5 | `dashboard.errors.invalid_status` | This listing is not in a state where that can be done. | ይህ ዝርዝር ያንን ለማድረግ በሚያስችል ሁኔታ ላይ አይደለም። |  |
| S3.5 | `dashboard.errors.forbidden` | You cannot do that. | ይህን ማድረግ አይችሉም። |  |
| S3.5 | `dashboard.errors.account_suspended` | Your account is suspended, so changes are paused. | መለያዎ ታግዷል፤ ስለዚህ ለውጦች ቆመዋል። |  |
| S3.5 | `dashboard.errors.not_found` | We could not find that listing. | ያንን ዝርዝር ማግኘት አልቻልንም። |  |
| S3.5 | `dashboard.errors.phone_not_verified` | Verify your phone number first. | መጀመሪያ ስልክ ቁጥርዎን ያረጋግጡ። |  |
| S3.5 | `dashboard.errors.incomplete_listing` | The listing is missing something it needs before it can be submitted. | ዝርዝሩ ከመግባቱ በፊት የሚያስፈልገው ነገር ጎድሎታል። |  |
| S3.5 | `dashboard.errors.UNAUTHENTICATED` | Sign in again to continue. | ለመቀጠል እንደገና ይግቡ። |  |
| S3.5 | `wizard.title` | Create a listing | ዝርዝር ፍጠር |  |
| S3.5 | `wizard.editTitle` | Edit listing | ዝርዝር አስተካክል |  |
| S3.5 | `wizard.stepOf` | Step {step} of {count} | ደረጃ {step} ከ{count} |  |
| S3.5 | `wizard.progressLabel` | Listing steps | የዝርዝር ደረጃዎች |  |
| S3.5 | `wizard.steps.purpose` | Purpose and type | ዓላማ እና ዓይነት |  |
| S3.5 | `wizard.steps.location` | Location | አካባቢ |  |
| S3.5 | `wizard.steps.details` | Details | ዝርዝር መረጃ |  |
| S3.5 | `wizard.steps.amenities` | Amenities | መገልገያዎች |  |
| S3.5 | `wizard.steps.photos` | Photos | ፎቶዎች |  |
| S3.5 | `wizard.steps.price` | Price and availability | ዋጋ እና ተገኝነት |  |
| S3.5 | `wizard.steps.review` | Review | ግምገማ |  |
| S3.5 | `wizard.stepHints.purpose` | Tell us what you are listing. | ምን እንደሚዘረዝሩ ይንገሩን። |  |
| S3.5 | `wizard.stepHints.location` | Where is it? We show buyers an approximate area, not your exact pin. | የት ነው? ለገዢዎች ትክክለኛውን ቦታ ሳይሆን ግምታዊ አካባቢ እናሳያለን። |  |
| S3.5 | `wizard.stepHints.details` | A clear title and description get more replies. | ግልጽ ርዕስ እና መግለጫ ብዙ ምላሽ ያስገኛሉ። |  |
| S3.5 | `wizard.stepHints.amenities` | Tick what the property has. | ንብረቱ ያለውን ምልክት ያድርጉ። |  |
| S3.5 | `wizard.stepHints.photos` | Add at least 3 photos. The first one is the cover. | ቢያንስ 3 ፎቶዎችን ይጨምሩ። የመጀመሪያው የሽፋን ፎቶ ነው። |  |
| S3.5 | `wizard.stepHints.price` | Set the price and when it is available. | ዋጋውን እና ሲገኝ የሚሆንበትን ይወስኑ። |  |
| S3.5 | `wizard.stepHints.review` | Check the automatic results, then submit. | አውቶማቲክ ውጤቶቹን ያረጋግጡ፣ ከዚያ ያስገቡ። |  |
| S3.5 | `wizard.fields.purpose` | I want to | ፈልጋለሁ |  |
| S3.5 | `wizard.fields.purposeRent` | Rent it out | ማከራየት |  |
| S3.5 | `wizard.fields.purposeSale` | Sell it | መሸጥ |  |
| S3.5 | `wizard.fields.propertyType` | Property type | የንብረት ዓይነት |  |
| S3.5 | `wizard.fields.types.apartment` | Apartment | አፓርትመንት |  |
| S3.5 | `wizard.fields.types.house` | House | ቤት |  |
| S3.5 | `wizard.fields.types.condo` | Condominium | ኮንዶሚኒየም |  |
| S3.5 | `wizard.fields.types.commercial` | Commercial | የንግድ |  |
| S3.5 | `wizard.fields.types.land` | Land | መሬት |  |
| S3.5 | `wizard.fields.subCity` | Sub-city | ክፍለ ከተማ |  |
| S3.5 | `wizard.fields.subCityPlaceholder` | Choose a sub-city | ክፍለ ከተማ ይምረጡ |  |
| S3.5 | `wizard.fields.neighborhood` | Neighbourhood or landmark | ሰፈር ወይም ምልክት |  |
| S3.5 | `wizard.fields.neighborhoodHint` | For example, near Edna Mall | ለምሳሌ፣ ኤድና ሞል አጠገብ |  |
| S3.5 | `wizard.fields.title` | Title | ርዕስ |  |
| S3.5 | `wizard.fields.titleHint` | At least {min} characters, for example “Two bedroom apartment in Bole”. | ቢያንስ {min} ቁምፊዎች፣ ለምሳሌ “በቦሌ ባለ ሁለት መኝታ አፓርትመንት”። |  |
| S3.5 | `wizard.fields.description` | Description | መግለጫ |  |
| S3.5 | `wizard.fields.descriptionHint` | At least {min} characters. Do not put phone numbers or links here; buyers contact you through Gezalink. | ቢያንስ {min} ቁምፊዎች። የስልክ ቁጥር ወይም አገናኝ እዚህ አያስገቡ፤ ገዢዎች በGezalink በኩል ያገኙዎታል። |  |
| S3.5 | `wizard.fields.bedrooms` | Bedrooms | መኝታ ቤቶች |  |
| S3.5 | `wizard.fields.bathrooms` | Bathrooms | መታጠቢያ ቤቶች |  |
| S3.5 | `wizard.fields.area` | Area (m²) | ስፋት (ካ.ሜ) |  |
| S3.5 | `wizard.fields.floors` | Floors in the building | የሕንፃው ፎቆች |  |
| S3.5 | `wizard.fields.furnished` | Furnished | ዕቃ የተሟላለት |  |
| S3.5 | `wizard.fields.construction` | Construction status | የግንባታ ሁኔታ |  |
| S3.5 | `wizard.fields.constructionOptions.ready_to_move` | Ready to move in | ለመግባት ዝግጁ |  |
| S3.5 | `wizard.fields.constructionOptions.under_construction` | Under construction | በግንባታ ላይ |  |
| S3.5 | `wizard.fields.constructionOptions.off_plan` | Off plan | በንድፍ ደረጃ |  |
| S3.5 | `wizard.fields.price` | Price (ETB) | ዋጋ (ብር) |  |
| S3.5 | `wizard.fields.priceRent` | Rent per month (ETB) | የወር ኪራይ (ብር) |  |
| S3.5 | `wizard.fields.priceSale` | Asking price (ETB) | የመነሻ ዋጋ (ብር) |  |
| S3.5 | `wizard.fields.negotiable` | The price is negotiable | ዋጋው ይደራደራል |  |
| S3.5 | `wizard.fields.availability` | Available from | የሚገኝበት ቀን |  |
| S3.5 | `wizard.amenities.has_parking` | Parking | ፓርኪንግ |  |
| S3.5 | `wizard.amenities.has_generator` | Generator | ጀነሬተር |  |
| S3.5 | `wizard.amenities.has_water_tank` | Water tank | የውሃ ታንከር |  |
| S3.5 | `wizard.amenities.has_elevator` | Elevator | አሳንሰር |  |
| S3.5 | `wizard.amenities.has_security_guard` | Security guard | ጥበቃ |  |
| S3.5 | `wizard.amenities.has_balcony_terrace` | Balcony or terrace | በረንዳ ወይም ቴራስ |  |
| S3.5 | `wizard.errors.required` | This is required. | ይህ ያስፈልጋል። |  |
| S3.5 | `wizard.errors.titleShort` | The title needs at least {min} characters. | ርዕሱ ቢያንስ {min} ቁምፊዎች ያስፈልገዋል። |  |
| S3.5 | `wizard.errors.titleLong` | The title is too long. | ርዕሱ በጣም ረጅም ነው። |  |
| S3.5 | `wizard.errors.descriptionShort` | The description needs at least {min} characters. | መግለጫው ቢያንስ {min} ቁምፊዎች ያስፈልገዋል። |  |
| S3.5 | `wizard.errors.descriptionLong` | The description is too long. | መግለጫው በጣም ረጅም ነው። |  |
| S3.5 | `wizard.errors.number` | Enter a valid whole number. | ትክክለኛ ሙሉ ቁጥር ያስገቡ። |  |
| S3.5 | `wizard.errors.pricePositive` | Enter a price above zero. | ከዜሮ በላይ ዋጋ ያስገቡ። |  |
| S3.5 | `wizard.errors.coordinates` | Place the pin again. | ምልክቱን እንደገና ያስቀምጡ። |  |
| S3.5 | `wizard.errors.photosFew` | Add at least {min} photos. | ቢያንስ {min} ፎቶዎችን ይጨምሩ። |  |
| S3.5 | `wizard.map.label` | Pin on the map | በካርታ ላይ ምልክት |  |
| S3.5 | `wizard.map.hint` | Click the map to place the pin, or drag it. Buyers only see an approximate area, never the exact pin. | ምልክት ለማስቀመጥ ካርታውን ይጫኑ ወይም ይጎትቱት። ገዢዎች ግምታዊ አካባቢ ብቻ ያያሉ፤ ትክክለኛ ምልክቱን በፍጹም አያዩም። |  |
| S3.5 | `wizard.map.clear` | Remove the pin | ምልክቱን አስወግድ |  |
| S3.5 | `wizard.map.approx` | Shown to buyers as an approximate area | ለገዢዎች እንደ ግምታዊ አካባቢ ይታያል |  |
| S3.5 | `wizard.map.optional` | Optional | አማራጭ |  |
| S3.5 | `wizard.nav.back` | Back | ተመለስ |  |
| S3.5 | `wizard.nav.continue` | Continue | ቀጥል |  |
| S3.5 | `wizard.nav.saving` | Saving… | በማስቀመጥ ላይ… |  |
| S3.5 | `wizard.nav.saved` | Draft saved | ረቂቅ ተቀምጧል |  |
| S3.5 | `wizard.nav.saveFailed` | Could not save. Your changes are still on this page. | ማስቀመጥ አልተቻለም። ለውጦችዎ አሁንም በዚህ ገጽ ላይ አሉ። |  |
| S3.5 | `wizard.nav.saveChanges` | Save changes | ለውጦችን አስቀምጥ |  |
| S3.5 | `wizard.nav.changesSaved` | Changes saved. | ለውጦች ተቀምጠዋል። |  |
| S3.5 | `wizard.nav.toDashboard` | Back to my listings | ወደ ዝርዝሮቼ ተመለስ |  |
| S3.5 | `wizard.nav.retry` | Try again | እንደገና ሞክር |  |
| S3.5 | `wizard.photos.add` | Add photos | ፎቶዎችን ጨምር |  |
| S3.5 | `wizard.photos.drop` | Choose photos to upload | ለመስቀል ፎቶዎችን ይምረጡ |  |
| S3.5 | `wizard.photos.formats` | JPG, PNG or WebP, up to 8 MB each, at least 800 × 600 pixels. | JPG፣ PNG ወይም WebP፣ እያንዳንዱ እስከ 8 ሜባ፣ ቢያንስ 800 × 600 ፒክሰል። |  |
| S3.5 | `wizard.photos.count` | {count} of {max} photos | {count} ከ{max} ፎቶዎች |  |
| S3.5 | `wizard.photos.cover` | Cover | ሽፋን |  |
| S3.5 | `wizard.photos.makeCover` | Make cover | ሽፋን አድርግ |  |
| S3.5 | `wizard.photos.remove` | Remove photo {n} | ፎቶ {n}ን አስወግድ |  |
| S3.5 | `wizard.photos.earlier` | Move photo {n} earlier | ፎቶ {n}ን ወደፊት አንቀሳቅስ |  |
| S3.5 | `wizard.photos.later` | Move photo {n} later | ፎቶ {n}ን ወደኋላ አንቀሳቅስ |  |
| S3.5 | `wizard.photos.dragHint` | Drag photos to change the order, or use the arrows. | ቅደም ተከተሉን ለመቀየር ፎቶዎችን ይጎትቱ ወይም ቀስቶቹን ይጠቀሙ። |  |
| S3.5 | `wizard.photos.photoAlt` | Photo {n} | ፎቶ {n} |  |
| S3.5 | `wizard.photos.uploading` | Uploading {name}… | {name}ን በመስቀል ላይ… |  |
| S3.5 | `wizard.photos.needDraft` | Finish the earlier steps first, so photos have a listing to belong to. | ፎቶዎች የሚገቡበት ዝርዝር እንዲኖር መጀመሪያ የቀደሙትን ደረጃዎች ይጨርሱ። |  |
| S3.5 | `wizard.photos.hintSmall` | Photo {n} is small. Larger photos sell better. | ፎቶ {n} ትንሽ ነው። ትላልቅ ፎቶዎች የተሻለ ይሸጣሉ። |  |
| S3.5 | `wizard.photos.hintPortrait` | Photo {n} is tall. Landscape photos fit the listing page best. | ፎቶ {n} ረጅም ነው። አግድም ፎቶዎች ለዝርዝር ገጹ ይስማማሉ። |  |
| S3.5 | `wizard.photos.tooBig` | {name} is larger than 8 MB. | {name} ከ8 ሜባ ይበልጣል። |  |
| S3.5 | `wizard.photos.badType` | {name} is not a JPG, PNG or WebP image. | {name} JPG፣ PNG ወይም WebP ምስል አይደለም። |  |
| S3.5 | `wizard.photos.failed` | {name} could not be uploaded. | {name} መስቀል አልተቻለም። |  |
| S3.5 | `wizard.photos.tooMany` | You can add up to {max} photos. | እስከ {max} ፎቶዎችን መጨመር ይችላሉ። |  |
| S3.5 | `wizard.photos.videoNote` | To add a video, use the Gezalink app. | ቪዲዮ ለመጨመር የGezalink መተግበሪያን ይጠቀሙ። |  |
| S3.5 | `wizard.review.summary` | Your listing | ዝርዝርዎ |  |
| S3.5 | `wizard.review.edit` | Edit | አስተካክል |  |
| S3.5 | `wizard.review.checksTitle` | Automatic checks | አውቶማቲክ ፍተሻዎች |  |
| S3.5 | `wizard.review.checksHint` | These run again when you submit. A moderator sees the same results. | እነዚህ ሲያስገቡ እንደገና ይሠራሉ። አወያይ ተመሳሳይ ውጤቶችን ያያል። |  |
| S3.5 | `wizard.review.running` | Running the checks… | ፍተሻዎችን በማሄድ ላይ… |  |
| S3.5 | `wizard.review.rerun` | Run the checks again | ፍተሻዎቹን እንደገና አሂድ |  |
| S3.5 | `wizard.review.checksFailed` | We could not run the checks. You can still submit. | ፍተሻዎቹን ማሄድ አልተቻለም። አሁንም ማስገባት ይችላሉ። |  |
| S3.5 | `wizard.review.status.pass` | Passed | አልፏል |  |
| S3.5 | `wizard.review.status.warn` | Check this | ይመልከቱት |  |
| S3.5 | `wizard.review.status.fail` | Needs fixing | መስተካከል አለበት |  |
| S3.5 | `wizard.review.checks.required_fields` | Required details | አስፈላጊ መረጃዎች |  |
| S3.5 | `wizard.review.checks.text_policy` | Text | ጽሑፍ |  |
| S3.5 | `wizard.review.checks.duplicate_photos` | Photos are your own | ፎቶዎቹ የእርስዎ ናቸው |  |
| S3.5 | `wizard.review.checks.duplicate_listing` | Not already listed | ቀድሞ አልተዘረዘረም |  |
| S3.5 | `wizard.review.checks.price_sanity` | Price in line with the area | ዋጋው ከአካባቢው ጋር ይስማማል |  |
| S3.5 | `wizard.review.checks.image_quality` | Photo quality | የፎቶ ጥራት |  |
| S3.5 | `wizard.review.messages.required_fields.pass` | Everything required is filled in. | የሚያስፈልገው ሁሉ ተሞልቷል። | Result line of one automatic check |
| S3.5 | `wizard.review.messages.required_fields.fail` | Still needed: {fields}. | አሁንም የሚያስፈልግ፦ {fields}። | Result line of one automatic check |
| S3.5 | `wizard.review.messages.text_policy.pass` | No phone numbers, links or banned wording found. | የስልክ ቁጥር፣ አገናኝ ወይም የተከለከለ ቃል አልተገኘም። | Result line of one automatic check |
| S3.5 | `wizard.review.messages.text_policy.warn` | The text has a phone number, a link or wording we may remove. Take it out and buyers can still reach you through Gezalink. | ጽሑፉ የስልክ ቁጥር፣ አገናኝ ወይም ልናስወግደው የምንችለው ቃል አለው። ያውጡት፤ ገዢዎች አሁንም በGezalink በኩል ያገኙዎታል። | Result line of one automatic check |
| S3.5 | `wizard.review.messages.text_policy.fail` | The text has wording that is not allowed. Rewrite it before submitting. | ጽሑፉ የማይፈቀድ ቃል አለው። ከማስገባትዎ በፊት እንደገና ይጻፉት። | Result line of one automatic check |
| S3.5 | `wizard.review.messages.duplicate_photos.pass` | No photo matches another listing. | ምንም ፎቶ ከሌላ ዝርዝር ጋር አይመሳሰልም። | Result line of one automatic check |
| S3.5 | `wizard.review.messages.duplicate_photos.warn` | {count, plural, one {# photo looks like one on another listing.} other {# photos look like ones on another listing.}} Use your own photos. | {count, plural, one {# ፎቶ በሌላ ዝርዝር ላይ ካለ ጋር ይመሳሰላል።} other {# ፎቶዎች በሌላ ዝርዝር ላይ ካሉ ጋር ይመሳሰላሉ።}} የራስዎን ፎቶዎች ይጠቀሙ። | Result line of one automatic check |
| S3.5 | `wizard.review.messages.duplicate_photos.fail` | Several photos match other listings. Replace them with your own. | ብዙ ፎቶዎች ከሌሎች ዝርዝሮች ጋር ይመሳሰላሉ። በራስዎ ፎቶዎች ይተኩ። | Result line of one automatic check |
| S3.5 | `wizard.review.messages.duplicate_listing.pass` | You have no similar listing. | ተመሳሳይ ዝርዝር የለዎትም። | Result line of one automatic check |
| S3.5 | `wizard.review.messages.duplicate_listing.warn` | You already have a very similar listing. Check you are not listing it twice. | በጣም ተመሳሳይ ዝርዝር አስቀድሞ አለዎት። ሁለት ጊዜ እንዳልዘረዘሩት ያረጋግጡ። | Result line of one automatic check |
| S3.5 | `wizard.review.messages.price_sanity.pass` | The price is within the usual range. | ዋጋው በተለመደው ክልል ውስጥ ነው። | Result line of one automatic check |
| S3.5 | `wizard.review.messages.price_sanity.warn_low` | The price is far below similar listings. Check for a missing zero. | ዋጋው ከተመሳሳይ ዝርዝሮች በጣም ያነሰ ነው። የጎደለ ዜሮ እንደሆነ ያረጋግጡ። | Result line of one automatic check |
| S3.5 | `wizard.review.messages.price_sanity.warn_high` | The price is far above similar listings. Check for an extra zero. | ዋጋው ከተመሳሳይ ዝርዝሮች በጣም ከፍ ያለ ነው። ተጨማሪ ዜሮ እንደሆነ ያረጋግጡ። | Result line of one automatic check |
| S3.5 | `wizard.review.messages.image_quality.pass` | Photos are large enough and not blank. | ፎቶዎቹ በቂ ትልቅ እና ባዶ አይደሉም። | Result line of one automatic check |
| S3.5 | `wizard.review.messages.image_quality.warn` | Some photos are small or still being checked. | አንዳንድ ፎቶዎች ትንሽ ናቸው ወይም አሁንም እየተፈተሹ ነው። | Result line of one automatic check |
| S3.5 | `wizard.review.missing.title` | a title | ርዕስ |  |
| S3.5 | `wizard.review.missing.price` | a price | ዋጋ |  |
| S3.5 | `wizard.review.missing.description` | a description | መግለጫ |  |
| S3.5 | `wizard.review.missing.photos` | at least 3 photos | ቢያንስ 3 ፎቶዎች |  |
| S3.5 | `wizard.review.missing.sub_city` | a sub-city | ክፍለ ከተማ |  |
| S3.5 | `wizard.review.missing.type` | a type | ዓይነት |  |
| S3.5 | `wizard.review.missing.purpose` | a purpose | ዓላማ |  |
| S3.5 | `wizard.review.fix` | Fix | አስተካክል |  |
| S3.5 | `wizard.review.submit` | Submit for review | ለግምገማ አስገባ |  |
| S3.5 | `wizard.review.submitting` | Submitting… | በማስገባት ላይ… |  |
| S3.5 | `wizard.review.resubmit` | Submit again | እንደገና አስገባ |  |
| S3.5 | `wizard.review.submitHint` | Most listings are reviewed within a day. Verified owners and agencies go live straight away when every check passes. | አብዛኞቹ ዝርዝሮች በአንድ ቀን ውስጥ ይገመገማሉ። የተረጋገጡ ባለቤቶች እና ኤጀንሲዎች ሁሉም ፍተሻዎች ሲያልፉ ወዲያውኑ በቀጥታ ይወጣሉ። |  |
| S3.5 | `wizard.review.phoneTitle` | Verify your phone first | መጀመሪያ ስልክዎን ያረጋግጡ |  |
| S3.5 | `wizard.review.phoneBody` | A listing can only be submitted from a verified phone number. Your draft is saved. Verify it in the Gezalink app. | ዝርዝር ሊገባ የሚችለው ከተረጋገጠ ስልክ ቁጥር ብቻ ነው። ረቂቅዎ ተቀምጧል። በGezalink መተግበሪያ ያረጋግጡት። |  |
| S3.5 | `wizard.review.wentLive` | Your listing is live. | ዝርዝርዎ በቀጥታ ላይ ነው። |  |
| S3.5 | `wizard.review.inReview` | Submitted. A moderator will review it, and we will tell you the result. | ገብቷል። አወያይ ይገመግመዋል፤ ውጤቱንም እንነግርዎታለን። |  |
| S3.5 | `wizard.review.viewListing` | View listing | ዝርዝሩን ይመልከቱ |  |
| S3.5 | `wizard.review.rejectedNoteTitle` | Changes were requested | ለውጦች ተጠይቀዋል |  |
| S3.5 | `wizard.review.liveNote` | This listing is live. Changes to wording, amenities and small price changes apply at once. A bigger price change, or a different purpose, type or location, waits for review while the current version stays visible. | ይህ ዝርዝር በቀጥታ ላይ ነው። የቃላት፣ የመገልገያ እና ትንሽ የዋጋ ለውጦች ወዲያውኑ ይተገበራሉ። ትልቅ የዋጋ ለውጥ ወይም የተለየ ዓላማ፣ ዓይነት ወይም አካባቢ አሁን ያለው ስሪት እንደታየ እየቆየ ግምገማ ይጠብቃል። |  |
| S3.5 | `wizard.review.revisionSent` | Saved. Part of your edit waits for review; the current version stays live. | ተቀምጧል። የማስተካከያዎ የተወሰነ ክፍል ግምገማ ይጠብቃል፤ አሁን ያለው ስሪት በቀጥታ ላይ ይቆያል። |  |
| S3.5 | `wizard.flagOff.title` | Listing on the web is coming soon | በድር ላይ መዘርዘር በቅርቡ ይመጣል |  |
| S3.5 | `wizard.flagOff.body` | For now, create and edit listings in the Gezalink app. | ለአሁኑ ዝርዝሮችን በGezalink መተግበሪያ ይፍጠሩ እና ያስተካክሉ። |  |
| S3.5 | `wizard.notEditable.title` | This listing can no longer be edited | ይህ ዝርዝር ከዚህ በኋላ ሊስተካከል አይችልም |  |
| S3.5 | `wizard.notEditable.body` | Listings that are rented, sold, removed or deleted are closed. | የተከራዩ፣ የተሸጡ፣ የተወገዱ ወይም የተሰረዙ ዝርዝሮች ተዘግተዋል። |  |
| S3.5 | `wizard.notFound.title` | We could not find that listing | ያንን ዝርዝር ማግኘት አልቻልንም |  |
| S3.5 | `wizard.notFound.body` | It may have been deleted, or it belongs to another account. | ተሰርዞ ሊሆን ይችላል፣ ወይም የሌላ መለያ ሊሆን ይችላል። |  |
| S3.5 | `agencyForm.title` | Become an agency | ኤጀንሲ ይሁኑ |  |
| S3.5 | `agencyForm.editTitle` | Your agency page | የእርስዎ የኤጀንሲ ገጽ |  |
| S3.5 | `agencyForm.intro` | An agency page shows your business, your badges and your live listings to buyers at a public address. You can keep listing as before. | የኤጀንሲ ገጽ ንግድዎን፣ ባጆችዎን እና በቀጥታ ላይ ያሉ ዝርዝሮችዎን በሕዝብ አድራሻ ለገዢዎች ያሳያል። እንደበፊቱ መዘርዘር መቀጠል ይችላሉ። |  |
| S3.5 | `agencyForm.businessName` | Business name | የንግድ ስም |  |
| S3.5 | `agencyForm.slug` | Page address | የገጽ አድራሻ |  |
| S3.5 | `agencyForm.slugHint` | Letters, numbers and hyphens. It cannot be changed later. | ፊደላት፣ ቁጥሮች እና ሰረዞች። በኋላ ሊቀየር አይችልም። |  |
| S3.5 | `agencyForm.slugFree` | This address is free. | ይህ አድራሻ ነጻ ነው። |  |
| S3.5 | `agencyForm.slugTaken` | This address is taken. Try another. | ይህ አድራሻ ተወስዷል። ሌላ ይሞክሩ። |  |
| S3.5 | `agencyForm.slugChecking` | Checking… | በመፈተሽ ላይ… |  |
| S3.5 | `agencyForm.slugInvalid` | Use 3 to 60 lowercase letters, numbers and single hyphens. | ከ3 እስከ 60 ትናንሽ ፊደላት፣ ቁጥሮች እና ነጠላ ሰረዞች ይጠቀሙ። |  |
| S3.5 | `agencyForm.aboutEn` | About (English) | ስለ እኛ (እንግሊዝኛ) |  |
| S3.5 | `agencyForm.aboutAm` | About (Amharic) | ስለ እኛ (አማርኛ) |  |
| S3.5 | `agencyForm.aboutHint` | Up to 2000 characters. Fill in the languages your clients read. | እስከ 2000 ቁምፊዎች። ደንበኞችዎ የሚያነቧቸውን ቋንቋዎች ይሙሉ። |  |
| S3.5 | `agencyForm.officeAddress` | Office address | የቢሮ አድራሻ |  |
| S3.5 | `agencyForm.subCity` | Office sub-city | የቢሮ ክፍለ ከተማ |  |
| S3.5 | `agencyForm.subCityNone` | Not set | አልተወሰነም |  |
| S3.5 | `agencyForm.officePhone` | Office phone | የቢሮ ስልክ |  |
| S3.5 | `agencyForm.officePhoneHint` | Shown on your public page. | በሕዝብ ገጽዎ ላይ ይታያል። |  |
| S3.5 | `agencyForm.website` | Website | ድር ጣቢያ |  |
| S3.5 | `agencyForm.websiteHint` | Starting with https:// | በhttps:// የሚጀምር |  |
| S3.5 | `agencyForm.languages` | Languages spoken | የሚነገሩ ቋንቋዎች |  |
| S3.5 | `agencyForm.languageNames.en` | English | እንግሊዝኛ |  |
| S3.5 | `agencyForm.languageNames.am` | Amharic | አማርኛ |  |
| S3.5 | `agencyForm.languageNames.om` | Oromo | ኦሮምኛ |  |
| S3.5 | `agencyForm.languageNames.ti` | Tigrinya | ትግርኛ |  |
| S3.5 | `agencyForm.languageNames.so` | Somali | ሶማሊኛ |  |
| S3.5 | `agencyForm.languageNames.aa` | Afar | አፋርኛ |  |
| S3.5 | `agencyForm.logo` | Logo | አርማ |  |
| S3.5 | `agencyForm.cover` | Cover image | የሽፋን ምስል |  |
| S3.5 | `agencyForm.chooseImage` | Choose an image | ምስል ይምረጡ |  |
| S3.5 | `agencyForm.replaceImage` | Replace | ተካ |  |
| S3.5 | `agencyForm.removeImage` | Remove | አስወግድ |  |
| S3.5 | `agencyForm.imageHint` | JPG, PNG or WebP, up to 5 MB. | JPG፣ PNG ወይም WebP፣ እስከ 5 ሜባ። |  |
| S3.5 | `agencyForm.uploading` | Uploading… | በመስቀል ላይ… |  |
| S3.5 | `agencyForm.logoAlt` | Agency logo | የኤጀንሲ አርማ |  |
| S3.5 | `agencyForm.coverAlt` | Agency cover image | የኤጀንሲ የሽፋን ምስል |  |
| S3.5 | `agencyForm.create` | Create agency page | የኤጀንሲ ገጽ ፍጠር |  |
| S3.5 | `agencyForm.creating` | Creating… | በመፍጠር ላይ… |  |
| S3.5 | `agencyForm.save` | Save changes | ለውጦችን አስቀምጥ |  |
| S3.5 | `agencyForm.saving` | Saving… | በማስቀመጥ ላይ… |  |
| S3.5 | `agencyForm.saved` | Saved. | ተቀምጧል። |  |
| S3.5 | `agencyForm.licenceTitle` | Next: verify your business licence | ቀጥሎ፦ የንግድ ፈቃድዎን ያረጋግጡ |  |
| S3.5 | `agencyForm.licenceBody` | A moderator checks your trade licence and gives your agency the Verified Agency badge. Verified agencies go live without waiting for a review when every check passes. Submit the licence in the Gezalink app. | አወያይ የንግድ ፈቃድዎን ይፈትሻል እና ለኤጀንሲዎ የተረጋገጠ ኤጀንሲ ባጅ ይሰጣል። የተረጋገጡ ኤጀንሲዎች ሁሉም ፍተሻዎች ሲያልፉ ግምገማ ሳይጠብቁ በቀጥታ ይወጣሉ። ፈቃዱን በGezalink መተግበሪያ ያስገቡ። |  |
| S3.5 | `agencyForm.created` | Your agency page is ready. | የኤጀንሲ ገጽዎ ዝግጁ ነው። |  |
| S3.5 | `agencyForm.viewPage` | View your page | ገጽዎን ይመልከቱ |  |
| S3.5 | `agencyForm.toDashboard` | Go to my listings | ወደ ዝርዝሮቼ ሂድ |  |
| S3.5 | `agencyForm.errors.invalid_business_name` | Enter your business name (up to 120 characters). | የንግድ ስምዎን ያስገቡ (እስከ 120 ቁምፊዎች)። |  |
| S3.5 | `agencyForm.errors.invalid_slug` | That address is not valid. | ያ አድራሻ ትክክል አይደለም። |  |
| S3.5 | `agencyForm.errors.slug_taken` | That address is taken. Try another. | ያ አድራሻ ተወስዷል። ሌላ ይሞክሩ። |  |
| S3.5 | `agencyForm.errors.already_agency` | You already have an agency page. | አስቀድሞ የኤጀንሲ ገጽ አለዎት። |  |
| S3.5 | `agencyForm.errors.not_agency` | You do not have an agency page yet. | እስካሁን የኤጀንሲ ገጽ የለዎትም። |  |
| S3.5 | `agencyForm.errors.invalid_phone` | Enter a valid Ethiopian phone number. | ትክክለኛ የኢትዮጵያ ስልክ ቁጥር ያስገቡ። |  |
| S3.5 | `agencyForm.errors.invalid_website` | Enter a web address that starts with http:// or https://. | በhttp:// ወይም በhttps:// የሚጀምር የድር አድራሻ ያስገቡ። |  |
| S3.5 | `agencyForm.errors.invalid_about` | The text is too long (2000 characters at most). | ጽሑፉ በጣም ረጅም ነው (ቢበዛ 2000 ቁምፊዎች)። |  |
| S3.5 | `agencyForm.errors.invalid_languages` | Choose from the languages listed. | ከተዘረዘሩት ቋንቋዎች ይምረጡ። |  |
| S3.5 | `agencyForm.errors.invalid_sub_city` | Choose a sub-city from the list. | ከዝርዝሩ ክፍለ ከተማ ይምረጡ። |  |
| S3.5 | `agencyForm.errors.invalid_media_key` | That image could not be used. Upload it again. | ያ ምስል ጥቅም ላይ ሊውል አልቻለም። እንደገና ይስቀሉት። |  |
| S3.5 | `agencyForm.errors.file_too_large` | The image is larger than 5 MB. | ምስሉ ከ5 ሜባ ይበልጣል። |  |
| S3.5 | `agencyForm.errors.unsupported_format` | Use a JPG, PNG or WebP image. | JPG፣ PNG ወይም WebP ምስል ይጠቀሙ። |  |
| S3.5 | `agencyForm.errors.forbidden` | Your account cannot have an agency page. | መለያዎ የኤጀንሲ ገጽ ሊኖረው አይችልም። |  |
| S3.5 | `agencyForm.errors.account_suspended` | Your account is suspended, so changes are paused. | መለያዎ ታግዷል፤ ስለዚህ ለውጦች ቆመዋል። |  |
| S3.5 | `agencyForm.errors.generic` | Something went wrong. Please try again. | የሆነ ችግር ተፈጥሯል። እባክዎ እንደገና ይሞክሩ። |  |
| S3.5 | `listerPage.agencyEyebrow` | Agency | ኤጀንሲ |  |
| S3.5 | `listerPage.individualEyebrow` | Lister | ዝርዝር አቅራቢ |  |
| S3.5 | `listerPage.memberSince` | Member since {year} | ከ{year} ጀምሮ አባል |  |
| S3.5 | `listerPage.about` | About | ስለ እኛ |  |
| S3.5 | `listerPage.details` | Details | ዝርዝር መረጃ |  |
| S3.5 | `listerPage.office` | Office | ቢሮ |  |
| S3.5 | `listerPage.phone` | Office phone | የቢሮ ስልክ |  |
| S3.5 | `listerPage.website` | Website | ድር ጣቢያ |  |
| S3.5 | `listerPage.languages` | Languages | ቋንቋዎች |  |
| S3.5 | `listerPage.licence` | Trade licence | የንግድ ፈቃድ |  |
| S3.5 | `listerPage.languageNames.en` | English | እንግሊዝኛ |  |
| S3.5 | `listerPage.languageNames.am` | Amharic | አማርኛ |  |
| S3.5 | `listerPage.languageNames.om` | Oromo | ኦሮምኛ |  |
| S3.5 | `listerPage.languageNames.ti` | Tigrinya | ትግርኛ |  |
| S3.5 | `listerPage.languageNames.so` | Somali | ሶማሊኛ |  |
| S3.5 | `listerPage.languageNames.aa` | Afar | አፋርኛ |  |
| S3.5 | `listerPage.listingsTitle` | Live listings | በቀጥታ ላይ ያሉ ዝርዝሮች |  |
| S3.5 | `listerPage.listingsCount` | {count, plural, =0 {No live listings} one {# live listing} other {# live listings}} | {count, plural, =0 {በቀጥታ ላይ ዝርዝር የለም} one {# በቀጥታ ላይ ያለ ዝርዝር} other {# በቀጥታ ላይ ያሉ ዝርዝሮች}} |  |
| S3.5 | `listerPage.noListings` | Nothing is listed right now | አሁን የተዘረዘረ ነገር የለም |  |
| S3.5 | `listerPage.noListingsBody` | Check back soon, or browse all listings. | በቅርቡ ተመልሰው ይመልከቱ፣ ወይም ሁሉንም ዝርዝሮች ያስሱ። |  |
| S3.5 | `listerPage.browseAll` | Browse all listings | ሁሉንም ዝርዝሮች አስስ |  |
| S3.5 | `listerPage.pagination` | Listings pages | የዝርዝር ገጾች |  |
| S3.5 | `listerPage.prev` | Previous page | ቀዳሚ ገጽ |  |
| S3.5 | `listerPage.next` | Next page | ቀጣይ ገጽ |  |
| S3.5 | `listerPage.pageOf` | Page {page} of {count} | ገጽ {page} ከ{count} |  |
| S3.5 | `listerPage.logoAlt` | {name} logo | የ{name} አርማ |  |
| S3.5 | `listerPage.descriptionAgency` | {name} on Gezalink: live listings, badges and contact details. | {name} በGezalink፦ በቀጥታ ላይ ያሉ ዝርዝሮች፣ ባጆች እና የመገናኛ መረጃ። | Page title / meta description |
| S3.5 | `listerPage.titleIndividual` | {name} on Gezalink | {name} በGezalink | Page title / meta description |
| S3.5 | `listerPage.descriptionIndividual` | Live listings from {name} on Gezalink. | የ{name} በቀጥታ ላይ ያሉ ዝርዝሮች በGezalink። | Page title / meta description |
| S3.5 | `listerPage.notice` | Contact details are shared per listing, not on this page. | የመገናኛ መረጃ በዝርዝር ነው የሚጋራው፣ በዚህ ገጽ ላይ አይደለም። |  |
| S3.6 | `wizard.review.msg.duplicate_photos_warn_one` | 1 photo looks like one on another listing. Use your own photos. | 1 ፎቶ በሌላ ዝርዝር ላይ ካለ ጋር ይመሳሰላል። የራስዎን ፎቶዎች ይጠቀሙ። |  |
| S3.6 | `wizard.review.msg.duplicate_photos_warn_many` | {count} photos look like ones on another listing. Use your own photos. | {count} ፎቶዎች በሌላ ዝርዝር ላይ ካሉ ጋር ይመሳሰላሉ። የራስዎን ፎቶዎች ይጠቀሙ። |  |
| S3.6 | `account.myListings` | My listings | የእኔ ዝርዝሮች |  |
| S3.6 | `account.myListingsHint` | Publish, edit and renew your listings | ዝርዝሮችዎን ያትሙ፣ ያስተካክሉ እና ያድሱ |  |
| S3.6 | `account.verification` | Verification | ማረጋገጫ |  |
| S3.6 | `account.verificationHint` | Phone, ID and business licence | ስልክ፣ መታወቂያ እና የንግድ ፈቃድ |  |
| S3.6 | `lister.title` | My listings | የእኔ ዝርዝሮች |  |
| S3.6 | `lister.action.submit` | Submit for review | ለግምገማ አስገባ |  |
| S3.6 | `lister.newListingA11y` | Create a new listing | አዲስ ዝርዝር ፍጠር |  |
| S3.6 | `lister.loadFailed` | We could not load your listings. | ዝርዝሮችዎን መጫን አልተቻለም። |  |
| S3.6 | `lister.endsOn` | {count} days left | {count} ቀናት ቀርተዋል |  |
| S3.6 | `lister.endsToday` | Ends today | ዛሬ ያበቃል |  |
| S3.6 | `lister.ended` | Ended | አብቅቷል |  |
| S3.6 | `lister.photos` | {count} photos | {count} ፎቶዎች |  |
| S3.6 | `lister.openA11y` | Open {title} | {title}ን ክፈት |  |
| S3.6 | `lister.moreActions` | More actions | ተጨማሪ ድርጊቶች |  |
| S3.6 | `lister.cancel` | Cancel | ተወው |  |
| S3.6 | `lister.confirmArchive` | Delete this listing? It cannot come back. | ይህን ዝርዝር ይሰርዙ? መመለስ አይቻልም። | Delete = archive; it cannot come back |
| S3.6 | `lister.confirmPause` | Hide this listing from search? The time left on it keeps running. | ይህን ዝርዝር ከፍለጋ ይደብቁ? የቀረው ጊዜ መቁጠሩን ይቀጥላል። |  |
| S3.6 | `lister.confirmRenew` | Renew this listing? It goes back to review if anything changed. | ይህን ዝርዝር ያድሱ? የተለወጠ ነገር ካለ ወደ ግምገማ ይመለሳል። |  |
| S3.6 | `lister.confirmSubmit` | Submit this listing for review? | ይህን ዝርዝር ለግምገማ ያስገቡ? |  |
| S3.6 | `lister.closeTitle` | How did it end? | እንዴት ተጠናቀቀ? |  |
| S3.6 | `lister.closeRented` | It was rented | ተከራይቷል |  |
| S3.6 | `lister.closeSold` | It was sold | ተሽጧል |  |
| S3.6 | `lister.actionDone` | Done. | ተጠናቅቋል። |  |
| S3.6 | `lister.wentLive` | Your listing is live. | ዝርዝርዎ በቀጥታ ላይ ነው። |  |
| S3.6 | `lister.submittedForReview` | Submitted. A moderator will review it, and we will tell you the result. | ገብቷል። አወያይ ይገመግመዋል፤ ውጤቱንም እንነግርዎታለን። |  |
| S3.6 | `lister.status.draft` | Draft | ረቂቅ |  |
| S3.6 | `lister.status.pending_payment` | Waiting for payment | ክፍያ ይጠበቃል |  |
| S3.6 | `lister.status.pending_review` | In review | በግምገማ ላይ |  |
| S3.6 | `lister.status.active` | Live | በቀጥታ ላይ |  |
| S3.6 | `lister.status.paused` | Paused | ለጊዜው ቆሟል | Same text as `owner.statusPaused` |
| S3.6 | `lister.status.under_offer` | Under offer | ቅድመ ስምምነት ላይ | Same wording as `card.underOffer` (see S2.4): not "ቅናሽ", which reads as a discount |
| S3.6 | `lister.status.rented` | Rented | ተከራይቷል |  |
| S3.6 | `lister.status.sold` | Sold | ተሽጧል |  |
| S3.6 | `lister.status.expired` | Expired | አብቅቷል |  |
| S3.6 | `lister.status.rejected` | Changes requested | ለውጦች ተጠይቀዋል |  |
| S3.6 | `lister.status.removed` | Removed | ተወግዷል | A moderator take-down: must read as final |
| S3.6 | `lister.status.archived` | Archived | በማህደር ተቀምጧል |  |
| S3.6 | `lister.detail.title` | Your listing | ዝርዝርዎ |  |
| S3.6 | `lister.detail.checks` | Latest automatic checks | የቅርብ ጊዜ አውቶማቲክ ፍተሻዎች |  |
| S3.6 | `lister.detail.noChecks` | Nothing has been checked yet. The checks run when you submit. | ገና ምንም አልተፈተሸም። ፍተሻዎቹ ሲያስገቡ ይሠራሉ። |  |
| S3.6 | `lister.detail.price` | Price | ዋጋ |  |
| S3.6 | `lister.detail.perMonth` | {price} per month | በወር {price} |  |
| S3.6 | `lister.detail.photoCount` | Photos | ፎቶዎች |  |
| S3.6 | `lister.detail.location` | Location | አካባቢ |  |
| S3.6 | `lister.detail.endsAt` | Ends | ያበቃል |  |
| S3.6 | `lister.detail.availableFrom` | Available from | የሚገኝበት ቀን |  |
| S3.6 | `lister.detail.revisionTitle` | Your edit is waiting for review | የእርስዎ ማስተካከያ ግምገማ እየጠበቀ ነው |  |
| S3.6 | `lister.detail.revisionBody` | The current version stays live until a moderator approves the change. | አወያይ ለውጡን እስኪያጸድቅ ድረስ አሁን ያለው ስሪት በቀጥታ ላይ ይቆያል። |  |
| S3.6 | `lister.detail.viewPublic` | View the public page | የሕዝብ ገጹን ይመልከቱ |  |
| S3.6 | `lister.detail.notFound` | We could not find this listing. | ይህን ዝርዝር ማግኘት አልቻልንም። |  |
| S3.6 | `lister.gate.phoneTitle` | Verify your phone to publish | ለማተም ስልክዎን ያረጋግጡ |  |
| S3.6 | `lister.gate.phoneBody` | You can write drafts now. A listing can be submitted once your phone number is confirmed with a one-time code. | አሁን ረቂቆችን መጻፍ ይችላሉ። ዝርዝር ሊገባ የሚችለው ስልክ ቁጥርዎ በአንድ ጊዜ ኮድ ከተረጋገጠ በኋላ ነው። |  |
| S3.6 | `lister.gate.verifyPhone` | Verify my phone | ስልኬን አረጋግጥ |  |
| S3.6 | `lister.gate.verifyTitle` | Get verified | ይረጋገጡ |  |
| S3.6 | `lister.gate.verifyBodyOwner` | Verified owners skip the manual review when every automatic check passes. Submit your ID. | የተረጋገጡ ባለቤቶች ሁሉም አውቶማቲክ ፍተሻዎች ሲያልፉ በእጅ ግምገማውን ይዘላሉ። መታወቂያዎን ያስገቡ። |  |
| S3.6 | `lister.gate.verifyBodyAgency` | Verified agencies skip the manual review when every automatic check passes. Submit your business licence. | የተረጋገጡ ኤጀንሲዎች ሁሉም አውቶማቲክ ፍተሻዎች ሲያልፉ በእጅ ግምገማውን ይዘላሉ። የንግድ ፈቃድዎን ያስገቡ። |  |
| S3.6 | `lister.gate.verifyNow` | Verify now | አሁን አረጋግጥ |  |
| S3.6 | `wizard.title` | Create a listing | ዝርዝር ፍጠር |  |
| S3.6 | `wizard.editTitle` | Edit listing | ዝርዝር አስተካክል |  |
| S3.6 | `wizard.stepOf` | Step {step} of {count} | ደረጃ {step} ከ{count} |  |
| S3.6 | `wizard.draftSaved` | Your draft is saved. You can finish it later from My listings. | ረቂቅዎ ተቀምጧል። በኋላ ከ"የእኔ ዝርዝሮች" መጨረስ ይችላሉ። |  |
| S3.6 | `wizard.leaveTitle` | Leave without finishing? | ሳይጨርሱ ይውጡ? |  |
| S3.6 | `wizard.leaveBody` | Your draft is saved. You can finish it later. | ረቂቅዎ ተቀምጧል። በኋላ መጨረስ ይችላሉ። | Drafts are saved on every step |
| S3.6 | `wizard.leave` | Leave | ውጣ |  |
| S3.6 | `wizard.stay` | Keep editing | ማስተካከል ቀጥል |  |
| S3.6 | `wizard.notEditable` | This listing cannot be edited now. | ይህ ዝርዝር አሁን ሊስተካከል አይችልም። |  |
| S3.6 | `wizard.choose` | Choose | ይምረጡ |  |
| S3.6 | `wizard.subCityPlaceholder` | Choose a sub-city | ክፍለ ከተማ ይምረጡ |  |
| S3.6 | `wizard.searchSubCity` | Search sub-city or city | ክፍለ ከተማ ወይም ከተማ ይፈልጉ |  |
| S3.6 | `wizard.map.open` | Pick on the map | በካርታ ላይ ምረጥ |  |
| S3.6 | `wizard.map.change` | Change the pin | ምልክቱን ቀይር |  |
| S3.6 | `wizard.map.set` | Pin placed | ምልክት ተቀምጧል |  |
| S3.6 | `wizard.map.unset` | No pin yet | ገና ምልክት የለም |  |
| S3.6 | `wizard.map.approxNote` | Buyers only see an approximate area, never the exact pin. | ገዢዎች ግምታዊ አካባቢ ብቻ ያያሉ፤ ትክክለኛ ምልክቱን በፍጹም አያዩም። |  |
| S3.6 | `wizard.field.availabilityHint` | YYYY-MM-DD, or leave empty if it is available now | ዓዓዓዓ-ወወ-ቀቀ፣ አሁን የሚገኝ ከሆነ ባዶ ይተዉት |  |
| S3.6 | `wizard.field.floorsHint` | How many floors the building has | ሕንፃው ስንት ፎቆች እንዳሉት |  |
| S3.6 | `wizard.error.date` | Enter a date like 2027-01-15. | እንደ 2027-01-15 ያለ ቀን ያስገቡ። |  |
| S3.6 | `wizard.photos.title` | Photos | ፎቶዎች |  |
| S3.6 | `wizard.photos.library` | Library | ጋለሪ |  |
| S3.6 | `wizard.photos.camera` | Camera | ካሜራ |  |
| S3.6 | `wizard.photos.needDraft` | Finish the earlier steps first, so photos have a listing to belong to. | ፎቶዎች የሚገቡበት ዝርዝር እንዲኖር መጀመሪያ የቀደሙትን ደረጃዎች ይጨርሱ። |  |
| S3.6 | `wizard.photos.coverHint` | The first photo is the cover. Use the arrows to change the order. | የመጀመሪያው ፎቶ ሽፋን ነው። ቅደም ተከተሉን ለመቀየር ቀስቶቹን ይጠቀሙ። |  |
| S3.6 | `wizard.photos.removeConfirm` | Delete this photo? | ይህን ፎቶ ይሰርዙ? |  |
| S3.6 | `wizard.photos.removeA11y` | Delete photo {n} | ፎቶ {n}ን ሰርዝ |  |
| S3.6 | `wizard.photos.earlierA11y` | Move photo {n} earlier | ፎቶ {n}ን ወደፊት አንቀሳቅስ |  |
| S3.6 | `wizard.photos.laterA11y` | Move photo {n} later | ፎቶ {n}ን ወደኋላ አንቀሳቅስ |  |
| S3.6 | `wizard.photos.makeCoverA11y` | Make photo {n} the cover | ፎቶ {n}ን ሽፋን አድርግ |  |
| S3.6 | `wizard.photos.uploading` | Uploading… | በመስቀል ላይ… |  |
| S3.6 | `wizard.photos.limit` | You can add up to {max} photos. | እስከ {max} ፎቶዎችን መጨመር ይችላሉ። |  |
| S3.6 | `wizard.photos.permission` | Allow access in your phone settings to add photos. | ፎቶዎችን ለመጨመር በስልክዎ ቅንብሮች ውስጥ መዳረሻን ይፍቀዱ። |  |
| S3.6 | `wizard.video.title` | Video (optional) | ቪዲዮ (አማራጭ) |  |
| S3.6 | `wizard.video.limits` | 1 max · MP4 or WebM · up to 50 MB | ቢበዛ 1 · MP4 ወይም WebM · እስከ 50 ሜባ |  |
| S3.6 | `wizard.video.saveFirst` | Save the listing first | መጀመሪያ ዝርዝሩን ያስቀምጡ |  |
| S3.6 | `wizard.video.add` | Add video | ቪዲዮ ጨምር |  |
| S3.6 | `wizard.video.play` | Play video | ቪዲዮ አጫውት |  |
| S3.6 | `wizard.video.remove` | Remove video | ቪዲዮ አስወግድ |  |
| S3.6 | `wizard.video.noPreview` | The video preview is not ready yet. | የቪዲዮው ቅድመ እይታ ገና አልተዘጋጀም። |  |
| S3.6 | `wizard.video.errTitle` | The video could not be added | ቪዲዮው መጨመር አልተቻለም |  |
| S3.6 | `wizard.review.phoneBody` | A listing can only be submitted from a verified phone number. Your draft is saved. | ዝርዝር ሊገባ የሚችለው ከተረጋገጠ ስልክ ቁጥር ብቻ ነው። ረቂቅዎ ተቀምጧል። |  |
| S3.6 | `wizard.review.verifyPhone` | Verify my phone | ስልኬን አረጋግጥ |  |
| S3.6 | `wizard.review.toMyListings` | Back to my listings | ወደ ዝርዝሮቼ ተመለስ |  |
| S3.6 | `wizard.review.incomplete` | Some steps still need something. Fix them to submit. | አንዳንድ ደረጃዎች አሁንም የሚያስፈልጋቸው ነገር አለ። ለማስገባት ያስተካክሏቸው። |  |
| S3.6 | `wizard.review.rejectionNote` | Reviewer note | የገምጋሚ ማስታወሻ |  |
| S3.6 | `phone.title` | Verify your phone | ስልክዎን ያረጋግጡ |  |
| S3.6 | `phone.body` | We send a one-time code by SMS. You need a verified number to publish a listing. | በኤስኤምኤስ የአንድ ጊዜ ኮድ እንልካለን። ዝርዝር ለማተም የተረጋገጠ ቁጥር ያስፈልግዎታል። | SMS one-time code |
| S3.6 | `phone.sendCode` | Send the code | ኮዱን ላክ |  |
| S3.6 | `phone.sending` | Sending… | በመላክ ላይ… |  |
| S3.6 | `phone.invalid` | Enter an Ethiopian mobile number, for example 0911 123 456. | የኢትዮጵያ ሞባይል ቁጥር ያስገቡ፣ ለምሳሌ 0911 123 456። |  |
| S3.6 | `phone.done` | Your phone is verified. | ስልክዎ ተረጋግጧል። |  |
| S3.6 | `phone.backToListing` | Continue | ቀጥል |  |
| S3.6 | `auth.otp.titlePhone` | Confirm your number | ቁጥርዎን ያረጋግጡ |  |
| S3.6 | `auth.otp.confirmPhone` | Verify my phone | ስልኬን አረጋግጥ |  |
| S3.6 | `verify.title` | Verification | ማረጋገጫ |  |
| S3.6 | `verify.intro` | Badges tell seekers who they are dealing with. They are earned by a moderator's approval and can be taken away; nothing here can be bought. | ባጆች ፈላጊዎች ከማን ጋር እንደሚገናኙ ይነግራሉ። የሚገኙት በአወያይ ፈቃድ ሲሆን ሊነሱም ይችላሉ፤ እዚህ ምንም አይገዛም። | Must not suggest a badge can be bought |
| S3.6 | `verify.phone` | Phone | ስልክ |  |
| S3.6 | `verify.phoneVerified` | Phone verified | ስልክ ተረጋግጧል |  |
| S3.6 | `verify.phoneNot` | Not verified yet | ገና አልተረጋገጠም |  |
| S3.6 | `verify.phoneAction` | Verify my phone | ስልኬን አረጋግጥ |  |
| S3.6 | `verify.kind.identity` | ID check | የመታወቂያ ማረጋገጫ |  |
| S3.6 | `verify.kind.business_license` | Business licence | የንግድ ፈቃድ |  |
| S3.6 | `verify.badge.identity` | Earns the Verified Owner badge | የተረጋገጠ ባለቤት ባጅ ያስገኛል | Badge name: "Verified Owner"; keep the term used by `TrustBadge` |
| S3.6 | `verify.badge.business_license` | Earns the Verified Agency badge | የተረጋገጠ ኤጀንሲ ባጅ ያስገኛል | Badge name: "Verified Agency"; keep the term used by `TrustBadge` |
| S3.6 | `verify.status.none` | Not submitted | አልገባም |  |
| S3.6 | `verify.status.submitted` | Waiting for review | ግምገማ በመጠበቅ ላይ |  |
| S3.6 | `verify.status.approved` | Verified | ተረጋግጧል |  |
| S3.6 | `verify.status.rejected` | Not accepted | አልተቀበለም |  |
| S3.6 | `verify.status.revoked` | Removed | ተነስቷል | A moderator removed the badge, or the document ended |
| S3.6 | `verify.expires` | Valid until {date} | እስከ {date} ያገለግላል |  |
| S3.6 | `verify.submit` | Submit | አስገባ |  |
| S3.6 | `verify.resubmit` | Submit again | እንደገና አስገባ |  |
| S3.6 | `verify.renew` | Submit a new one | አዲስ አስገባ |  |
| S3.6 | `verify.reason` | Reason: {reason} | ምክንያት፦ {reason} |  |
| S3.6 | `verify.wrongAccountIdentity` | An ID check is for an individual account. Your account is an agency, so verify with the business licence. | የመታወቂያ ማረጋገጫ ለግለሰብ መለያ ነው። መለያዎ ኤጀንሲ ስለሆነ በንግድ ፈቃድ ያረጋግጡ። |  |
| S3.6 | `verify.wrongAccountLicence` | A business licence is for an agency account. Create your agency page on the Gezalink website first. | የንግድ ፈቃድ ለኤጀንሲ መለያ ነው። መጀመሪያ በGezalink ድር ጣቢያ የኤጀንሲ ገጽዎን ይፍጠሩ። | Points an individual to the website to create an agency page |
| S3.6 | `verify.reason.unreadable` | The photos were not readable | ፎቶዎቹ ሊነበቡ አልቻሉም |  |
| S3.6 | `verify.reason.document_mismatch` | The document does not match the details | ሰነዱ ከተሞላው ዝርዝር ጋር አይዛመድም |  |
| S3.6 | `verify.reason.name_mismatch` | The name does not match your account | ስሙ ከመለያዎ ጋር አይዛመድም | Shown to the lister after a rejection |
| S3.6 | `verify.reason.expired_document` | The document has expired | ሰነዱ ጊዜው አልፎበታል |  |
| S3.6 | `verify.reason.document_not_accepted` | That kind of document is not accepted | ይህ ዓይነት ሰነድ አይቀበልም |  |
| S3.6 | `verify.reason.suspected_fraud` | We could not confirm this document | ይህን ሰነድ ማረጋገጥ አልቻልንም | Said to the lister: must not accuse; "we could not confirm" is the intent |
| S3.6 | `verify.reason.other` | See the reviewer note | የገምጋሚውን ማስታወሻ ይመልከቱ |  |
| S3.6 | `verify.reason.document_invalid` | The document is no longer valid | ሰነዱ ከእንግዲህ ተቀባይነት የለውም |  |
| S3.6 | `verify.reason.licence_lapsed` | The licence has lapsed | ፈቃዱ ጊዜው አልፎበታል |  |
| S3.6 | `verify.reason.details_changed` | Your details changed | ዝርዝሮችዎ ተለውጠዋል |  |
| S3.6 | `verify.reason.requested_by_user` | You asked for it to be removed | እንዲነሳ ጠይቀዋል |  |
| S3.6 | `verify.reason.expired` | The document ended | የሰነዱ ጊዜ አብቅቷል |  |
| S3.6 | `verify.reason.number_changed` | Your phone number changed | ስልክ ቁጥርዎ ተለውጧል |  |
| S3.6 | `verify.submitTitle.identity` | Verify your ID | መታወቂያዎን ያረጋግጡ |  |
| S3.6 | `verify.submitTitle.business_license` | Verify your business licence | የንግድ ፈቃድዎን ያረጋግጡ |  |
| S3.6 | `verify.submitIntro.identity` | Take clear photos of your ID. A moderator checks them against the name on your account, usually within a day. | የመታወቂያዎን ግልጽ ፎቶዎች ያንሱ። አወያይ ከመለያዎ ስም ጋር ያመሳስላቸዋል፣ ብዙውን ጊዜ በአንድ ቀን ውስጥ። |  |
| S3.6 | `verify.submitIntro.business_license` | Take clear photos of your trade licence. A moderator checks it against your agency name, usually within a day. | የንግድ ፈቃድዎን ግልጽ ፎቶዎች ያንሱ። አወያይ ከኤጀንሲዎ ስም ጋር ያመሳስለዋል፣ ብዙውን ጊዜ በአንድ ቀን ውስጥ። |  |
| S3.6 | `verify.field.documentType` | Document type | የሰነድ ዓይነት |  |
| S3.6 | `verify.field.documentNo` | Document number | የሰነድ ቁጥር |  |
| S3.6 | `verify.field.name` | Name on the document | በሰነዱ ላይ ያለ ስም |  |
| S3.6 | `verify.field.tin` | TIN (optional) | የግብር ከፋይ ቁጥር (አማራጭ) |  |
| S3.6 | `verify.field.expiresIdentity` | Document expiry date (optional) | የሰነዱ ማብቂያ ቀን (አማራጭ) |  |
| S3.6 | `verify.field.expiresLicence` | Licence renewal date | የፈቃዱ የሚታደስበት ቀን |  |
| S3.6 | `verify.field.dateHint` | YYYY-MM-DD, as written on the document | ዓዓዓዓ-ወወ-ቀቀ፣ በሰነዱ ላይ እንደተጻፈው |  |
| S3.6 | `verify.doc.national_id` | National ID | ብሔራዊ መታወቂያ |  |
| S3.6 | `verify.doc.fayda` | Fayda ID | ፋይዳ መታወቂያ |  |
| S3.6 | `verify.doc.passport` | Passport | ፓስፖርት |  |
| S3.6 | `verify.doc.driving_licence` | Driving licence | መንጃ ፈቃድ |  |
| S3.6 | `verify.doc.trade_license` | Trade licence | የንግድ ፈቃድ |  |
| S3.6 | `verify.photos.title` | Photos of the document | የሰነዱ ፎቶዎች |  |
| S3.6 | `verify.photos.hintIdentity` | Front of the ID, then the back. A third photo is optional. Lay it flat in good light. | የመታወቂያው ፊት፣ ከዚያ ጀርባ። ሦስተኛ ፎቶ አማራጭ ነው። በጥሩ ብርሃን ጠፍጣፋ ላይ ያስቀምጡት። |  |
| S3.6 | `verify.photos.hintLicence` | One or two pages of the licence. Lay it flat in good light. | የፈቃዱ አንድ ወይም ሁለት ገጾች። በጥሩ ብርሃን ጠፍጣፋ ላይ ያስቀምጡት። |  |
| S3.6 | `verify.photos.camera` | Take a photo | ፎቶ አንሳ |  |
| S3.6 | `verify.photos.library` | Choose from gallery | ከጋለሪ ምረጥ |  |
| S3.6 | `verify.photos.remove` | Remove photo {n} | ፎቶ {n}ን አስወግድ |  |
| S3.6 | `verify.photos.count` | {count} of {max} photos | {count} ከ{max} ፎቶዎች |  |
| S3.6 | `verify.photos.cameraDenied` | Allow the camera in your phone settings to photograph the document, or choose a photo from the gallery. | ሰነዱን ፎቶ ለማንሳት በስልክዎ ቅንብሮች ውስጥ ካሜራን ይፍቀዱ፣ ወይም ከጋለሪ ፎቶ ይምረጡ። |  |
| S3.6 | `verify.photos.libraryDenied` | Allow photo access in your phone settings to choose a photo. | ፎቶ ለመምረጥ በስልክዎ ቅንብሮች ውስጥ የፎቶ መዳረሻን ይፍቀዱ። |  |
| S3.6 | `verify.privacy` | Only our moderators see your document. It is kept private and deleted 90 days after a rejection or a removal. | ሰነድዎን የሚያዩት አወያዮቻችን ብቻ ናቸው። በግል ይጠበቃል፤ ከተቀባይነት ማጣት ወይም ከመነሳት 90 ቀናት በኋላ ይሰረዛል። | A promise about private storage and the 90-day deletion after a rejection or removal: check it is exact |
| S3.6 | `verify.error.photos` | Add the photos of the document. | የሰነዱን ፎቶዎች ይጨምሩ። |  |
| S3.6 | `verify.error.required` | This is required. | ይህ ያስፈልጋል። |  |
| S3.6 | `verify.error.documentNoShort` | The number needs at least 3 characters. | ቁጥሩ ቢያንስ 3 ቁምፊዎች ያስፈልገዋል። |  |
| S3.6 | `verify.error.documentNoLong` | The number is too long. | ቁጥሩ በጣም ረጅም ነው። |  |
| S3.6 | `verify.error.nameShort` | The name needs at least 2 characters. | ስሙ ቢያንስ 2 ቁምፊዎች ያስፈልገዋል። |  |
| S3.6 | `verify.error.nameLong` | The name is too long. | ስሙ በጣም ረጅም ነው። |  |
| S3.6 | `verify.error.tin` | Use letters, numbers and dashes only. | ፊደላትን፣ ቁጥሮችን እና ሰረዞችን ብቻ ይጠቀሙ። |  |
| S3.6 | `verify.error.date` | Enter a real date like 2027-01-15. | እንደ 2027-01-15 ያለ ትክክለኛ ቀን ያስገቡ። |  |
| S3.6 | `verify.error.datePast` | The date must be today or later. | ቀኑ ዛሬ ወይም ከዚያ በኋላ መሆን አለበት። |  |
| S3.6 | `verify.error.photosFew` | Add the right number of photos. | ትክክለኛውን የፎቶ ብዛት ይጨምሩ። |  |
| S3.6 | `verify.submitted` | Submitted. A moderator will review it, and we will tell you the result. | ገብቷል። አወያይ ይገመግመዋል፤ ውጤቱንም እንነግርዎታለን። |  |
| S3.6 | `verify.submitting` | Uploading and submitting… | በመስቀል እና በማስገባት ላይ… |  |
| S3.6 | `verify.needPhone` | Verify your phone first. A document can be submitted only from a verified number. | መጀመሪያ ስልክዎን ያረጋግጡ። ሰነድ ሊገባ የሚችለው ከተረጋገጠ ቁጥር ብቻ ነው። |  |
| S3.6 | `verify.loadFailed` | We could not load your verification status. | የማረጋገጫ ሁኔታዎን መጫን አልተቻለም። |  |
| S3.6 | `listingError.generic` | Something went wrong. Please try again. | የሆነ ችግር ተፈጥሯል። እባክዎ እንደገና ይሞክሩ። |  |
| S3.6 | `listingError.network_error` | We could not reach Gezalink. Check your connection and try again. | Gezalink ላይ መድረስ አልተቻለም። ግንኙነትዎን ያረጋግጡ እና እንደገና ይሞክሩ። |  |
| S3.6 | `listingError.unauthenticated` | Please sign in again to continue. | ለመቀጠል እባክዎ እንደገና ይግቡ። |  |
| S3.6 | `listingError.forbidden` | You can only manage listings you've created. | የፈጠሯቸውን ዝርዝሮች ብቻ ማስተዳደር ይችላሉ። |  |
| S3.6 | `listingError.not_found` | This listing no longer exists. | ይህ ዝርዝር ከእንግዲህ የለም። |  |
| S3.6 | `listingError.invalid_status` | This listing is not in a state where that can be done. | ይህ ዝርዝር ያንን ለማድረግ በሚያስችል ሁኔታ ላይ አይደለም። |  |
| S3.6 | `listingError.invalid_title` | Give your listing a title of at least 10 characters. | ለዝርዝርዎ ቢያንስ 10 ቁምፊዎች ያለው ርዕስ ይስጡ። |  |
| S3.6 | `listingError.invalid_price` | Enter a valid price. | ትክክለኛ ዋጋ ያስገቡ። |  |
| S3.6 | `listingError.invalid_sub_city` | Choose a valid location. | ትክክለኛ አካባቢ ይምረጡ። |  |
| S3.6 | `listingError.invalid_coordinates` | The map location is invalid. Please pick a point on the map. | የካርታው ቦታ ልክ አይደለም። እባክዎ በካርታው ላይ አንድ ነጥብ ይምረጡ። |  |
| S3.6 | `listingError.invalid_date` | Enter a valid date, no more than two years ahead. | ትክክለኛ ቀን ያስገቡ፣ ከሁለት ዓመት ያልበለጠ። |  |
| S3.6 | `listingError.account_suspended` | Your account is suspended, so you cannot change listings. Contact support. | መለያዎ ታግዷል፤ ስለዚህ ዝርዝሮችን መቀየር አይችሉም። ድጋፍን ያነጋግሩ። |  |
| S3.6 | `listingError.phone_not_verified` | Verify your phone number before you submit a listing. | ዝርዝር ከማስገባትዎ በፊት ስልክ ቁጥርዎን ያረጋግጡ። |  |
| S3.6 | `listingError.incomplete_listing` | Complete the required details before you submit: a title, a price, a description of at least 80 characters and 3 photos. | ከማስገባትዎ በፊት አስፈላጊዎቹን ዝርዝሮች ይሙሉ፦ ርዕስ፣ ዋጋ፣ ቢያንስ 80 ቁምፊዎች ያለው መግለጫ እና 3 ፎቶዎች። |  |
| S3.6 | `listingError.invalid_outcome` | Close a rental as rented and a sale as sold. | ኪራይን እንደ ተከራየ፣ ሽያጭን እንደ ተሸጠ ይዝጉ። |  |
| S3.6 | `listingError.media_not_found` | That photo no longer exists. | ያ ፎቶ ከእንግዲህ የለም። |  |
| S3.6 | `listingError.invalid_media_key` | That photo could not be attached. Please upload it again. | ያ ፎቶ ሊያያዝ አልቻለም። እባክዎ እንደገና ይስቀሉት። |  |
| S3.6 | `listingError.too_many_photos` | A listing can have up to 20 photos. | አንድ ዝርዝር እስከ 20 ፎቶዎች ሊኖሩት ይችላል። |  |
| S3.6 | `listingError.video_already_exists` | This listing already has a video. Delete it before adding a new one. | ይህ ዝርዝር ቀድሞውኑ ቪዲዮ አለው። አዲስ ከመጨመርዎ በፊት ይሰርዙት። |  |
| S3.6 | `listingError.unsupported_format` | That file type is not supported. Use a photo (JPG, PNG or WebP), a PDF, or an MP4 or WebM video where a video is asked for. | ያ የፋይል ዓይነት አይደገፍም። ፎቶ (JPG፣ PNG ወይም WebP)፣ PDF፣ ወይም ቪዲዮ በሚጠየቅበት ቦታ MP4 ወይም WebM ይጠቀሙ። |  |
| S3.6 | `listingError.file_too_large` | That file is too large. Document photos and PDFs can be up to 8 MB and a listing video up to 50 MB. | ያ ፋይል በጣም ትልቅ ነው። የሰነድ ፎቶዎች እና PDF እስከ 8 ሜባ፣ የዝርዝር ቪዲዮ እስከ 50 ሜባ ሊሆኑ ይችላሉ። |  |
| S3.6 | `listingError.verification_pending` | Your document is already waiting for review. We will tell you as soon as it is decided. | ሰነድዎ አስቀድሞ ግምገማ እየጠበቀ ነው። እንደተወሰነ እንነግርዎታለን። |  |
| S3.6 | `listingError.already_verified` | This document is already verified. You can submit a new one when it is about to end. | ይህ ሰነድ አስቀድሞ ተረጋግጧል። ሊያበቃ ሲል አዲስ ማስገባት ይችላሉ። |  |
| S3.6 | `listingError.wrong_account_type` | An ID check is for an individual account and a business licence is for an agency account. | የመታወቂያ ማረጋገጫ ለግለሰብ መለያ፣ የንግድ ፈቃድ ደግሞ ለኤጀንሲ መለያ ነው። |  |
| S3.6 | `listingError.invalid_document_type` | Choose one of the accepted document types. | ከተቀባይነት ካላቸው የሰነድ ዓይነቶች አንዱን ይምረጡ። |  |
| S3.6 | `listingError.invalid_document_no` | Enter the document number as printed on it. | የሰነዱን ቁጥር በሰነዱ ላይ እንደታተመው ያስገቡ። |  |
| S3.6 | `listingError.invalid_name` | Enter the name exactly as it is printed on the document. | ስሙን በሰነዱ ላይ እንደታተመው በትክክል ያስገቡ። |  |
| S3.6 | `listingError.invalid_tin` | The TIN can contain only letters, numbers and dashes. | የግብር ከፋይ ቁጥሩ ፊደላትን፣ ቁጥሮችን እና ሰረዞችን ብቻ ሊይዝ ይችላል። |  |
| S3.6 | `listingError.invalid_expiry` | Enter a date in the future, as written on the document. | በሰነዱ ላይ እንደተጻፈው ወደፊት ያለ ቀን ያስገቡ። |  |
| S3.6 | `listingError.expiry_required` | Enter the renewal date of the licence. | የፈቃዱን የሚታደስበት ቀን ያስገቡ። |  |
| S3.6 | `listingError.invalid_evidence_count` | Upload one to three photos of the document, each only once. | የሰነዱን ከአንድ እስከ ሦስት ፎቶዎች ይስቀሉ፣ እያንዳንዱን አንድ ጊዜ ብቻ። |  |
| S3.6 | `listingError.invalid_evidence_key` | One of the photos could not be attached. Please upload it again. | ከፎቶዎቹ አንዱ ሊያያዝ አልቻለም። እባክዎ እንደገና ይስቀሉት። |  |
| S3.6 | `listingError.evidence_not_uploaded` | One of the photos did not finish uploading. Please try again. | ከፎቶዎቹ አንዱ መስቀል አልጨረሰም። እባክዎ እንደገና ይሞክሩ። |  |
| S4.1 | catalog `name_am` (posting fee) | Posting fee · Rent · Residential · 30 days | የዝርዝር ክፍያ · ኪራይ · መኖሪያ · 30 ቀናት | Seed product names, the same pattern for all 15 (ኪራይ rent, ሽያጭ sale, መኖሪያ residential, ንግድ commercial, መሬት land). "የዝርዝር ክፍያ" for posting fee: check it reads as a fee for listing, not a fee on the list |
| S4.1 | catalog `name_am` (boosts) | Premium boost · 7 days / Featured boost · 7 days | ፕሪሚየም ማስተዋወቂያ · 7 ቀናት / ተመራጭ ማስተዋወቂያ · 7 ቀናት | "ፕሪሚየም" is transliterated and must match the Premium label on search cards (R2). "ተመራጭ" for Featured: the Featured badge on a card must use the same word |
| S4.1 | catalog `name_am` (refresh) | Refresh pack · 5 refreshes | የማደስ ጥቅል · 5 ጊዜ | Decide whether "ማደስ" (refresh) reads as "bump to the top" or as "renew the listing", which is a different product |
| S4.1 | catalog `name_am` (plans) | Pro plan · monthly / yearly | ፕሮ እቅድ · ወርሃዊ / ዓመታዊ | Also `plans.name_am`: መሠረታዊ (Basic), ፕሮ (Pro), ኤጀንሲ (Agency). "ኤጀንሲ" must be the same word as the Agency account type in the apps |
| S4.4 | `portal posting.title` | Posting fee | የማውጫ ክፍያ |  |
| S4.4 | `portal posting.loading` | Checking what this listing uses… | ይህ ዝርዝር ምን እንደሚጠቀም በመፈተሽ ላይ… |  |
| S4.4 | `portal posting.loadFailed` | We could not work out the posting fee. You can still try to submit. | የማውጫ ክፍያውን ማወቅ አልቻልንም። አሁንም ለማቅረብ መሞከር ይችላሉ። |  |
| S4.4 | `portal posting.slot.credit` | This listing uses your credit and stays live for {days} days. | ይህ ዝርዝር ክሬዲትዎን ይጠቀማል፤ ለ{days} ቀን ይታያል። |  |
| S4.4 | `portal posting.slot.order` | This listing uses a posting you already paid for and stays live for {days} days. | ይህ ዝርዝር አስቀድመው የከፈሉበትን ማውጫ ይጠቀማል፤ ለ{days} ቀን ይታያል። |  |
| S4.4 | `portal posting.slot.grant` | This listing uses a posting we gave you and stays live for {days} days. | ይህ ዝርዝር የሰጠንዎትን ማውጫ ይጠቀማል፤ ለ{days} ቀን ይታያል። |  |
| S4.4 | `portal posting.slot.migration` | This listing uses the free period for your existing listings and stays live for {days} days. | ይህ ዝርዝር ለነባር ዝርዝሮችዎ የተሰጠውን ነጻ ጊዜ ይጠቀማል፤ ለ{days} ቀን ይታያል። |  |
| S4.4 | `portal posting.slot.subscription` | This listing uses a slot from your plan and stays live for {days} days. | ይህ ዝርዝር ከእቅድዎ አንድ ቦታ ይጠቀማል፤ ለ{days} ቀን ይታያል። |  |
| S4.4 | `portal posting.free` | Free during the launch period. This listing stays live for {days} days. | በመክፈቻው ወቅት ነጻ ነው። ይህ ዝርዝር ለ{days} ቀን ይታያል። |  |
| S4.4 | `portal posting.pay` | Choose how long the listing stays live. You pay once by bank transfer, and the listing goes to review after we confirm your payment. | ዝርዝሩ ለምን ያህል ጊዜ እንደሚታይ ይምረጡ። አንድ ጊዜ በባንክ ዝውውር ይከፍላሉ፤ ክፍያዎን ካረጋገጥን በኋላ ዝርዝሩ ወደ ግምገማ ይገባል። |  |
| S4.4 | `portal posting.noPrices` | Posting fees are not available for this type of listing yet. Please try again later. | ለዚህ ዓይነት ዝርዝር የማውጫ ክፍያ እስካሁን አልተዘጋጀም። እባክዎ በኋላ ይሞክሩ። |  |
| S4.4 | `portal posting.awaiting` | This listing is waiting for your payment. | ይህ ዝርዝር ክፍያዎን እየጠበቀ ነው። |  |
| S4.4 | `portal posting.awaitingRef` | Waiting for payment of order {reference}. | የትዕዛዝ {reference} ክፍያ በመጠበቅ ላይ። |  |
| S4.4 | `portal posting.days` | {days} days | {days} ቀን |  |
| S4.4 | `portal posting.price` | {amount} ETB | {amount} ብር |  |
| S4.4 | `portal posting.vatIncluded` | VAT included | ተ.እ.ታ ተካቷል |  |
| S4.4 | `portal posting.continue` | Continue to payment | ወደ ክፍያ ይቀጥሉ |  |
| S4.4 | `portal posting.renewTitle` | Renew this listing | ይህን ዝርዝር ያድሱ |  |
| S4.4 | `portal posting.renewConfirm` | Renew | አድስ |  |
| S4.4 | `portal posting.renewing` | Renewing… | በማደስ ላይ… |  |
| S4.4 | `portal posting.errors.generic` | Something went wrong. Please try again. | የሆነ ችግር ተፈጥሯል። እባክዎ እንደገና ይሞክሩ። |  |
| S4.4 | `portal posting.errors.UNAUTHENTICATED` | Sign in again to continue. | ለመቀጠል እንደገና ይግቡ። |  |
| S4.4 | `portal posting.errors.duration_required` | Choose how long the listing should stay live. | ዝርዝሩ ለምን ያህል ጊዜ እንደሚታይ ይምረጡ። |  |
| S4.4 | `portal posting.errors.invalid_duration` | That duration is not on offer. Choose one of the options. | ይህ የጊዜ ርዝመት አይሰጥም። ከአማራጮቹ አንዱን ይምረጡ። |  |
| S4.4 | `portal posting.errors.posting_fee_unavailable` | Posting fees are not available for this type of listing yet. Please try again later. | ለዚህ ዓይነት ዝርዝር የማውጫ ክፍያ እስካሁን አልተዘጋጀም። እባክዎ በኋላ ይሞክሩ። |  |
| S4.4 | `portal posting.errors.payment_under_review` | Your payment receipt is with us, so the listing cannot be taken back until we decide. | የክፍያ ደረሰኝዎ እኛ ዘንድ ስለሆነ እስክንወስን ድረስ ዝርዝሩን መመለስ አይቻልም። |  |
| S4.4 | `portal posting.errors.phone_not_verified` | Verify your phone number first. | መጀመሪያ ስልክ ቁጥርዎን ያረጋግጡ። |  |
| S4.4 | `portal posting.errors.incomplete_listing` | The listing is missing something it needs before it can be submitted. | ዝርዝሩ ለማቅረብ የሚያስፈልገው ነገር ይጎድለዋል። |  |
| S4.4 | `portal posting.errors.invalid_status` | This listing is not in a state where that can be done. | ዝርዝሩ ይህ እርምጃ ሊወሰድበት በሚችል ሁኔታ ላይ አይደለም። |  |
| S4.4 | `portal posting.errors.forbidden` | You cannot do that. | ይህን ማድረግ አይችሉም። |  |
| S4.4 | `portal posting.errors.account_suspended` | Your account is suspended, so changes are paused. | መለያዎ ስለታገደ ለውጦች ተቋርጠዋል። |  |
| S4.4 | `portal posting.errors.not_found` | We could not find that listing. | ያንን ዝርዝር ማግኘት አልቻልንም። |  |
| S4.4 | `portal posting.errors.order_not_found` | We could not find that order. | ያንን ትዕዛዝ ማግኘት አልቻልንም። |  |
| S4.4 | `portal posting.errors.product_not_found` | That posting fee is no longer available. Reload the page. | ይህ የማውጫ ክፍያ አይገኝም። ገጹን እንደገና ይጫኑ። |  |
| S4.4 | `portal posting.errors.product_not_available` | That posting fee is not on sale right now. | ይህ የማውጫ ክፍያ አሁን ለሽያጭ አልቀረበም። |  |
| S4.4 | `portal posting.errors.price_not_set` | That posting fee has no price yet. | ይህ የማውጫ ክፍያ እስካሁን ዋጋ የለውም። |  |
| S4.4 | `portal posting.errors.reference_exhausted` | We could not create the order. Please try again. | ትዕዛዙን መፍጠር አልቻልንም። እባክዎ እንደገና ይሞክሩ። |  |
| S4.4 | `portal payment.title` | Pay for your posting | የማውጫ ክፍያዎን ይክፈሉ |  |
| S4.4 | `portal payment.toDashboard` | Back to my listings | ወደ ዝርዝሮቼ ተመለስ |  |
| S4.4 | `portal payment.forListing` | Posting fee for {title} | የ{title} የማውጫ ክፍያ |  |
| S4.4 | `portal payment.notFound.title` | We could not find that order | ያንን ትዕዛዝ ማግኘት አልቻልንም |  |
| S4.4 | `portal payment.notFound.body` | It may belong to another account, or it no longer exists. | የሌላ መለያ ሊሆን ይችላል፣ ወይም ከእንግዲህ የለም። |  |
| S4.4 | `portal payment.status.awaiting_payment.title` | Waiting for your payment | ክፍያዎን እየጠበቅን ነው |  |
| S4.4 | `portal payment.status.awaiting_payment.body` | Pay by bank transfer, then upload your receipt below. Put the reference in the reason for the transfer. | በባንክ ዝውውር ይክፈሉ፣ ከዚያ ደረሰኝዎን ከታች ይጫኑ። ማጣቀሻውን በዝውውሩ ምክንያት ላይ ያስገቡ። |  |
| S4.4 | `portal payment.status.payment_submitted.title` | We are checking your payment | ክፍያዎን እየተመለከትን ነው |  |
| S4.4 | `portal payment.status.payment_submitted.body` | Your receipt is with us. We confirm most payments within one working day. You can replace the receipt until we decide. | ደረሰኝዎ እኛ ዘንድ ደርሷል። አብዛኛውን ክፍያ በአንድ የሥራ ቀን ውስጥ እናረጋግጣለን። እስክንወስን ድረስ ደረሰኙን መተካት ይችላሉ። |  |
| S4.4 | `portal payment.status.confirmed.title` | Payment confirmed | ክፍያ ተረጋግጧል |  |
| S4.4 | `portal payment.status.confirmed.body` | Thank you. Your listing is now in review and you can follow it from your dashboard. | እናመሰግናለን። ዝርዝርዎ አሁን በግምገማ ላይ ነው፤ ከዳሽቦርድዎ መከታተል ይችላሉ። |  |
| S4.4 | `portal payment.status.rejected.title` | We could not accept your receipt | ደረሰኝዎን መቀበል አልቻልንም |  |
| S4.4 | `portal payment.status.rejected.body` | Upload a new receipt below. Your listing is still waiting for you. | ከታች አዲስ ደረሰኝ ይጫኑ። ዝርዝርዎ አሁንም እየጠበቀዎት ነው። |  |
| S4.4 | `portal payment.status.expired.title` | This order expired | ይህ ትዕዛዝ ጊዜው አልፎበታል |  |
| S4.4 | `portal payment.status.expired.body` | We did not receive a payment in time. Start again from your listings. | ክፍያ በጊዜው አልደረሰንም። ከዝርዝሮችዎ እንደገና ይጀምሩ። |  |
| S4.4 | `portal payment.status.cancelled.title` | This order was cancelled | ይህ ትዕዛዝ ተሰርዟል |  |
| S4.4 | `portal payment.status.cancelled.body` | Nothing was charged. Start again from your listings when you are ready. | ምንም አልተከፈለም። ሲዘጋጁ ከዝርዝሮችዎ እንደገና ይጀምሩ። |  |
| S4.4 | `portal payment.status.refunded.title` | This order was refunded | ይህ ትዕዛዝ ተመላሽ ተደርጓል |  |
| S4.4 | `portal payment.status.refunded.body` | Anything you had not used yet was taken back. | ያልተጠቀሙበት ሁሉ ተመልሷል። |  |
| S4.4 | `portal payment.rejectedReason.amount_mismatch` | The amount does not match the order total. | መጠኑ ከትዕዛዙ ጠቅላላ ድምር ጋር አይመሳሰልም። |  |
| S4.4 | `portal payment.rejectedReason.reference_missing` | The order reference is missing from the transfer. | የትዕዛዙ ማጣቀሻ በዝውውሩ ላይ የለም። |  |
| S4.4 | `portal payment.rejectedReason.unreadable_receipt` | The receipt could not be read. | ደረሰኙ ሊነበብ አልቻለም። |  |
| S4.4 | `portal payment.rejectedReason.not_received` | We did not receive the transfer. | ዝውውሩ አልደረሰንም። |  |
| S4.4 | `portal payment.rejectedReason.duplicate_receipt` | The same receipt was already used. | ተመሳሳይ ደረሰኝ ቀደም ብሎ ጥቅም ላይ ውሏል። |  |
| S4.4 | `portal payment.rejectedReason.other` | There was a problem with the receipt. | በደረሰኙ ላይ ችግር አለ። |  |
| S4.4 | `portal payment.payBefore` | Pay before {date}, or the order is cancelled. | ከ{date} በፊት ይክፈሉ፤ አለበለዚያ ትዕዛዙ ይሰረዛል። |  |
| S4.4 | `portal payment.reference.label` | Your payment reference | የክፍያ ማጣቀሻዎ |  |
| S4.4 | `portal payment.reference.spoken` | Payment reference: {reference} | የክፍያ ማጣቀሻ፦ {reference} |  |
| S4.4 | `portal payment.reference.hint` | Put this in the reason or description of your bank transfer. We use it to find your payment. | ይህን በባንክ ዝውውርዎ ምክንያት ወይም መግለጫ ላይ ያስገቡ። ክፍያዎን ለማግኘት እንጠቀምበታለን። |  |
| S4.4 | `portal payment.reference.copyLabel` | Copy the payment reference | የክፍያ ማጣቀሻውን ቅዳ |  |
| S4.4 | `portal payment.amount` | Amount to pay | የሚከፈል መጠን |  |
| S4.4 | `portal payment.vat` | Of which VAT | ከዚህ ውስጥ ተ.እ.ታ |  |
| S4.4 | `portal payment.price` | {amount} ETB | {amount} ብር |  |
| S4.4 | `portal payment.copy` | Copy | ቅዳ |  |
| S4.4 | `portal payment.copied` | Copied | ተቀድቷል |  |
| S4.4 | `portal payment.copyFailed` | We could not copy that. Select it and copy it by hand. | መቅዳት አልቻልንም። መርጠው በእጅ ይቅዱት። |  |
| S4.4 | `portal payment.accounts.title` | Pay to one of these accounts | ከእነዚህ አካውንቶች ወደ አንዱ ይክፈሉ |  |
| S4.4 | `portal payment.accounts.none` | No payment account is available right now. Please contact support. | አሁን የክፍያ አካውንት የለም። እባክዎ ድጋፍን ያነጋግሩ። |  |
| S4.4 | `portal payment.accounts.holder` | Account name: {name} | የአካውንት ስም፦ {name} |  |
| S4.4 | `portal payment.accounts.copyLabel` | Copy the account number at {bank} | የ{bank} አካውንት ቁጥር ቅዳ |  |
| S4.4 | `portal payment.receipt.title` | Upload your receipt | ደረሰኝዎን ይጫኑ |  |
| S4.4 | `portal payment.receipt.replaceTitle` | Replace your receipt | ደረሰኝዎን ይተኩ |  |
| S4.4 | `portal payment.receipt.hint` | Upload a photo or a PDF of the transfer receipt once you have paid. | ከከፈሉ በኋላ የዝውውሩን ደረሰኝ ፎቶ ወይም ፒዲኤፍ ይጫኑ። |  |
| S4.4 | `portal payment.receipt.file` | Receipt (photo or PDF) | ደረሰኝ (ፎቶ ወይም ፒዲኤፍ) |  |
| S4.4 | `portal payment.receipt.fileHint` | JPEG, PNG, WebP or PDF, up to 8 MB. | JPEG፣ PNG፣ WebP ወይም ፒዲኤፍ፣ እስከ 8 ሜባ። |  |
| S4.4 | `portal payment.receipt.payerName` | Name on the transfer | በዝውውሩ ላይ ያለ ስም |  |
| S4.4 | `portal payment.receipt.payerBank` | Your bank (optional) | የእርስዎ ባንክ (አማራጭ) |  |
| S4.4 | `portal payment.receipt.paidAt` | When you paid | የከፈሉበት ጊዜ |  |
| S4.4 | `portal payment.receipt.bankReference` | Bank reference number (optional) | የባንክ ማጣቀሻ ቁጥር (አማራጭ) |  |
| S4.4 | `portal payment.receipt.submit` | Send receipt | ደረሰኝ ላክ |  |
| S4.4 | `portal payment.receipt.replace` | Send the new receipt | አዲሱን ደረሰኝ ላክ |  |
| S4.4 | `portal payment.receipt.submitting` | Sending… | በመላክ ላይ… |  |
| S4.4 | `portal payment.receipt.sent` | Receipt sent. We will confirm your payment shortly. | ደረሰኙ ተልኳል። ክፍያዎን በቅርቡ እናረጋግጣለን። |  |
| S4.4 | `portal payment.cancel` | Cancel this order | ይህን ትዕዛዝ ሰርዝ |  |
| S4.4 | `portal payment.cancelConfirm` | Cancel this order? | ይህ ትዕዛዝ ይሰረዝ? |  |
| S4.4 | `portal payment.cancelConfirmListing` | Cancel this order and take the listing back to a draft? | ይህ ትዕዛዝ ተሰርዞ ዝርዝሩ ወደ ረቂቅ ይመለስ? |  |
| S4.4 | `portal payment.cancelYes` | Yes, cancel | አዎ፣ ሰርዝ |  |
| S4.4 | `portal payment.cancelNo` | Keep it | ይቀጥል |  |
| S4.4 | `portal payment.cancelBlocked` | You cannot cancel while we check your receipt. | ደረሰኝዎን እየተመለከትን ሳለ መሰረዝ አይችሉም። |  |
| S4.4 | `portal payment.cancelled` | Order cancelled. | ትዕዛዙ ተሰርዟል። |  |
| S4.4 | `portal payment.errors.generic` | Something went wrong. Please try again. | የሆነ ችግር ተፈጥሯል። እባክዎ እንደገና ይሞክሩ። |  |
| S4.4 | `portal payment.errors.UNAUTHENTICATED` | Sign in again to continue. | ለመቀጠል እንደገና ይግቡ። |  |
| S4.4 | `portal payment.errors.invalid_input` | Choose the receipt file and fill in the required fields. | የደረሰኙን ፋይል ይምረጡ እና አስፈላጊዎቹን መስኮች ይሙሉ። |  |
| S4.4 | `portal payment.errors.file_too_large` | That file is too large. Use one up to 8 MB. | ፋይሉ በጣም ትልቅ ነው። እስከ 8 ሜባ ያለ ይጠቀሙ። |  |
| S4.4 | `portal payment.errors.unsupported_format` | That file type is not accepted. Use a JPEG, PNG, WebP or PDF. | ይህ የፋይል ዓይነት ተቀባይነት የለውም። JPEG፣ PNG፣ WebP ወይም ፒዲኤፍ ይጠቀሙ። |  |
| S4.4 | `portal payment.errors.upload_failed` | We could not upload the file. Please try again. | ፋይሉን መጫን አልቻልንም። እባክዎ እንደገና ይሞክሩ። |  |
| S4.4 | `portal payment.errors.receipt_not_uploaded` | We could not find the uploaded file. Please try again. | የተጫነውን ፋይል ማግኘት አልቻልንም። እባክዎ እንደገና ይሞክሩ። |  |
| S4.4 | `portal payment.errors.receipt_key_mismatch` | That file does not belong to this order. Please try again. | ይህ ፋይል የዚህ ትዕዛዝ አይደለም። እባክዎ እንደገና ይሞክሩ። |  |
| S4.4 | `portal payment.errors.invalid_sha256` | We could not read that file. Please try again. | ፋይሉን ማንበብ አልቻልንም። እባክዎ እንደገና ይሞክሩ። |  |
| S4.4 | `portal payment.errors.invalid_payer_name` | Enter the name on the bank transfer, up to 160 characters. | በባንክ ዝውውሩ ላይ ያለውን ስም ያስገቡ፣ እስከ 160 ፊደላት። |  |
| S4.4 | `portal payment.errors.invalid_paid_at` | Enter when you paid. It cannot be in the future. | የከፈሉበትን ጊዜ ያስገቡ። ወደፊት ሊሆን አይችልም። |  |
| S4.4 | `portal payment.errors.invalid_status` | This order can no longer take a receipt. | ይህ ትዕዛዝ ከእንግዲህ ደረሰኝ አይቀበልም። |  |
| S4.4 | `portal payment.errors.order_not_found` | We could not find that order. | ያንን ትዕዛዝ ማግኘት አልቻልንም። |  |
| S4.4 | `portal payment.errors.forbidden` | You cannot do that. | ይህን ማድረግ አይችሉም። |  |
| S4.4 | `portal payment.errors.account_suspended` | Your account is suspended, so changes are paused. | መለያዎ ስለታገደ ለውጦች ተቋርጠዋል። |  |
| S4.4 | `portal dashboard.row.pay` | Pay now | አሁን ክፈል |  |
| S4.4 | `portal dashboard.bulk.needsPayment` | {count, plural, one {# listing needs a payment to renew. Renew it on its own to choose a duration.} other {# listings need a payment to renew. Renew each on its own to choose a duration.}} | {count, plural, one {# ዝርዝር ለማደስ ክፍያ ይፈልጋል። የጊዜ ርዝመት ለመምረጥ በተናጠል ያድሱት።} other {# ዝርዝሮች ለማደስ ክፍያ ይፈልጋሉ። የጊዜ ርዝመት ለመምረጥ እያንዳንዳቸውን በተናጠል ያድሱ።}} |  |
| S4.4 | `app posting.title` | Posting fee | የማውጫ ክፍያ |  |
| S4.4 | `app posting.loading` | Checking what this listing uses… | ይህ ዝርዝር ምን እንደሚጠቀም በመፈተሽ ላይ… |  |
| S4.4 | `app posting.loadFailed` | We could not work out the posting fee. You can still try to submit. | የማውጫ ክፍያውን ማወቅ አልቻልንም። አሁንም ለማቅረብ መሞከር ይችላሉ። |  |
| S4.4 | `app posting.slot.credit` | This listing uses your credit and stays live for {days} days. | ይህ ዝርዝር ክሬዲትዎን ይጠቀማል፤ ለ{days} ቀን ይታያል። |  |
| S4.4 | `app posting.slot.order` | This listing uses a posting you already paid for and stays live for {days} days. | ይህ ዝርዝር አስቀድመው የከፈሉበትን ማውጫ ይጠቀማል፤ ለ{days} ቀን ይታያል። |  |
| S4.4 | `app posting.slot.grant` | This listing uses a posting we gave you and stays live for {days} days. | ይህ ዝርዝር የሰጠንዎትን ማውጫ ይጠቀማል፤ ለ{days} ቀን ይታያል። |  |
| S4.4 | `app posting.slot.migration` | This listing uses the free period for your existing listings and stays live for {days} days. | ይህ ዝርዝር ለነባር ዝርዝሮችዎ የተሰጠውን ነጻ ጊዜ ይጠቀማል፤ ለ{days} ቀን ይታያል። |  |
| S4.4 | `app posting.slot.subscription` | This listing uses a slot from your plan and stays live for {days} days. | ይህ ዝርዝር ከእቅድዎ አንድ ቦታ ይጠቀማል፤ ለ{days} ቀን ይታያል። |  |
| S4.4 | `app posting.free` | Free during the launch period. This listing stays live for {days} days. | በመክፈቻው ወቅት ነጻ ነው። ይህ ዝርዝር ለ{days} ቀን ይታያል። |  |
| S4.4 | `app posting.pay` | Choose how long the listing stays live. You pay once by bank transfer, and the listing goes to review after we confirm your payment. | ዝርዝሩ ለምን ያህል ጊዜ እንደሚታይ ይምረጡ። አንድ ጊዜ በባንክ ዝውውር ይከፍላሉ፤ ክፍያዎን ካረጋገጥን በኋላ ዝርዝሩ ወደ ግምገማ ይገባል። |  |
| S4.4 | `app posting.noPrices` | Posting fees are not available for this type of listing yet. Please try again later. | ለዚህ ዓይነት ዝርዝር የማውጫ ክፍያ እስካሁን አልተዘጋጀም። እባክዎ በኋላ ይሞክሩ። |  |
| S4.4 | `app posting.awaiting` | This listing is waiting for your payment. | ይህ ዝርዝር ክፍያዎን እየጠበቀ ነው። |  |
| S4.4 | `app posting.awaitingRef` | Waiting for payment of order {reference}. | የትዕዛዝ {reference} ክፍያ በመጠበቅ ላይ። |  |
| S4.4 | `app posting.days` | {days} days | {days} ቀን |  |
| S4.4 | `app posting.price` | {amount} ETB | {amount} ብር |  |
| S4.4 | `app posting.vatIncluded` | VAT included | ተ.እ.ታ ተካቷል |  |
| S4.4 | `app posting.continue` | Continue to payment | ወደ ክፍያ ይቀጥሉ |  |
| S4.4 | `app posting.renewTitle` | Renew this listing | ይህን ዝርዝር ያድሱ |  |
| S4.4 | `app posting.renewConfirm` | Renew | አድስ |  |
| S4.4 | `app posting.renewing` | Renewing… | በማደስ ላይ… |  |
| S4.4 | `app lister.action.pay` | Pay now | አሁን ክፈል |  |
| S4.4 | `app listingError.duration_required` | Choose how long the listing should stay live. | ዝርዝሩ ለምን ያህል ጊዜ እንደሚታይ ይምረጡ። |  |
| S4.4 | `app listingError.invalid_duration` | That duration is not on offer. Choose one of the options. | ይህ የጊዜ ርዝመት አይሰጥም። ከአማራጮቹ አንዱን ይምረጡ። |  |
| S4.4 | `app listingError.posting_fee_unavailable` | Posting fees are not available for this type of listing yet. Please try again later. | ለዚህ ዓይነት ዝርዝር የማውጫ ክፍያ እስካሁን አልተዘጋጀም። እባክዎ በኋላ ይሞክሩ። |  |
| S4.4 | `app listingError.payment_under_review` | Your payment receipt is with us, so the listing cannot be taken back until we decide. | የክፍያ ደረሰኝዎ እኛ ዘንድ ስለሆነ እስክንወስን ድረስ ዝርዝሩን መመለስ አይቻልም። |  |
| S4.4 | `app listingError.product_not_found` | That posting fee is no longer available. Please try again. | ይህ የማውጫ ክፍያ አይገኝም። እባክዎ እንደገና ይሞክሩ። |  |
| S4.4 | `app listingError.product_not_available` | That posting fee is not on sale right now. | ይህ የማውጫ ክፍያ አሁን ለሽያጭ አልቀረበም። |  |
| S4.4 | `app listingError.price_not_set` | That posting fee has no price yet. | ይህ የማውጫ ክፍያ እስካሁን ዋጋ የለውም። |  |
| S4.4 | `app listingError.reference_exhausted` | We could not create the order. Please try again. | ትዕዛዙን መፍጠር አልቻልንም። እባክዎ እንደገና ይሞክሩ። |  |
| S4.4 | `app listingError.order_not_found` | We could not find that order. | ያንን ትዕዛዝ ማግኘት አልቻልንም። |  |
| S4.4 | `app listingError.receipt_key_mismatch` | That file does not belong to this order. Please try again. | ይህ ፋይል የዚህ ትዕዛዝ አይደለም። እባክዎ እንደገና ይሞክሩ። |  |
| S4.4 | `app listingError.invalid_sha256` | We could not read that file. Please try again. | ፋይሉን ማንበብ አልቻልንም። እባክዎ እንደገና ይሞክሩ። |  |
| S4.4 | `app listingError.invalid_payer_name` | Enter the name on the bank transfer. | በባንክ ዝውውሩ ላይ ያለውን ስም ያስገቡ። |  |
| S4.4 | `app listingError.invalid_paid_at` | Enter the date you paid. It cannot be in the future. | የከፈሉበትን ቀን ያስገቡ። ወደፊት ሊሆን አይችልም። |  |
| S4.4 | `app listingError.receipt_not_uploaded` | The receipt did not finish uploading. Please try again. | ደረሰኙ መስቀል አልጨረሰም። እባክዎ እንደገና ይሞክሩ። |  |
| S4.4 | `app orders.title` | Pay for your posting | የማውጫ ክፍያዎን ይክፈሉ |  |
| S4.4 | `app orders.forListing` | Posting fee for {title} | የ{title} የማውጫ ክፍያ |  |
| S4.4 | `app orders.notFound` | We could not find that order. It may belong to another account, or it no longer exists. | ያንን ትዕዛዝ ማግኘት አልቻልንም። የሌላ መለያ ሊሆን ይችላል፣ ወይም ከእንግዲህ የለም። |  |
| S4.4 | `app orders.toListings` | Back to my listings | ወደ ዝርዝሮቼ ተመለስ |  |
| S4.4 | `app orders.status.awaiting_payment.title` | Waiting for your payment | ክፍያዎን እየጠበቅን ነው |  |
| S4.4 | `app orders.status.awaiting_payment.body` | Pay by bank transfer, then upload your receipt below. Put the reference in the reason for the transfer. | በባንክ ዝውውር ይክፈሉ፣ ከዚያ ደረሰኝዎን ከታች ይጫኑ። ማጣቀሻውን በዝውውሩ ምክንያት ላይ ያስገቡ። |  |
| S4.4 | `app orders.status.payment_submitted.title` | We are checking your payment | ክፍያዎን እየተመለከትን ነው |  |
| S4.4 | `app orders.status.payment_submitted.body` | Your receipt is with us. We confirm most payments within one working day. You can replace the receipt until we decide. | ደረሰኝዎ እኛ ዘንድ ደርሷል። አብዛኛውን ክፍያ በአንድ የሥራ ቀን ውስጥ እናረጋግጣለን። እስክንወስን ድረስ ደረሰኙን መተካት ይችላሉ። |  |
| S4.4 | `app orders.status.confirmed.title` | Payment confirmed | ክፍያ ተረጋግጧል |  |
| S4.4 | `app orders.status.confirmed.body` | Thank you. Your listing is now in review and you can follow it under My listings. | እናመሰግናለን። ዝርዝርዎ አሁን በግምገማ ላይ ነው፤ ከዝርዝሮቼ ውስጥ መከታተል ይችላሉ። |  |
| S4.4 | `app orders.status.rejected.title` | We could not accept your receipt | ደረሰኝዎን መቀበል አልቻልንም |  |
| S4.4 | `app orders.status.rejected.body` | Send a new receipt below. Your listing is still waiting for you. | ከታች አዲስ ደረሰኝ ይላኩ። ዝርዝርዎ አሁንም እየጠበቀዎት ነው። |  |
| S4.4 | `app orders.status.expired.title` | This order expired | ይህ ትዕዛዝ ጊዜው አልፎበታል |  |
| S4.4 | `app orders.status.expired.body` | We did not receive a payment in time. Start again from your listings. | ክፍያ በጊዜው አልደረሰንም። ከዝርዝሮችዎ እንደገና ይጀምሩ። |  |
| S4.4 | `app orders.status.cancelled.title` | This order was cancelled | ይህ ትዕዛዝ ተሰርዟል |  |
| S4.4 | `app orders.status.cancelled.body` | Nothing was charged. Start again from your listings when you are ready. | ምንም አልተከፈለም። ሲዘጋጁ ከዝርዝሮችዎ እንደገና ይጀምሩ። |  |
| S4.4 | `app orders.status.refunded.title` | This order was refunded | ይህ ትዕዛዝ ተመላሽ ተደርጓል |  |
| S4.4 | `app orders.status.refunded.body` | Anything you had not used yet was taken back. | ያልተጠቀሙበት ሁሉ ተመልሷል። |  |
| S4.4 | `app orders.rejectedReason.amount_mismatch` | The amount does not match the order total. | መጠኑ ከትዕዛዙ ጠቅላላ ድምር ጋር አይመሳሰልም። |  |
| S4.4 | `app orders.rejectedReason.reference_missing` | The order reference is missing from the transfer. | የትዕዛዙ ማጣቀሻ በዝውውሩ ላይ የለም። |  |
| S4.4 | `app orders.rejectedReason.unreadable_receipt` | The receipt could not be read. | ደረሰኙ ሊነበብ አልቻለም። |  |
| S4.4 | `app orders.rejectedReason.not_received` | We did not receive the transfer. | ዝውውሩ አልደረሰንም። |  |
| S4.4 | `app orders.rejectedReason.duplicate_receipt` | The same receipt was already used. | ተመሳሳይ ደረሰኝ ቀደም ብሎ ጥቅም ላይ ውሏል። |  |
| S4.4 | `app orders.rejectedReason.other` | There was a problem with the receipt. | በደረሰኙ ላይ ችግር አለ። |  |
| S4.4 | `app orders.payBefore` | Pay before {date}, or the order is cancelled. | ከ{date} በፊት ይክፈሉ፤ አለበለዚያ ትዕዛዙ ይሰረዛል። |  |
| S4.4 | `app orders.reference.label` | Your payment reference | የክፍያ ማጣቀሻዎ |  |
| S4.4 | `app orders.reference.spoken` | Payment reference: {reference} | የክፍያ ማጣቀሻ፦ {reference} |  |
| S4.4 | `app orders.reference.hint` | Put this in the reason or description of your bank transfer. We use it to find your payment. Press and hold it to copy. | ይህን በባንክ ዝውውርዎ ምክንያት ወይም መግለጫ ላይ ያስገቡ። ክፍያዎን ለማግኘት እንጠቀምበታለን። ለመቅዳት ይጫኑና ይያዙት። |  |
| S4.4 | `app orders.share` | Copy or share | ቅዳ ወይም አጋራ |  |
| S4.4 | `app orders.amount` | Amount to pay | የሚከፈል መጠን |  |
| S4.4 | `app orders.vat` | Of which VAT | ከዚህ ውስጥ ተ.እ.ታ |  |
| S4.4 | `app orders.accounts.title` | Pay to one of these accounts | ከእነዚህ አካውንቶች ወደ አንዱ ይክፈሉ |  |
| S4.4 | `app orders.accounts.none` | No payment account is available right now. Please contact support. | አሁን የክፍያ አካውንት የለም። እባክዎ ድጋፍን ያነጋግሩ። |  |
| S4.4 | `app orders.accounts.holder` | Account name: {name} | የአካውንት ስም፦ {name} |  |
| S4.4 | `app orders.accounts.shareLabel` | Copy or share the account number at {bank} | የ{bank} አካውንት ቁጥር ቅዳ ወይም አጋራ |  |
| S4.4 | `app orders.receipt.title` | Send your receipt | ደረሰኝዎን ይላኩ |  |
| S4.4 | `app orders.receipt.replaceTitle` | Replace your receipt | ደረሰኝዎን ይተኩ |  |
| S4.4 | `app orders.receipt.hint` | Take a photo of the transfer receipt, or choose a screenshot, once you have paid. | ከከፈሉ በኋላ የዝውውሩን ደረሰኝ ፎቶ ያንሱ፣ ወይም ስክሪንሾት ይምረጡ። |  |
| S4.4 | `app orders.receipt.take` | Take a photo | ፎቶ አንሳ |  |
| S4.4 | `app orders.receipt.choose` | Choose a photo | ፎቶ ምረጥ |  |
| S4.4 | `app orders.receipt.chosen` | Receipt ready ({kb} KB) | ደረሰኙ ዝግጁ ነው ({kb} ኪባ) |  |
| S4.4 | `app orders.receipt.needPhoto` | Take or choose a photo of the receipt first. | መጀመሪያ የደረሰኙን ፎቶ ያንሱ ወይም ይምረጡ። |  |
| S4.4 | `app orders.receipt.cameraDenied` | Allow camera access in your phone settings to photograph the receipt. | ደረሰኙን ፎቶ ለማንሳት በስልክዎ ቅንብር ውስጥ የካሜራ ፈቃድ ይስጡ። |  |
| S4.4 | `app orders.receipt.libraryDenied` | Allow photo access in your phone settings to choose the receipt. | ደረሰኙን ለመምረጥ በስልክዎ ቅንብር ውስጥ የፎቶ ፈቃድ ይስጡ። |  |
| S4.4 | `app orders.receipt.payerName` | Name on the transfer | በዝውውሩ ላይ ያለ ስም |  |
| S4.4 | `app orders.receipt.payerBank` | Your bank (optional) | የእርስዎ ባንክ (አማራጭ) |  |
| S4.4 | `app orders.receipt.paidOn` | Date you paid (YYYY-MM-DD) | የከፈሉበት ቀን (ዓዓዓዓ-ወወ-ቀቀ) |  |
| S4.4 | `app orders.receipt.bankReference` | Bank reference number (optional) | የባንክ ማጣቀሻ ቁጥር (አማራጭ) |  |
| S4.4 | `app orders.receipt.send` | Send receipt | ደረሰኝ ላክ |  |
| S4.4 | `app orders.receipt.replace` | Send the new receipt | አዲሱን ደረሰኝ ላክ |  |
| S4.4 | `app orders.receipt.sending` | Sending… | በመላክ ላይ… |  |
| S4.4 | `app orders.receipt.sent` | Receipt sent. We will confirm your payment shortly. | ደረሰኙ ተልኳል። ክፍያዎን በቅርቡ እናረጋግጣለን። |  |
| S4.4 | `app orders.cancel` | Cancel this order | ይህን ትዕዛዝ ሰርዝ |  |
| S4.4 | `app orders.cancelConfirm` | Cancel this order? | ይህ ትዕዛዝ ይሰረዝ? |  |
| S4.4 | `app orders.cancelConfirmListing` | Cancel this order and take the listing back to a draft? | ይህ ትዕዛዝ ተሰርዞ ዝርዝሩ ወደ ረቂቅ ይመለስ? |  |
| S4.4 | `app orders.cancelYes` | Yes, cancel | አዎ፣ ሰርዝ |  |
| S4.4 | `app orders.cancelNo` | Keep it | ይቀጥል |  |
| S4.4 | `app orders.cancelBlocked` | You cannot cancel while we check your receipt. | ደረሰኝዎን እየተመለከትን ሳለ መሰረዝ አይችሉም። |  |
| S4.4 | `notice order.confirmed` | We confirmed your payment for order {ref}. What it covers is now ready to use. Open the order to see the details. | ለትዕዛዝ {ref} ያደረጉትን ክፍያ አረጋግጠናል። ክፍያው የሚሸፍነው አሁን ለአገልግሎት ዝግጁ ነው። ዝርዝሩን ለማየት ትዕዛዙን ይክፈቱ። | Server-rendered notice (`notifications/templates.ts`). The title is ክፍያዎ ተረጋግጧል. |
| S4.4 | `notice order.rejected` | We could not accept the receipt for order {ref} because {clause}. Open the order and upload a new receipt. | ለትዕዛዝ {ref} የላኩትን ደረሰኝ {clause} መቀበል አልቻልንም። ትዕዛዙን ከፍተው አዲስ ደረሰኝ ይጫኑ። | Six clauses (amount, reference, unreadable, not received, duplicate, other). Title: ክፍያዎ አልተቀበልንም, which is probably ungrammatical: please reword. |
| S4.4 | `notice order.refunded` | Order {ref} was refunded and anything you had not used yet was taken back. Open the order to see the details. | ትዕዛዝ {ref} ተመላሽ ተደርጓል፤ ያልተጠቀሙበት ሁሉ ተመልሷል። ዝርዝሩን ለማየት ትዕዛዙን ይክፈቱ። |  |
| S4.4 | `notice order.expired` | Order {ref} expired because we did not receive a payment in time. A listing that was waiting on it is a draft again. Open your listings to start again. | ክፍያ በጊዜው ስላልደረሰን ትዕዛዝ {ref} ጊዜው አልፎበታል። በትዕዛዙ ላይ ይጠባበቅ የነበረ ዝርዝር ወደ ረቂቅ ተመልሷል። እንደገና ለመጀመር ዝርዝሮችዎን ይክፈቱ። |  |
| S4.4 | `notice order.reminder` | Order {ref} expires in less than 24 hours. Pay and upload your receipt before then, or the order will be cancelled. | ትዕዛዝ {ref} ከ24 ሰዓት በታች ጊዜ ውስጥ ያበቃል። ከዚያ በፊት ከፍለው ደረሰኝዎን ይጫኑ፤ አለበለዚያ ትዕዛዙ ይሰረዛል። |  |
| S4.4 | `notice listing.slot_expiring` | Your listing {title} ends in {n} days. Renew it to keep it visible in search. | ዝርዝርዎ {title} በ{n} ቀን ውስጥ ያበቃል። በፍለጋ ውስጥ እንዲታይ ለማድረግ ያድሱት። | Titles: ዝርዝርዎ ሊያበቃ ነው (7 days) / ዝርዝርዎ ነገ ያበቃል (1 day). |
| S4.5 | `portal boost.title` | Boost this listing | ይህን ዝርዝር ያስተዋውቁ |  |
| S4.5 | `portal boost.premium.what` | Your listing appears in a labelled strip at the top of the searches it matches, and is never repeated in the list below. | ዝርዝርዎ ከሚመሳሰሉ ፍለጋዎች አናት ላይ በተሰየመ ክፍል ውስጥ ይታያል፤ ከታች ባለው ዝርዝር ውስጥ አይደገምም። |  |
| S4.5 | `portal boost.featured.what` | Your listing is shown on the home page and in its city, with a Featured badge and a gold border. Places are limited per city. | ዝርዝርዎ በመነሻ ገጽና በከተማው ውስጥ በተመራጭ ምልክትና በወርቃማ ጠርዝ ይታያል። ቦታዎች በከተማ የተገደቡ ናቸው። |  |
| S4.5 | `portal boost.refresh.what` | Moves your listing back to the top of the Recommended sort, once every 24 hours. It does not change the Newest sort. | ዝርዝርዎን በ24 ሰዓት አንድ ጊዜ ወደ «የሚመከር» ዝርዝር አናት ይመልሳል። «አዲስ መጀመሪያ» ዝርዝርን አይለውጥም። |  |
| S4.5 | `portal boost.queuedNote` | Featured places in this city are taken, so this boost would start on {date}. | በዚህ ከተማ ያሉት የተመራጭ ቦታዎች ተይዘዋል፤ ስለዚህ ይህ ማስተዋወቂያ {date} ይጀምራል። |  |
| S4.5 | `portal boost.blocked.refresh_too_soon` | You can refresh this listing once every 24 hours. Next refresh: {date}. | ዝርዝርን በ24 ሰዓት አንድ ጊዜ ብቻ ማደስ ይቻላል። ቀጣይ ማደስ፦ {date}። |  |
| S4.5 | `portal card.premium` / `card.featured` | Premium / Featured | ፕሪሚየም / ተመራጭ |  |
| S4.5 | `portal listings.premiumStripNote` | Promoted placement. These match your search. | የተስተዋወቀ ቦታ። እነዚህ ከፍለጋዎ ጋር ይመሳሰላሉ። |  |
| S4.5 | `portal listings.relevance` | Recommended | የሚመከር |  |
| S4.5 | `portal home.latestHomes` | New on Gezalink | በጌዛሊንክ አዲስ |  |
| S4.5 | `portal home.featuredHomes` | Featured homes | ተመራጭ ቤቶች |  |
| S4.5 | `app boost.*` (the same sheet; 45 strings) | see the portal rows; `boost.cancelledCredit`: Boost cancelled. {days} days were credited to you. | ማስተዋወቂያው ተሰርዟል። {days} ቀናት ክሬዲት ተጨምረዋል። |  |
| S4.5 | `app lister.action.boost` | Boost | አስተዋውቅ |  |
| S4.5 | `app listingError.boost_unavailable` | You have none of that boost in stock. Buy one first. | ከዚህ ማስተዋወቂያ ምንም የለዎትም። መጀመሪያ ይግዙ። |  |
| S4.5 | `notice boost.started` | The {product} boost for {title} has started. The listing now shows {place}. | ለ{title} የ{product} ማስተዋወቂያ ተጀምሯል። ዝርዝሩ አሁን {place} ይታያል። |  |
| S4.5 | `notice boost.ending` | The {product} boost for {title} ends within a day. Open the listing to boost it again if you want it to keep its place. | ለ{title} የ{product} ማስተዋወቂያ በአንድ ቀን ውስጥ ያበቃል። ቦታውን ማቆየት ከፈለጉ ዝርዝሩን ከፍተው እንደገና ያስተዋውቁት። |  |
| S4.5 | `notice boost.cancelled` | The {product} boost for {title} was cancelled because the listing is no longer on the marketplace. The {days} days left were added to your account as a credit. | ዝርዝሩ ከገበያው ስለወጣ ለ{title} የ{product} ማስተዋወቂያ ተሰርዟል። የቀሩት {days} ቀናት ክሬዲት ሆነው ተጨምረዋል። |  |
| S4.6 | `portal pricing.*` (the Pricing page; 50 strings) | Plans for people who list often / Monthly / Yearly / Save {percent}% / Choose {plan} / Your plan | ብዙ ጊዜ ለሚዘረዝሩ ሰዎች ዕቅዶች / ወርሃዊ / ዓመታዊ / {percent}% ይቆጥቡ / {plan} ይምረጡ / የእርስዎ ዕቅድ | "ዕቅድ" is the word the member badges already use (`badges.status.pro_member`). |
| S4.6 | `portal pricing.how1`..`how3` | Choose a plan and pay by bank transfer. We confirm most payments within one working day. | ዕቅድ ይምረጡ እና በባንክ ዝውውር ይክፈሉ። አብዛኛውን ክፍያ በአንድ የሥራ ቀን ውስጥ እናረጋግጣለን። | |
| S4.6 | `portal plan.*` ("My plan"; 90 strings) | My plan / Renews on {date} / Pay renewal / Stop renewing | ዕቅዴ / በ{date} ይታደሳል / እድሳቱን ይክፈሉ / ማደስ ያቁሙ | |
| S4.6 | `portal plan.pastDue.body` | Your listings stay live until {date}. Pay the renewal order before then to keep your plan. After that the plan ends and listings that no plan place covers are paused. | ዝርዝሮችዎ እስከ {date} ድረስ ክፍት ሆነው ይቆያሉ። ዕቅድዎን ለማቆየት ከዚያ በፊት የእድሳት ትዕዛዙን ይክፈሉ። ከዚያ በኋላ ዕቅዱ ያበቃል፤ በዕቅድ ቦታ ያልተሸፈኑ ዝርዝሮችም ይታገዳሉ። | "ቦታ" for a listing place (slot). |
| S4.6 | `portal plan.change.upgradeNote` | Starts as soon as the payment is confirmed, at the full price. The places you use stay as they are, and the unused part of this period comes back as listing places and boost credits. | ክፍያው እንደተረጋገጠ በሙሉ ዋጋ ይጀምራል። የሚጠቀሙባቸው ቦታዎች እንዳሉ ይቆያሉ፤ የዚህ ጊዜ ያልተጠቀሙበት ክፍልም እንደ ዝርዝር ቦታዎችና የማስተዋወቂያ ክሬዲቶች ይመለስልዎታል። | |
| S4.6 | `portal plan.errors.*` / `pricing.errors.*` (15 codes) | You already have a plan. Manage it from My plan. | አስቀድመው ዕቅድ አለዎት። ከ«ዕቅዴ» ያስተዳድሩት። | |
| S4.6 | `portal account.navMyPlan`, `footer.pricing`, `payment.forPlan` | My plan / Plans and pricing / Pay for your plan | ዕቅዴ / ዕቅዶችና ዋጋ / ለዕቅድዎ ይክፈሉ | |
| S4.6 | `notice subscription.renewal_due` | Your plan renews in {days} days. Pay the renewal order to keep your plan without a gap. The new period starts the day this one ends. | ዕቅድዎ በ{days} ቀናት ውስጥ ይታደሳል። ያለ ክፍተት ዕቅድዎን ለማቆየት የእድሳት ትዕዛዙን ይክፈሉ። አዲሱ ጊዜ የዚህ ጊዜ በሚያበቃበት ቀን ይጀምራል። | |
| S4.6 | `notice subscription.past_due` | Your plan period ended and the renewal was not paid. Your listings stay live for {grace_days} more days. | የዕቅድዎ ጊዜ አብቅቷል፤ እድሳቱም አልተከፈለም። ዝርዝሮችዎ ለተጨማሪ {grace_days} ቀናት ክፍት ሆነው ይቆያሉ። | |
| S4.6 | `notice subscription.lapsed` | Your plan ended because the renewal was not paid. {paused} of your listings were paused. | እድሳቱ ስላልተከፈለ ዕቅድዎ አብቅቷል። ከዝርዝሮችዎ {paused} ታግደዋል። | |
| S4.6 | `notice subscription.cancelled` | Your plan ended as you asked. Your listings stay live until their own end date. | እንደጠየቁት ዕቅድዎ አብቅቷል። ዝርዝሮችዎ እስከ ራሳቸው የመጨረሻ ቀን ድረስ ክፍት ሆነው ይቆያሉ። | |
| S4.7 | `pdf invoice title` | INVOICE | የታክስ ደረሰኝ | "ደረሰኝ" alone already means the bank receipt in this product (`payment.*`), so the invoice is "tax receipt/invoice" (የታክስ ደረሰኝ). Please confirm this is the word Ethiopian accountants expect on a VAT invoice. |
| S4.7 | `pdf labels` (14) | Invoice no. / Date / Order reference / Billed to / TIN / Description / Qty / Unit price / Amount / Subtotal (excl. VAT) / VAT (15%) / Total (incl. VAT) | የደረሰኝ ቁጥር / ቀን / የትዕዛዝ ማጣቀሻ / ደንበኛ / የግብር ከፋይ መለያ ቁጥር (TIN) / መግለጫ / ብዛት / የአንዱ ዋጋ / መጠን / ንዑስ ድምር (ተ.እ.ታ ሳይጨምር) / ተጨማሪ እሴት ታክስ (15%) / ጠቅላላ (ተ.እ.ታ ጨምሮ) | "ተ.እ.ታ" is the usual short form of ተጨማሪ እሴት ታክስ (VAT). Dates are printed as 2026-12-04 in both languages (no Ethiopian calendar). |
| S4.7 | `pdf notes` | Prices include VAT. Amounts are in Ethiopian birr (ETB). / Paid by bank transfer. Thank you. | ዋጋዎች ተጨማሪ እሴት ታክስን ያካትታሉ። መጠኖች በኢትዮጵያ ብር (ETB) ናቸው። / በባንክ ዝውውር ተከፍሏል። እናመሰግናለን። | |
| S4.7 | `portal invoices.*` ("Invoices" page; 38 strings) | Invoices / Your tax invoices, and the details we print on them. / Billed to / Save details | የታክስ ደረሰኞች / የታክስ ደረሰኞችዎ፣ እና በላያቸው የምናትማቸው ዝርዝሮች። / ደንበኛ / ዝርዝሮችን ያስቀምጡ | Same "የታክስ ደረሰኝ" wording as the PDF. |
| S4.7 | `portal invoices.details.intro` | These details are printed on the invoices we issue from now on. An invoice already issued does not change. | እነዚህ ዝርዝሮች ከአሁን በኋላ በምንሰጣቸው ደረሰኞች ላይ ይታተማሉ። ቀደም ብሎ የተሰጠ ደረሰኝ አይለወጥም። | |
| S4.7 | `portal invoices.errors.*` (11 codes) | A TIN has 5 to 20 letters, digits or dashes. / The PDF is still being prepared. Try again in a minute. | TIN ከ5 እስከ 20 ፊደላት፣ አሃዞች ወይም ሰረዞች ይኖሩታል። / ፒዲኤፉ አሁንም እየተዘጋጀ ነው። ከአንድ ደቂቃ በኋላ እንደገና ይሞክሩ። | "ፒዲኤፍ" for PDF, as the app already writes it elsewhere; change if the team prefers "PDF". |
| S4.7 | `portal account.navInvoices`, `plan.payments.note` / `invoicesLink`, `payment.invoiceLink` | Invoices / Your tax invoices are on the Invoices page of your account. / Open my invoices / Download your invoice | የታክስ ደረሰኞች / የታክስ ደረሰኞችዎ በመለያዎ «የታክስ ደረሰኞች» ገጽ ላይ ናቸው። / ደረሰኞቼን ክፈት / የታክስ ደረሰኝዎን ያውርዱ | |
| S5.1 | `chatError.*` / portal `inbox.errors.*` (28 codes) | You can't reply to this conversation. / This listing is no longer available, so you can read this conversation but not reply. / A message can be edited for 5 minutes after you send it. | ለዚህ ውይይት መመለስ አይችሉም። / ይህ ዝርዝር ከአሁን በኋላ የለም፤ ይህን ውይይት ማንበብ ይችላሉ እንጂ መመለስ አይችሉም። / መልእክት ከላኩ በኋላ ለ5 ደቂቃ ማስተካከል ይቻላል። | "ውይይት" for a conversation (thread) and "መልእክት" for a message; please confirm they are the words the inbox should use. "ማገድ" for block. |
| S5.1 | `digest email subject / lines` | You have {n} unread messages on Gezalink / {name} about {listing}: {n} unread messages / Read and reply: {link} | {n} ያልተነበቡ መልእክቶች በGezalink ላይ ይጠብቁዎታል / {name} ስለ {listing}: {n} ያልተነበበ መልእክት / መልእክቶቹን ለማንበብ ይክፈቱ: {link} | One singular/plural form only in Amharic ("ያልተነበበ መልእክት" is used for every n); change if the team wants a plural. |
| S5.1 | `push: Sent a photo` | Sent a photo | ፎቶ ልከዋል | The push title is "{sender} · {listing}", the body the first 120 characters of the message. |
| S5.2 | `portal offers.*` / `app offer.*` (the offer screens, composer and card; 116 strings) | Offers received / Make an offer / Counter-offer of ETB {amount} / Cancel acceptance | የተቀበልኳቸው ቅናሾች / ቅናሽ ያቅርቡ / የብር {amount} ተቃራኒ ቅናሽ / ተቀባይነቱን ሰርዝ | "ቅናሽ" is the word the account menu already uses for an offer (`navOffers`); "ተቃራኒ ቅናሽ" for a counter-offer is new, please confirm it reads as a counter-offer and not a discount. "አስተዋዋቂ" for the lister. |
| S5.2 | `portal offers.status.*` / `app offer.status.*` | Waiting for reply / Counter-offer / Accepted / Declined / Withdrawn / Expired / Cancelled after acceptance | ምላሽ ይጠብቃል / ተቃራኒ ቅናሽ / ተቀባይነት አግኝቷል / ውድቅ ተደርጓል / ተመልሷል / ጊዜው አልፏል / ከተቀባይነት በኋላ ተሰርዟል | |
| S5.2 | `portal offers.composer.safety` | Never pay anyone before you have viewed the property. | ንብረቱን ሳያዩ ለማንም አይክፈሉ። | The spec's own safety line, also shown with the chat hint. |
| S5.2 | `portal offers.errors.*` / `app offerError.*` (19 codes) | It is not your turn. Wait for the other side to reply. / This listing is under offer. You can still message the lister. | የእርስዎ ተራ አይደለም። ሌላኛው ወገን እስኪመልስ ይጠብቁ። / ይህ ዝርዝር ቅናሽ ተቀብሏል። አሁንም አስተዋዋቂውን መጠየቅ ይችላሉ። | |
| S5.2 | `push offer card` (api, `offerPushBody`) | New offer of ETB {amount} / Counter-offer of ETB {amount} / Offer of ETB {amount} accepted / Offer declined / Offer withdrawn / Offer expired / Accepted offer withdrawn | አዲስ ቅናሽ፦ ብር {amount} / ተቃራኒ ቅናሽ፦ ብር {amount} / ቅናሽ ተቀባይነት አግኝቷል፦ ብር {amount} / ቅናሹ ውድቅ ተደርጓል / ቅናሹ ተመልሷል / የቅናሹ ጊዜ አልፏል / ተቀባይነት ያገኘው ቅናሽ ተሰርዟል | The push title is "{sender} · {listing}"; a system step (an expiry, a rival declined) has the sender "Gezalink". |
| S5.3 | `portal viewings.*` / `app viewing.*` (the viewing screens, the picker, the request dialog and the card; 119 strings) | Viewing requests / Request a viewing / Propose other times / Add to calendar | የጉብኝት ጥያቄዎች / ጉብኝት ይጠይቁ / ሌላ ሰዓት አቅርብ / ወደ ቀን መቁጠሪያ ጨምር | "Viewing" is ጉብኝት (the old appointments said ጉብኝት too). The status names and the card lines follow the offers' register. |
| S5.3 | `portal viewings.location.*` / `app viewing.location.*` | Exact location / The exact address is shown once the lister confirms a time. / Note from the lister: {note} | ትክክለኛ ቦታ / ትክክለኛው አድራሻ አከራዩ ሰዓት ካረጋገጠ በኋላ ይታያል። / ከአከራዩ የተላከ ማስታወሻ፦ {note} | The promise the spec makes: nothing but the area until a time is confirmed. |
| S5.3 | `portal viewings.errors.*` / `app viewingError.*` (22 codes) | A viewing must start at least 2 hours from now. Pick a later time. / You already have an open viewing on this listing. Cancel it to ask for a new one. | ጉብኝት ከአሁን ቢያንስ 2 ሰዓት በኋላ መጀመር አለበት። ዘግየት ያለ ሰዓት ይምረጡ። / በዚህ ዝርዝር ላይ አስቀድሞ ክፍት ጉብኝት አለዎት። አዲስ ለመጠየቅ እሱን ይሰርዙ። | The 2 hours and 30 days are the spec's numbers. |
| S5.3 | `notification viewing.reminder_24h / reminder_1h / outcome_due` (api, `templates.ts`) | Viewing tomorrow / Your viewing of {listing} starts at {when}. Open the viewing to find the location. / Record how the viewing went | ነገ ቀጠሮ አለዎት / የ{listing} ቀጠሮዎ {when} ይጀምራል። ቦታውን ለማግኘት ቀጠሮውን ይክፈቱ። / ቀጠሮው እንዴት እንደሄደ ይመዝግቡ | The time is written as `ማክሰኞ ዲሴምበር 8፣ 10:00` (Gregorian month names, 24-hour clock, Addis Ababa time); a native speaker should say whether the Ethiopian calendar or a 12-hour clock with ከጠዋቱ / ከሰዓት is expected here. These notices say ቀጠሮ where the screens say ጉብኝት: pick one word. |
| S5.3 | `push viewing card` (api, `viewingPushBody`) | Viewing requested, from {when} / Viewing confirmed for {when} / Viewing cancelled | የቀጠሮ ጥያቄ፣ ከ{when} / ቀጠሮ ተረጋግጧል፦ {when} / ቀጠሮው ተሰርዟል | Same ቀጠሮ / ጉብኝት question as above. |
| S5.4 | `portal listingContact.*` / `app contact.*` (Show phone, the sheet, Call / WhatsApp / Copy, the verify-your-phone prompt, the safety line) | Show phone / Sign in to view phone / Copy / You can show {count} more numbers today. / Never pay before you have seen the property. | ስልክ አሳይ / ስልኩን ለማየት ይግቡ / ቅዳ / ዛሬ {count} ተጨማሪ ቁጥሮች ማሳየት ይችላሉ። / ንብረቱን ሳያዩ ፈጽሞ አይክፈሉ። | «አሳይ» (show) rather than «ግለጽ» (reveal), which reads as exposing something. The safety line repeats S5.2's in the imperative of one person. |
| S5.4 | `WhatsApp prefill` (`core-sdk/src/contact`, `buildWhatsappMessage`) | Hello, I am interested in your listing "{title}" on Gezalink. | ሰላም፣ በGezalink ላይ ያወጡትን "{title}" ማስታወቂያ በተመለከተ ማነጋገር እፈልጋለሁ። | This is the text the lister reads first, English and Amharic in one message. Check the register (formal «ያወጡትን» to the lister) and whether «ማስታወቂያ» or «ዝርዝር» is the word people use for a listing here. |
| S5.4 | `portal analytics.*` / `app analytics.*` (the counters, windows, trend, sources, benchmark and upsell; 45 strings) | Shown in search / Page views / Saves / Phone reveals / Chats started / Viewing requests / Compared with similar listings / Above / Similar / Below | በፍለጋ የታየበት / የገጽ እይታዎች / የተቀመጠ / የስልክ ማሳያዎች / የተጀመሩ ውይይቶች / የጉብኝት ጥያቄዎች / ከተመሳሳይ ዝርዝሮች ጋር ሲነጻጸር / ከፍ ያለ / ተመሳሳይ / ዝቅ ያለ | «Contacts» (phone reveals plus chats) is «ግንኙነቶች»; a native speaker may prefer a plainer word. «Median» is «መካከለኛ»: check it reads as a statistic and not as "average". |
| S5.4 | `portal inbox.errors.*` / `app chatError.*` (5 codes: cannot_reveal_own_listing, lister_phone_unavailable, reveal_limit_reached, analytics_not_in_plan, too_many_events) | You have reached today's limit for showing phone numbers. Try again tomorrow, or message the lister. | ዛሬ ስልክ ቁጥር ለማሳየት የተፈቀደውን ገደብ ደርሰዋል። ነገ ይሞክሩ፤ ወይም ለአስተዋዋቂው መልእክት ይላኩ። | «አስተዋዋቂ» for "lister" as in the earlier error copy. |
| S5.5 | `notification offer.submitted` title | {{sender_name}} · {{listing_title}} | {{sender_name}} · {{listing_title}} | |
| S5.5 | `notification offer.submitted` body | New offer{{amount_clause}}. Open it to accept, counter or decline. | አዲስ ቅናሽ{{amount_clause}}። ለመቀበል፣ ተቃራኒ ቅናሽ ለማቅረብ ወይም ውድቅ ለማድረግ ይክፈቱት። Seeker → lister. Fact first, then the action; the amount clause is "፦ ብር {amount}" after the noun (as the older push line had it). "ተቃራኒ ቅናሽ" = counter-offer (see S5.2). "ውድቅ ማድረግ" = decline. |
| S5.5 | `notification offer.countered` title | {{sender_name}} · {{listing_title}} | {{sender_name}} · {{listing_title}} | |
| S5.5 | `notification offer.countered` body | Counter-offer{{amount_clause}}. Open it to accept, counter or decline. | ተቃራኒ ቅናሽ{{amount_clause}}። ለመቀበል፣ ተቃራኒ ቅናሽ ለማቅረብ ወይም ውድቅ ለማድረግ ይክፈቱት። | |
| S5.5 | `notification offer.accepted` title | {{sender_name}} · {{listing_title}} | {{sender_name}} · {{listing_title}} | |
| S5.5 | `notification offer.accepted` body | Offer{{amount_clause}} accepted. Open the conversation to agree the next step. | ቅናሽ ተቀባይነት አግኝቷል{{amount_clause}}። የሚቀጥለውን ደረጃ ለመስማማት ውይይቱን ይክፈቱ። The amount sits in the middle of the English sentence and at the end of the Amharic one; check the Amharic reads naturally. |
| S5.5 | `notification offer.declined` title | {{sender_name}} · {{listing_title}} | {{sender_name}} · {{listing_title}} | |
| S5.5 | `notification offer.declined` body | Offer declined. Open the conversation to continue. | ቅናሹ ውድቅ ተደርጓል። ለመቀጠል ውይይቱን ይክፈቱ። | |
| S5.5 | `notification offer.withdrawn` title | {{sender_name}} · {{listing_title}} | {{sender_name}} · {{listing_title}} | |
| S5.5 | `notification offer.withdrawn` body | Offer withdrawn. Open the conversation to continue. | ቅናሹ ተመልሷል። ለመቀጠል ውይይቱን ይክፈቱ። | |
| S5.5 | `notification offer.expired` title | {{sender_name}} · {{listing_title}} | {{sender_name}} · {{listing_title}} | |
| S5.5 | `notification offer.expired` body | Offer expired because it was not answered in time. Open the conversation to continue. | ቅናሹ በጊዜው ምላሽ ስላላገኘ ጊዜው አልፏል። ለመቀጠል ውይይቱን ይክፈቱ። | |
| S5.5 | `notification offer.rescinded` title | {{sender_name}} · {{listing_title}} | {{sender_name}} · {{listing_title}} | |
| S5.5 | `notification offer.rescinded` body | Accepted offer withdrawn. Open the conversation to continue. | ተቀባይነት ያገኘው ቅናሽ ተሰርዟል። ለመቀጠል ውይይቱን ይክፈቱ። | |
| S5.5 | `notification viewing.requested` title | {{sender_name}} · {{listing_title}} | {{sender_name}} · {{listing_title}} | |
| S5.5 | `notification viewing.requested` body | Viewing requested{{from_when}}. Open it to confirm a time or propose others. | የቀጠሮ ጥያቄ{{from_when}}። ሰዓት ለማረጋገጥ ወይም ሌላ ለመጠቆም ይክፈቱት። "{from_when}" is ", from {time}" / "፣ ከ{time}"; the time is written as in the reminders (Gregorian month names, 24-hour, Addis Ababa). |
| S5.5 | `notification viewing.rescheduled` title | {{sender_name}} · {{listing_title}} | {{sender_name}} · {{listing_title}} | |
| S5.5 | `notification viewing.rescheduled` body | New viewing times proposed{{from_when}}. Open it to confirm one. | አዲስ የቀጠሮ ሰዓቶች ቀርበዋል{{from_when}}። አንዱን ለማረጋገጥ ይክፈቱት። | |
| S5.5 | `notification viewing.confirmed` title | {{sender_name}} · {{listing_title}} | {{sender_name}} · {{listing_title}} | |
| S5.5 | `notification viewing.confirmed` body | Viewing confirmed{{for_when}}. Open it to see the location. | ቀጠሮ ተረጋግጧል{{for_when}}። ቦታውን ለማየት ይክፈቱት። The exact location shows only after confirmation, so the action is "see the location". |
| S5.5 | `notification viewing.declined` title | {{sender_name}} · {{listing_title}} | {{sender_name}} · {{listing_title}} | |
| S5.5 | `notification viewing.declined` body | Viewing declined. Open the conversation to propose another time. | ቀጠሮው ውድቅ ተደርጓል። ሌላ ሰዓት ለመጠቆም ውይይቱን ይክፈቱ። | |
| S5.5 | `notification viewing.cancelled` title | {{sender_name}} · {{listing_title}} | {{sender_name}} · {{listing_title}} | |
| S5.5 | `notification viewing.cancelled` body | Viewing cancelled. Open the conversation to arrange another time. | ቀጠሮው ተሰርዟል። ሌላ ሰዓት ለመስማማት ውይይቱን ይክፈቱ። | |
| S5.5 | `notification viewing.completed` title | {{sender_name}} · {{listing_title}} | {{sender_name}} · {{listing_title}} | |
| S5.5 | `notification viewing.completed` body | Viewing marked as completed. Open the conversation to continue. | ቀጠሮው እንደተጠናቀቀ ተመዝግቧል። ለመቀጠል ውይይቱን ይክፈቱ። | |
| S5.5 | `notification viewing.no_show` title | {{sender_name}} · {{listing_title}} | {{sender_name}} · {{listing_title}} | |
| S5.5 | `notification viewing.no_show` body | Viewing marked as a no-show. Open the conversation to continue. | ጎብኚው እንዳልመጣ ተመዝግቧል። ለመቀጠል ውይይቱን ይክፈቱ። | |
| S5.5 | `notification viewing.expired` title | {{sender_name}} · {{listing_title}} | {{sender_name}} · {{listing_title}} | |
| S5.5 | `notification viewing.expired` body | Viewing request expired because it was not answered in time. Open the conversation to ask again. | የቀጠሮ ጥያቄው በጊዜው ምላሽ ስላላገኘ ጊዜው አልፏል። እንደገና ለመጠየቅ ውይይቱን ይክፈቱ። | |
| S5.5 | `notification message.new` title | {{sender_name}} · {{listing_title}} | {{sender_name}} · {{listing_title}} | |
| S5.5 | `notification message.new` body | {{line}} | {{line}} | |
| S5.5 | `notification message.digest` title | You have {{total}} unread {{messages_word}} on Gezalink | {{total}} ያልተነበቡ መልእክቶች በGezalink ላይ ይጠብቁዎታል | |
| S5.5 | `notification message.digest` body | These conversations are waiting for your reply: / {{thread_lines}} / Read and reply at the link below. | ያልተነበቡ መልእክቶች አልዎት፦ / {{thread_lines}} / ለማንበብና ለመመለስ ከታች ያለውን አገናኝ ይክፈቱ። An email. The lines are "- {name} ስለ {listing}: {n} ያልተነበበ መልእክት"; the link follows on its own line. One form for every n, as in S5.1. |
| S5.5 | `notification saved_search.alert` title | New properties matching "{{search_name}}" | ከ"{{search_name}}" ጋር የሚጣጣሙ አዲስ ንብረቶች The saved search's own name is inside the quotes. Amharic quotation marks: check ASCII " is acceptable here. |
| S5.5 | `notification saved_search.alert` body | We found {{count_phrase}} that match your saved search. Open it to see them. | ከተቀመጠው ፍለጋዎ ጋር የሚጣጣሙ {{count_phrase}} አግኝተናል። ለማየት ይክፈቱት። "{count_phrase}" is "N አዲስ ንብረት" / "N አዲስ ንብረቶች". Check the plural. |
| S5.5 | `notification` title of every offer, viewing and message push | {sender} · {listing} | {sender} · {listing} | No Amharic words: the sender's name and the listing's title, joined by "·". |
| S5.5 | `notification` change to the S5.2 and S5.3 push lines (offer.*, viewing.* events) | New offer of ETB {amount} | New offer of ETB {amount}. Open it to accept, counter or decline. | Each push now ends with the action (spec §5). English and Amharic both changed; the S5.2 and S5.3 rows above describe the old lines. |
| S5.5 | `notification` seed of the S3.3 to S5.3 keys (listing.*, verification.*, order.*, boost.*, subscription.*, viewing.reminder_*, outcome_due) | (unchanged) | (unchanged) | Moved from code to the `notification_templates` table word for word; the older rows of this sheet are still the text to review. Billing and security notices (order.*, subscription.*, verification.*) are also sent by email in the same words. |
| S5.5 | `portal notificationPrefs.*` / `app notifPrefs.*` (the preference centre; 36 strings) | Notification settings / Choose what reaches you, where, and in which language. / Always on / Off until you turn it on. | የማሳወቂያ ቅንብሮች / ምን፣ በየትኛው መንገድ እና በየትኛው ቋንቋ እንደሚደርስዎ ይምረጡ። / ሁልጊዜ ክፍት / እስኪከፍቱት ድረስ ዝግ ነው። | "ማሳወቂያ" for a notice, as the app's Notifications screen has it. |
| S5.5 | `notificationPrefs.lockedRule` / `notifPrefs.lockedRule` | Billing and security notices are always on. They tell you about payments and about your account, so they cannot be switched off. | የክፍያና የደህንነት ማሳወቂያዎች ሁልጊዜ ክፍት ናቸው። ስለ ክፍያዎችና ስለ መለያዎ ስለሚያሳውቁ ሊዘጉ አይችሉም። | The reason the switch is missing; must not read as a threat. "ክፍት / ዝግ" (open / closed) is used for on / off. |
| S5.5 | `notificationPrefs.channels.*` / `notifPrefs.channel.*` | In the app / Push / Email | በመተግበሪያው ውስጥ / የግፋ መልእክት / ኢሜይል | "የግፋ መልእክት" for a push message is a literal draft; the usual Amharic UI word may differ. |
| S5.5 | `notificationPrefs.categories.*` / `notifPrefs.category.*` (8 titles, 8 hints) | Messages / Offers / Viewings / Listing status / Billing / Security and verification / Saved search alerts / News and offers | መልእክቶች / ቅናሾች / ቀጠሮዎች / የዝርዝር ሁኔታ / ክፍያ / ደህንነትና ማረጋገጫ / የተቀመጡ ፍለጋዎች ማሳወቂያ / ዜናና ቅናሾች | "ቀጠሮዎች" for viewings follows the notices; the screens say "ጉብኝት" (S5.3): pick one word. "ቅናሾች" in "News and offers" means promotions, not offers: check it is not confused with the Offers row. |
| S5.5 | `notificationPrefs.languageTitle` / `languageHint` / `locales.*` | Language of your notices / Notices, push messages and emails are written in this language. / English / አማርኛ | የማሳወቂያዎችዎ ቋንቋ / ማሳወቂያዎች፣ የግፋ መልእክቶች እና ኢሜይሎች በዚህ ቋንቋ ይጻፋሉ። / English / አማርኛ | Each language is written in its own script on purpose. |
| S5.5 | `notificationPrefs.errors.*` / `notifPrefsError.*` (7 codes) | Billing and security notices cannot be switched off. / Your account is suspended, so you can read these settings but not change them. | የክፍያና የደህንነት ማሳወቂያዎች ሊዘጉ አይችሉም። / መለያዎ ታግዷል፤ ስለዚህ ቅንብሮቹን ማየት ይችላሉ እንጂ መቀየር አይችሉም። | |
| S5.5 | `account.navNotificationSettings` / `account.notificationSettings` / `account.notificationSettingsHint` | Notification settings / Choose what reaches you and in which language | የማሳወቂያ ቅንብሮች / ምን እንደሚደርስዎና በየትኛው ቋንቋ እንደሆነ ይምረጡ | The menu entry (portal account nav, app Account tab). |
| S5.6 | `inbox.title` / `inbox.link` / `account.navInbox` / app `tabs.inbox` | Messages / Messages / Messages / Inbox | መልእክቶች / መልእክቶች / መልእክቶች / መልእክት | The tab label is the short noun "መልእክት" (a message); the page title is the plural. |
| S5.6 | `inbox.boxes.*` / app `inbox.box.*` (the four tabs) | All / Buying & renting / My listings / Archived | ሁሉም / መግዛት እና መከራየት / የእኔ ዝርዝሮች / በማህደር የተቀመጡ | |
| S5.6 | `inbox.empty.*` / app `inbox.empty.*` (4 titles, 4 bodies), `inbox.emptySearch.*` | No messages yet / When you message a lister, or someone messages you about your listing, the conversation shows here. | እስካሁን መልእክት የለም / ለዝርዝር አስነጋሪ መልእክት ሲልኩ ወይም አንድ ሰው ስለ ዝርዝርዎ ሲጽፍልዎ ውይይቱ እዚህ ይታያል። | "አስነጋሪ" is the lister, the word the S3 screens use. |
| S5.6 | `inbox.preview.*`, `inbox.delivery.*`, `inbox.edited`, `inbox.deleted` | Photo / Offer / Viewing / Sending… / Sent / Seen / edited / This message was deleted | ፎቶ / ቅናሽ / ቀጠሮ / በመላክ ላይ… / ተልኳል / ታይቷል / ተስተካክሏል / ይህ መልእክት ተሰርዟል | "Seen" is the read receipt under your own latest message. |
| S5.6 | `inbox.starters.*` and the three starter prompts (core-sdk `STARTER_PROMPTS`) | Is this still available? / Can I schedule a viewing? / Is the price negotiable? | ይህ አሁንም ይገኛል? / ቀጠሮ ይዤ ማየት እችላለሁ? / ዋጋው ድርድር አለው? | The prompts are sent as the seeker's own words, so they are in the first person. |
| S5.6 | `inbox.quick.*` and the three quick replies (core-sdk `QUICK_REPLIES`) | Yes, it's available / When would you like to view? / Please share your move-in date | አዎ፣ ይገኛል / መቼ ማየት ይፈልጋሉ? / እባክዎ የሚገቡበትን ቀን ያሳውቁኝ | The lister sends these as themselves; the polite "እርስዎ" form is used. |
| S5.6 | `inbox.hint.phone` / `inbox.hint.payment` | For your safety, keep talking here until you have seen the property. Share a phone number only when you are sure. / For your safety, never pay before viewing the property. | ለደህንነትዎ፣ ንብረቱን እስኪያዩ ድረስ ውይይቱን እዚሁ ይቀጥሉ። ስልክ ቁጥር የሚሰጡት እርግጠኛ ሲሆኑ ብቻ ይሁን። / ለደህንነትዎ፣ ንብረቱን ሳያዩ በፊት ፈጽሞ አይክፈሉ። | The payment line is the spec's wording. Shown under a message and above the box while a draft holds a number or a payment request. |
| S5.6 | `inbox.menu.*`, `inbox.message.*` / `inbox.menu.*` (the message and conversation options) | Mute notifications / Archive / Block / Edit / Delete for everyone / Hide for me / Report | ማሳወቂያዎችን ዝጋ / በማህደር አስቀምጥ / አግድ / አስተካክል / ለሁሉም ሰርዝ / ለእኔ ደብቅ / ሪፖርት አድርግ | |
| S5.6 | `inbox.blockTitle` / `blockHelp` / `unblockTitle` / `blocked` / `unblocked` | Block {name}? / Neither of you can send new messages, offers or viewing requests to the other. The conversation leaves your inbox. You can unblock later. | {name} ን ማገድ ይፈልጋሉ? / ሁለታችሁም አዲስ መልእክት፣ ቅናሽ ወይም የቀጠሮ ጥያቄ መላክ አትችሉም። ውይይቱ ከመልእክት ሳጥንዎ ይወጣል። በኋላ እገዳውን ማንሳት ይችላሉ። | The name is followed by the object marker " ን"; check it reads well after names that end in a vowel. |
| S5.6 | `inbox.report*` / `inbox.reasons.*` / app `inbox.report.*` | Report this message / A moderator will read this conversation to decide what to do. The other person is not told who reported. / Spam or advertising / Harassment or abuse / Scam or request for money | ይህን መልእክት ሪፖርት ያድርጉ / አወያይ ምን መደረግ እንዳለበት ለመወሰን ይህን ውይይት ያነባል። ሌላው ሰው ማን ሪፖርት እንዳደረገ አይነገረውም። / አላስፈላጊ መልእክት ወይም ማስታወቂያ / ትንኮሳ ወይም ስድብ / ማጭበርበር ወይም ገንዘብ መጠየቅ | Tell the reporter plainly that a moderator reads the thread (R10). |
| S5.6 | `inbox.system.*` | This listing is no longer available. You can read this conversation but not reply. / This listing is available again. | ይህ ዝርዝር ከአሁን በኋላ አይገኝም። ውይይቱን ማንበብ ይችላሉ፣ ግን መመለስ አይችሉም። / ይህ ዝርዝር እንደገና ይገኛል። | The system lines inside a thread; the code comes from the database, the words from each client. |
| S5.6 | `inbox.composer.*` / app `inbox.composer.*` | Write a message / Send / Add photos (up to {max}) / Take a photo / Choose from photos / {count} characters left | መልእክት ይጻፉ / ላክ / ፎቶዎችን ያክሉ (እስከ {max}) / ፎቶ አንሳ / ከፎቶዎች ምረጥ / {count} ቁምፊዎች ቀርተዋል | |
| S5.6 | app `inbox.composer.noLibrary` / `noCamera` | Allow access to your photos in Settings to send pictures. / Allow access to the camera in Settings to take a photo. | ፎቶ ለመላክ በቅንብሮች ውስጥ ወደ ፎቶዎችዎ መዳረሻ ይፍቀዱ። / ፎቶ ለማንሳት በቅንብሮች ውስጥ ካሜራውን መጠቀም ይፍቀዱ። | |
| S5.6 | `inbox.cta.*` / app `inbox.cta.*` (the "Message" button of a listing) | Message / Sign in to message the lister / Verify your phone number / Verify your phone number in the Gezalink app to message listers. It keeps conversations safe for everyone. | መልእክት / ለአስነጋሪው መልእክት ለመላክ ይግቡ / ስልክ ቁጥርዎን ያረጋግጡ / ለአስነጋሪዎች መልእክት ለመላክ በGezalink መተግበሪያ ውስጥ ስልክ ቁጥርዎን ያረጋግጡ። ይህ ውይይቶችን ለሁሉም ደህንነታቸው የተጠበቀ ያደርጋል። | The web page cannot verify a phone, so it sends the person to the app (the same as "Show phone"). |
| S5.6 | `inbox.listingStatus.*` | Under offer / Rented / Sold / Paused / Expired / Removed / Archived | ቅናሽ ተቀብሏል / ተከራይቷል / ተሽጧል / ተቋርጧል / ጊዜው አልፏል / ተወግዷል / በማህደር ተቀምጧል | Beside the price in a thread's header when the listing is not active. |
| S6.2 | `notification` `account.suspended` (title / body; in app, push and email) | Your account was suspended / Your account was suspended by a moderator. Reason: {reason}. You can still sign in and read your data, but you cannot post, message or pay until it is reinstated. Contact support if you think this is a mistake. | መለያዎ ታግዷል / መለያዎ በገምጋሚ ታግዷል። ምክንያት፦ {reason}። አሁንም መግባትና መረጃዎን ማየት ይችላሉ፣ ነገር ግን እስኪመለስ ድረስ ማውጣት፣ መልእክት መላክ ወይም መክፈል አይችሉም። ስህተት ነው ብለው ካሰቡ ድጋፍን ያነጋግሩ። | "ታግዷል" (is held / blocked) is the word the S5.6 screens use for a suspended account. The reason is the moderator's own English text, shown as written. A security notice: always on, also emailed. |
| S6.2 | `notification` `account.reinstated` (title / body; in app, push and email) | Your account is active again / Your account was reinstated. You can post, message and pay again. Open your account to continue. | መለያዎ እንደገና ንቁ ነው / መለያዎ ተመልሷል። እንደገና ማውጣት፣ መልእክት መላክና መክፈል ይችላሉ። ለመቀጠል መለያዎን ይክፈቱ። | Ends with the action, as spec §5 asks. |
| S6.3 | `nav.agencies` / `nav.help` / `footer.help` | Agencies / Help / Help centre | ኤጀንሲዎች / እገዛ / የእገዛ ማዕከል | Header drawer and footer links |
| S6.3 | `footer.description` / `footer.trustLine` / `home.trustedBadge` / `home.heroSubtitle` / `home.howItWorksSubtitle` / `home.step*Body` / `home.metaTitle` / `home.metaDescription` / `home.ownerBandBody` / `listings.metaDescription` / `listings.noResultsBody` | (the v1 "Karta-verified, agent-accompanied" wording replaced: owners and agencies list directly, no commission, every listing checked before it goes live) | (see `messages/am.json`) | These said things that are no longer true. Check that "ይመረመራሉ" reads as an automatic check plus a review, not an inspection of the property, and that nothing reads as "verified" outside the badge names |
| S6.3 | `home.reducedTitle` / `home.reducedSubtitle` | Recently reduced / Homes whose price has just come down | በቅርቡ ዋጋ የቀነሰላቸው / ዋጋቸው አሁን የቀነሰ ቤቶች | "ዋጋ የቀነሰ" = price went down. Avoid "ቅናሽ" here: elsewhere it means an offer |
| S6.3 | `home.badgesTitle` / `home.badgesSubtitle` / `home.badgesLearnMore` and `badges.explain.*` (22 strings) | What the badges mean / A badge tells you who checked what. A paid plan or a boost never buys a verified badge. / ... | ባጆች ምን ማለት ናቸው / ባጅ ማን ምን እንዳረጋገጠ ይነግርዎታል። የተከፈለበት ዕቅድ ወይም ማስተዋወቂያ የተረጋገጠ ባጅ አይገዛም። / ... | Priority: `badges.explain.trustBody`, `premium` and `featured` must read as "paid placement, not a check". The family names ("በGezalink የተረጋገጡ" / "ከዕቅድ ወይም ከእንቅስቃሴ" / "በዝርዝር ላይ") must stay three clearly different things |
| S6.3 | `listerPage.listedBy` / `listerPage.viewListerListings` | Listed by / See their {count} live listings | ያስተዋወቀው / በቀጥታ ላይ ያሉ ዝርዝሮቻቸውን ይመልከቱ | The lister card on the listing page. "አስተዋዋቂ" is the app's word for lister; "ያስተዋወቀው" is gendered-neutral in this use but check it with the plural form |
| S6.3 | `listingDetail.kartaGivenTitle` / `kartaGivenBody` (replace `kartaVerified*`) | A title (Karta) number was given. / Gezalink does not check it. Ask to see the documents at a viewing. | የባለቤትነት (ካርታ) ቁጥር ተሰጥቷል። / Gezalink አያረጋግጠውም። በጉብኝት ጊዜ ሰነዶቹን ለማየት ይጠይቁ። | Must NOT read as "verified" (D17): the old line said the listing was Karta-verified, which is not true in v2 |
| S6.3 | `listingDetail.mapApprox` / `metaDescriptionFallback` / `reportPrompt` / `reportAction` | The map shows an approximate area. The exact address is shown once the lister confirms a viewing with you. / ... / Something wrong with this listing? / Report this listing | ካርታው ግምታዊ አካባቢን ያሳያል። ትክክለኛው አድራሻ አስተዋዋቂው ጉብኝት ካረጋገጠልዎ በኋላ ይታያል። / ... / በዚህ ዝርዝር ላይ የሚያሳስብ ነገር አለ? / ይህን ዝርዝር ሪፖርት ያድርጉ |  |
| S6.3 | `savedSearches.saveDialog*`, `savedSearches.alerts.*` (11 strings), `savedSearches.subtitle` | Save this search / How often should we tell you? / As they appear / Once a day / Once a week / No alerts / ... | ይህን ፍለጋ ያስቀምጡ / ምን ያህል ጊዜ እናሳውቅዎ? / እንደወጡ / በቀን አንድ ጊዜ / በሳምንት አንድ ጊዜ / ማሳወቂያ አይፈልግም / ... | "No alerts" is the choice that turns alerts off; the help line under it says the search is still saved. "እንደወጡ" = within the hour (the job runs hourly), check it does not promise instant |
| S6.3 | `agencies.*` (22 strings) | Agencies / Agencies with live listings on Gezalink. Verified Agency means Gezalink checked the business licence. / Search agencies by name / ... | ኤጀንሲዎች / በGezalink ላይ በቀጥታ የሚታዩ ዝርዝሮች ያሏቸው ኤጀንሲዎች። «የተረጋገጠ ኤጀንሲ» ማለት Gezalink የንግድ ፈቃዱን አረጋግጧል ማለት ነው። / ... | The directory page. Plural forms in `count` / `resultsFor` use the ICU `plural` rule like `listerPage.listingsCount` |
| S6.3 | `help.*`: title, subtitle, topics, related, `help.pages.{posting,payments,safety,badges}` (about 70 strings) | Help centre / Posting a listing / Payments and invoices / Safety tips / What the badges mean / ... | የእገዛ ማዕከል / ዝርዝር መለጠፍ / ክፍያና የታክስ ደረሰኝ / የደህንነት ምክሮች / ባጆች ምን ማለት ናቸው / ... | Priority: the safety page ("ንብረቱን ከማየትዎ በፊት ምንም አይክፈሉ", the scam signs) and the payments page (bank transfer, reference, receipt, credit not cash). "ዝርዝር" is used for listing throughout, as in the dashboard; the older company pages said "ማስታወቂያ" |
| S6.3 | `company.terms.*` (10 sections), `company.privacy.*` (8 sections) | Terms of service and privacy policy for paid services, messaging, phone reveal, verification documents, retention | (see `messages/am.json`) | LEGAL TEXT: both languages need a lawyer's read, not only a language read. The English is a draft written from what the code does; it is not legal advice. Check "ተመላሽና ክሬዲት" (refunds and credit) against decision Q3 and the 90-day figures against Q8 |
| S6.3 | `company.about*`, `company.pillar*`, `company.faq1a` / `faq2*` / `faq3*` / `faq5a` / `faq6*` / `faq7*` / `faq8*`, `company.contact*` (v1 text replaced) | Gezalink is a property marketplace for Ethiopia. Owners and agencies list ... / Do you take a commission? / No. ... | (see `messages/am.json`) | "ኮሚሽን አንወስድም" must be unambiguous: no commission on a rent or sale. Check "ደላላ" is gone from public copy (the brokerage is retired) |
| S6.4 | `account.plan` / `account.planHint` / `account.invoices` / `account.invoicesHint` / `account.agency` / `account.agencyHint` / `account.help` / `account.helpHint` | Plan & billing / Your plan, what you have used and what comes next / Invoices / Download a PDF of every payment you made / Agency page / Create or edit your business page / Help centre / Posting, payments, safety and what the badges mean | እቅድና ክፍያ / እቅድዎ፣ የተጠቀሙት እና ቀጣዩ / ደረሰኞች / ለከፈሉት ክፍያ ሁሉ ፒዲኤፍ ያውርዱ / የኤጀንሲ ገጽ / የንግድ ገጽዎን ይፍጠሩ ወይም ያርሙ / የእገዛ ማዕከል / ማስተዋወቅ፣ ክፍያ፣ ደህንነት እና የባጆች ትርጉም | Account menu entries in the app. "እቅድ" = plan (the web's `pricing` page uses the same word) |
| S6.4 | `plan.*` (about 55 strings) | Plan & billing / Prices include VAT. You pay by bank transfer and a Finance reviewer confirms it. / Renews on {date} / Payment is late. Your listings stay live until {date}. / Stop renewing / ... | እቅድና ክፍያ / ዋጋው ተጨማሪ እሴት ታክስን ያካትታል። / በ{date} ይታደሳል / ... | The plan screen. "ማደስ" = renew; "ማሻሻል" = upgrade; the boost kinds keep the words the web uses (ፕሪሚየም, ተለይቶ የቀረበ, ማደስ). The money sentences need a Finance reader |
| S6.4 | `invoices.*` (10 strings) | Invoices / One invoice for every payment Finance confirmed. / The PDF is being prepared. Try again in a minute. / ... | ደረሰኞች / ፋይናንስ ላረጋገጠው ለእያንዳንዱ ክፍያ አንድ ደረሰኝ። / ... | Check "ተጨማሪ እሴት ታክስ" (VAT) against the invoice PDF's own wording |
| S6.4 | `agency.*` (23 strings), `listerCard.*` (3) | Become an agency / An agency lists under a business name and has a public page. / Page address / This address is taken. Try another. / Agency / Individual owner / View the agency page | ኤጀንሲ ይሁኑ / ኤጀንሲ በንግድ ስም ያስተዋውቃል፤ ይፋዊ ገጽም አለው። / የገጽ አድራሻ / ይህ አድራሻ ተወስዷል። ሌላ ይሞክሩ። / ኤጀንሲ / ግለሰብ ባለቤት / የኤጀንሲውን ገጽ ይመልከቱ | Same words as the web's agency form and page (`agencyForm.*`, `listerPage.*`) where they exist |
| S6.4 | `onboarding.role.*` (11 strings), `onboarding.slide1..3.*` (replaced: the v1 "virtual tours" and "secure your keys" slides) | I'm looking / I'm listing / I'm an agency / What brings you here? / Find a home from its owner / Badges you can trust / Chat, offer and view | እየፈለግሁ ነው / ዝርዝር አወጣለሁ / ኤጀንሲ ነኝ / ወደዚህ ያመጣዎት ምንድን ነው? / ቤት ከባለቤቱ ያግኙ / የሚተማመኑባቸው ባጆች / ይወያዩ፣ ዋጋ ያቅርቡ፣ ይጎብኙ | First-run screens. "እየፈለግሁ ነው" is first person, to match the English "I'm looking" |
| S6.4 | `savedSearches.frequency*` (6 strings) | Alerts / Instant / Daily / Weekly / Off / How often we tell you about new matches. | ማንቂያዎች / ወዲያውኑ / ዕለታዊ / ሳምንታዊ / ጠፍቷል / ስለ አዲስ ተዛማጆች ምን ያህል ጊዜ እናሳውቅዎ። | Same four names as the web's `savedSearches.alerts.*` — keep them equal |
| S6.4 | `legal.webNote` / `legal.openWeb`, `tabs.explore` (Home), `tabs.saved` (Favorites) | The full text is kept on the Gezalink website, so there is one version everywhere. It opens in your browser. / Read the full text / Home / Favorites | ሙሉ ጽሑፉ በጌዛሊንክ ድር ጣቢያ ላይ ይቀመጣል፤ ... / ሙሉውን ጽሑፍ ያንብቡ / መነሻ / ተወዳጆች | The app no longer carries its own terms and privacy text |
| S6.4 | `planError.*` (31 strings) | You have no plan. Choose one first. / An order for your plan is already waiting. Pay it or cancel it first. / That address is taken. Try another. / ... | እቅድ የለዎትም። መጀመሪያ አንዱን ይምረጡ። / ... | Error copy of the plan, invoice and agency contracts |

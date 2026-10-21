# Amharic review: public marketplace strings (Oct-21)

Every Amharic string added or changed by the Oct-21 public-surface work (`docs/oct_21/implementation-plan/stage-2.md`, S2.7). Each one is a **draft written without a native-speaker check**. Please correct it in `apps/portal/messages/am.json` and tick the last column. The format follows `docs/oct_19/amharic_review_guestoffer.md`.

Some things need extra care:
- **Legal copy** (`company.terms.*`, `company.privacy.*`) is a translation of English text that is itself not legally reviewed. Both languages need sign-off before launch.
- ICU placeholders (`{count}`, `{q}`, `{title}`, `{where}`, `{type}`) and rich-text tags (`<em>`, `<link>`, `<settings>`, `<email></email>`) must stay **exactly** as written. Only the words around them change.
- Plural forms use `one` / `other`. Amharic number agreement may want a different noun form after a numeral.

## New strings

| Key | English | Amharic (draft) | OK? |
|---|---|---|---|
| `home.metaTitle` | Gezalink — Verified homes for rent and sale in Ethiopia | Gezalink — በኢትዮጵያ ለኪራይና ለሽያጭ የተረጋገጡ ቤቶች | |
| `home.metaDescription` | Browse Karta-verified apartments, houses and land for rent or sale across Addis Ababa. Every listing is checked before it goes live. | በአዲስ አበባ ለኪራይ ወይም ለሽያጭ የቀረቡ በካርታ የተረጋገጡ አፓርትመንቶችን፣ ቤቶችንና መሬቶችን ይመልከቱ። እያንዳንዱ ማስታወቂያ ከመውጣቱ በፊት ይረጋገጣል። | |
| `home.statsActiveListings` | Homes listed now | አሁን የቀረቡ ቤቶች | |
| `home.heroVerifiedChip` | Verified listing | የተረጋገጠ ማስታወቂያ | |
| `home.featuredEmptyTitle` | New listings are on their way | አዳዲስ ማስታወቂያዎች በቅርቡ ይመጣሉ | |
| `home.featuredEmptyBody` | There are no featured homes right now. Browse everything that is live, or save a search to hear about new ones. | በአሁኑ ጊዜ የተመረጡ ቤቶች የሉም። ያሉትን ሁሉ ይመልከቱ፣ ወይም አዳዲሶቹን ለማወቅ ፍለጋዎን ያስቀምጡ። | |
| `listings.headingAll` | Properties for sale and rent | ለሽያጭና ለኪራይ የቀረቡ ንብረቶች | |
| `listings.headingSale` | Properties for sale | ለሽያጭ የቀረቡ ንብረቶች | |
| `listings.headingRent` | Properties for rent | ለኪራይ የቀረቡ ንብረቶች | |
| `listings.headingQuery` | Results for “{q}” | የ“{q}” ውጤቶች | |
| `listings.metaDescription` | Search Karta-verified homes, apartments, commercial space and land in Addis Ababa. Filter by sub-city, price, bedrooms and amenities. | በአዲስ አበባ በካርታ የተረጋገጡ ቤቶችን፣ አፓርትመንቶችን፣ የንግድ ቦታዎችንና መሬቶችን ይፈልጉ። በክፍለ ከተማ፣ በዋጋ፣ በመኝታ ክፍልና በአገልግሎቶች ያጣሩ። | |
| `listings.resultCount` | {count, plural, =0 {No results} one {# result} other {# results}} | {count, plural, =0 {ምንም ውጤት የለም} one {# ውጤት} other {# ውጤቶች}} | |
| `listings.resultsRegion` | Search results | የፍለጋ ውጤቶች | |
| `listings.noResultsBody` | Try fewer filters or a different area — or let an advisor find it for you. | ማጣሪያዎችን ይቀንሱ ወይም ሌላ አካባቢ ይሞክሩ — አለበለዚያ አማካሪ እንዲፈልግልዎ ያድርጉ። | |
| `listings.clearFilters` | Clear filters | ማጣሪያዎችን አጽዳ | |
| `card.specBeds` | {count, plural, one {# bedroom} other {# bedrooms}} | {count, plural, one {# መኝታ ክፍል} other {# መኝታ ክፍሎች}} | |
| `card.specBaths` | {count, plural, one {# bathroom} other {# bathrooms}} | {count, plural, one {# መታጠቢያ ቤት} other {# መታጠቢያ ቤቶች}} | |
| `card.specKitchens` | {count, plural, one {# kitchen} other {# kitchens}} | {count, plural, one {# ወጥ ቤት} other {# ወጥ ቤቶች}} | |
| `card.specArea` | {area} square metres | {area} ካሬ ሜትር | |
| `map.searchAsMove` | Search as I move the map | ካርታውን ስንቀሳቀስ ፈልግ | |
| `map.showMap` | Map | ካርታ | |
| `map.showList` | List | ዝርዝር | |
| `map.loadingMap` | Loading map… | ካርታ በመጫን ላይ… | |
| `map.loadError` | Couldn’t load listings for this area | ለዚህ አካባቢ ማስታወቂያዎችን መጫን አልተቻለም | |
| `map.listRegion` | Listings in view | በእይታ ውስጥ ያሉ ማስታወቂያዎች | |
| `map.mapRegion` | Map | ካርታ | |
| `map.metaDescription` | Explore verified listings on the map across Addis Ababa’s sub-cities. | በአዲስ አበባ ክፍለ ከተሞች ያሉ የተረጋገጡ ማስታወቂያዎችን በካርታ ላይ ያስሱ። | |
| `listingDetail.metaDescriptionFallback` | {type} {purpose, select, sale {for sale} other {for rent}} in {where}. Karta-verified on GezaLink. | {where} ውስጥ {purpose, select, sale {ለሽያጭ} other {ለኪራይ}} የቀረበ {type}። በGezaLink በካርታ የተረጋገጠ። | |
| `listingDetail.videoTourName` | {title} — video tour | {title} — የቪዲዮ ጉብኝት | |
| `listingDetail.videoTourDescription` | Video tour of this {type} in {where}. | {where} ውስጥ ያለው የዚህ {type} የቪዲዮ ጉብኝት። | |
| `listingContact.waPrefill` | I'm interested in: {title} | ፍላጎት አለኝ፦ {title} | |
| `account.savedHomesSubtitle` | Homes you’ve saved, on this device and in your account once you sign in. | ያስቀመጧቸው ቤቶች — በዚህ መሣሪያ ላይ፣ ሲገቡም በአካውንትዎ ውስጥ። | |
| `account.savedLoadError` | Couldn’t load your saved homes | የተቀመጡ ቤቶችዎን መጫን አልተቻለም | |
| `account.savedUnavailableBody` | The homes you saved are no longer listed. Browse what’s available now. | ያስቀመጧቸው ቤቶች ከአሁን በኋላ አልተዘረዘሩም። አሁን ያሉትን ይመልከቱ። | |
| `account.retry` | Try again | እንደገና ይሞክሩ | |
| `account.editProfile` | Edit profile | መገለጫ አስተካክል | |
| `account.phoneLabel` | Phone | ስልክ | |
| `account.emailLabel` | Email | ኢሜል | |
| `savedSearches.subtitle` | Jump back into a search in one tap, or ask an advisor to look for you. | በአንድ ንክኪ ወደ ፍለጋዎ ይመለሱ፣ ወይም አማካሪ እንዲፈልግልዎ ይጠይቁ። | |
| `common.guestDataCleared` | Your saved info was cleared from this device. | የተቀመጠው መረጃዎ ከዚህ መሣሪያ ተሰርዟል። | |
| `common.clearGuestDataConfirm` | This removes your saved homes, saved searches and recently viewed listings from this device. It can’t be undone. | ይህ የተቀመጡ ቤቶችን፣ የተቀመጡ ፍለጋዎችንና በቅርቡ የታዩ ማስታወቂያዎችን ከዚህ መሣሪያ ያስወግዳል። መመለስ አይቻልም። | |
| `common.confirmClear` | Clear | አጽዳ | |
| `common.cancel` | Cancel | ሰርዝ | |
| `common.toggleTheme` | Toggle light and dark theme | ብርሃንና ጨለማ ገጽታ ቀይር | |
| `common.skipToContent` | Skip to content | ወደ ይዘቱ ዝለል | |
| `nav.map` | Map | ካርታ | |
| `footer.forOwners` | For owners | ለባለቤቶች | |
| `footer.trustLine` | Every listing Karta-verified | እያንዳንዱ ማስታወቂያ በካርታ የተረጋገጠ | |
| `report.thanks` | Thanks — our team will review this listing. | እናመሰግናለን — ቡድናችን ይህን ማስታወቂያ ይገመግመዋል። | |
| `report.submit` | Submit report | ሪፖርት ላክ | |
| `report.notePlaceholder` | Describe the issue (optional) | ችግሩን ይግለጹ (አማራጭ) | |
| `report.errorValidation` | Choose what is wrong with this listing. | በዚህ ማስታወቂያ ላይ ያለውን ችግር ይምረጡ። | |
| `report.errorRateLimited` | You have sent a lot of reports. Please try again later. | ብዙ ሪፖርቶችን ልከዋል። እባክዎ ቆይተው ይሞክሩ። | |
| `report.errorNotFound` | This listing is no longer available. | ይህ ማስታወቂያ ከአሁን በኋላ አይገኝም። | |
| `report.errorGeneric` | Could not send your report. Please try again. | ሪፖርትዎን መላክ አልተቻለም። እባክዎ እንደገና ይሞክሩ። | |
| `report.reason.inaccurate_details` | Inaccurate or misleading details | ትክክል ያልሆነ ወይም አሳሳች መረጃ | |
| `report.reason.already_unavailable` | Already rented or sold | አስቀድሞ ተከራይቷል ወይም ተሽጧል | |
| `report.reason.suspected_fraud` | Suspected scam or fraud | የማጭበርበር ጥርጣሬ | |
| `report.reason.wrong_price` | Wrong or misleading price | የተሳሳተ ወይም አሳሳች ዋጋ | |
| `report.reason.wrong_location` | Wrong location or map | የተሳሳተ አድራሻ ወይም ካርታ | |
| `report.reason.duplicate` | Duplicate listing | የተደገመ ማስታወቂያ | |
| `report.reason.offensive_content` | Offensive or inappropriate content | አጸያፊ ወይም ተገቢ ያልሆነ ይዘት | |
| `report.reason.other` | Something else | ሌላ ነገር | |
| `company.faqIntro` | Quick answers about browsing, contacting us and listing your property. | ስለ መፈለግ፣ እኛን ስለማግኘትና ንብረትዎን ስለማስተዋወቅ አጭር መልሶች። | |
| `company.faqMoreTitle` | Still have a question? | አሁንም ጥያቄ አለዎት? | |
| `company.aboutBrowseCta` | Browse verified homes | የተረጋገጡ ቤቶችን ይመልከቱ | |
| `company.terms.usingTitle` | Using GezaLink | GezaLinkን መጠቀም | |
| `company.terms.usingBody` | GezaLink is a managed marketplace connecting renters and buyers with verified property listings in Ethiopia. By using the platform you agree to use it lawfully and to provide accurate information. | GezaLink ተከራዮችንና ገዢዎችን በኢትዮጵያ ከሚገኙ የተረጋገጡ የንብረት ማስታወቂያዎች ጋር የሚያገናኝ የሚተዳደር ገበያ ነው። መድረኩን በመጠቀም በሕጋዊ መንገድ ለመጠቀምና ትክክለኛ መረጃ ለመስጠት ተስማምተዋል። | |
| `company.terms.listingsTitle` | Listings & verification | ማስታወቂያዎችና ማረጋገጫ | |
| `company.terms.listingsBody` | Listings are submitted by owners and licensed brokers and reviewed by our team before publishing. We take reasonable steps to verify ownership but do not guarantee the condition, availability, or legal status of any property. | ማስታወቂያዎች በባለቤቶችና ፈቃድ ባላቸው ደላሎች ይቀርባሉ፤ ከመውጣታቸው በፊትም በቡድናችን ይገመገማሉ። ባለቤትነትን ለማረጋገጥ ተገቢውን ጥረት እናደርጋለን፤ ነገር ግን የማንኛውንም ንብረት ሁኔታ፣ መገኘት ወይም ሕጋዊ ደረጃ ዋስትና አንሰጥም። | |
| `company.terms.contactingTitle` | Contacting agents | ወኪሎችን ማነጋገር | |
| `company.terms.contactingBody` | Enquiries are routed through GezaLink’s verified channels. You agree not to attempt to bypass the platform to circumvent its protections or fees. | ጥያቄዎች በGezaLink የተረጋገጡ መስመሮች በኩል ይተላለፋሉ። የመድረኩን ጥበቃዎች ወይም ክፍያዎች ለማለፍ መድረኩን ላለመሻገር ተስማምተዋል። | |
| `company.terms.accountsTitle` | Accounts | አካውንቶች | |
| `company.terms.accountsBody` | You are responsible for activity under your account and for keeping your phone number and contact details current. We may suspend accounts that violate these terms. | በአካውንትዎ ስር ለሚደረጉ እንቅስቃሴዎችና ስልክ ቁጥርዎንና የመገናኛ መረጃዎን ወቅታዊ ለማድረግ ኃላፊነቱ የእርስዎ ነው። እነዚህን ውሎች የሚጥሱ አካውንቶችን ልናግድ እንችላለን። | |
| `company.terms.liabilityTitle` | Liability | ተጠያቂነት | |
| `company.terms.liabilityBody` | GezaLink provides the platform “as is”. To the extent permitted by law, we are not liable for disputes, losses, or damages arising from transactions between users. | GezaLink መድረኩን “ባለበት ሁኔታ” ያቀርባል። ሕግ በሚፈቅደው መጠን በተጠቃሚዎች መካከል ከሚደረጉ ግብይቶች ለሚነሱ አለመግባባቶች፣ ኪሳራዎች ወይም ጉዳቶች ተጠያቂ አይደለንም። | |
| `company.terms.changesTitle` | Changes | ለውጦች | |
| `company.terms.changesBody` | We may update these terms; material changes will be posted here with an updated date. | እነዚህን ውሎች ልናሻሽል እንችላለን፤ ጉልህ ለውጦች ከተሻሻለው ቀን ጋር እዚህ ይለጠፋሉ። | |
| `company.privacy.collectTitle` | What we collect | የምንሰበስበው መረጃ | |
| `company.privacy.collectBody` | When you contact an agent or create an account we collect your phone number and name. Property enquiries you send are stored so we can route and support them. We process personal data in line with Ethiopia’s Personal Data Protection Proclamation. | ወኪል ሲያነጋግሩ ወይም አካውንት ሲፈጥሩ ስልክ ቁጥርዎንና ስምዎን እንሰበስባለን። የሚልኳቸው የንብረት ጥያቄዎች እንድናስተላልፋቸውና እንድንደግፋቸው ይቀመጣሉ። የግል መረጃን በኢትዮጵያ የግል መረጃ ጥበቃ አዋጅ መሠረት እናስተናግዳለን። | |
| `company.privacy.guestTitle` | Browsing as a guest | እንደ እንግዳ መፈለግ | |
| `company.privacy.guestBody` | You can browse without an account. Your favorites, saved searches and recently-viewed listings are stored only on <em>your device</em> (in your browser), never on our servers, until you choose to sign in — at which point they are merged into your profile. Guest data is automatically cleared after 90 days of inactivity, and you can remove it at any time from your <link>Saved Homes</link> page (“Clear my saved info”). | ያለ አካውንት መፈለግ ይችላሉ። ተወዳጆችዎ፣ የተቀመጡ ፍለጋዎችና በቅርቡ የታዩ ማስታወቂያዎች ለመግባት እስኪመርጡ ድረስ በ<em>መሣሪያዎ</em> (በአሳሽዎ) ላይ ብቻ ይቀመጣሉ እንጂ በአገልጋዮቻችን ላይ አይቀመጡም — ሲገቡ ወደ መገለጫዎ ይዋሃዳሉ። የእንግዳ መረጃ ለ90 ቀናት ጥቅም ላይ ካልዋለ በራሱ ይሰረዛል፤ በማንኛውም ጊዜ ከ<link>የተቀመጡ ቤቶች</link> ገጽዎ (“የተቀመጠ መረጃዬን አጽዳ”) ማስወገድ ይችላሉ። | |
| `company.privacy.useTitle` | How we use your data | መረጃዎን እንዴት እንጠቀማለን | |
| `company.privacy.useBody` | To operate the marketplace: verifying listings, routing enquiries to the right agent, preventing fraud and abuse, and improving the service. We do not sell your personal data. | ገበያውን ለማንቀሳቀስ፦ ማስታወቂያዎችን ለማረጋገጥ፣ ጥያቄዎችን ወደ ትክክለኛው ወኪል ለማስተላለፍ፣ ማጭበርበርንና አላግባብ መጠቀምን ለመከላከል እንዲሁም አገልግሎቱን ለማሻሻል። የግል መረጃዎን አንሸጥም። | |
| `company.privacy.rightsTitle` | Your rights | መብቶችዎ | |
| `company.privacy.rightsBody` | You may request access to, correction of, or deletion of your account data. Account deletion is available in your <settings>account settings</settings>, or contact <email></email>. | የአካውንትዎን መረጃ ለማየት፣ ለማስተካከል ወይም ለማስሰረዝ መጠየቅ ይችላሉ። አካውንት መሰረዝ በ<settings>የአካውንት ቅንብሮችዎ</settings> ውስጥ ይገኛል፤ ወይም <email></email> ያግኙ። | |

## Corrected strings (copy now matches the UI, audit C3)

| Key | English | Amharic (draft) | OK? |
|---|---|---|---|
| `company.contactListingNoteAction` | Talk to GezaLink | ከGezaLink ጋር ተነጋገር | |
| `company.faq3a` | Open a listing and tap “Talk to GezaLink”. You’ll sign in with your phone number, and we connect you through GezaLink’s verified WhatsApp/Telegram channel — your details are never shown publicly. | ማስታወቂያውን ከፍተው “ከGezaLink ጋር ተነጋገር” የሚለውን ይጫኑ። በስልክ ቁጥርዎ ይገባሉ፤ እኛም በተረጋገጠው የGezaLink WhatsApp/Telegram መስመር እናገናኝዎታለን — መረጃዎ በአደባባይ አይታይም። | |
| `company.faq5a` | Download the GezaLink app, verify your identity and add your property with photos. Our team reviews and publishes it, and routes enquiries to you. On the website, “List property” shows the properties you already have. | የGezaLink መተግበሪያን ያውርዱ፣ ማንነትዎን ያረጋግጡ፣ ንብረትዎን ከፎቶዎች ጋር ያስገቡ። ቡድናችን ገምግሞ ያወጣዋል፤ የሚመጡ ጥያቄዎችንም ወደ እርስዎ ያደርሳል። በድረ ገጹ ላይ “ንብረት አስመዝግብ” ያሉዎትን ንብረቶች ያሳያል። | |

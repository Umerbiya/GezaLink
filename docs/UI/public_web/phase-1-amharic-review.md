# Amharic review: Phase 1 strings

Every Amharic string added or changed by Phase 1 of `impelementation_plan.md`. Each one is a **draft written without a native-speaker check**; correct it in `apps/portal/messages/am.json` and tick the last column. Process and conventions: `docs/oct_21/amharic_review.md`.

`components/marketplace/__guards__/am-parity.test.ts` now fails if an `am` value has no Ethiopic script (seven placeholders and brand names are allow-listed), so a new English-only string cannot merge unnoticed. It also fails if the ICU placeholders (`{name}`, `{count}`, ...) differ between the two languages, so reword freely but do not edit what is inside braces.

Conventions kept from the existing catalog: *offer* is **ጥያቄ** inside `offers.thread` and **ቅናሽ** elsewhere; *advisor* is **አማካሪ**; *viewing* is **ጉብኝት**; *property request* is **የንብረት ጥያቄ** (distinct from **ጥያቄ** = enquiry, `account.navEnquiries`). Please confirm or correct those three choices first, since about 40 strings follow from them.

## New keys

| Key | English | Amharic (draft) | OK? |
|---|---|---|---|
| `common.close` | Close | ዝጋ | |
| `nav.savedHomesCount` | Saved homes ({count}) | የተቀመጡ ቤቶች ({count}) | |
| `footer.getTheApp` | Get the app | መተግበሪያውን ያውርዱ | |
| `gallery.showAll` | Show all photos | ሁሉንም ፎቶዎች አሳይ | |
| `gallery.photoCounter` | {current} of {total} | {current} ከ{total} | |
| `gallery.photoAlt` | {title} — photo {index} of {total} | {title} — ፎቶ {index} ከ{total} | |
| `gallery.prev` / `gallery.next` | Previous photo / Next photo | ቀዳሚ ፎቶ / ቀጣይ ፎቶ | |

The `gallery.*` keys are not wired to any component yet; Phase 4's gallery rewrite uses them.

## Changed

| Key | English (before → after) | Amharic (before → after) | OK? |
|---|---|---|---|
| `footer.browseInventory` | Browse inventory → Browse all homes | ንብረቶችን ይመልከቱ → ሁሉንም ቤቶች ያስሱ | |

## Previously English in `am`, now translated (71 strings)

`account.navRequests`, `account.cardRequestsBody`, `offers.status.{toConfirm,followingUp}`, `offers.thread.{advisorDrafted,advisorFollowingUp,advisorHere,closedTitle,draftPrompt,draftConfirm,draftDecline,draftDeclineConfirm}`, `offers.thread.closeReason.*` (3), `appointments.detail.{advisor,ledBy,callAdvisor}`, `appointments.advisor`, `common.{loadMore,loadMoreError}`, and the whole `requests.*` namespace (50: titles, status, statusBody, closeReason, type, summary, advisor, showings/offers counters, cancel flow, error and empty states).

Read these in the product, not in the file: `requests.summary.what` is an ICU `select` that builds a phrase like "ለኪራይ የቀረበ አፓርትመንት", and `requests.showings` / `requests.offers` read "ጉብኝቶች፦ ከ{total} {open} ክፍት" ("{open} open of {total}"), which may want a different word order.

Allow-listed as legitimately Latin: `auth.{phone,email,otp}Placeholder`, `profileForm.emailPlaceholder`, `offers.thread.occupantsWithType` (pure placeholders), `appointments.detail.{whatsapp,telegram}` (brand names).

## Phase 2 additions (draft)

| Key | English | Amharic (draft) | OK? |
|---|---|---|---|
| `common.savedToFavorites` | Saved to your homes | ወደ ተቀመጡ ቤቶች ታክሏል | |
| `common.removedFromFavorites` | Removed from saved homes | ከተቀመጡ ቤቶች ተወግዷል | |
| `common.undo` | Undo | ቀልብስ | |
| `common.notificationsRegion` | Notifications | ማሳወቂያዎች | |

`notificationsRegion` is the toast region's accessible name; the sonner library appends its own "alt+T" hotkey hint to it.

## Phase 3 additions (draft)

All drafts, none native-checked. Reuse the conventions at the top: *buy* **ግዛ** and *rent* **ተከራይ** follow `nav.buy` / `nav.rent`.

| Key | English | Amharic (draft) | OK? |
|---|---|---|---|
| `listings.purposeAria` / `purposeAll` / `purposeBuy` / `purposeRent` | Buy or rent / All / Buy / Rent | ግዛ ወይም ተከራይ / ሁሉም / ግዛ / ተከራይ | |
| `listings.searchFor` | Search for “{q}” | “{q}” ፈልግ | |
| `listings.suggestionsAria` / `suggestAreas` / `suggestListings` / `suggestRecent` | Search suggestions / Areas / Listings / Recent searches | የፍለጋ ጥቆማዎች / አካባቢዎች / ዝርዝሮች / የቅርብ ጊዜ ፍለጋዎች | |
| `listings.suggestLoading` / `suggestNone` | Searching… / No suggestions | በመፈለግ ላይ… / ምንም ጥቆማ የለም | |
| `listings.suggestCount` | {count} suggestion(s) available | {count} ጥቆማ(ዎች) አሉ | |
| `listings.viewAria` / `viewGrid` / `viewMap` | Results view / Grid / Map | የውጤት እይታ / ዝርዝር / ካርታ | |
| `listings.homesCount` | No homes / # home / # homes | ምንም ቤት የለም / # ቤት / # ቤቶች | |
| `listings.sortedBy` | Sorted by {sort} | የተደረደረው፦ {sort} | |
| `listings.loadedOf` | {loaded} of {total} | {loaded} ከ{total} | |
| `listings.exploreStripAria` / `dismiss` | Deals and upcoming viewings / Dismiss | ቅናሾች እና መጪ ጉብኝቶች / ዝጋ | |
| `listings.filters.showHomes` | Show # home(s) / No homes match | # ቤት(ቤቶችን) አሳይ / ምንም ቤት አልተገኘም | |
| `listings.filters.matchCount` | # home(s) match (screen-reader only) | # ቤት(ቤቶች) ይመጥናል(ይመጥናሉ) | |
| `listings.filters.presetUnder` / `presetOver` | Under {amount} / Over {amount} | ከ{amount} በታች / ከ{amount} በላይ | |
| `listings.filters.rangeError` | Minimum can’t be higher than maximum. | ዝቅተኛው ከከፍተኛው መብለጥ የለበትም። | |
| `listings.filters.activeCount` | # active filter(s) | # ንቁ ማጣሪያ(ዎች) | |
| `listings.filters.pickPurposeForPrice` | Choose Buy or Rent for quick price ranges. | ፈጣን የዋጋ ክልል ለማግኘት ግዛ ወይም ተከራይ ይምረጡ። | |
| `listings.filters.pricePresets` / `searchAreas` / `noAreas` / `activeAria` | Price ranges / Search areas / No areas found / Active filters | የዋጋ ክልሎች / አካባቢ ፈልግ / ምንም አካባቢ አልተገኘም / ንቁ ማጣሪያዎች | |
| `listings.filters.removeChip` | Remove “{label}” | “{label}”ን አስወግድ | |
| `card.new` / `card.photosOf` | New / Photos of {title} | አዲስ / የ{title} ፎቶዎች | |
| `discounts.sortEnding` / `sortDiscount` / `sortPrice` / `sortAria` | Ending soon / Biggest discount / Price: low to high / Sort deals | በቅርቡ የሚያልቅ / ትልቁ ቅናሽ / ዋጋ፦ ከዝቅተኛ ወደ ከፍተኛ / ቅናሾችን ደርድር | |
| `findMe.errors.*` (8) | contact required, rate limited, area required, invalid phone, invalid Telegram, empty brief, invalid details, generic | see `messages/am.json` | |
| `home.browseByTypeTitle` / `popularAreasTitle` / `exploreMap` | Browse by property type / Popular areas / Explore the map | በንብረት ዓይነት ያስሱ / ተወዳጅ አካባቢዎች / ካርታውን ያስሱ | |
| `home.typeCount` / `areaCount` | # listing(s) | # ዝርዝር(ዝርዝሮች) | |
| `home.ownerBandTitle` / `ownerBandBody` / `ownerBandCta` | List your property on GezaLink / … / List your property | ንብረትዎን በGezaLink ያስመዝግቡ / … / ንብረት ያስመዝግቡ | |

`home.browseInventory` changed in English only ("Browse Inventory" → "Browse all homes"); the Amharic "ንብረቶችን ያስሱ" already reads as "Browse properties" and was left alone.

## Phase 4 additions

All drafts, none native-checked. The `listingDetail.*` and `listingContact.*` keys below are new in Phase 4; the `gallery.*` keys were added in Phase 1.6 and are first used now.

| Key | English | Amharic (draft) | OK? |
|---|---|---|---|
| `listingDetail.pricePerSqm` | {price} per m² | {price} በካሬ ሜትር | |
| `listingDetail.sectionNavAria` / `navOverview` / `navDetails` / `navAmenities` / `navLocation` / `navSimilar` | On this page / Overview / Details / Amenities / Location / Similar | በዚህ ገጽ ላይ / አጠቃላይ እይታ / ዝርዝሮች / አገልግሎቶች / መገኛ / ተመሳሳይ | |
| `listingDetail.moreActions` / `factsAria` | More actions / Key facts | ተጨማሪ ድርጊቶች / ዋና ዋና መረጃዎች | |
| `listingDetail.openInMaps` / `viewLargerMap` / `mapPreviewAria` | Open in Maps / View larger map / Map of the property’s location | በካርታ ክፈት / ካርታውን አስፋ / የንብረቱ መገኛ ካርታ | |
| `listingContact.contactOptions` / `contactCta` | Contact options / Contact | የመገናኛ አማራጮች / ያግኙ | |
| `listingContact.connectError` / `retry` / `connectedAnnounce` | We couldn’t connect you. Check your connection and try again. / Try again / Contact options are now available. | ማገናኘት አልተቻለም። ግንኙነትዎን አረጋግጠው እንደገና ይሞክሩ። / እንደገና ሞክር / የመገናኛ አማራጮች አሁን ይገኛሉ። | |

## Phase 5 additions

All drafts, none native-checked.

| Key | English | Amharic (draft) | OK? |
|---|---|---|---|
| `appointments.filterLabel` / `retry` | Filter viewings / Try again | ጉብኝቶችን አጣራ / እንደገና ሞክር | |
| `auth.channelLabel` | Use phone or email | በስልክ ወይም በኢሜል | |
| `map.searching` / `nearMe` | Searching… / Near me | በመፈለግ ላይ… / በአቅራቢያዬ | |
| `owner.getApp` / `askForLink` / `howVerificationWorks` | Get the GezaLink Owner app / Ask for the app link / How verification works | የGezaLink ባለቤት መተግበሪያን ያግኙ / የመተግበሪያውን ሊንክ ይጠይቁ / ማረጋገጫ እንዴት እንደሚሰራ | |
| `owner.desktopHint` | Listing happens in the GezaLink app. Open this page on your phone, or ask us and we will send you the download link. | ማስታወቂያ የሚለጠፈው በGezaLink መተግበሪያ ነው። ይህን ገጽ በስልክዎ ይክፈቱ፣ ወይም ይጠይቁን እና የማውረጃ ሊንኩን እንልክልዎታለን። | |
| `company.contactFormTitle` / `Intro` | Send us a message / Write your question and we will open your email app (or WhatsApp) with it ready to send. | መልእክት ይላኩልን / ጥያቄዎን ይጻፉ፤ ለመላክ ዝግጁ ሆኖ በኢሜል መተግበሪያዎ (ወይም በዋትስአፕ) እንከፍትልዎታለን። | |
| `company.contactFormName` / `Phone` / `Message` | Name / Phone / Message | ስም / ስልክ / መልእክት | |
| `company.contactFormMessageRequired` / `Handoff` | Write a message first. / Nothing is stored on our side until you press send in your own app. | እባክዎ መጀመሪያ መልእክት ይጻፉ። / በራስዎ መተግበሪያ ውስጥ “ላክ” እስኪጫኑ ድረስ በኛ በኩል ምንም አይቀመጥም። | |
| `company.contactFormSendEmail` / `SendWhatsapp` / `Subject` | Send by email / Send on WhatsApp / GezaLink enquiry | በኢሜል ላክ / በዋትስአፕ ላክ / የGezaLink ጥያቄ | |
| `company.contactFormOpened` | Your message is ready in your email app or WhatsApp. If nothing opened, write to {email} directly. | መልእክትዎ በኢሜል መተግበሪያዎ ወይም በዋትስአፕ ተዘጋጅቷል። ምንም ካልተከፈተ በቀጥታ ወደ {email} ይጻፉ። | |
| `company.faqJumpLabel` + `faqGroupBrowse` / `Verify` / `Contact` / `Owners` | Jump to a topic / Browsing and your account / Verification and trust / Contacting and viewing / For owners | ወደ ርዕስ ዝለል / ማሰስ እና አካውንትዎ / ማረጋገጫ እና አስተማማኝነት / መገናኘት እና ጉብኝት / ለባለቤቶች | |
| `company.aboutVerifyTitle` + `…Submit/Check/Publish` `Title`/`Body` | How verification works; Owners submit documents; Our team checks them; Published with a verified mark (+ one line each) | see `messages/am.json` | |


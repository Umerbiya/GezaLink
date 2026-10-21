# Amharic review sheet: guest-offer copy (P6.4a)

Generated from `apps/portal/messages/{en,am}.json` (`guestOffer.*`). The Amharic was written by the assistant, not a speaker. `confirm` is the consent screen a customer sees before an offer is sent in their name, so please read it for meaning and register, not only spelling. `{placeholders}` are filled at runtime and must stay.

Mark each row OK or write the corrected Amharic. When done, fill the sign-off block and copy it into `phase5_status.md`.


## guestOffer.confirm

| Key | English | Amharic | OK / correction |
|---|---|---|---|
| `metaTitle` | Confirm your offer · Gezalink | ጥያቄዎን ያረጋግጡ · Gezalink | |
| `invalidTitle` | This link can’t be used | ይህ ሊንክ መጠቀም አይቻልም | |
| `rateLimited` | Too many attempts. Please try again in a little while. | ብዙ ሙከራዎች ተደርገዋል። እባክዎ ትንሽ ቆይተው እንደገና ይሞክሩ። | |
| `invalidBody` | It may have expired, or the offer was already confirmed. Ask your Gezalink agent to send a new link. | ሊንኩ ጊዜው አልፎበት ወይም ጥያቄው ቀደም ብሎ ተረጋግጦ ሊሆን ይችላል። አዲስ ሊንክ እንዲልክልዎ የGezalink ወኪልዎን ይጠይቁ። | |
| `doneTitle` | Offer sent | ጥያቄዎ ተልኳል | |
| `doneBody` | Your Gezalink agent will follow up with the owner and call you with their answer. | የGezalink ወኪልዎ ከባለቤቱ ጋር ተነጋግሮ መልሱን በስልክ ያሳውቅዎታል። | |
| `title` | Confirm your offer | ጥያቄዎን ያረጋግጡ | |
| `intro` | Your Gezalink agent prepared this offer after speaking with you. Nothing is sent to the owner until you confirm. | የGezalink ወኪልዎ ከእርስዎ ጋር ከተነጋገረ በኋላ ይህን ጥያቄ አዘጋጅቷል። እስኪያረጋግጡ ድረስ ለባለቤቱ ምንም አይላክም። | |
| `property` | Property | ንብረት | |
| `offer` | Offer | የዋጋ ጥያቄ | |
| `occupants` | Occupants | ነዋሪዎች | |
| `moveIn` | Move-in | የመግቢያ ቀን | |
| `lease` | Lease | የኪራይ ጊዜ | |
| `amount` | ETB {amount} | {amount} ብር | |
| `leaseMonths` | {count} months | {count} ወራት | |
| `expires` | This link works until {when}. | ይህ ሊንክ እስከ {when} ድረስ ይሰራል። | |
| `unavailable` | This property is no longer available. | ይህ ንብረት ከእንግዲህ አይገኝም። | |
| `confirmButton` | Confirm and send my offer | አረጋግጥ እና ጥያቄዬን ላክ | |
| `errExpired` | This link has expired or was already used. Ask your agent for a new one. | የዚህ ሊንክ ጊዜ አልፎበታል ወይም ቀደም ብሎ ጥቅም ላይ ውሏል። አዲስ እንዲልክልዎ ወኪልዎን ይጠይቁ። | |
| `errGeneric` | We could not send your offer. Please try again. | ጥያቄዎን መላክ አልተቻለም። እባክዎ እንደገና ይሞክሩ። | |

## guestOffer.panel

| Key | English | Amharic | OK / correction |
|---|---|---|---|
| `open` | Offer for customer without an account | መለያ ለሌለው ደንበኛ ጥያቄ | |
| `title` | Offer for a customer without an account | መለያ ለሌለው ደንበኛ የዋጋ ጥያቄ | |
| `stepCode` | We text a one-time code to the customer. They read it to you on the call: that is their consent. | ለደንበኛው የአንድ ጊዜ ኮድ በጽሑፍ መልእክት እንልካለን። በስልክ ጥሪው ላይ ያነብልዎታል፤ ይህም ፈቃዱ ነው። | |
| `stepVerify` | A code was sent to {phone}. Type what the customer reads to you. | ኮድ ወደ {phone} ተልኳል። ደንበኛው የሚያነብልዎትን ያስገቡ። | |
| `stepOffer` | Phone verified. Prepare the offer: the customer confirms it from a link we text them. | ስልኩ ተረጋግጧል። ጥያቄውን ያዘጋጁ፤ ደንበኛው በሚላክለት ሊንክ ያረጋግጣል። | |
| `stepDone` | Done. | ተጠናቋል። | |
| `codePlaceholder` | 6-digit code | ባለ 6 አሃዝ ኮድ | |
| `chooseListing` | Which listing? | የትኛው ማስታወቂያ? | |
| `amountPlaceholder` | Amount (ETB) | መጠን (ብር) | |
| `occupantsPlaceholder` | Occupants | ነዋሪዎች | |
| `monthsPlaceholder` | Lease months (optional) | የኪራይ ወራት (አማራጭ) | |
| `consentPlaceholder` | Verbal consent: when you spoke, and that they agreed to this offer (required) | የቃል ፈቃድ፦ መቼ እንደተነጋገሩ እና በዚህ ጥያቄ እንደተስማሙ (የግድ ያስፈልጋል) | |
| `callRefPlaceholder` | Call reference (optional) | የጥሪ ማጣቀሻ (አማራጭ) | |
| `sendCode` | Text the code | ኮዱን ላክ | |
| `sendNewCode` | Send a new code | አዲስ ኮድ ላክ | |
| `verify` | Verify | አረጋግጥ | |
| `draftAndSend` | Draft and text the link | አዘጋጅ እና ሊንኩን ላክ | |
| `cancel` | Cancel | ተወው | |
| `close` | Close | ዝጋ | |
| `otpInvalid` | That code is not right. | ኮዱ ትክክል አይደለም። | |
| `otpExpired` | That code has expired. Send a new one. | የኮዱ ጊዜ አልፏል። አዲስ ይላኩ። | |
| `otpAttempts` | Too many wrong attempts. Send a new code. | ብዙ ጊዜ ስህተት ገብቷል። አዲስ ኮድ ይላኩ። | |
| `otpNotRequested` | No code has been sent yet. Send one first. | እስካሁን ኮድ አልተላከም። መጀመሪያ ኮድ ይላኩ። | |
| `otpGeneric` | The code could not be verified. | ኮዱን ማረጋገጥ አልተቻለም። | |
| `errCodeFormat` | Enter the 6-digit code the customer read to you. | ደንበኛው ያነበበልዎትን ባለ 6 አሃዝ ኮድ ያስገቡ። | |
| `errListing` | Choose the listing. | ማስታወቂያውን ይምረጡ። | |
| `errAmount` | Enter the offer amount. | የጥያቄውን መጠን ያስገቡ። | |
| `errMoveIn` | Enter the move-in date. | የመግቢያ ቀኑን ያስገቡ። | |
| `errOccupants` | Enter a valid occupant count. | ትክክለኛ የነዋሪ ብዛት ያስገቡ። | |
| `errConsent` | A verbal-consent note is required. | የቃል ፈቃድ ማስታወሻ ያስፈልጋል። | |
| `errUnverified` | The phone is not verified (or the verification is older than 30 minutes). Start again from the code. | ስልኩ አልተረጋገጠም (ወይም ማረጋገጫው ከ30 ደቂቃ በላይ ሆኖታል)። ከኮዱ ደረጃ እንደገና ይጀምሩ። | |
| `draftSent` | Draft saved. The customer was texted a link to confirm it (valid 24 hours). | ረቂቁ ተቀምጧል። ደንበኛው እንዲያረጋግጥ ሊንክ በጽሑፍ መልእክት ተልኮለታል (ለ24 ሰዓት ይሰራል)። | |
| `draftNotSent` | Draft saved, but the confirmation SMS could not be sent. Use “Resend link” on the draft in the offers list. | ረቂቁ ተቀምጧል፣ ነገር ግን የማረጋገጫ መልእክቱ አልተላከም። በጥያቄዎች ዝርዝር ውስጥ ባለው ረቂቅ ላይ «ሊንኩን እንደገና ላክ» ይጠቀሙ። | |

## guestOffer.draft

| Key | English | Amharic | OK / correction |
|---|---|---|---|
| `badge` | Waiting for the customer | ደንበኛውን በመጠበቅ ላይ | |
| `expires` | Link expires {when} | ሊንኩ {when} ያበቃል | |
| `expired` | Link expired | የሊንኩ ጊዜ አብቅቷል | |
| `noLink` | No live link | የሚሰራ ሊንክ የለም | |
| `resend` | Resend link | ሊንኩን እንደገና ላክ | |
| `cancel` | Cancel draft | ረቂቁን ሰርዝ | |
| `working` | Working… | በመስራት ላይ… | |
| `resent` | New link sent to {phone}. The old one no longer works. | አዲስ ሊንክ ወደ {phone} ተልኳል። የቀደመው ከእንግዲህ አይሰራም። | |
| `cancelled` | Draft cancelled. Its link no longer works. | ረቂቁ ተሰርዟል። ሊንኩ ከእንግዲህ አይሰራም። | |
| `confirmCancel` | Cancel this draft? The customer’s link will stop working. | ይህን ረቂቅ መሰረዝ ይፈልጋሉ? የደንበኛው ሊንክ መስራት ያቆማል። | |
| `rateLimited` | Too many links sent for this offer. Try again later. | ለዚህ ጥያቄ ብዙ ሊንኮች ተልከዋል። ቆይተው እንደገና ይሞክሩ። | |
| `failed` | Something went wrong. Please try again. | የሆነ ችግር ተፈጥሯል። እባክዎ እንደገና ይሞክሩ። | |

## Sign-off

- Reviewer (name):
- Date:
- Result: approved / approved with the corrections above

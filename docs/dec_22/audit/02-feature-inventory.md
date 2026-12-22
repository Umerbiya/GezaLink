# 02. Feature inventory

C complete · P partial · M missing · B broken · NV needs verification · NA not applicable.
"Complete" means the code is present and its automated tests pass. It does **not** mean it was exercised in a browser or on a device.

| # | Feature | Backend | Web | Mobile | Admin | Overall | Note |
|---|---|---|---|---|---|---|---|
| 1 | Email/phone sign-up, sign-in, reset | C | C | C | NA | C | |
| 2 | Google sign-in | C | C | NV | NA | NV | uncommitted redirect fix (REL-01) |
| 3 | Staff 2FA and access | C | C | NA | C | C | |
| 4 | Phone verification of an existing account | C | M | C | NA | P | WEB-01 |
| 5 | Profile, account deletion | C | C | C | C | C | |
| 6 | Feed, search, map | C | C | C | NA | C | two implementations |
| 7 | Smart search (flag off) | C | C | C | NA | C | switched off |
| 8 | SEO, landing pages, agency directory | C | C | P | NA | P | app has no directory (stage 6 row 26) |
| 9 | Favorites, recently viewed | C | C | C | NA | C | |
| 10 | Saved searches and alerts | C | C | C | NA | C | |
| 11 | Listing create, edit, submit | B | P | C | NA | B | SEC-01; web flag off |
| 12 | Listing lifecycle (renew, pause, close, expire) | B | C | C | C | B | SEC-01 free re-rank |
| 13 | Photos and video | P | C | C | C | P | SEC-01 delete without review |
| 14 | Moderation and reports | C | C | C | C | P | console works; can be bypassed (SEC-01) |
| 15 | Identity and licence verification | C | M | C | C | P | WEB-02 |
| 16 | Contact reveal | C | C | C | NA | C | flag on |
| 17 | Messaging | C | C | C | C | C | flag on |
| 18 | Offers | C | C | C | NA | NV | flag off, never run end to end |
| 19 | Viewings | C | C | C | NA | NV | flag off, never run end to end |
| 20 | Notifications and preferences | C | C | C | C | C | delivery not tested |
| 21 | Agency profile | C | C | C | NA | C | |
| 22 | Posting fee and orders | C | P | P | C | P | PAY-01 |
| 23 | Boosts | C | C | C | NA | P | PAY-01; free re-rank |
| 24 | Subscriptions | C | C | C | C | NV | flag off; Stage 4 gate not passed |
| 25 | Invoices and finance console | C | C | C | C | NV | same |
| 26 | Lister analytics | C | C | C | NA | C | |
| 27 | Catalog, plans, bank accounts | C | NA | NA | C | C | |
| 28 | Users and staff consoles | C | NA | NA | C | C | |
| 29 | Geography, settings, flags, audit, jobs | C | NA | NA | C | C | |
| 30 | Agent inventory import (flag off) | P | NA | NA | P | P | media uploader and cleanup cron are later phases |
| - | Brokers, advisors, requirements, showings, deals, commission, city/subcity admin | NA | NA | NA | NA | NA | removed in v2 by design (`docs/archive/workflow-v1.md`) |

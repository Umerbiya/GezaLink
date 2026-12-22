# 07. UX and functionality

Found by reading code. No browser or device session was run for this audit.

| ID | Where | Problem |
|---|---|---|
| BIZ-01 | web `/dashboard` | "Create listing" (`dashboard/page.tsx:102,235`) leads to "Listing on the web is coming soon" while `v2_listing_wizard` is off. |
| BIZ-01 | web `OwnerAppCta` | Says to use the app; `APP_STORE_LINKS` are both `null`. On desktop it offers "ask for the link"; on a phone it opens `gezalink://owner`, which does nothing without the app. |
| WEB-01 | web dashboard, contact and message prompts | No in-browser way to verify a phone. |
| PAY-01 | web and app | Leaving an order page leaves no menu route back (only notification links, and the plan page for plan orders). |
| COPY-01 | web and app | Phone-only wording for a phone-or-email rule. |
| carried AUD-026/027 | footer, legal, Amharic | Support mailbox unconfirmed; Amharic and legal text unsigned. |

Staff console is English only by design. No dead admin screens were identified; redirect-only v1 routes remain intentionally.

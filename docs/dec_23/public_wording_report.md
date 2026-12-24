# Public wording against the free-launch policy (2026-12-24)

**Update, same day:** the owner left the choices to the agent. The misleading strings below are now reworded in `en.json` and `am.json` (not committed or deployed); the payment how-to is kept and marked as not yet in use. "Says now" below is the text before that change. Keys are in `apps/portal/messages/en.json`; each has an Amharic twin in `am.json` that needs the same change.

**Policy used:** posting is free, and nothing is sold while `v2_billing`, `v2_boosts` and `v2_subscriptions` are off. Production on 2026-12-24: all three off, `billing_enforce` off, a free listing lasts **30 days**, no plan or product on sale.

**Approval:** B = business decision, L = a lawyer should read it, C = plain copy edit.

## Misleading now

| Key | Says now | Problem | Suggested wording | Approval |
|---|---|---|---|---|
| `help.pages.payments.intro` | "you only pay for posting, boosts and plans" | Nothing is charged | "Listing on Gezalink is free at the moment, and Gezalink takes no commission on a rent or a sale. If we introduce paid services, we will show the price before you pay." | B |
| `help.pages.payments.sections.0` to `.4` (what you can buy, bank transfer, when it starts, invoices, plans) | A full purchase process | None of it can be used. "Usually within one working day" is also a service promise | Replace with one section: "There is nothing to pay for at the moment. If you already have an order, open it from Dashboard, Orders." | B |
| `help.pages.payments.sections.5.body` | Boost credits and case-by-case refunds | No boosts exist. The rejected-listing credit still works | "If a listing is rejected, you can correct it and submit it again at no cost." | B, L |
| `help.pages.posting.sections.2.body` | "While the free launch period lasts… After it, you pay… or you post from a plan" | Plans cannot be had; no end date is set | "Posting is free at the moment. A listing stays live for 30 days, and you can renew it for free. If this changes, we will tell you before it applies." | B |
| `company.faq8a` | "After it, you pay a posting fee per listing, or use a plan… See the pricing page." | **The pricing page returns 404** | "Posting is free at the moment. A listing stays live for 30 days and can be renewed." | B |
| `company.faq7a` | "Listers pay for posting, boosts or a plan; seekers pay nothing." | Listers pay nothing | "No. Gezalink takes no commission and has no part in the deal between you and the lister. Listing and searching are free at the moment." | B |
| `company.aboutVerifySubmitBody` | "pays the posting fee once the free launch period is over" | Announces a fee with no date | Remove the last clause | B |
| `company.terms.feesBody` | Fees, boosts, plans, bank transfer, invoices | Reads as current charges. It does say "During the free launch period posting is free" | Open with "Posting is currently free and no paid service is on sale." Keep the rest as what applies "when a paid service is offered", and say how much notice is given | **B, L** |
| `company.terms.refundsBody` | Credits, boost days, plan pro rata | Terms for things not sold. The rules are also not yet confirmed (decision Q3) | Prefix with "These apply to paid services, none of which is on sale at the moment." | **B, L** |

## Mentions things nobody can have yet (lower priority)

| Key | Note | Approval |
|---|---|---|
| `help.pages.payments.title`, `help.topics.payments.*`, `help.related.payments` | A "Payments and invoices" topic with a promise of prices and bank transfer. Retitle to "Costs" or hide with the page | B |
| `help.related.pricing`, `footer.pricing` | Already hidden by the flags | none |
| `company.faq2a`, `help.pages.badges.*`, `badges.explain.*`, `home.badgesSubtitle` | Explain Pro, Agency, Premium and Featured badges. True, but none can appear | C, optional |
| `help.pages.posting.sections.3.body`, `.4.body` | "a plan member", "the place you used is given back as a credit" | C |
| `company.privacy.collectBody`, `.useBody`, `.retentionBody`; `accountDeletePage.removed2`, `.kept1` | Cover billing data and plans that may exist later. Safe to keep | L |

## Accurate, keep

"No commission" statements (home, landing pages, About, Terms `usingBody`, app listing screen); `posting.free` in web and app ("Free during the launch period… {days} days"); `help.pages.safety.sections.4` (pay only to accounts on your order).

Screens behind the flags (`pricing.*`, `plan.*`, `boost.*`, `payment.*`) were not reviewed: they are unreachable, or only for someone who already has an order.

## Decisions needed

1. Say "free at the moment", or "free launch period" with an end date?
2. How much notice before charging? The Terms should state it.
3. Is 30 days the intended free duration? `docs/nov_30/decisions.md` Q4 says 60; production is 30.
4. Edit the text by hand now and again at switch-on, or later tie it to the existing flags (a code change, not requested)?
5. A lawyer's read of Terms and privacy in both languages. `CLAUDE.md` records the English as a draft.

# Property reference numbers

Every listing has one reference, such as `GZ-2026-000125`, that a customer can read out, copy or type. It is separate from the internal id.

## Decisions

| Question | Decision |
|---|---|
| Property or listing? | The listing. There is no separate property entity (`property_metadata` is 1:1 with `listings`). |
| Format | `GZ-<year>-<number>`. The year is the year the listing was created (Addis Ababa). The number has at least 6 digits and is never truncated. |
| Does the number restart each year? | No. One sequence (`listing_reference_seq`) serves all years, so inserts never wait for each other. Gaps are normal. |
| Who assigns it? | The database (`trg_listings_assign_reference`), so the app, the import door and SQL seeds all get one. A value sent by a writer is ignored. |
| Can it change? | No. `trg_listings_reference_immutable` raises `reference_immutable` for every role. |
| Reused after deletion? | No. A sequence never goes back. |
| What is encoded? | Nothing about purpose, city or type, because those can change. |
| Is it a secret? | No. It is printed on the public page. It grants nothing: visibility rules are unchanged. |

Both triggers are `ENABLE ALWAYS`. In replica mode (superuser only, used by data copies) a supplied reference is kept, so a copy preserves numbers. After a data-only copy into a new database, set the sequence to the highest number copied:

```sql
SELECT setval('listing_reference_seq', max(split_part(reference_number, '-', 3)::bigint)) FROM listings;
```

A full dump and restore carries the sequence and needs nothing.

## Database

Migration `20261231140000_v2_listing_reference`:

- `listings.reference_number text NOT NULL UNIQUE` with a format CHECK.
- Existing listings, every status and soft-deleted ones included, are filled by the migration in `created_at, id` order.
- `mobile_listings` gains `reference_number` as its last column.
- `_listing_references(uuid[])` lets the chat, offer, viewing and staff reads attach references to listing ids they already hold.

**Release:** apply the migration with, or before, the new API and portal images. The old code keeps working with the new column. The new code does not work without it.

## Finding a listing

- A typed reference is read by `parseListingReference` (`@Gezalink/core-sdk/listing-reference`): `gz-2026-125`, `GZ2026000125` and `#GZ 2026 000125` all mean the same.
- **Public search** (web, app feed, smart search, map, count): a query that is a reference is an exact lookup. Other filters are ignored. Only discoverable listings are returned.
- **Listers** (My listings) and **staff** (`/admin/listings`): the search matches the title or any part of the reference, in every status.

## Where it shows

| Surface | Places |
|---|---|
| Web, public | Listing page with a copy button, share title, page description, JSON-LD `identifier`, WhatsApp message to the lister, contact form field (`?ref=` fills it) |
| Web, member | Dashboard, inbox list and thread, offers, viewings and `.ics` file, orders |
| Admin | Listings table and search, moderation queue and detail, listing and chat reports, user detail, payment detail |
| App | Listing screen (selectable), share and WhatsApp messages, inbox, offers, viewings, My listings |

Chat threads, offers, viewings and phone reveals are tied to a listing by `listing_id`; the reference is read from that listing, never stored on them.

## Tests

`packages/api/src/__tests__/listing-reference.db.test.ts`, the parser test in core-sdk, the reference cases in the smart-search, conversation, offer and viewing suites, and the WhatsApp fixture `core-sdk/src/__fixtures__/contact.json`. In the browser, `apps/portal/e2e/listing-reference.spec.ts` walks customer, lister and admin (same setup as `verification.spec.ts`, with `v2_messaging` on).

## Not done

- Notification wording and invoice PDFs do not carry the reference. Adding it to notices needs a template seed migration.
- The app has no one-tap copy button: it needs `expo-clipboard`, a native module and a new build. Long-press the number to copy it.
- Public search does not find a rented or expired listing by reference, although its page stays up for 30 days. Staff can find it.
- The admin import results table does not show references.

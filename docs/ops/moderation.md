# Moderation runbook: listings, reports, verifications, users and staff

For Moderators and Admins (Finance reads the users pages only). Built in S3.3, S3.4 and S6.2. Every task below is done in the console, never in SQL. The console is English only.

Where things are: `/admin/moderation/listings`, `/admin/moderation/reports`, `/admin/verifications`, `/admin/users`, and, for Admins, `/admin/staff`. The queues and their SLAs are on the dashboard (`docs/ops/admin-console.md`): a listing waits at most 24 hours for review, a verification document at most 48 hours. Those two numbers are set in `modules/admin/rules.ts` and are waiting for the owner to confirm them.

## Ground rules

- **Separation of duties.** Staff cannot list, chat or buy, and cannot act on anything that is theirs. You cannot suspend, promote or remove yourself, and a Moderator cannot act on another staff member. Ask an Admin.
- **Every decision is written down.** A reason is required for a rejection, a take-down, a revocation, a suspension and a removal of access. It goes to the audit log with your name, and the person is told. Write the reason as a sentence the person can act on: what was wrong, and what to change. Do not write about the person.
- **The platform is not a party to the deal.** Do not negotiate, hold money or ask for a commission. A listing that asks for money before a viewing, or for a payment to a personal account that is not a Gezalink account, is a scam pattern (below).
- **A badge is a fact, not a permission.** Verified Owner and Verified Agency show that a document was checked. They never excuse a listing from review and never make an account immune from a suspension.
- **When you are unsure, do not guess.** Leave the item in the queue and ask an Admin, or reject with `other` and a note that says what is missing. A rejected listing can be fixed and resubmitted; a removal cannot be undone.

## Listings (`/admin/moderation/listings`)

A listing reaches you when the automated checks did not clear it for publishing at once. Each of the six checks shows `pass`, `warn` or `fail`:

| Check | What it means | What to do |
|---|---|---|
| Required fields | Title, price, type, purpose, sub-city, at least three photos, a description of 80 characters or more. | A fail cannot be submitted, so you only see it on an old draft. |
| Text | Phone numbers, links, "commission" and scam phrases in the title or description (word lists are in Settings → Moderation). | A warn is a contact detail to strip. A fail is a blocked word: read the text before you decide. |
| Duplicate photos | The same photo on a listing of another owner that is still open. One match is a warn, three or more a fail. | Open the matches. The same agency posting its own photos is normal. A photo copied from another owner is `duplicate` or `suspected_fraud`. |
| Duplicate listing | The same owner, sub-city, type and nearly the same price and title. | Reject as `duplicate` and tell them to keep one. |
| Price sanity | The price is far outside what similar listings charge in that city. | Check the description and photos. A rent that looks like a sale price, or a price that is a tenth of the market, is `misleading_price`. |
| Image quality | A photo below 800×600 or blank. | `poor_photos` if the cover photo cannot show the property. |

**Approve** when the listing is truthful, the photos show this property, the price is plausible, and there is no contact detail or off-platform payment request in the text. **Reject** with one reason code and a note (the note is required for `other`):

| Code | Use it when |
|---|---|
| `incomplete_info` | The description or key facts are missing or too thin to judge the property. |
| `poor_photos` | The photos are dark, blurred, too few, or do not show the property. |
| `duplicate` | It repeats another listing of the same owner, or copies one of another owner. |
| `misleading_price` | The price, the purpose (rent or sale) or the period does not match the rest of the listing. |
| `prohibited_content` | Contact details, links, discrimination, or content that has nothing to do with property. |
| `wrong_category` | The type or purpose is wrong (a shop listed as an apartment). |
| `suspected_fraud` | You believe it is a scam. Say why in the note, and see Escalation. |
| `other` | None of the above. The note is required. |

A rejection hands the lister's slot back as a credit, so they lose nothing by fixing and resubmitting. **Remove** (a take-down) is for a listing that is live and should not be: it is final, it does not hand the slot back, and a lister with a removal in the last 90 days loses auto-publish. Use it for fraud, for a property that is not available, for a listing that does not exist. Prefer a rejection when the listing is only wrong.

**Spot checks.** About one in five listings that were published automatically (the rate is in Settings → Moderation) is put in a spot-check queue. Read it as if it had come to you for review. Mark it fine, or remove it with a reason. A spot check that finds a problem is a signal about the account: look at the person's other listings from `/admin/users`.

**Edits to a live listing.** A material edit (price, type, purpose, location, photos) to a live listing goes through the checks again and shows in the queue as a revision. Decide it the same way. The live version stays up until you do.

## Reports (`/admin/moderation/reports`)

A report is from a seeker about a listing, or about a message in a chat.

1. Open the listing and read the report reasons and the note.
2. Decide: `reviewed` (looked, nothing to do), `action_taken` (you removed the listing, suspended the person or asked for a change; say which in the review note) or `dismissed` (the report is wrong or malicious).
3. A message report shows the message as it was when it was reported. **A thread can be read only while it has an open report**, and every read is written to the audit log with your name. Read the thread only as far as the report needs, and never copy a person's messages out of the console.

Three or more reports on one person's listings in a week, or a report on a message that asks for money, is an Escalation (below), not a routine dismissal.

## Verifications (`/admin/verifications`)

| Kind | Who | What the document must show |
|---|---|---|
| Phone | Everyone | The system records it when the code is entered. You never review it. |
| ID (Verified Owner) | Individuals | One of: national ID, Fayda, passport, driving licence. 1 to 3 photos: front, back and an optional selfie. |
| Business licence (Verified Agency) | Agencies | A trade licence, 1 or 2 pages, with its renewal date, and the registered business name. |

**Approve** only when all of these are true: the photo is sharp and the whole document is in frame; the document type is one of those accepted; the document has not expired; the name on the document matches the person's name (for a licence, the registered business name matches the agency name on the page); the document looks genuine (no cropping at the edges, no edited text, no screen-photo moiré). The queue shows the name match as a hint, not as a decision. For a licence the renewal date is required.

**Reject** with a code:

| Code | Use it when |
|---|---|
| `unreadable` | The photo is blurred, cropped, dark or glared. |
| `document_mismatch` | The document is not the kind chosen (a selfie where a licence was asked). |
| `name_mismatch` | The name does not match the profile or the agency name. |
| `expired_document` | The document is past its end date. |
| `document_not_accepted` | A type we do not accept (a student card, a utility bill). |
| `suspected_fraud` | The document looks altered or belongs to someone else. See Escalation. |
| `other` | Anything else. The note is required. |

**Revoke** an approved verification when it should no longer count: `document_invalid`, `suspected_fraud`, `licence_lapsed`, `details_changed`, `requested_by_user` or `other`. The badge goes in the same moment, because a badge is worked out from the verification and never stored. Their listings stay live and lose the badge. The system revokes by itself when a document or licence passes its end date, and when a phone number changes.

Documents are private: only the owner and moderators can open them, through a link that lasts ten minutes. Open them only to review. Evidence of a rejected or revoked verification is deleted 90 days later; approved evidence is kept for as long as the account exists.

## Users (`/admin/users`)

Search by name, email, phone or id, and filter by role, account type, status, badge or plan. A row shows the person's badges and plan, how many listings they have and how many reports are open against them.

A person's page shows: the profile and last sign-in; their listings; their verifications and the reports against them (Admin and Moderator); their orders, subscriptions and entitlements (Admin and Finance); and the audit trail. An Admin reads the whole trail. A Moderator or Finance reads the entries they made themselves.

### Suspend

Use it when a person must stop acting on the platform while you look, or as the penalty for a breach: scams, repeated misleading listings, harassment in chat, evading a take-down.

1. Open the person and press **Suspend**.
2. Write the reason. **The person is sent it** (in the app, by push and by email) together with the fact that they can still sign in and read their data. Write what they did, not what you think of them. Do not name who reported them.
3. Confirm. The account stays readable and every write is refused (`account_suspended`): they cannot post, message, offer, book or pay. Their live listings stay up while it lasts (only **Remove access** archives them). If a listing breaks the rules, remove it on its own page.

A suspension does not end by itself. Look at it again when the person writes in, and when the reason was a pending investigation.

### Reinstate

Press **Reinstate** once the cause is dealt with. The person is told, and every write works again. Write a note in the ticket you are working from; there is no reason field because the audit row records who reinstated and when.

### Remove access (Admin only)

For an account that must never come back: a confirmed scam ring, an account that was taken over. It is final, it signs the person out everywhere, it asks for your password, and it sends no notice. A removed account cannot be reinstated. If you are unsure, suspend.

**What happens to their listings.** Removing access **archives every listing the person has that is not already closed** (rented, sold, removed or archived), in the same step, drafts and listings under offer included. An archived listing leaves search, the map and the feed at once, its open offers are declined, its viewings are cancelled and its chats are closed, and **it cannot be brought back**. A suspension is the opposite: the listings stay up. The dialog says how many listings will be archived before you confirm; read that number. If one of the listings is worth keeping for the record, note its id before you confirm: archived listings stay in the database and in the audit trail but cannot be reopened.

After the removal, the page shows how many listings were archived, and the audit row (`user_access_removed`) records the same count (`listings_archived`) with your reason. To check later: the person's page lists their listings with the status `archived`.

What a removal does **not** do: it does not end the person's subscription, close their offers and viewings on other people's listings, or revoke their verifications (a member who deletes their own account gets all of that). Raise it with an engineer if a removed account still has a plan.

### Grant stock (Admin and Finance)

Entitlements are the one gate for anything paid. To give a person a listing slot or a boost (a goodwill gesture, a correction, a credit for a rejection that was our mistake) use **Grant** on their page. A reason is required and is logged. Do not use it to bypass a payment that should have been made.

## Staff (`/admin/staff`, Admin only)

Staff are Admin (everything), Moderator (listings, verifications, reports, suspending members) and Finance (payments, orders, invoices, revenue). Every staff sign-in needs the code that is emailed at sign-in, whatever the password. There is no setting that turns this off.

**Invite.** Press **Invite staff**, give the name and a work email (a phone number is optional), choose the role and confirm with your password. The person is sent a link that lasts seven days to set a password. They appear as *Invited* until their first sign-in. If the email did not go, the page says so; ask them to use "Forgot password" on the sign-in page. Use an address that is not already a member account: a person who owns a listing cannot be given a staff role, because staff cannot list. Ask them to archive their listings first or use another address.

**Change a role.** Pick the new role in the row and confirm with your password. The new role applies at once in every action, and the console follows within five minutes at the latest.

**Revoke.** Press **Revoke** and confirm with your password. The console is closed for that person on their very next request, because the revoked person is put on the deny-list at once. They keep their member account. If the page says the sign-in gates could not be updated, the person still loses every action immediately, but the console menus may stay open for up to five minutes; tell an engineer if it happens repeatedly. If you suspect an account is compromised, do not revoke: suspend it, which closes the console in the same way and keeps the record, then ask an Admin to remove access if it is confirmed.

You cannot change your own role, and the last active Admin cannot be demoted. Make a second Admin first.

## Scam patterns

Treat any one of these as a reason to read the listing closely, and two as a reason to reject or remove:

- A price far below the market for the area, or a rent shown with a sale price.
- A request for a deposit, a "viewing fee", a "reservation" or a transfer before a viewing, or to a personal mobile-money number, to Western Union or to a person abroad.
- The lister says they are abroad or travelling, and will send the keys by courier.
- A phone number, a Telegram handle or a link in the title, the description or a photo, which asks to move the conversation off the platform.
- The same photos on several listings of different owners, or photos with another company's watermark.
- A new account with a verified-looking name that posts many listings at once, in different sub-cities, with the same description.
- An agency name that does not match the licence, or a licence photo that looks edited.
- A chat message that sends a payment account, pressures for an answer today, or asks to pay before the viewing.

## Escalation

- **Suspected fraud with money involved** (a seeker says they paid): suspend the lister, remove the listing, and tell an Admin the same hour. Do not contact the seeker yourself from a personal account.
- **A threat, harassment or a safety risk in a chat or a listing:** suspend, tell an Admin at once, and keep the report open so the thread stays readable for the investigation.
- **A report about a staff member:** do not act on it. Tell an Admin. A Moderator cannot suspend staff.
- **A request from a government body, a lawyer or the press:** do not answer. Pass it to an Admin.
- **A person says their account was taken over:** suspend it, then an Admin decides.
- **Anything you did by mistake** (a wrong rejection, a wrong suspension): reinstate or ask the lister to resubmit, write what happened in the ticket, and tell an Admin so the audit trail has a reader.

## What the audit trail records

Every action here writes a row with your name and the time: `listing_approved`, `listing_rejected`, `listing_removed`, `verification_approved`, `verification_rejected`, `verification_revoked`, `user_suspended` (with the reason), `user_reinstated`, `user_access_removed` (with the reason), `staff_role_granted`, `staff_role_revoked`, `entitlement_granted` and `conversation_read_by_staff`. A person's page shows the rows about them. Nothing here can be deleted.

# Admin console runbook: dashboard, flags, settings

For the three staff roles (Admin, Moderator, Finance). Built in S6.1. Every task below is done in the console, never in SQL.

## The dashboard (`/admin`)

What you see depends on your role. A section you do not hold is not shown at all.

| Section | Who | What it counts |
|---|---|---|
| Moderation | Admin, Moderator | Listings waiting for review, spot checks to review, open reports, verification documents waiting. Each queue says how many are past the SLA and how long the oldest has waited. |
| Payments | Admin, Finance | Receipts waiting (the wait counts from the newest receipt), orders still waiting for the buyer, revenue today and this month (confirmed orders, Addis Ababa days; refunded orders are not revenue). |
| Marketplace | everyone | Live listings, new listings and new members today and over seven days. |
| Boosts and plans | Admin, Finance | Live Premium and Featured boosts, scheduled boosts, subscriptions by plan, how many are past due. The funnel: listings started, listings holding a slot (and how many of those were paid for, as opposed to the free window's grant), listings that went live; the last 30 days. |

SLAs: a payment receipt 24 hours, a listing awaiting review 24 hours, a verification document 48 hours. The last two are the values chosen in S6.1; the owner confirms or changes them in `modules/admin/rules.ts`. A queue tile turns red and says "N past the X h SLA" in words when any item is late. Click a tile to open the queue.

## Feature flags (`/admin/flags`, Admin)

A flag is on for everyone, or for an audience: some roles, a percentage of members, named profiles. An audience that lists several things matches a person who fits any of them.

1. Flip the switch to turn the flag on or off. The audience is kept while it is off.
2. To stage a release, tick roles, give a percentage (the same people stay in as the percentage grows) or paste profile ids, one per line. Leave all three empty for everyone.
3. Press **Save**. The portal sees it at once; the API and the apps see it within 30 seconds.
4. **History** lists the last changes: who, when, from what to what. The same rows are in the audit log (`feature_flag_changed`).

A flag cannot be created or deleted here: the names are part of the code. A percentage of 0 with the flag on means nobody except the roles and ids listed.

## Settings (`/admin/settings`, Admin)

Six groups: Billing and boosts, Moderation, Offers, Rate limits, Badges, Company contact. Each group has its own **Save**, which writes one new version of the configuration; nothing is edited in place, so every earlier version stays on record.

- A field that is wrong is marked with a sentence; nothing is saved until every field of the group is right.
- Add a short reason when you save: it is kept with the version. **Switching listing fees on or off needs one**, and asks you to confirm: it starts or stops charging every lister.
- Word lists (banned and flagged words): one word or phrase per line. Repeats and blank lines are dropped on save.
- **Version history** at the bottom shows each version: who saved it, when, the reason, and exactly which settings changed (for word lists, which words were added and removed). To undo a change, save the old value again; that is a new version too.
- Other servers read the new values within a minute.

Your own name, phone and password are on `/admin/settings/account`, open to every staff role from the header menu.

## Alerting: notification delivery (R2.2)

The `notifications` cron (lock 1001, SMS delivery monitoring) re-sends only failed SMS rows that carry a body and are not `auth_*` templates; sign-in codes are never re-sent. When rows exhaust their retries it raises **one** summary per run, by email to the admins and to Sentry only (counts by channel and template and the oldest failure; no phone or email of the recipient), at most once per 6 hours per API process. Its result reports `otp_failed_last_hour`: a rising number means the SMS provider is down.

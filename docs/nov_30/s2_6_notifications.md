# S2.6 notifications: drafts (nothing sent)

Three messages, for the people the R8 mapping changed. **Nothing here is sent.** I send only after the cut-over has passed `verify-core` and you approve the text and the recipient list.

**Read this first.** `partner_sunset.md` (2026-12-01) records that GezaLink is in development and all production data is test data: no real broker, nothing to notify. If that is still true, the right outcome of this file may be "send nothing". The recipient lists come from the database after the migration, so the counts below are unknown until then.

## Who gets what

| Message | Recipients | Where the list comes from (after step 6 of the runbook) |
|---|---|---|
| **A. Staff role changed** | former `super_admin`, `city_admin`, `city_finance` | `archive_v1.v2_migration_map` where `entity = 'profile.role'` and `rule` in `P1`, `P2`, `P3` |
| **B. Staff access removed** | former `subcity_admin`, `intake_agent`, `advisor` | `audit_logs` where `action = 'staff_access_removed'` (the migration writes one row each, rule `P4`) |
| **C. Agency account welcome** | former `local_broker` | `agency_profiles` (rule `A1`) |

Contact details are read at send time. I will show you counts and profile ids, not emails or numbers, and ask once more before the send.

Mechanism: `notifications.ts` (email and SMS through the existing providers). The templates would be added under `v2_staff_role_changed`, `v2_staff_access_removed` and `v2_agency_welcome`, following `v1_partner_sunset_notice`. I add them only if you decide to send.

## A. Staff role changed (email)

Subject: Your GezaLink admin role has changed

> Hello {name},
>
> GezaLink has a new set of staff roles. Your account now has the role **{new_role}** ({old_role} before).
>
> What changes for you:
> - **Admin** (was super admin): no change in what you can do. You also manage pricing, plans and settings from now on.
> - **Moderator** (was city admin): you review listings and verifications for the **whole platform**, not one city. You can no longer manage sub-city staff, because those roles no longer exist.
> - **Finance** (was city finance): you confirm payments and issue refunds and invoices for the whole platform.
>
> Sign in at {portal_url}/en/admin with the same email. Staff sign-in always needs the code we email you. If you were signed in, you may be asked to sign in again.
>
> If something you need is missing, reply to this message.

Variants: `{new_role}` and the matching bullet are chosen per recipient so each person sees only their own line.

## B. Staff access removed (email)

Subject: Your GezaLink staff access has ended

> Hello {name},
>
> GezaLink no longer runs sub-city, intake or advisor teams, and those staff roles have been closed. Your account is still yours: you keep your sign-in and can use GezaLink as a normal user, to search, save listings and, if you want, to post your own.
>
> You no longer have access to the staff console. The records you worked on are kept safely and are not deleted.
>
> Thank you for your work. If you think this is a mistake, reply to this message.

## C. Agency account welcome (email, SMS)

Email subject: Your GezaLink agency account is ready

> Hello {name},
>
> GezaLink Partner has moved into the GezaLink app, and your broker account is now an **Agency account**.
>
> - Your listings are still there. They run for 60 more days free of charge, so you can keep them live while we finish the new posting flow.
> - You have an agency page at {agency_url} with your business name. You can change it from your account.
> - Sign in with the same phone number or email and password you use today.
>
> Get the app: {app_link}

SMS (en): `Your GezaLink broker account is now an Agency account. Your listings stay live for 60 more days free of charge. Sign in with the same details: {app_link}`

### Notes for you before any send

- The "60 more days" is `expires_at = cut-over + 60 days` (D16 / Q4). Reword it if the free window changes.
- The agency page URL (`/agencies/<slug>`) is a Stage 3 deliverable and does not exist yet. **Drop that bullet until it ships**, or the message promises a page that returns 404.
- The sunset notice for partner-app (`partner_sunset.md`) may already have gone to the same brokers. Send C only once, and drop its first sentence if A or the sunset notice was sent.
- Amharic drafts are in `amharic_review.md` (S2.6 rows), for a native-speaker pass before any send.

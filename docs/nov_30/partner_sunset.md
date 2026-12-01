# Partner-app sunset runbook (S1.2)

Decision D3: GezaLink Partner is retired. Two brokers use it. They keep their Better Auth accounts and manage listings in the main GezaLink app.

## Update 2026-12-01: development stage, no store step

The owner confirmed GezaLink is still in development and all data is test data: there is no real broker, no store listing and nothing to notify. The EAS build, store submission, `MAIN_APP_IOS_APP_ID`, the broker notice and the 30-day unpublish are **not needed**; the sections below stay as the runbook for a production sunset if one is ever required. Source cleanup was done on that basis. Only the `git rm -r partner-app .github/workflows/partner-ci.yml` step is outstanding, because the auto-mode classifier blocked the agent from running it (see `stage_1_status.md`).

## Status

| Step | State | Who |
|---|---|---|
| Final build (1.2.0): one "has moved" screen, en + am | Code done in `partner-app/` | agent |
| Store link for iOS | **Needs the main app's numeric App Store id** (`MAIN_APP_IOS_APP_ID` in `partner-app/src/lib/sunset.ts`). Until it is set, iOS shows the website button | owner |
| EAS build and store submission | **Not run.** Needs a human with EAS and store access | owner |
| `v1_partner_sunset_notice` email + SMS | Drafted below. **Not sent** | owner |
| `apps/api` partner RPCs return `410 gone_upgrade_required` | Done (`apps/api/src/rpc/retired.ts`) | agent |
| Delete `partner-app/`, `partner-ci.yml`, `file:` references; CLAUDE.md overview | **Waiting for "the final build has shipped"** | agent, after owner confirms |
| Unpublish the store listing | 30 days after the final build is live | owner |

## Build and ship the final release (human)

```bash
cd partner-app
npm ci
npx tsc --noEmit && npx eslint src && npm test      # all green before building
npx eas-cli build --platform all --profile production
npx eas-cli submit --platform ios --latest          # review the listing text first
npx eas-cli submit --platform android --latest
```

Store listing text for 1.2.0 (en): "GezaLink Partner has moved. Manage your listings in the GezaLink app with the same account." (am): "GezaLink Partner ተዛውሯል። ዝርዝሮችዎን በተመሳሳይ መለያ በGezaLink መተግበሪያ ያስተዳድሩ።"

The build drops the location, camera and microphone permissions and the image-picker, location and video plugins, because the app no longer uses them. Version 1.2.0 is a native change, so it cannot go out as an EAS Update on the 1.1.0 runtime.

## Order of operations

1. Set `MAIN_APP_IOS_APP_ID` (when the main app has an App Store listing), build and submit 1.2.0.
2. When 1.2.0 is live, send the notice to the two brokers (drafts below).
3. Set `MOBILE_MIN_VERSION_PARTNER=1.2.0` on the `apps/api` host. A 1.1.0 install then shows its own "Update Required" screen instead of failing on a 410. The 410 on the partner RPCs is already deployed with the API and does not depend on this.
4. Tell the agent the build shipped. It then deletes `partner-app/`, `.github/workflows/partner-ci.yml` and the partner references in `packages/api-client`, and rewrites the CLAUDE.md repo overview.
5. 30 days after step 1: unpublish both store listings.

Deleting `partner-app/` is a separate commit from this one on purpose: the final build is made from that directory.

## Draft: `v1_partner_sunset_notice`

Merge fields: `{name}` (first name), `{app_link}` (store link, or `https://gezalink.com`).

### Email (en)

Subject: GezaLink Partner has moved to the GezaLink app

> Hello {name},
>
> GezaLink Partner is closing. From now on you manage your listings in the GezaLink app.
>
> Sign in with the same phone number or email and password you use today. Your account and your listings are not changed.
>
> Get the app: {app_link}
>
> Questions? Reply to this email or write to support@gezalink.com.
>
> The GezaLink team

### Email (am)

Subject: GezaLink Partner ወደ GezaLink መተግበሪያ ተዛውሯል

> ሰላም {name}፣
>
> GezaLink Partner እየተዘጋ ነው። ከአሁን በኋላ ዝርዝሮችዎን በGezaLink መተግበሪያ ያስተዳድራሉ።
>
> አሁን የሚጠቀሙትን ተመሳሳይ ስልክ ቁጥር ወይም ኢሜይል እና የይለፍ ቃል ይጠቀሙ። መለያዎ እና ዝርዝሮችዎ አልተቀየሩም።
>
> መተግበሪያውን ያግኙ፦ {app_link}
>
> ጥያቄ አለዎት? ለዚህ ኢሜይል ምላሽ ይስጡ ወይም ወደ support@gezalink.com ይጻፉ።
>
> የGezaLink ቡድን

### SMS (en)

`GezaLink Partner has moved. Manage your listings in the GezaLink app with the same phone number or email and password: {app_link}`

### SMS (am)

`GezaLink Partner ተዛውሯል። ዝርዝሮችዎን በGezaLink መተግበሪያ በተመሳሳይ ስልክ ቁጥር ወይም ኢሜይል እና የይለፍ ቃል ያስተዳድሩ፦ {app_link}`

The Amharic SMS is sent as UCS-2, so it spans several segments. The sentences are short on purpose. The Amharic strings are in `amharic_review.md` for a native-speaker pass before anything is sent.

## What the API returns now

Every route in the inventory §5 "Delete (broker and partner)" group answers `410` with `{ "data": null, "error": "gone_upgrade_required", "message": "gone_upgrade_required" }`, whether or not the caller is signed in. The list is `PARTNER_RETIRED_RPCS` in `apps/api/src/rpc/retired.ts`. Over HTTP only: the portal reaches the same SQL in-process until S1.3 and S1.4 delete that code.

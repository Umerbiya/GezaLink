# 09. Removal and simplification

| What | Why | Depends on it | Replacement | Risk |
|---|---|---|---|---|
| 9 live `owner_*` write RPCs and routes | harmful (SEC-01) | no call in current app source; tests list them (`registry.test.ts`, `partner-removed.test.ts`, `idor-sweep.test.ts`) | v2 `listings.*` contracts | an old test build stops being able to edit |
| 21 stub routes (carried AUD-016 / R6.4) | dead weight | store-release compatibility window | none | R6.4 is blocked on a release that has no public predecessor; the owner can unblock it |
| `get_public_offer_counts`, `get_broker_status` | v1 concepts | no app call found | none | low |
| Unused contracts `listings.create`, `identity.getProfileBadges`, `engagement.listBlockedUsers` | no consumer | tests | keep unless confirmed unwanted; `listBlockedUsers` would serve a blocked list | low; not scheduled |
| Legacy 1,000-row feed branch (CLN-02) | only for old builds | R6.4 | paged feed | low once no old build exists |

Keep: `report_listing`, `update_my_avatar`, `register_push_token` and the notification RPCs are in use.

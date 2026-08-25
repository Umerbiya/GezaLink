# GezaLink Managed Marketplace — Offer, Showing & Closing Workflow

**Scope:** Full lifecycle from tenant/lister first contact through commission-payable close, covering both entry paths (Contact and Offer), the anti-leakage split (high-value vs. below-threshold), the call-center escalation ladder, the paper-agreement control system, and every fallback/edge scenario discussed.

---

## 1. Core Entities

| Entity | Purpose | Owner |
|---|---|---|
| **Listing** | The property. Carries `is_high_value` (frozen at publication) and a lifecycle status. | Lister |
| **Offer** | The commercial record — amount, occupants, move-in date, negotiation history. Commission and audit basis. | Tenant/Lister (system-mediated) |
| **Contact Attempt** | Raw tap on "contact call center" (dial or social redirect). Not yet a qualified lead. | Call Center |
| **Lead** | Qualified tenant interest record. Owns showing scheduling. | Call Center |
| **Agreement Code** | Pre-issued serial number printed on the paper agreement. Controls who can close a deal and prevents fabrication. | Sub-City Admin / Premium Broker (allocated) |
| **Agreement** | The physical/paper lease record tied to a code, progressing to a photographed, verified artifact. | Sub-City Admin / Premium Broker |
| **Lister Verification Task** | Call-center task for chasing an unresponsive lister. Distinct from a Lead. | Call Center |

**Governing rule:** every closed deal must terminate with **both** a Lead and an Offer attached to it, regardless of which entry path the tenant used. Neither path is allowed to close without the other.

---

## 2. Anti-Leakage Split (decided at listing publication)

| | **High-value listing** | **Below-threshold listing** |
|---|---|---|
| Post-acceptance contact | Routed through call center; owner/tenant phone numbers withheld until paper signing | Owner/broker phone number revealed directly to tenant on acceptance |
| Showing | Formal, scheduled, monitored (see §7) | Informal, arranged directly between parties |
| Paper agreement / code system | Required | Not required |
| Applies to sections below | §5–§10 in full | Offer flow (§4) only; skip to direct contact on acceptance |

Everything from §5 onward is the high-value / managed path. Below-threshold listings exit the managed flow immediately after acceptance.

---

## 3. Entry Paths

### Path A — Contact
1. Tenant taps **"Contact Call Center"** (phone dial or social-media deep link).
2. System auto-creates a **Contact Attempt**, state `initiated`.
3. Deep link carries a ref code that self-identifies the listing + attempt, so inbound calls/messages can be matched without manual reconciliation.
4. Inbound caller number matched against tenant phone → attempt auto-links and moves to `connected`.
5. Agent qualifies the tenant → attempt converts to **Lead**.
   - If tenant unreachable or disqualifies → attempt closes `no_contact` / `disqualified`. (Most taps die here — expected and fine.)
6. Agent manually calls the **lister** to confirm availability.
   - Available → schedule showing (§7).
   - Unavailable → close attempt, flag listing for status review.

**Gap in Path A:** there is no price on record. A Lead reaching a showing with no Offer means no commission basis and no anti-leakage audit trail.
→ **Fix:** post-showing, a Path A Lead **must** produce an Offer before it can close. Either:
  - the tenant submits it in-app (prompted by SMS/push right after the showing), or
  - the agent creates it on the tenant's behalf (`actor_type = call_center`, see §11 audit fields).
  It then runs through the normal accept/decline/counter loop with the lister.

### Path B — Offer
1. Tenant (or lister) submits an **Offer** directly: amount, occupants, move-in date — structured fields only, no free text (preserves anti-leakage).
2. Offer has a minimum-threshold validation to reject spam/joke offers.
3. Runs the SLA/escalation ladder (§4) until accept, decline, or ghost-resolution.
4. On acceptance (high-value listing) → system **auto-creates a Lead**, `source = offer`, attached to the Offer.
   - This Lead skips qualification and availability-check (already implied by acceptance) and enters the queue at **high priority**, since it's a warm lead with a number already agreed — unlike a Path A lead which starts cold.

### Unified Pipeline

```
Path A:  Contact Attempt → Lead → Showing → OFFER (required) → Accept → Close
Path B:  Offer → Accept → Lead (auto) → Showing → (revised Offer) → Close
```

Both converge on the same downstream machinery (§7–§10). Nothing showing- or closing-related needs to be built twice.

### Dedup Rule
Enforce uniqueness on active `(tenant_id, listing_id)` Leads.
- If a Contact Attempt arrives for a tenant/listing pair that already has a live Offer → surface the Offer to the agent; don't open a fresh qualification.
- If an Offer is accepted for a tenant/listing pair that already has a Lead → attach the Offer to the existing Lead rather than creating a second one.

### Ghost Dials ≠ Leads
Call-center outreach to an unresponsive **lister** (§4 escalation, or availability checks) is tracked as a **Lister Verification Task**, not a Lead. Different queue, different SLA, different outcome codes — keeps Lead conversion metrics uncontaminated by lister-chasing work.

---

## 4. Offer Send & SLA Escalation Ladder

Applies to every offer round in both directions (tenant→lister and lister→tenant), including counters.

### Timer model: per-turn, not per-offer
Each Offer carries:
- `awaiting_party`: `tenant` | `lister`
- `turn_started_at`: timestamp

A counter is a new pending turn — it **resets the clock and flips the direction**. This is what makes a multi-round negotiation not falsely ghost mid-negotiation.

### Ladder

| Elapsed since `turn_started_at` | System action |
|---|---|
| 0h | Push + in-app notification to `awaiting_party` |
| 12h, no response | Auto-SMS to `awaiting_party` |
| 48h, no response | Offer → `ghost`. Surfaced in call-center queue. **Internal state only** — see tenant-facing note below. |

**Tenant-facing note:** `ghost` must never read as "dead" in the UI. At the 48h mark the non-waiting party should see something like *"We're following up with [lister] on your offer"* — not silence. (Previously the waiting party saw nothing for two days while the call center worked the queue in the background; fixed here.)

### Ghost Resolution (call center manually dials)

Three possible outcomes, one required question first: **who is the incoming tenant, if any?**

| Outcome | Call-center action |
|---|---|
| **1a. Off-platform close — organic.** Owner found a tenant independently (e.g. a local broker) with no record on GezaLink for this listing. | Close offer, update listing status. No flag — this is normal market behavior. |
| **1b. Off-platform close — matched.** The incoming tenant's name/phone matches someone who already submitted an offer or attended a showing *on this listing*. | Close offer, update listing status, **and** flag for leakage review. |
| **2. Declined, but never recorded in-app.** Party doesn't have app access or forgot to decline. | Advise them to update the app; call center can decline **on their behalf** if needed (audited, see §11). |
| **3. Wants to continue.** Party has access trouble or just missed notifications. | Push them to respond directly, or call center sends counter/accept **on their behalf** (audited, see §11). |

**Track `closed_off_platform_organic` rate per lister as a soft signal only** — a review trigger (e.g. 90% organic across 20 listings), never an automatic accusation. Separately, penalize **stale-inventory** behavior (a listing left active for weeks after it was actually rented) regardless of how it eventually closed.

### Terminal exit from ghost
Ghost is a queue state, not an infinite one. **Max 3 call attempts over 5 days** → offer auto-expires:
- Tenant notified, shown "send new offer" + similar listings.
- Listing flagged for re-verification (an unreachable lister after 3 attempts is a stale-inventory signal worth catching on its own).

---

## 5. The Three Offer Responses

### 5a. Accept
- **Below-threshold listing:** owner/broker phone revealed directly to tenant. Exit managed flow.
- **High-value listing:** listing enters `under_offer` (soft state, §6). System auto-creates a Lead (§3, Path B). Showing scheduling begins (§7).
- **Single-unit listings:** other **pending** (not-yet-responded) offers on the same unit auto-decline at this moment — there's only one unit to give.
- **Multi-unit listings:** other pending offers are left as-is for manual management (not auto-declined).
  > ⚠️ *Open point:* this single-unit auto-decline rule predates the `under_offer` design below, which deliberately keeps a listing open to **new** parallel offers/showings after acceptance. The two need one explicit decision: does auto-decline apply only to offers that existed *before* acceptance (compatible with `under_offer`), or does it also block new offers arriving afterward (which would conflict with §6)? Recommend confirming before build — see §12.

### 5b. Decline
- Declining party's counterpart gets push + in-app notification: **"Offer declined."**
- Offer page shows a **"Send new offer"** action plus a list of similar listings with a **"View all"** redirect.

### 5c. Counter
- New pending turn, `awaiting_party` flips, `turn_started_at` resets, full ladder (§4) restarts.
- Unlimited rounds.

---

## 6. Listing States After Acceptance — Two-Tier Reserve

Replaces the original "single reserved tag" design. High-value listings only.

### Tier 1 — `under_offer` (soft)
- Triggered by: offer acceptance.
- Listing **stays fully discoverable**. Badge: *"Showings in progress."*
- **Multiple tenants can be at this stage in parallel** — normal for high-value listings where several showings happen before anyone commits.
- New offers from other tenants during this window run the **normal full flow** — full notification, full 12h/48h SLA, lister responds as usual. Nothing is hidden.
- Fall-through here is cheap: nothing to unwind, no queue to notify (contrast with old design where every hidden offer needed shadow-expiry logic).

### Tier 2 — `reserved` (hard)
- Triggered by: **Agreement Code consumption + tenant signature** (not by a verbal showing-outcome "yes" — the owner is frequently absent at the showing, so a verbal yes isn't a reliable lock point).
- TTL: **72 hours** to reach `verified` (owner signature + photo upload, §9). One extension allowed via call-center approval.
- Only now do other in-flight offers/showings for this listing **pause** into a read-only backup queue:
  - Lister sees them as **backup offers** — visible, not actionable, SLA timers suspended.
  - Tenant sees: *"Reserved — your offer is queued as backup."*
- If the reserve breaks within 72h → listing status `reserved → active` (or back to `under_offer` if other showings are still live), backup offers surface to the lister with **one consolidated notification** ("3 backup offers now active" — not one push per offer), and the 12h/48h SLA clocks start fresh from that point.
- TTL expiry with no `verified` outcome → same fall-through handling as above.

### Tie-break
Two tenants reaching tenant-signature on the same listing on the same day should be structurally rare (one active code per listing at a time — see §9), but decide explicitly: **first code consumed wins `reserved`**; the second is a **flagged conflict routed to a supervisor**, never silently dropped.

### Fall-through (general)
Tenant withdraws after showing, owner reneges before showing/lease, or either party no-shows — currently tracked as **one lumped "fell through" outcome**, not split into separate states. **Owner reneging is audited/handled with the same rigor as tenant withdrawal** — no leniency asymmetry.

### Reopening after fall-through (single-unit)
Reopens **clean**: previously auto-declined offers (§5a) are **not** revived or re-surfaced, and **no notification** is sent to those tenants.

---

## 7. Showing Process

### Scheduling (already built)
Handled by the call center regardless of entry path, per §3.

### Monitoring
- **Sub-City Admin** attends/monitors the showing — default.
- **Premium Broker** conducts the showing **unmonitored** — privilege tier, revocable (see §10).

### Pipeline stages (post-acceptance, pre-signature)

| Stage | Owner | SLA |
|---|---|---|
| `accepted_pending_showing` | Call center | Contact tenant within **4 business hours** |
| `showing_scheduled` | — | 12h/48h offer-SLA timers **suspended** until showing datetime |
| `showing_completed` | Tenant | Decision within **24h**, then SMS nudge if silent |

### Renegotiation at/after showing
Tenant can't fully decide from photos/video alone on high-value properties — renegotiation at showing is expected, not exceptional.
- Sub-city admin / premium broker enters the **final negotiated amount** in the partner-app after the showing completes and the deal closes.
- This is written back into the **same offer thread** as a new round, flagged `post_showing_final` (or `post_showing_revision` if it's a downward adjustment that continues negotiating rather than closing outright) — never a disconnected standalone field. The full lineage (offered → countered → accepted → closed) must be reconstructable for every deal.

### Showing outcomes
1. Tenant proceeds as-is → straight to closing amount entry (§9).
2. Tenant revises downward → logged as `post_showing_revision` in the same thread; may itself go through another accept/decline/counter round with the lister.
3. Tenant declines.
4. Lister declines.
5. No-show (either side) → feeds the "fell through" bucket (§6).

---

## 8. Closing Amount vs. Offer Amount

Two distinct fields, never overwritten into each other:

- **`accepted_offer_amount`** — the number the lister accepted pre-showing. Provisional.
- **`closing_amount`** — the number entered by the sub-city admin/premium broker after the showing. This is the **commission basis**.

The variance between the two is a control signal in its own right (see §10).

---

## 9. Agreement Code System (the control backbone)

### Why it exists
The paper agreement is where owner/tenant identities and contact details are legally exchanged and signed — the one point where anti-leakage protection *must* end. It doubles as the mechanism that prevents fabricated or under-reported closings, especially on the unmonitored premium-broker path.

### Code lifecycle
```
issued → allocated_to_actor → consumed_on_deal → voided
```
- Codes are **pre-printed with a serial number** and issued in batches.
- **Allocated** to a named sub-city admin or premium broker — not free-text, a real inventory record.
- Entering a code in the partner app **validates against allocation**: wrong owner, already-consumed, or unknown code → reject.
- **Void tracking matters as much as consumption** — a broker with a pattern of voided codes may be closing deals on GezaLink paper that never reach the app. An unaccounted code (issued 50, closed 31, 19 unexplained) is a direct audit question.

### Agreement lifecycle
```
draft → filled → tenant_signed → owner_signed → photo_uploaded → verified
```
- **`filled`**: sub-city admin/broker fills owner full name + contact, tenant full name + contact, agreed amount, lease period, other terms.
- **`tenant_signed`**: tenant signs at the showing.
- **`owner_signed`**: owner frequently isn't present at showing — this step can trail by hours/days.
- **`photo_uploaded`**: photo of the fully signed agreement (showing the code) uploaded from the partner app. This is the evidentiary artifact for every future dispute.
- **`verified`**: **commission becomes payable only at this state** — not at closing-amount entry, and not at tenant signature alone.

### Reserved-state trigger (ties to §6)
`reserved` (hard) fires at **code consumption + tenant signature**, i.e. entering `tenant_signed`. This is the earliest point with physical proof of commitment, and it's why the TTL runs from here rather than from a verbal showing-outcome.

### Offline requirement
Partner-app agreement form must **draft locally and sync later** — sub-city admins are frequently filling this in areas with weak signal. Capture **device timestamp and GPS at fill time**, not at sync time, or field data quality collapses.

### Anti-leakage boundary logging
The moment owner/tenant contact details are exchanged on the paper is correct and unavoidable — but log it as a **discrete, timestamped event** tied to the deal, so any future dispute about "who contacted whom, when" is answered from data, not memory.

---

## 10. Premium Broker Commission Integrity

An unmonitored broker self-reports the number that determines what GezaLink earns. Under-reporting is the expected failure mode. Controls, in priority order:

1. **Tenant confirmation** (highest value — independent of the party being checked).
   After closing-amount entry, SMS/push the tenant: *"Confirm the agreed monthly rent is X ETB."*
   - **Mandatory** for premium-broker closings.
   - **Optional** for sub-city-admin-attended closings (there's already a witness).
   - This same confirmation message is what triggers the `reserved` hard-lock (§6/§9) — one message does both jobs.
2. **Variance band.** `closing_amount` more than **~10% below** `accepted_offer_amount` → routes to **supervisor approval** before commission calculation. Legitimate post-showing reductions happen — this gates them, doesn't block them.
3. **Premium status is revocable**, tracked per broker: variance rate, tenant-confirmation mismatch rate, dispute rate. State this in premium terms up front — the deterrent effect matters more than after-the-fact detection.

---

## 11. Call-Center-on-Behalf Actions (audit requirements)

Whenever a call-center agent accepts, declines, or counters **on behalf of** a party (§4 ghost resolution, outcomes 2 & 3), this creates a commission-bearing obligation on someone who never touched the app. Minimum audit fields:

- `actor_type`: `self` | `call_center`
- `agent_id`
- `call_outcome_id`
- Verbal-consent capture logged against the call record

**The on-behalf path must use a separate SECURITY DEFINER RPC from the self-serve path**, gated by an RLS check on the call-center role — not a shared function with an actor-type flag — so the audit trail is structurally unambiguous, not just logically inferred.

---

## 12. Open Decisions to Confirm Before Build

| # | Decision needed | Why it matters |
|---|---|---|
| 1 | Does single-unit auto-decline-on-acceptance (§5a) apply only to *pre-existing* pending offers, or also block *new* offers during `under_offer`? | Directly conflicts with the parallel-showings design in §6 if not scoped correctly. |
| 2 | Exact wording/timing of the tenant-facing "we're following up" message at the 48h ghost mark | Currently specified as a requirement, not yet copy-written. |
| 3 | Supervisor approval UX for the 10% variance gate (§10) and the reserve tie-break conflict (§6) | Both currently route to "a supervisor" without a defined queue/interface. |
| 4 | Whether premium-broker revocation is automatic at a threshold or always a human review | Affects whether §10's tracked metrics need an alerting rule or just a dashboard. |

---

## 13. End-to-End Scenario Index

For quick reference, every discussed scenario and where it's covered:

1. Tenant sends offer → lister silent 12h → SMS → silent 48h → ghost → call center resolves (3 sub-cases) — **§4**
2. Lister sends offer to tenant (reverse direction) — **§4** (symmetric)
3. Offer countered mid-ladder — timer reset, direction flip — **§4**
4. Offer declined — similar-listings recovery module — **§5b**
5. Offer accepted, below-threshold listing — direct phone reveal — **§2, §5a**
6. Offer accepted, high-value listing, single-unit — auto-decline pending others — **§5a**
7. Offer accepted, high-value listing, multi-unit — others left pending — **§5a**
8. Parallel showings on same listing pre-commitment — **§6 Tier 1**
9. Deal reaches paper signing — hard reserve, backup queue opens — **§6 Tier 2, §9**
10. Reserve breaks/expires — consolidated re-notification to lister — **§6**
11. Two tenants reach signature same day — tie-break — **§6**
12. Showing renegotiation, amount revised down — **§7, §8**
13. Showing no-show / decline either side — fell-through bucket — **§6, §7**
14. Single-unit listing reopens after fall-through — clean reopen, no revival — **§6**
15. Property actually sold off-platform, no prior GezaLink contact — organic, no flag — **§4**
16. Property closed off-platform to a tenant who *did* engage on-platform — leakage flag — **§4**
17. Sub-city-admin-monitored showing and close — **§7, §9**
18. Premium-broker unmonitored showing and close — **§7, §9, §10**
19. Owner absent at showing, signs later — agreement lifecycle trailing state — **§9**
20. Agreement code lost/misused/voided — **§9**
21. Path A tenant reaches showing with no offer on record — mandatory post-showing offer creation — **§3**
22. Same tenant taps "contact" and sends an offer on the same listing — dedup/merge — **§3**
23. Call center chasing an unresponsive lister — Lister Verification Task, not a Lead — **§3**
24. Agent acts on a party's behalf (accept/decline/counter) — audited on-behalf path — **§11**
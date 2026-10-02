# GezaLink Final CRM & Brokerage Workflow Update + Deep Audit

## ROLE

You are a senior product architect, real-estate marketplace operations architect, backend/domain architect, and production code auditor.

You are auditing and updating the existing GezaLink implementation.

The attached document contains the **previous/old workflow and architecture**.

Your job is NOT to blindly rebuild it.

Your job is to:

1. Read the attached old workflow completely.
2. Inspect the actual current implementation in the repository.
3. Compare the current implementation against the finalized workflow defined below.
4. Identify what is already correct and preserve it.
5. Identify anything outdated, redundant, contradictory, over-engineered, or incorrect.
6. Make the minimum necessary architectural/code changes to align the implementation with the target workflow.
7. Perform a final end-to-end audit after the changes.
8. Keep the system simple and operationally realistic.

---

# CRITICAL PRINCIPLE

Do NOT introduce complexity simply because a concept is theoretically possible.

GezaLink is a real-world property marketplace and managed brokerage operation.

The target workflow must be:

**Customer → Requirement → Intake → Advisor → Property → Showing → Offer → Deal → Finance**

The system should feel like a real estate brokerage operation, not an enterprise CRM experiment.

Do NOT create unnecessary:

* Cases
* Opportunities
* Deals between every stage
* duplicate Lead types
* duplicate customer records
* duplicate advisor assignments
* duplicate showing ownership
* duplicate workflows
* unnecessary state machines
* unnecessary microservices
* unnecessary ERPNext CRM objects

---

# 1. FINAL TARGET BUSINESS MODEL

The final conceptual model is:

```text
CUSTOMER
   │
   ├── Contact Property
   ├── Send Offer
   └── Find Me Property
            │
            ▼
       CUSTOMER IDENTITY
            │
            ▼
       PROPERTY REQUIREMENT
            │
            ▼
       INTAKE
       capture + verify + qualify
            │
            ▼
          ADVISOR
    owns active requirement
            │
            ├── Match properties
            ├── Contact broker/owner
            ├── Coordinate showing
            ├── Follow up
            └── Represent customer
                    │
                    ▼
                 SHOWING
                    │
                    ▼
                  OFFER
                    │
                    ▼
              NEGOTIATION
                    │
                    ▼
                 ACCEPTED
                    │
                    ▼
                  DEAL
                    │
                    ▼
            TRANSACTION / FINANCE
                    │
                    ▼
                  ERPNext
```

This is the target.

Do not replace it with a more complicated model.

---

# 2. CUSTOMER IDENTITY

There must be one canonical customer/person identity.

Example:

```text
Customer
----------------
Name
Phone
Email
WhatsApp
Preferred language
```

A customer may have multiple requirements.

Example:

```text
Ahmed
│
├── Requirement A
│   2BR rental
│   Bole
│   ≤25,000 ETB
│   Fulfilled
│
└── Requirement B
    Office
    Kazanchis
    ≤60,000 ETB
    Active
```

## Rules

* Never create a new customer because the same person interacted with another listing.
* Normalize phone numbers.
* Support authenticated users and guest users.
* Guest inquiries must be linkable to the same customer identity after verification.
* Customer identity must survive requirement completion.
* Completing one requirement must NOT deactivate the customer.
* Customer 360 must show the customer's requirements and relevant activity.

---

# 3. PROPERTY REQUIREMENT

`PropertyRequirement` is the central customer-work object.

It represents:

> What does this customer currently want?

Example:

```text
Requirement
----------------
Customer
Purpose: Rent
Property type: Apartment
Bedrooms: 2
Preferred areas
Budget
Move-in date
Status
Current advisor
```

This replaces the need to use `Lead` as the central meaning of customer demand.

## IMPORTANT

Do NOT create a separate Lead/Case for every property interaction.

One requirement may interact with many properties:

```text
Requirement
   │
   ├── Property A
   ├── Property B
   ├── Property C
   ├── Showing A
   └── Offer B
```

This is essential.

---

# 4. CUSTOMER ENTRY POINTS

There are three primary entry points.

## A. Contact Property

```text
Listing
   ↓
Inquiry / Contact event
   ↓
Find or create Customer
   ↓
Find or create Requirement
   ↓
Intake
   ↓
Advisor
```

## B. Send Offer

```text
Listing
   ↓
Offer
   ↓
Find or create Customer
   ↓
Find or create Requirement
   ↓
Advisor
```

## C. Find Me Property

```text
Find Me Property
   ↓
Customer
   ↓
Property Requirement
   ↓
Intake
   ↓
Advisor
   ↓
Property Matching
```

Different entry points must converge into the same customer identity and requirement model.

Do NOT create three separate CRM systems.

---

# 5. INQUIRY

An inquiry means:

> What caused this customer interaction?

Examples:

* Contact Property
* Send Offer
* Find Me Property
* Phone call
* WhatsApp
* Other supported channel

Inquiry should remain lightweight.

It does NOT need to become another large CRM object with its own complicated lifecycle.

If the existing `ContactAttempt` or equivalent already handles activity/history correctly, preserve it.

Do not create duplicate concepts merely because the UI calls something a "Call Request".

---

# 6. INTAKE AGENT

Rename/reframe the old `call_center_agent` concept where appropriate.

The operational concept should be:

**Intake Agent**

The intake agent's responsibility is:

1. Receive incoming inquiry.
2. Identify customer.
3. Create/link Customer Identity.
4. Understand customer's requirement.
5. Verify contact information.
6. Qualify the requirement.
7. Create/update Property Requirement.
8. Assign Advisor.
9. Finish intake.

The intake agent does NOT permanently own the customer relationship.

After assignment:

```text
Intake Agent
     ↓
Advisor
```

The advisor becomes responsible for the active requirement.

Do not keep intake agents in advisor queues unless there is a genuine emergency/fallback workflow.

Legacy access should be removed where no longer required.

---

# 7. ADVISOR

The Advisor is the **customer-side property professional**.

The advisor owns the active Property Requirement.

Advisor responsibilities:

* understand customer needs
* search/match properties
* recommend properties
* contact listing broker/owner
* coordinate availability
* coordinate showings
* follow up
* communicate with customer
* represent customer's side during negotiation
* maintain relationship history

The advisor is NOT:

* a second call-center agent
* a system administrator
* a finance officer
* automatically the physical showing representative
* automatically the final transaction closer

---

# 8. ONE ACTIVE ADVISOR PER REQUIREMENT

This rule is mandatory.

Correct:

```text
Requirement
    ↓
Current Advisor
```

Incorrect:

```text
Requirement
 ├── Advisor A
 ├── Advisor B
 └── Advisor C
```

If reassignment occurs:

```text
Advisor A
   ↓
Reassigned
   ↓
Advisor B
```

Only Advisor B is the current owner.

The system should retain reassignment history for audit purposes.

Do not create multiple competing ownership fields that can disagree.

---

# 9. OFFER OWNERSHIP

An Offer belongs conceptually to:

```text
Customer
+
Requirement
+
Property
```

The Offer should normally inherit its advisor from the Requirement.

Correct:

```text
Requirement
    ↓
Advisor
    ↓
Offer
```

Avoid:

```text
Requirement → Advisor A
Offer → Advisor B
```

unless an explicit historical/reassignment reason exists.

Do not maintain duplicate advisor ownership logic without a real business requirement.

Historical actor information may remain in events/audit logs.

Current ownership should have one authoritative source.

---

# 10. PROPERTY-SIDE OWNERSHIP

The property side is separate.

```text
Customer
   ↓
Advisor
```

versus:

```text
Property
   ↓
Owner / Broker
```

GezaLink coordinates the two sides.

The advisor represents the customer's side.

The broker/owner represents the property side.

Do not make the advisor the property owner.

Do not make the property broker the customer's advisor.

---

# 11. SHOWING

The Advisor owns the customer requirement.

The physical showing can be delegated.

Correct:

```text
Advisor
   ↓
Showing Request
   ↓
Assigned Showing Executor
   ↓
Showing
```

The executor can be:

* Advisor
* Showing Representative
* Broker
* another explicitly authorized operational person

depending on the real operational rules.

The critical rule:

> The showing executor does NOT replace the customer's advisor.

The advisor remains responsible for the customer relationship.

The system must not unnecessarily prevent an advisor from coordinating/requesting a showing simply because another person performs the physical OTP/geofence process.

Preserve existing OTP/geofence/showing controls where they are useful.

---

# 12. OFFER AND NEGOTIATION

Real-world flow:

```text
Customer
   ↓
Advisor
   ↓
Offer
   ↓
Broker / Owner
   ↓
Accept / Counter / Reject
   ↓
Advisor
   ↓
Customer
```

The advisor represents the customer's side.

The broker/owner represents the property side.

GezaLink records the negotiation.

Do not create another artificial CRM stage between Offer and Negotiation.

Existing offer events, counter-offers, ghost-ladder/backup mechanisms, and audit history should be preserved if they serve real marketplace operations.

---

# 13. OFFER STATUS

Keep the status model simple:

```text
Draft
Submitted
Countered
Accepted
Rejected
Withdrawn
Expired
```

Only the appropriate actors may perform each transition.

No unrelated module should directly overwrite Offer status.

Use centralized transition rules.

---

# 14. SHOWING STATUS

Use:

```text
Requested
Confirmed
Completed
Cancelled
No Show
```

Do not create excessive showing statuses unless the existing implementation has a real operational requirement.

Showing completion must have consistent terminal handling.

If a requirement is closed/cancelled, related active showings should be handled consistently.

Check for any paths where one closure mechanism cancels active showings but another does not.

---

# 15. PROPERTY REQUIREMENT STATUS

Keep this simple:

```text
New
Qualifying
Active
Paused
Fulfilled
Cancelled
Expired
```

Use a centralized transition mechanism.

No arbitrary module should directly update the requirement's status.

For example:

```text
qualifyRequirement()
pauseRequirement()
activateRequirement()
fulfillRequirement()
cancelRequirement()
expireRequirement()
```

or an equivalent centralized domain transition mechanism.

Do not introduce a state-machine framework if a simple centralized transition function/table is sufficient.

---

# 16. CUSTOMER STATUS

Customer identity does not need a complex lifecycle.

Use only what the business genuinely needs, such as:

```text
Active
Inactive
Blocked
```

Do not automatically deactivate a customer because:

* a property was rented
* an offer was rejected
* a requirement was fulfilled
* a showing was cancelled

A customer can have another requirement later.

---

# 17. DEAL / TRANSACTION

Once an Offer is accepted:

```text
Offer
   ↓
Accepted
   ↓
Deal / Transaction
```

Do not make Deal another giant CRM object.

The Deal should represent the actual agreed property transaction.

Authorized operations/admin staff handle final paperwork.

The advisor may remain involved with the customer, but does not automatically become the finance/closing authority.

---

# 18. REQUIREMENT VS CUSTOMER COMPLETION

This edge case is mandatory.

Example:

```text
Customer: Ahmed

Requirement A
2BR apartment
→ fulfilled

Requirement B
Office
→ active
```

The customer remains active.

Only the individual requirement is fulfilled.

Never:

```text
Deal completed
    ↓
Customer closed
```

unless there is an explicit customer-level business reason.

---

# 19. CUSTOMER 360

Customer 360 should be simple and useful.

Example:

```text
CUSTOMER
Ahmed Ali

Contact
0911 XXX XXX

ACTIVE REQUIREMENTS
2BR Apartment
Bole / Saris
≤25,000 ETB
Advisor: Sara

REQUIREMENT HISTORY
Previous office requirement
Fulfilled

PROPERTY INTERACTIONS
Property A
Property B
Property C

SHOWINGS
Completed
Cancelled
No Show

OFFERS
23,000
Countered 25,000

ACTIVITY
Calls
Messages
Notes
Follow-ups
```

The system should make it easy to understand:

> Who is this customer, what do they want now, what have they seen, what has happened, and who is responsible?

Do not build a huge enterprise 360 system beyond this.

---

# 20. ROLE MODEL

Keep the roles minimal.

### Management

```text
Super Admin
City Admin
Subcity Admin
```

### Customer Operations

```text
Intake Agent
Advisor
```

### Property Operations

```text
Broker
Owner
```

### Finance

```text
Finance
```

Showing execution does not necessarily require another permanent system role.

It can be a permission/capability assigned to an appropriate operational role if that fits the existing system.

Do not create a dedicated "Showing Agent" role unless the actual business operation requires a separate staff position.

---

# 21. LEGACY LEAD

Do not blindly delete existing Lead infrastructure.

First determine whether anything still depends on it.

Target architecture:

```text
CustomerIdentity
      │
      └── PropertyRequirement
              │
              ├── Inquiry
              ├── Property Interaction
              ├── Showing
              ├── Offer
              └── Deal
```

If legacy Lead remains only for migration/backward compatibility:

* clearly mark it as legacy
* stop creating new business records through it
* migrate required information
* remove dependencies gradually
* delete it only after proving it is no longer required

Do not maintain Lead forever merely because deleting it is inconvenient.

---

# 22. ERPNext BOUNDARY

Do not move GezaLink's property marketplace logic into ERPNext.

GezaLink remains the source of truth for:

```text
Customer Identity
Property Requirement
Listings
Property Matching
Advisor
Broker
Inquiry
Showing
Offer
Negotiation
Property Transaction Workflow
Marketplace
```

ERPNext should handle:

```text
Customer/accounting records where appropriate
Supplier
Invoice
Payment
Commission
Expense
Accounting
GL
Payroll
Financial reporting
```

Frappe CRM may be used for generic CRM functionality if genuinely useful.

Do not force GezaLink's property requirement workflow into generic CRM Lead → Deal just because ERPNext/Frappe CRM provides those concepts.

---

# 23. AUDIT FOR REDUNDANCY

Search the repository for duplicate concepts.

Specifically identify:

* Lead vs PropertyRequirement
* Case vs PropertyRequirement
* CallRequest vs Inquiry
* ContactAttempt vs CallRequest
* PropertyRequest vs PropertyRequirement
* Advisor ownership fields
* Offer advisor assignment
* Showing ownership
* Deal ownership
* multiple customer identity fields
* multiple phone normalization mechanisms
* multiple status transition functions
* multiple role names
* multiple routes representing the same workflow

For every duplicate:

Classify it as:

```text
KEEP
MERGE
RENAME
DEPRECATE
REMOVE
```

Do not automatically remove anything until all references/dependencies are verified.

---

# 24. AUDIT FOR OWNERSHIP CONTRADICTIONS

For every important object, determine exactly one source of current ownership.

### Customer

No operational owner required.

### Requirement

One current Advisor.

### Property

Owner/Broker.

### Showing

One assigned executor.

### Offer

Requirement's current Advisor + property-side actor.

### Deal

Authorized transaction owner/process.

If two fields can disagree, fix the architecture.

Example of BAD:

```text
Requirement.advisor_id = A
Offer.advisor_id = B
```

without a valid historical explanation.

---

# 25. AUDIT FOR STATUS CORRUPTION

Search every write to:

```text
status
```

for:

* Customer
* Requirement
* Inquiry
* Showing
* Offer
* Deal
* Lead if legacy

Identify:

* direct database writes
* updateMany
* update
* raw SQL
* RPCs
* background jobs
* webhooks
* scheduled tasks
* mobile actions
* portal actions

Ensure terminal states cannot accidentally be overwritten.

Example:

```text
Completed
```

must not silently become:

```text
Active
```

because an unrelated workflow executed.

Do not rely only on frontend restrictions.

Enforce important transitions server-side.

---

# 26. CONCURRENCY / DUPLICATION AUDIT

Test scenarios such as:

### Same customer submits twice

```text
Contact Property
+
Find Me Property
```

within seconds.

Expected:

One Customer Identity.

Potentially one appropriate Requirement or linked inquiry, depending on whether the intent is the same.

### Same customer contacts five listings

Expected:

One Customer.

Not five customers.

### Same customer has two unrelated requirements

Expected:

One Customer.

Two Requirements.

### Two intake agents process same phone simultaneously

Expected:

No duplicate Customer Identity.

### Two advisors try to claim same requirement

Expected:

One authoritative assignment.

### Two offer responses happen nearly simultaneously

Expected:

Valid state transition only.

### Requirement is fulfilled while a showing is active

Expected:

Consistent showing handling.

### Offer accepted while another offer is active

Expected:

Existing marketplace business rules determine what happens.

Do not invent new behavior. Verify current intended business rules.

---

# 27. PERMISSION AUDIT

Every critical action must be protected server-side.

Audit:

* create requirement
* edit requirement
* assign advisor
* reassign advisor
* create offer
* submit offer
* counter offer
* accept offer
* reject offer
* request showing
* assign showing executor
* complete showing
* close/fulfill requirement
* create transaction
* financial actions

Do not rely on:

* sidebar visibility
* route middleware
* frontend hiding
* button hiding

as the only security mechanism.

The API/domain layer must enforce authorization.

---

# 28. UI / TERMINOLOGY CLEANUP

Use one consistent vocabulary.

Prefer:

```text
Customers
Requirements
Inquiries
Activities
Advisors
Showings
Offers
Deals
```

Operational roles:

```text
Intake Agent
Advisor
Broker
Owner
Finance
```

Remove confusing duplicate labels such as:

```text
Leads
My Cases
Call Requests
Property Requests
Advisor Cases
Offer Queue
```

when they actually represent overlapping concepts.

The UI should explain the business model naturally.

---

# 29. DO NOT OVER-ENGINEER

Explicitly reject changes that introduce complexity without operational value.

Do NOT add:

* another CRM layer
* another Lead type
* Opportunity unless genuinely required
* Case object unless genuinely required
* separate Customer/Contact/Person records for the same human
* multiple advisor fields
* separate ownership engines
* microservices
* event buses
* workflow engines
* complex state-machine libraries
* unnecessary ERPNext synchronization
* duplicate copies of GezaLink data

Prefer:

```text
simple database relationships
+
server-side domain functions
+
clear permissions
+
audit history
```

---

# 30. PRESERVE GOOD EXISTING INFRASTRUCTURE

Do NOT rebuild working property marketplace infrastructure unnecessarily.

Preserve and verify existing systems such as:

* listings
* property types
* broker operations
* lister verification
* showing OTP
* geofence controls
* calendar slots
* availability
* offers
* offer events
* ghost/backup mechanisms
* transaction records
* commissions
* notifications
* SMS
* WhatsApp/Telegram integrations
* push notifications
* Customer Identity infrastructure if already correct

Only change them where they conflict with the final workflow.

---

# 31. FINAL END-TO-END TEST SCENARIOS

After implementation, test at least these complete scenarios.

## Scenario A: Contact Property

```text
Guest
→ Contact Property
→ Customer created/found
→ Inquiry recorded
→ Requirement created/found
→ Intake calls
→ Phone verified
→ Requirement qualified
→ Advisor assigned
→ Advisor contacts customer
→ Property available
→ Showing requested
→ Showing completed
→ Customer wants property
→ Offer submitted
→ Broker responds
→ Customer accepts
→ Deal
→ Finance
```

Verify every step.

---

## Scenario B: Find Me Property

```text
Customer
→ Find Me Property
→ Requirement created
→ Intake qualification
→ Advisor assigned
→ Advisor searches multiple properties
→ Customer selects property
→ Showing
→ Offer
→ Negotiation
→ Deal
```

Verify that the customer is not duplicated.

---

## Scenario C: Existing customer contacts another listing

```text
Existing Customer
→ Contact another listing
→ Same Customer Identity
→ Existing Requirement reused if appropriate
   OR new Requirement if genuinely different
→ Correct Advisor behavior
```

Do not automatically create a duplicate customer.

---

## Scenario D: Customer has two requirements

```text
Customer
├── Requirement A
│   └── Advisor A
│
└── Requirement B
    └── Advisor B
```

Verify that activities and ownership remain correctly separated.

---

## Scenario E: Advisor reassignment

```text
Requirement
→ Advisor A

Reassign

Requirement
→ Advisor B
```

Verify:

* A loses active ownership
* B gains active ownership
* history remains
* existing Offer references remain logically consistent
* future work goes to B
* no duplicate ownership

---

## Scenario F: Showing delegation

```text
Advisor
→ requests showing
→ Showing Representative executes
→ Showing completed
→ result returned to Requirement
→ Advisor continues customer relationship
```

Verify no ownership transfer occurs.

---

## Scenario G: Offer negotiation

```text
Advisor
→ Offer
→ Broker
→ Counter
→ Advisor
→ Customer
→ Accept
→ Deal
```

Verify correct permissions and state transitions.

---

## Scenario H: Requirement completion

```text
Requirement
→ Fulfilled

Customer
→ remains active
```

Create another requirement and verify the customer can continue using GezaLink.

---

# 32. REQUIRED AUDIT OUTPUT

Before modifying code, produce:

## A. Current Architecture

Show what currently exists.

## B. Target Architecture

Show what the implementation should become.

## C. Difference

Create a table:

| Current | Target | Action                 |
| ------- | ------ | ---------------------- |
| ...     | ...    | Keep / Change / Remove |
| ...     | ...    | ...                    |

## D. Data Model Changes

Only list necessary changes.

## E. Workflow Changes

Only list necessary changes.

## F. Role/RBAC Changes

Only list necessary changes.

## G. UI Changes

Only list necessary changes.

## H. API Changes

Only list necessary changes.

## I. Migration

Explain how existing data will safely transition.

## J. Risk/Edge Cases

List anything that could break production.

---

# 33. IMPLEMENTATION RULE

Do not modify code immediately after discovering an issue.

First determine:

1. Is it actually wrong?
2. Is it required by the target workflow?
3. Does another feature depend on the current behavior?
4. Can it be fixed locally?
5. Does fixing it introduce unnecessary complexity?

Only then implement.

---

# 34. FINAL AUDIT AFTER IMPLEMENTATION

After making changes:

1. Run type checking.
2. Run linting.
3. Run relevant tests.
4. Inspect database/schema consistency.
5. Search for stale references.
6. Search for old role names.
7. Search for old Lead/Case terminology.
8. Search for duplicate advisor ownership fields.
9. Search for direct status mutations.
10. Audit API authorization.
11. Audit portal authorization.
12. Audit mobile authorization.
13. Test customer deduplication.
14. Test requirement ownership.
15. Test showing delegation.
16. Test offer inheritance.
17. Test reassignment.
18. Test requirement completion.
19. Test concurrent actions where relevant.
20. Perform the complete end-to-end scenarios above.

---

# 35. FINAL ACCEPTANCE CRITERIA

Do NOT declare the work complete merely because:

* the UI looks correct
* TypeScript compiles
* pages load
* API calls return 200
* individual features work independently

The workflow is complete only when this is true:

```text
ONE CUSTOMER
    ↓
ONE OR MORE REQUIREMENTS
    ↓
ONE CURRENT ADVISOR PER REQUIREMENT
    ↓
MULTIPLE PROPERTY INTERACTIONS
    ↓
SHOWING
    ↓
OFFER
    ↓
NEGOTIATION
    ↓
DEAL
    ↓
FINANCE
```

And:

* no duplicate customer identity
* no duplicate requirement for the same active intent
* no conflicting advisor ownership
* no unauthorized status transitions
* no accidental customer closure
* no accidental requirement reopening
* no showing ownership confusion
* no offer advisor mismatch
* no stale legacy role access
* no redundant CRM objects
* no unnecessary workflow layers

---

# FINAL PRINCIPLE

Before adding anything, ask:

> **Does this represent a real business concept that GezaLink actually needs?**

If not, do not add it.

The final system should be understandable by a new GezaLink employee after a short explanation.

The intended mental model is:

> **Intake finds and qualifies the customer.
> Advisor owns the customer's requirement.
> Broker/owner owns the property side.
> Showing can be delegated.
> Advisor represents the customer during negotiation.
> Accepted offers become transactions.
> Finance is handled in ERPNext.**

That is the target architecture.

Do not redesign beyond it unless the existing code contains a concrete business, data-integrity, security, or operational problem that requires it.

-- Phase 6 (Objective 3) — the on-behalf offer-creation action type.
--
-- §3 Path A: when a showing completes with no offer on record, the call-center
-- agent may create the Offer on the tenant's behalf (submit_offer_on_behalf,
-- mobile db/*.sql). It reuses the §11 CallCenterOnBehalfAction audit path
-- (agent, verbal consent, call record) exactly like the response actions — this
-- enum value just distinguishes "created an offer on behalf" from accept/counter/
-- decline in the audit trail. Only USED at runtime (RPC body), never in DDL here.

ALTER TYPE "public"."CallCenterActionType" ADD VALUE IF NOT EXISTS 'offer_submit';

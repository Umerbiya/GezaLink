-- P7 — Deal closure (versioned commission freeze) + negotiation OfferLog
-- Applied to Supabase project PropertyLink (axsprpztosatvolqnyvm) via MCP
-- apply_migration (name: p7_deal_closure_offer_log). Mirrored in schema.prisma.

-- 1) Freeze the versioned commission rule on each closed deal.
ALTER TABLE public.listing_transactions
  ADD COLUMN IF NOT EXISTS commission_rule_id uuid NULL;

ALTER TABLE public.listing_transactions
  DROP CONSTRAINT IF EXISTS fk_listing_transaction_commission_rule;
ALTER TABLE public.listing_transactions
  ADD CONSTRAINT fk_listing_transaction_commission_rule
  FOREIGN KEY (commission_rule_id) REFERENCES public.commission_rules(id)
  ON DELETE RESTRICT;

-- 2) Negotiation offer history (Stage 8).
CREATE TABLE IF NOT EXISTS public.offer_logs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id     uuid NOT NULL,
  listing_id  uuid NOT NULL,
  actor_id    uuid NOT NULL,
  offer_type  text NOT NULL CHECK (offer_type IN ('offer','counter_offer','acceptance','rejection')),
  amount      numeric(14,2) NULL,
  note        text NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_offer_log_lead    FOREIGN KEY (lead_id)    REFERENCES public.leads(id)    ON DELETE CASCADE,
  CONSTRAINT fk_offer_log_listing FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON DELETE CASCADE,
  CONSTRAINT fk_offer_log_actor   FOREIGN KEY (actor_id)   REFERENCES public.profiles(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_offer_logs_lead_created ON public.offer_logs (lead_id, created_at);

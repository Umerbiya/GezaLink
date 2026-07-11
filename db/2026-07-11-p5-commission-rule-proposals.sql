-- P5 — City-Admin commission-override proposals → Super-Admin approval queue.
-- Applied to Supabase project PropertyLink (axsprpztosatvolqnyvm) via MCP
-- apply_migration (name: p5_commission_rule_proposals). Mirrored in schema.prisma.

CREATE TABLE IF NOT EXISTS public.commission_rule_proposals (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  city_id              uuid NOT NULL,
  contract_type        text NOT NULL,
  listing_source       text NOT NULL,
  total_commission_pct numeric(5,4) NOT NULL,
  company_pct          numeric(5,4) NOT NULL,
  city_pct             numeric(5,4) NOT NULL,
  subcity_pct          numeric(5,4) NOT NULL,
  broker_pct           numeric(5,4) NOT NULL,
  reason               text NULL,
  status               text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  proposed_by_id       uuid NOT NULL,
  review_note          text NULL,
  reviewed_by_id       uuid NULL,
  reviewed_at          timestamptz NULL,
  published_rule_id    uuid NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_crp_city         FOREIGN KEY (city_id)        REFERENCES public.cities(id)          ON DELETE CASCADE,
  CONSTRAINT fk_crp_proposer     FOREIGN KEY (proposed_by_id) REFERENCES public.profiles(id)        ON DELETE RESTRICT,
  CONSTRAINT fk_crp_reviewer     FOREIGN KEY (reviewed_by_id) REFERENCES public.profiles(id)        ON DELETE SET NULL,
  CONSTRAINT fk_crp_published    FOREIGN KEY (published_rule_id) REFERENCES public.commission_rules(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_crp_status_created ON public.commission_rule_proposals (status, created_at);
CREATE INDEX IF NOT EXISTS idx_crp_city ON public.commission_rule_proposals (city_id);

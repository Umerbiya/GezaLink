ALTER TABLE public.agency_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ba_account ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ba_jwks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ba_session ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ba_user ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ba_verification ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.catalog_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.catalog_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_bank_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_profile ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contact_reveals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cron_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_push_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.entitlement_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.entitlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feature_flags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.in_app_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_boosts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_daily_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_events_default ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_events_y2026m11 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_events_y2026m12 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_events_y2027m01 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_events_y2027m02 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_events_y2027m03 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_moderation_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_price_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_spot_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_hides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.offer_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profile_activity_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.property_metadata ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recently_viewed ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_searches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sub_cities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_configuration ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_favorites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.viewing_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.viewings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflow_guard_mode ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflow_transition_violations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflow_transitions ENABLE ROW LEVEL SECURITY;
CREATE POLICY billing_details_insert_own ON public.billing_details AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((profile_id = auth.uid()));
CREATE POLICY billing_details_select_own ON public.billing_details AS PERMISSIVE FOR SELECT TO authenticated USING ((profile_id = auth.uid()));
CREATE POLICY billing_details_update_own ON public.billing_details AS PERMISSIVE FOR UPDATE TO authenticated USING ((profile_id = auth.uid())) WITH CHECK ((profile_id = auth.uid()));
CREATE POLICY catalog_prices_insert ON public.catalog_prices AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (_actor_role_in(ARRAY['admin'::text], true));
CREATE POLICY catalog_prices_select ON public.catalog_prices AS PERMISSIVE FOR SELECT TO anon, authenticated USING ((((effective_from <= now()) AND (EXISTS ( SELECT 1
   FROM catalog_products p
  WHERE ((p.id = catalog_prices.product_id) AND p.is_active)))) OR _actor_role_in(ARRAY['admin'::text, 'finance'::text])));
CREATE POLICY catalog_products_select ON public.catalog_products AS PERMISSIVE FOR SELECT TO anon, authenticated USING ((is_active OR _actor_role_in(ARRAY['admin'::text, 'finance'::text])));
CREATE POLICY catalog_products_update ON public.catalog_products AS PERMISSIVE FOR UPDATE TO authenticated USING (_actor_role_in(ARRAY['admin'::text], true)) WITH CHECK (_actor_role_in(ARRAY['admin'::text], true));
CREATE POLICY company_bank_accounts_insert ON public.company_bank_accounts AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (_actor_role_in(ARRAY['admin'::text], true));
CREATE POLICY company_bank_accounts_select ON public.company_bank_accounts AS PERMISSIVE FOR SELECT TO authenticated USING (_actor_role_in(ARRAY['admin'::text, 'finance'::text]));
CREATE POLICY company_bank_accounts_select_active ON public.company_bank_accounts AS PERMISSIVE FOR SELECT TO authenticated USING (is_active);
CREATE POLICY company_bank_accounts_update ON public.company_bank_accounts AS PERMISSIVE FOR UPDATE TO authenticated USING (_actor_role_in(ARRAY['admin'::text], true)) WITH CHECK (_actor_role_in(ARRAY['admin'::text], true));
CREATE POLICY company_profile_select ON public.company_profile AS PERMISSIVE FOR SELECT TO authenticated USING (_actor_role_in(ARRAY['admin'::text, 'finance'::text]));
CREATE POLICY company_profile_update ON public.company_profile AS PERMISSIVE FOR UPDATE TO authenticated USING (_actor_role_in(ARRAY['admin'::text], true)) WITH CHECK (_actor_role_in(ARRAY['admin'::text], true));
CREATE POLICY conversation_participants_select ON public.conversation_participants AS PERMISSIVE FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM conversations c
  WHERE ((c.id = conversation_participants.conversation_id) AND ((auth.uid() = c.seeker_id) OR (auth.uid() = c.lister_id))))));
CREATE POLICY conversations_select ON public.conversations AS PERMISSIVE FOR SELECT TO authenticated USING (((auth.uid() = seeker_id) OR (auth.uid() = lister_id)));
CREATE POLICY entitlement_ledger_select_own ON public.entitlement_ledger AS PERMISSIVE FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM entitlements e
  WHERE ((e.id = entitlement_ledger.entitlement_id) AND (e.user_id = auth.uid())))));
CREATE POLICY entitlements_select_own ON public.entitlements AS PERMISSIVE FOR SELECT TO authenticated USING ((user_id = auth.uid()));
CREATE POLICY in_app_notifications_recipient_select ON public.in_app_notifications AS PERMISSIVE FOR SELECT TO authenticated USING ((recipient_id = auth.uid()));
CREATE POLICY invoices_select_own ON public.invoices AS PERMISSIVE FOR SELECT TO authenticated USING ((user_id = auth.uid()));
CREATE POLICY listing_boosts_select ON public.listing_boosts AS PERMISSIVE FOR SELECT TO authenticated USING (((EXISTS ( SELECT 1
   FROM listings l
  WHERE ((l.id = listing_boosts.listing_id) AND (l.owner_id = auth.uid())))) OR _actor_role_in(ARRAY['admin'::text, 'moderator'::text, 'finance'::text])));
CREATE POLICY listing_media_delete ON public.listing_media AS PERMISSIVE FOR DELETE TO authenticated USING ((EXISTS ( SELECT 1
   FROM listings l
  WHERE ((l.id = listing_media.listing_id) AND (l.owner_id = auth.uid())))));
CREATE POLICY listing_media_insert ON public.listing_media AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((uploaded_by_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM listings l
  WHERE ((l.id = listing_media.listing_id) AND (l.owner_id = auth.uid())))) AND ((pending_revision_id IS NULL) OR (EXISTS ( SELECT 1
   FROM listing_revisions r
  WHERE ((r.id = listing_media.pending_revision_id) AND (r.listing_id = listing_media.listing_id) AND (r.status = 'pending'::"ListingRevisionStatus")))))));
CREATE POLICY listing_media_select ON public.listing_media AS PERMISSIVE FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM listings l
  WHERE (l.id = listing_media.listing_id))));
CREATE POLICY listing_media_update ON public.listing_media AS PERMISSIVE FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM listings l
  WHERE ((l.id = listing_media.listing_id) AND (l.owner_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM listings l
  WHERE ((l.id = listing_media.listing_id) AND (l.owner_id = auth.uid())))));
CREATE POLICY listing_moderation_checks_select ON public.listing_moderation_checks AS PERMISSIVE FOR SELECT TO authenticated USING (((COALESCE(current_profile_role(), ''::text) = ANY (ARRAY['admin'::text, 'moderator'::text])) OR (EXISTS ( SELECT 1
   FROM listings l
  WHERE ((l.id = listing_moderation_checks.listing_id) AND (l.owner_id = auth.uid()))))));
CREATE POLICY listing_price_history_select ON public.listing_price_history AS PERMISSIVE FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM listings l
  WHERE (l.id = listing_price_history.listing_id))));
CREATE POLICY listing_revisions_insert ON public.listing_revisions AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((requested_by = auth.uid()) AND (EXISTS ( SELECT 1
   FROM listings l
  WHERE ((l.id = listing_revisions.listing_id) AND (l.owner_id = auth.uid()))))));
CREATE POLICY listing_revisions_select ON public.listing_revisions AS PERMISSIVE FOR SELECT TO authenticated USING (((requested_by = auth.uid()) OR (COALESCE(current_profile_role(), ''::text) = ANY (ARRAY['admin'::text, 'moderator'::text])) OR (EXISTS ( SELECT 1
   FROM listings l
  WHERE ((l.id = listing_revisions.listing_id) AND (l.owner_id = auth.uid()))))));
CREATE POLICY listing_spot_checks_select ON public.listing_spot_checks AS PERMISSIVE FOR SELECT TO authenticated USING ((COALESCE(current_profile_role(), ''::text) = ANY (ARRAY['admin'::text, 'moderator'::text])));
CREATE POLICY listings_insert_own ON public.listings AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((owner_id = auth.uid()) AND (status = 'draft'::"ListingStatus") AND (show_map = false) AND (deleted_at IS NULL)));
CREATE POLICY listings_select ON public.listings AS PERMISSIVE FOR SELECT TO authenticated USING (((owner_id = auth.uid()) OR (COALESCE(current_profile_role(), ''::text) = ANY (ARRAY['admin'::text, 'moderator'::text])) OR ((current_profile_role() = 'finance'::text) AND (status = 'pending_payment'::"ListingStatus"))));
CREATE POLICY listings_update ON public.listings AS PERMISSIVE FOR UPDATE TO authenticated USING (((owner_id = auth.uid()) OR (COALESCE(current_profile_role(), ''::text) = ANY (ARRAY['admin'::text, 'moderator'::text])))) WITH CHECK (((owner_id = auth.uid()) OR (COALESCE(current_profile_role(), ''::text) = ANY (ARRAY['admin'::text, 'moderator'::text]))));
CREATE POLICY message_hides_select ON public.message_hides AS PERMISSIVE FOR SELECT TO authenticated USING ((profile_id = auth.uid()));
CREATE POLICY message_reports_select ON public.message_reports AS PERMISSIVE FOR SELECT TO authenticated USING ((reporter_id = auth.uid()));
CREATE POLICY messages_select ON public.messages AS PERMISSIVE FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM conversations c
  WHERE ((c.id = messages.conversation_id) AND ((auth.uid() = c.seeker_id) OR (auth.uid() = c.lister_id))))));
CREATE POLICY notification_preferences_select ON public.notification_preferences AS PERMISSIVE FOR SELECT TO authenticated USING ((profile_id = auth.uid()));
CREATE POLICY offer_events_select ON public.offer_events AS PERMISSIVE FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM offers o
  WHERE ((o.id = offer_events.offer_id) AND ((auth.uid() = o.seeker_id) OR (auth.uid() = o.lister_id))))));
CREATE POLICY offers_select ON public.offers AS PERMISSIVE FOR SELECT TO authenticated USING (((auth.uid() = seeker_id) OR (auth.uid() = lister_id)));
CREATE POLICY order_items_insert_own ON public.order_items AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((EXISTS ( SELECT 1
   FROM orders o
  WHERE ((o.id = order_items.order_id) AND (o.user_id = auth.uid()) AND (o.status = 'awaiting_payment'::"OrderStatus")))));
CREATE POLICY order_items_select_own ON public.order_items AS PERMISSIVE FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM orders o
  WHERE ((o.id = order_items.order_id) AND (o.user_id = auth.uid())))));
CREATE POLICY orders_insert_own ON public.orders AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((user_id = auth.uid()) AND (status = 'awaiting_payment'::"OrderStatus")));
CREATE POLICY orders_select_own ON public.orders AS PERMISSIVE FOR SELECT TO authenticated USING ((user_id = auth.uid()));
CREATE POLICY payment_receipts_insert_own ON public.payment_receipts AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((EXISTS ( SELECT 1
   FROM (payments pay
     JOIN orders o ON ((o.id = pay.order_id)))
  WHERE ((pay.id = payment_receipts.payment_id) AND (o.user_id = auth.uid()) AND (pay.status = 'pending'::"PaymentStatus")))));
CREATE POLICY payment_receipts_select_own ON public.payment_receipts AS PERMISSIVE FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM (payments pay
     JOIN orders o ON ((o.id = pay.order_id)))
  WHERE ((pay.id = payment_receipts.payment_id) AND (o.user_id = auth.uid())))));
CREATE POLICY payments_insert_own ON public.payments AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((provider = 'manual_bank'::text) AND (status = 'pending'::"PaymentStatus") AND (EXISTS ( SELECT 1
   FROM orders o
  WHERE ((o.id = payments.order_id) AND (o.user_id = auth.uid()) AND (o.status = ANY (ARRAY['awaiting_payment'::"OrderStatus", 'payment_submitted'::"OrderStatus", 'rejected'::"OrderStatus"])))))));
CREATE POLICY payments_select_own ON public.payments AS PERMISSIVE FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM orders o
  WHERE ((o.id = payments.order_id) AND (o.user_id = auth.uid())))));
CREATE POLICY plans_select ON public.plans AS PERMISSIVE FOR SELECT TO anon, authenticated USING ((is_active OR _actor_role_in(ARRAY['admin'::text, 'finance'::text])));
CREATE POLICY plans_update ON public.plans AS PERMISSIVE FOR UPDATE TO authenticated USING (_actor_role_in(ARRAY['admin'::text], true)) WITH CHECK (_actor_role_in(ARRAY['admin'::text], true));
CREATE POLICY property_metadata_insert ON public.property_metadata AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((EXISTS ( SELECT 1
   FROM listings l
  WHERE ((l.id = property_metadata.id) AND (l.owner_id = auth.uid())))));
CREATE POLICY property_metadata_select ON public.property_metadata AS PERMISSIVE FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM listings l
  WHERE (l.id = property_metadata.id))));
CREATE POLICY property_metadata_update ON public.property_metadata AS PERMISSIVE FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM listings l
  WHERE ((l.id = property_metadata.id) AND ((l.owner_id = auth.uid()) OR (COALESCE(current_profile_role(), ''::text) = ANY (ARRAY['admin'::text, 'moderator'::text]))))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM listings l
  WHERE ((l.id = property_metadata.id) AND ((l.owner_id = auth.uid()) OR (COALESCE(current_profile_role(), ''::text) = ANY (ARRAY['admin'::text, 'moderator'::text])))))));
CREATE POLICY "own recently viewed" ON public.recently_viewed AS PERMISSIVE FOR ALL TO authenticated USING ((profile_id = auth.uid())) WITH CHECK ((profile_id = auth.uid()));
CREATE POLICY "own saved searches" ON public.saved_searches AS PERMISSIVE FOR ALL TO authenticated USING ((profile_id = auth.uid())) WITH CHECK ((profile_id = auth.uid()));
CREATE POLICY subscription_payments_select ON public.subscription_payments AS PERMISSIVE FOR SELECT TO authenticated USING (((EXISTS ( SELECT 1
   FROM subscriptions s
  WHERE ((s.id = subscription_payments.subscription_id) AND (s.user_id = auth.uid())))) OR _actor_role_in(ARRAY['admin'::text, 'finance'::text])));
CREATE POLICY subscriptions_select ON public.subscriptions AS PERMISSIVE FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR _actor_role_in(ARRAY['admin'::text, 'finance'::text])));
CREATE POLICY user_blocks_select ON public.user_blocks AS PERMISSIVE FOR SELECT TO authenticated USING ((blocker_id = auth.uid()));
CREATE POLICY "own favorites" ON public.user_favorites AS PERMISSIVE FOR ALL TO authenticated USING ((profile_id = auth.uid())) WITH CHECK ((profile_id = auth.uid()));
CREATE POLICY verifications_insert ON public.verifications AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((profile_id = auth.uid()) AND (status = 'submitted'::"VerificationStatus") AND (kind = ANY (ARRAY['identity'::"VerificationKind", 'business_license'::"VerificationKind"])) AND (document_type IS NOT NULL) AND ((cardinality(evidence_keys) >= 1) AND (cardinality(evidence_keys) <= 3)) AND (NOT (EXISTS ( SELECT 1
   FROM unnest(verifications.evidence_keys) k(k)
  WHERE ((k.k !~~ (('verifications/'::text || (auth.uid())::text) || '/%'::text)) OR (k.k ~~ '%..%'::text))))) AND (EXISTS ( SELECT 1
   FROM current_actor() a(id, role, status, deleted_at)
  WHERE ((a.role = 'user'::text) AND (a.status = 'active'::text) AND (a.deleted_at IS NULL))))));
CREATE POLICY verifications_select ON public.verifications AS PERMISSIVE FOR SELECT TO authenticated USING (((profile_id = auth.uid()) OR (COALESCE(current_profile_role(), ''::text) = ANY (ARRAY['admin'::text, 'moderator'::text]))));
CREATE POLICY viewing_events_select ON public.viewing_events AS PERMISSIVE FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM viewings v
  WHERE ((v.id = viewing_events.viewing_id) AND ((auth.uid() = v.seeker_id) OR (auth.uid() = v.lister_id))))));
CREATE POLICY viewings_select ON public.viewings AS PERMISSIVE FOR SELECT TO authenticated USING (((auth.uid() = seeker_id) OR (auth.uid() = lister_id)));

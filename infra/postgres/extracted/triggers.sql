CREATE TRIGGER trg_lock_invoice_identity BEFORE UPDATE ON public.invoices FOR EACH ROW EXECUTE FUNCTION fn_lock_invoice_identity();
CREATE TRIGGER trg_leads_geo BEFORE INSERT OR UPDATE OF listing_id ON public.leads FOR EACH ROW EXECUTE FUNCTION fn_set_geo_from_listing();
CREATE TRIGGER trg_lock_txn_financials BEFORE UPDATE ON public.listing_transactions FOR EACH ROW EXECUTE FUNCTION fn_lock_transaction_financials();
CREATE TRIGGER trg_txn_geo BEFORE INSERT OR UPDATE OF listing_id ON public.listing_transactions FOR EACH ROW EXECUTE FUNCTION fn_set_geo_from_listing();
CREATE TRIGGER trg_set_listing_high_value BEFORE INSERT OR UPDATE ON public.listings FOR EACH ROW EXECUTE FUNCTION set_listing_high_value();
CREATE TRIGGER trg_payout_geo BEFORE INSERT OR UPDATE OF transaction_id ON public.payout_requests FOR EACH ROW EXECUTE FUNCTION fn_set_geo_from_transaction();
CREATE TRIGGER trg_showings_geo BEFORE INSERT OR UPDATE OF listing_id ON public.showing_requests FOR EACH ROW EXECUTE FUNCTION fn_set_geo_from_listing();

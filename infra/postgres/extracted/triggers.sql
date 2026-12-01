CREATE TRIGGER trg_audit_legacy_actions BEFORE INSERT ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION fn_audit_legacy_actions();
CREATE TRIGGER trg_feature_flags_audit AFTER INSERT OR DELETE OR UPDATE ON public.feature_flags FOR EACH ROW EXECUTE FUNCTION _feature_flags_audit();
CREATE TRIGGER trg_feature_flags_stamp BEFORE INSERT OR UPDATE ON public.feature_flags FOR EACH ROW EXECUTE FUNCTION _feature_flags_stamp();
CREATE TRIGGER trg_notify_in_app_notification AFTER INSERT ON public.in_app_notifications FOR EACH ROW EXECUTE FUNCTION fn_notify_in_app_notification();
CREATE TRIGGER trg_listing_transition_guard BEFORE UPDATE OF status ON public.listings FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION fn_guard_status_transition('listing', 'status');
CREATE TRIGGER trg_verification_transition_guard BEFORE UPDATE OF status ON public.verifications FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION fn_guard_status_transition('verification', 'status');

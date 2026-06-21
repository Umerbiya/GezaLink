-- Phase 6: Make managed_by_subcity_admin_id immutable via a Postgres trigger.
-- Once a broker row is created, the managing subcity admin cannot be changed.

CREATE OR REPLACE FUNCTION prevent_broker_manager_change()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.managed_by_subcity_admin_id IS DISTINCT FROM NEW.managed_by_subcity_admin_id THEN
    RAISE EXCEPTION 'managed_by_subcity_admin_id is immutable and cannot be changed after creation.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_immutable_broker_manager ON public.local_broker_profiles;

CREATE TRIGGER trg_immutable_broker_manager
  BEFORE UPDATE ON public.local_broker_profiles
  FOR EACH ROW
  EXECUTE FUNCTION prevent_broker_manager_change();

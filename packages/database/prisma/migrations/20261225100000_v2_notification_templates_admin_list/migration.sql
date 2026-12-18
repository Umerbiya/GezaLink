-- dec-13 R6.3 (AUD-017): the Admin's template editor can read the wording it edits.
--
-- `notification_templates` is closed to every application role (S5.5: row security on, no policy, grants to `service_role` only), and the
-- write door `_update_notification_template` has existed since then. What was missing is the read: the editor has to show what the table
-- holds NOW, because an Admin may have edited a row, and a form that opened on the code's default would overwrite that edit on save.
--
-- `_notification_templates_admin_list(p_key, p_channel, p_locale)` returns the rows with the name of whoever last edited each. All three
-- filters are optional: `p_key` is a case-insensitive substring of the key, `p_channel` and `p_locale` are exact. It is read-only and
-- Admin only (`_require_staff(admin)`, the same gate as the write door). It returns the row's wording and its declared placeholders and
-- nothing about the links or the category beyond what the page lists; no recipient data lives in this table.

CREATE OR REPLACE FUNCTION public._notification_templates_admin_list(p_key text DEFAULT NULL, p_channel text DEFAULT NULL, p_locale text DEFAULT NULL)
 RETURNS TABLE(key text, channel text, locale text, category text, title text, body text, variables text[], updated_at timestamptz, updated_by uuid, updated_by_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin']);
  RETURN QUERY
  SELECT t.key, t.channel, t.locale, t.category, t.title, t.body, t.variables, t.updated_at, t.updated_by, p.full_name
    FROM public.notification_templates t
    LEFT JOIN public.profiles p ON p.id = t.updated_by
   WHERE (p_key IS NULL OR p_key = '' OR strpos(lower(t.key), lower(p_key)) > 0)
     AND (p_channel IS NULL OR p_channel = '' OR t.channel = p_channel)
     AND (p_locale IS NULL OR p_locale = '' OR t.locale = p_locale)
   ORDER BY t.key, t.channel, t.locale;
END
$function$;

REVOKE ALL ON FUNCTION public._notification_templates_admin_list(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._notification_templates_admin_list(text, text, text) TO authenticated, service_role;

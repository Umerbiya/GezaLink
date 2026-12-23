-- Phone sign-up gave accounts their phone number as their name, and profile names are public (listing cards, lister pages, chat,
-- offers, viewings). Also restores a typed name the app's email sign-up left on the auth user only. Data only, safe to run twice.
-- "Phone number" = the whole value is digits and phone punctuation with at least 7 digits (`isPhoneNumberName`, packages/auth).
-- Names a person typed are never matched unless they are themselves a bare phone number.

-- 1. Profiles named by a number: take the auth user's name when it is a real one, else the neutral fallback.
UPDATE public.profiles p
   SET full_name = coalesce(
         (SELECT btrim(u.name) FROM public.ba_user u
           WHERE u.id = p.id AND btrim(u.name) <> '' AND lower(btrim(u.name)) <> 'gezalink user'
             AND NOT (btrim(u.name) ~ '^\+?[0-9 ().-]+$' AND length(regexp_replace(u.name, '[^0-9]', '', 'g')) >= 7)),
         'Gezalink User')
 WHERE btrim(p.full_name) ~ '^\+?[0-9 ().-]+$' AND length(regexp_replace(p.full_name, '[^0-9]', '', 'g')) >= 7;

-- 2. Profiles still named after their email address while the auth user holds the name the person typed.
UPDATE public.profiles p
   SET full_name = left(btrim(u.name), 100)
  FROM public.ba_user u
 WHERE u.id = p.id
   AND lower(btrim(p.full_name)) = lower(split_part(p.email, '@', 1))
   AND btrim(u.name) <> '' AND lower(btrim(u.name)) NOT IN (lower(btrim(p.full_name)), lower(u.email), 'gezalink user')
   AND NOT (btrim(u.name) ~ '^\+?[0-9 ().-]+$' AND length(regexp_replace(u.name, '[^0-9]', '', 'g')) >= 7);

-- 3. The auth user's own copy.
UPDATE public.ba_user
   SET name = 'Gezalink User'
 WHERE btrim(name) ~ '^\+?[0-9 ().-]+$' AND length(regexp_replace(name, '[^0-9]', '', 'g')) >= 7;

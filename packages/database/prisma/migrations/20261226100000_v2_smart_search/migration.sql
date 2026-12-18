-- Smart search (flag `v2_smart_search`; docs/architecture/search.md).
--
-- One definition of search for the portal and the app, in SQL, so the visibility rule, the blurred map coordinates and the badges are
-- the ones every other public read uses:
--
--   * `pg_trgm` and `unaccent` (contrib, shipped with postgres:17).
--   * `cities` / `sub_cities` gain `name_am` and `aliases`, seeded for Addis Ababa; Admin edits them in /admin/geography.
--   * `_search_normalize(text)`: the SQL twin of `@Gezalink/core-sdk/search` `normalizeSearchText` (NFKC, lower case, unaccent, the
--     Ethiopic homophone fold, anything but a letter or digit to a space). `search.test.ts` holds the fold strings below equal to the
--     TypeScript table; `search.db.test.ts` holds the whole function to the shared fixture.
--   * `listing_search_documents`: one row per listing (every status: a listing that becomes discoverable must already have one),
--     written only by triggers on listings, property_metadata, sub_cities and cities. No application role can read it.
--   * `search_vocabulary`: the words of DISCOVERABLE listings and every place name; typo correction (`_search_correct`) picks the
--     nearest word by trigram distance, accepted only within an edit distance that grows with the word (a transposition is one edit).
--   * `_search_rewrite(text)`: the query's words, each with its correction.
--   * `_listing_search_rows(jsonb)` (internal, inlined), `_listing_search(jsonb, limit, offset)` and `_listing_search_count(jsonb)`:
--     the filters over `mobile_listings` (visibility, blurred lat/lng, trust badges are the view's), with the text terms matched as
--     prefixes against the document's tsvector.
--   * `_listing_search_suggest(text, integer)`: places (city, sub-city, neighborhood) with live counts, and a few listings.
--   * the feature flag row, off.
--
-- Nothing here changes a status, a price or a permission. No view a client reads changes shape.

-- Their own schema, so `public` (the extracted surface) does not gain the trigram functions and operators. Both are trusted extensions
-- (PostgreSQL 13+): the migration owner needs CREATE on the database, not superuser.
CREATE SCHEMA IF NOT EXISTS extensions;
GRANT USAGE ON SCHEMA extensions TO anon, authenticated, service_role;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA extensions;

-- 1. Amharic names and aliases ------------------------------------------------------------------------------------------------------

ALTER TABLE public.cities ADD COLUMN IF NOT EXISTS name_am text;
ALTER TABLE public.cities ADD COLUMN IF NOT EXISTS aliases text[] NOT NULL DEFAULT '{}'::text[];
ALTER TABLE public.sub_cities ADD COLUMN IF NOT EXISTS name_am text;
ALTER TABLE public.sub_cities ADD COLUMN IF NOT EXISTS aliases text[] NOT NULL DEFAULT '{}'::text[];

ALTER TABLE public.cities ADD CONSTRAINT cities_name_am_len CHECK (name_am IS NULL OR char_length(name_am) BETWEEN 1 AND 100);
ALTER TABLE public.cities ADD CONSTRAINT cities_aliases_len CHECK (cardinality(aliases) <= 20);
ALTER TABLE public.sub_cities ADD CONSTRAINT sub_cities_name_am_len CHECK (name_am IS NULL OR char_length(name_am) BETWEEN 1 AND 100);
ALTER TABLE public.sub_cities ADD CONSTRAINT sub_cities_aliases_len CHECK (cardinality(aliases) <= 20);

-- Matched by name: a database without a row is unchanged. The Amharic is a draft for review (docs/nov_30/amharic_review.md).
UPDATE public.cities SET name_am = 'አዲስ አበባ', aliases = ARRAY['Addis', 'Addis Abeba', 'Finfinne', 'AA']
 WHERE name = 'Addis Ababa' AND name_am IS NULL;

UPDATE public.sub_cities s
   SET name_am = v.am, aliases = v.aliases
  FROM (VALUES
    ('Addis Ketema',     'አዲስ ከተማ',       ARRAY['Addis Katama', 'Merkato', 'Mercato']),
    ('Akaki Kality',     'አቃቂ ቃሊቲ',       ARRAY['Akaki', 'Kality', 'Kaliti', 'Akaki Kaliti']),
    ('Arada',            'አራዳ',           ARRAY['Piassa', 'Piazza', 'Arat Kilo']),
    ('Bole',             'ቦሌ',            ARRAY['Bolé']),
    ('Gullele',          'ጉለሌ',           ARRAY['Gulele', 'Shiro Meda']),
    ('Kirkos',           'ቂርቆስ',          ARRAY['Qirqos', 'Kazanchis', 'Kasanchis']),
    ('Kolfe Keranio',    'ኮልፌ ቀራኒዮ',      ARRAY['Kolfe', 'Kolfe Keraniyo', 'Keranio']),
    ('Lideta',           'ልደታ',           ARRAY['Lidata', 'Mexico']),
    ('Nifas Silk-Lafto', 'ንፋስ ስልክ ላፍቶ',   ARRAY['Nifas Silk', 'Nefas Silk', 'Nifas Silk Lafto', 'Lafto', 'Sar Bet']),
    ('Yeka',             'የካ',            ARRAY['Megenagna', 'Kotebe']),
    ('Lemi Kura',        'ለሚ ኩራ',         ARRAY['Lemi', 'Lemi Kuraa'])
  ) AS v(name, am, aliases)
 WHERE s.name = v.name AND s.name_am IS NULL;

-- 2. Normalization -------------------------------------------------------------------------------------------------------------------

-- The fold strings are `ETHIOPIC_FOLD_FROM` / `ETHIOPIC_FOLD_TO` of packages/core-sdk/src/search/normalize.ts, verbatim.
CREATE OR REPLACE FUNCTION public._search_normalize(p text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$
  SELECT btrim(regexp_replace(
           translate(
             extensions.unaccent('extensions.unaccent'::regdictionary, lower(normalize(coalesce(p, ''), NFKC))),
             'ሐሑሒሓሔሕሖሗኀኁኂኃኄኅኆኇሠሡሢሣሤሥሦሧዐዑዒዓዔዕዖፀፁፂፃፄፅፆፇሃኣ',
             'ሀሁሂሀሄህሆሇሀሁሂሀሄህሆሇሰሱሲሳሴስሶሷአኡኢአኤእኦጸጹጺጻጼጽጾጿሀአ'),
           '[^[:alnum:]]+', ' ', 'g'))
$function$;

-- The words a property type and a purpose are searched by, in both languages (a listing titled "Nice place" is still an apartment).
CREATE OR REPLACE FUNCTION public._search_kind_words(p_type text, p_purpose text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$
  SELECT concat_ws(' ',
    CASE p_type
      WHEN 'house' THEN 'house villa ቤት ቪላ'
      WHEN 'apartment' THEN 'apartment flat አፓርትመንት አፓርታማ'
      WHEN 'condo' THEN 'condo condominium ኮንዶሚኒየም ኮንዶ'
      WHEN 'commercial' THEN 'commercial shop office ሱቅ ቢሮ'
      WHEN 'land' THEN 'land plot ቦታ መሬት'
    END,
    CASE p_purpose WHEN 'rent' THEN 'rent ኪራይ' WHEN 'sale' THEN 'sale ሽያጭ' END)
$function$;

-- A place's searchable names: its name, Amharic name and aliases, normalized, space-separated.
CREATE OR REPLACE FUNCTION public._search_place_words(p_name text, p_name_am text, p_aliases text[])
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$
  SELECT public._search_normalize(concat_ws(' ', p_name, p_name_am, array_to_string(coalesce(p_aliases, '{}'::text[]), ' ')))
$function$;

-- 3. The documents and the vocabulary ------------------------------------------------------------------------------------------------

CREATE TABLE public.listing_search_documents (
  listing_id  uuid PRIMARY KEY REFERENCES public.listings(id) ON DELETE CASCADE ON UPDATE CASCADE,
  sub_city_id uuid NOT NULL,
  city_id     uuid NOT NULL,
  title_norm  text NOT NULL DEFAULT '',
  hood_norm   text NOT NULL DEFAULT '',
  place_norm  text NOT NULL DEFAULT '',
  tsv         tsvector NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX listing_search_documents_tsv_idx ON public.listing_search_documents USING gin (tsv);
CREATE INDEX listing_search_documents_sub_city_idx ON public.listing_search_documents (sub_city_id);
CREATE INDEX listing_search_documents_city_idx ON public.listing_search_documents (city_id);
CREATE INDEX listing_search_documents_hood_idx ON public.listing_search_documents (hood_norm) WHERE hood_norm <> '';

ALTER TABLE public.listing_search_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.listing_search_documents FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.listing_search_documents TO service_role;

CREATE TABLE public.search_vocabulary (
  word     text PRIMARY KEY CHECK (char_length(word) BETWEEN 3 AND 40),
  is_place boolean NOT NULL DEFAULT false
);

CREATE INDEX search_vocabulary_trgm_idx ON public.search_vocabulary USING gist (word extensions.gist_trgm_ops);

ALTER TABLE public.search_vocabulary ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.search_vocabulary FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.search_vocabulary TO service_role;

-- The words worth correcting to: three letters or more, not a bare number.
CREATE OR REPLACE FUNCTION public._search_words(p text)
 RETURNS SETOF text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$
  SELECT DISTINCT w FROM regexp_split_to_table(coalesce(p, ''), ' ') AS w
   WHERE char_length(w) BETWEEN 3 AND 40 AND w !~ '^[0-9]+$'
$function$;

-- Rebuild the documents of these listings, and add a discoverable listing's words to the vocabulary.
CREATE OR REPLACE FUNCTION public._search_refresh_documents(p_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.listing_search_documents AS d (listing_id, sub_city_id, city_id, title_norm, hood_norm, place_norm, tsv, updated_at)
  SELECT l.id, l.sub_city_id, sc.city_id, x.title_norm, x.hood_norm, x.place_norm,
         setweight(to_tsvector('simple', x.title_norm), 'A')
      || setweight(to_tsvector('simple', x.place_norm), 'B')
      || setweight(to_tsvector('simple', x.body_norm), 'C'),
         now()
    FROM public.listings l
    JOIN public.sub_cities sc ON sc.id = l.sub_city_id
    JOIN public.cities c ON c.id = sc.city_id
    LEFT JOIN public.property_metadata pm ON pm.id = l.id
   CROSS JOIN LATERAL (
     SELECT public._search_normalize(l.title) AS title_norm,
            public._search_normalize(l.neighborhood) AS hood_norm,
            concat_ws(' ', public._search_normalize(l.neighborhood), public._search_normalize(pm.woreda),
                      public._search_place_words(sc.name, sc.name_am, sc.aliases),
                      public._search_place_words(c.name, c.name_am, c.aliases)) AS place_norm,
            concat_ws(' ', public._search_normalize(l.description),
                      public._search_normalize(public._search_kind_words(l.property_type::text, l.purpose::text))) AS body_norm
   ) x
   WHERE l.id = ANY (p_ids)
  ON CONFLICT (listing_id) DO UPDATE
     SET sub_city_id = EXCLUDED.sub_city_id, city_id = EXCLUDED.city_id, title_norm = EXCLUDED.title_norm,
         hood_norm = EXCLUDED.hood_norm, place_norm = EXCLUDED.place_norm, tsv = EXCLUDED.tsv, updated_at = now();

  -- Only a listing a visitor can see adds words: a draft's text never becomes a correction.
  INSERT INTO public.search_vocabulary (word)
  SELECT DISTINCT w
    FROM public.listings l
    JOIN public.listing_search_documents d ON d.listing_id = l.id
   CROSS JOIN LATERAL public._search_words(concat_ws(' ', d.title_norm, d.place_norm)) AS w
   WHERE l.id = ANY (p_ids) AND public.listing_is_discoverable(l.status, l.deleted_at)
  ON CONFLICT (word) DO NOTHING;
END
$function$;

-- Every place name is in the vocabulary, whether or not it has a listing yet.
CREATE OR REPLACE FUNCTION public._search_refresh_place_words()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  INSERT INTO public.search_vocabulary (word, is_place)
  SELECT DISTINCT w, true
    FROM (SELECT public._search_place_words(name, name_am, aliases) AS words FROM public.sub_cities WHERE is_active
          UNION ALL
          SELECT public._search_place_words(name, name_am, aliases) FROM public.cities WHERE is_active) p
   CROSS JOIN LATERAL public._search_words(p.words) AS w
  ON CONFLICT (word) DO UPDATE SET is_place = true
$function$;

CREATE OR REPLACE FUNCTION public.fn_search_listing_document()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._search_refresh_documents(ARRAY[NEW.id]);
  RETURN NULL;
END
$function$;

CREATE TRIGGER trg_listings_search_document
  AFTER INSERT OR UPDATE OF title, description, neighborhood, sub_city_id, property_type, purpose, status, deleted_at
  ON public.listings
  FOR EACH ROW EXECUTE FUNCTION public.fn_search_listing_document();

CREATE TRIGGER trg_property_metadata_search_document
  AFTER INSERT OR UPDATE OF woreda
  ON public.property_metadata
  FOR EACH ROW EXECUTE FUNCTION public.fn_search_listing_document();

CREATE OR REPLACE FUNCTION public.fn_search_place_documents()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_TABLE_NAME = 'sub_cities' THEN
    PERFORM public._search_refresh_documents(ARRAY(SELECT l.id FROM public.listings l WHERE l.sub_city_id = NEW.id));
  ELSE
    PERFORM public._search_refresh_documents(ARRAY(
      SELECT l.id FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id WHERE sc.city_id = NEW.id));
  END IF;
  PERFORM public._search_refresh_place_words();
  RETURN NULL;
END
$function$;

CREATE TRIGGER trg_sub_cities_search_documents
  AFTER INSERT OR UPDATE OF name, name_am, aliases, is_active, city_id
  ON public.sub_cities
  FOR EACH ROW EXECUTE FUNCTION public.fn_search_place_documents();

CREATE TRIGGER trg_cities_search_documents
  AFTER INSERT OR UPDATE OF name, name_am, aliases, is_active
  ON public.cities
  FOR EACH ROW EXECUTE FUNCTION public.fn_search_place_documents();

-- Backfill: every listing, then the place words.
SELECT public._search_refresh_documents(ARRAY(SELECT id FROM public.listings));
SELECT public._search_refresh_place_words();

-- 4. Typo correction -----------------------------------------------------------------------------------------------------------------

-- Optimal string alignment distance (Levenshtein plus one adjacent transposition, so "boel" is one edit from "bole"). Short words only.
CREATE OR REPLACE FUNCTION public._search_osa_distance(a text, b text)
 RETURNS integer
 LANGUAGE plpgsql
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$
DECLARE
  la int := char_length(a);
  lb int := char_length(b);
  d int[];
  i int; j int; cost int; w int := char_length(b) + 1;
BEGIN
  IF la = 0 THEN RETURN lb; END IF;
  IF lb = 0 THEN RETURN la; END IF;
  IF la > 40 OR lb > 40 THEN RETURN greatest(la, lb); END IF;
  d := array_fill(0, ARRAY[(la + 1) * w]);
  FOR i IN 0..la LOOP d[i * w + 1] := i; END LOOP;
  FOR j IN 0..lb LOOP d[j + 1] := j; END LOOP;
  FOR i IN 1..la LOOP
    FOR j IN 1..lb LOOP
      cost := CASE WHEN substr(a, i, 1) = substr(b, j, 1) THEN 0 ELSE 1 END;
      d[i * w + j + 1] := least(d[(i - 1) * w + j + 1] + 1, d[i * w + j] + 1, d[(i - 1) * w + j] + cost);
      IF i > 1 AND j > 1 AND substr(a, i, 1) = substr(b, j - 1, 1) AND substr(a, i - 1, 1) = substr(b, j, 1) THEN
        d[i * w + j + 1] := least(d[i * w + j + 1], d[(i - 2) * w + j - 1] + 1);
      END IF;
    END LOOP;
  END LOOP;
  RETURN d[la * w + lb + 1];
END
$function$;

-- A normalized word as the search should read it: itself when known (or the start of a known word, typing in progress), else the
-- nearest vocabulary word within 1 edit (4 to 5 letters) or 2 (6 or more). Places win a tie. Shorter words and numbers are left alone.
CREATE OR REPLACE FUNCTION public._search_correct(p_word text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_len int := char_length(coalesce(p_word, ''));
  v_max int;
  v text;
BEGIN
  IF v_len < 4 OR p_word ~ '^[0-9]' THEN RETURN p_word; END IF;
  IF EXISTS (SELECT 1 FROM public.search_vocabulary WHERE word = p_word)
     OR EXISTS (SELECT 1 FROM public.search_vocabulary WHERE starts_with(word, p_word)) THEN
    RETURN p_word;
  END IF;
  v_max := CASE WHEN v_len <= 5 THEN 1 ELSE 2 END;
  SELECT c.word INTO v
    FROM (SELECT word, is_place, word <-> p_word AS dist FROM public.search_vocabulary ORDER BY word <-> p_word LIMIT 12) c
   CROSS JOIN LATERAL (SELECT public._search_osa_distance(c.word, p_word) AS edits) e
   WHERE e.edits <= v_max
   ORDER BY e.edits, c.is_place DESC, c.dist, c.word
   LIMIT 1;
  RETURN coalesce(v, p_word);
END
$function$;

-- The query's words (at most eight, distinct), each with what the search reads it as.
CREATE OR REPLACE FUNCTION public._search_rewrite(p_text text)
 RETURNS TABLE(input text, term text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT w.word, public._search_correct(w.word)
    FROM (SELECT word, min(ord) AS ord
            FROM regexp_split_to_table(public._search_normalize(left(coalesce(p_text, ''), 200)), ' ') WITH ORDINALITY AS t(word, ord)
           WHERE word <> ''
           GROUP BY word) w
   ORDER BY w.ord
   LIMIT 8
$function$;

-- 5. The search ----------------------------------------------------------------------------------------------------------------------
--
-- `p` (jsonb; every key optional): terms text[] (already corrected), match 'all' | 'any', purpose, types text[], city_id, sub_city_id,
-- neighborhood, min_price, max_price, bedrooms (4 = 4+), bathrooms (3 = 3+), min_bedrooms, min_bathrooms, min_area, max_area,
-- has_parking .. has_balcony_terrace, is_furnished, verified_only, bbox {s, w, n, e}, boost 'premium' | 'featured', exclude uuid[],
-- activated_after timestamptz (a saved-search alert).
--
-- The score: 10 per term matched, +3 when a term is a whole place word, +2 when it is in the title. Internal and inlined (no SECURITY
-- DEFINER, no SET): only the definer functions below call it, and they run as the owner.

CREATE OR REPLACE FUNCTION public._listing_search_rows(p jsonb)
 RETURNS TABLE(id uuid, score integer, ranked_at timestamptz, quality_score smallint, activated_at timestamptz,
               published_at timestamptz, price numeric)
 LANGUAGE sql
 STABLE
AS $function$
  WITH a AS (
    -- Normalized again and split here, so a term can never be tsquery syntax whoever built `p`.
    SELECT coalesce(ARRAY(SELECT DISTINCT w
                            FROM jsonb_array_elements_text(coalesce(p -> 'terms', '[]'::jsonb)) AS e(t)
                           CROSS JOIN LATERAL regexp_split_to_table(public._search_normalize(e.t), ' ') AS w
                           WHERE w <> ''
                           LIMIT 8), '{}'::text[]) AS terms,
           coalesce(p ->> 'match', 'all') AS match,
           public._search_normalize(p ->> 'neighborhood') AS hood
  )
  SELECT m.id,
         CASE WHEN cardinality(a.terms) = 0 THEN 0 ELSE
           (SELECT coalesce(sum(10
                     + CASE WHEN (' ' || d.place_norm || ' ') LIKE ('% ' || t || ' %') THEN 3 ELSE 0 END
                     + CASE WHEN (' ' || d.title_norm) LIKE ('% ' || t || '%') THEN 2 ELSE 0 END), 0)::integer
              FROM unnest(a.terms) AS t
             WHERE d.tsv @@ to_tsquery('simple', t || ':*'))
         END,
         m.ranked_at, m.quality_score, m.activated_at, m.published_at, m.price
    FROM a
   CROSS JOIN public.mobile_listings m
    JOIN public.listing_search_documents d ON d.listing_id = m.id
   WHERE (p ->> 'purpose' IS NULL OR m.purpose::text = p ->> 'purpose')
     AND (p -> 'types' IS NULL OR m.property_type::text IN (SELECT jsonb_array_elements_text(p -> 'types')))
     AND (p ->> 'city_id' IS NULL OR d.city_id = (p ->> 'city_id')::uuid)
     AND (p ->> 'sub_city_id' IS NULL OR d.sub_city_id = (p ->> 'sub_city_id')::uuid)
     AND (a.hood = '' OR d.hood_norm = a.hood OR (' ' || d.place_norm || ' ') LIKE ('% ' || a.hood || ' %'))
     AND (p ->> 'min_price' IS NULL OR m.price >= (p ->> 'min_price')::numeric)
     AND (p ->> 'max_price' IS NULL OR m.price <= (p ->> 'max_price')::numeric)
     AND (p ->> 'bedrooms' IS NULL OR CASE WHEN (p ->> 'bedrooms')::int >= 4 THEN coalesce(m.bedrooms, 0) >= 4
                                           ELSE coalesce(m.bedrooms, 0) = (p ->> 'bedrooms')::int END)
     AND (p ->> 'bathrooms' IS NULL OR CASE WHEN (p ->> 'bathrooms')::int >= 3 THEN coalesce(m.bathrooms, 0) >= 3
                                            ELSE coalesce(m.bathrooms, 0) = (p ->> 'bathrooms')::int END)
     AND (p ->> 'min_bedrooms' IS NULL OR coalesce(m.bedrooms, 0) >= (p ->> 'min_bedrooms')::int)
     AND (p ->> 'min_bathrooms' IS NULL OR coalesce(m.bathrooms, 0) >= (p ->> 'min_bathrooms')::int)
     AND (p ->> 'min_area' IS NULL OR m.area_sqm >= (p ->> 'min_area')::numeric)
     AND (p ->> 'max_area' IS NULL OR m.area_sqm <= (p ->> 'max_area')::numeric)
     AND (NOT coalesce((p ->> 'has_parking')::boolean, false) OR m.has_parking)
     AND (NOT coalesce((p ->> 'has_generator')::boolean, false) OR m.has_generator)
     AND (NOT coalesce((p ->> 'has_water_tank')::boolean, false) OR m.has_water_tank)
     AND (NOT coalesce((p ->> 'has_elevator')::boolean, false) OR m.has_elevator)
     AND (NOT coalesce((p ->> 'has_security_guard')::boolean, false) OR m.has_security_guard)
     AND (NOT coalesce((p ->> 'has_balcony_terrace')::boolean, false) OR m.has_balcony_terrace)
     AND (NOT coalesce((p ->> 'is_furnished')::boolean, false) OR m.is_furnished)
     AND (NOT coalesce((p ->> 'verified_only')::boolean, false) OR cardinality(m.trust_badges) > 0)
     -- The viewport is tested against the BLURRED coordinates the map draws, never the true pin.
     AND (p -> 'bbox' IS NULL OR (m.lat BETWEEN (p #>> '{bbox,s}')::float8 AND (p #>> '{bbox,n}')::float8
                                  AND m.lng BETWEEN (p #>> '{bbox,w}')::float8 AND (p #>> '{bbox,e}')::float8))
     AND (p ->> 'boost' IS NULL OR EXISTS (SELECT 1 FROM public.active_listing_boosts ab
                                            WHERE ab.listing_id = m.id AND ab.kind = p ->> 'boost'))
     -- A saved-search alert counts only what went live since its last alert.
     AND (p ->> 'activated_after' IS NULL OR m.activated_at > (p ->> 'activated_after')::timestamptz)
     AND (p -> 'exclude' IS NULL OR m.id <> ALL (ARRAY(SELECT (jsonb_array_elements_text(p -> 'exclude'))::uuid)))
     AND (cardinality(a.terms) = 0
          OR (SELECT count(*) FROM unnest(a.terms) AS t WHERE d.tsv @@ to_tsquery('simple', t || ':*'))
             >= CASE WHEN a.match = 'any' THEN 1 ELSE cardinality(a.terms) END)
$function$;

REVOKE ALL ON FUNCTION public._listing_search_rows(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._listing_search_rows(jsonb) TO service_role;

-- One page, in the order `sort` says. `relevance` (Recommended) with text: the score first, then the organic order; without text the
-- organic order alone (ranked_at, quality_score, activated_at, id: `organicOrderBy` in modules/discovery/ranking.ts). Price sorts ignore
-- the score, as they ignore boosts. `total` is every match, the same on every page.
CREATE OR REPLACE FUNCTION public._listing_search(p jsonb, p_limit integer, p_offset integer)
 RETURNS TABLE(id uuid, score integer, total bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT r.id, r.score, count(*) OVER () AS total
    FROM public._listing_search_rows(p) r
   ORDER BY
     CASE WHEN p ->> 'sort' = 'price_asc' THEN r.price END ASC,
     CASE WHEN p ->> 'sort' = 'price_desc' THEN r.price END DESC,
     CASE WHEN p ->> 'sort' = 'newest' THEN r.published_at END DESC NULLS LAST,
     CASE WHEN coalesce(p ->> 'sort', 'relevance') = 'relevance' THEN r.score END DESC,
     CASE WHEN coalesce(p ->> 'sort', 'relevance') = 'relevance' THEN r.ranked_at END DESC NULLS LAST,
     CASE WHEN coalesce(p ->> 'sort', 'relevance') = 'relevance' THEN r.quality_score END DESC,
     r.activated_at DESC NULLS LAST,
     r.id
   LIMIT least(greatest(coalesce(p_limit, 24), 0), 500)
  OFFSET least(greatest(coalesce(p_offset, 0), 0), 5000)
$function$;

CREATE OR REPLACE FUNCTION public._listing_search_count(p jsonb)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT count(*) FROM public._listing_search_rows(p)
$function$;

-- 6. Suggestions ---------------------------------------------------------------------------------------------------------------------
--
-- Places that match the text (by prefix of any of their names, or by trigram similarity of 0.4 or more), with the number of live
-- listings in each; neighborhoods only as listers wrote them on at least two LIVE listings (a draft's text is never offered); and up to
-- three live listings whose title and place match every word. `rank` orders within a kind (1 best).

CREATE OR REPLACE FUNCTION public._listing_search_suggest(p_text text, p_limit integer DEFAULT 6)
 RETURNS TABLE(kind text, id uuid, label text, label_am text, parent text, parent_id uuid, listings bigint, rank integer, image text, price numeric, purpose text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
  WITH q AS (
    SELECT public._search_normalize(left(coalesce(p_text, ''), 100)) AS text,
           ARRAY(SELECT term FROM public._search_rewrite(p_text)) AS terms,
           least(greatest(coalesce(p_limit, 6), 1), 10) AS lim
  ),
  live AS (
    SELECT d.sub_city_id, d.city_id, d.hood_norm, count(*) AS n
      FROM public.mobile_listings m JOIN public.listing_search_documents d ON d.listing_id = m.id
     GROUP BY GROUPING SETS ((d.sub_city_id, d.city_id), (d.city_id), (d.hood_norm, d.sub_city_id, d.city_id))
  ),
  places AS (
    SELECT 'sub_city'::text AS kind, s.id, s.name AS label, s.name_am AS label_am, c.name AS parent, c.id AS parent_id,
           public._search_place_words(s.name, s.name_am, s.aliases) AS words
      FROM public.sub_cities s JOIN public.cities c ON c.id = s.city_id
     WHERE s.is_active AND c.is_active
    UNION ALL
    SELECT 'city', c.id, c.name, c.name_am, NULL, NULL, public._search_place_words(c.name, c.name_am, c.aliases)
      FROM public.cities c WHERE c.is_active
  ),
  matched_places AS (
    SELECT p.*, CASE
             WHEN (' ' || p.words) LIKE ('% ' || q.text || '%') THEN 1.0
             WHEN (SELECT bool_and((' ' || p.words) LIKE ('% ' || t || '%')) FROM unnest(q.terms) t) THEN 0.9
             ELSE extensions.word_similarity(q.text, p.words)
           END AS sim
      FROM places p, q
     WHERE q.text <> ''
  ),
  place_rows AS (
    SELECT mp.kind, mp.id, mp.label, mp.label_am, mp.parent, mp.parent_id,
           coalesce((SELECT l.n FROM live l WHERE l.hood_norm IS NULL
                       AND ((mp.kind = 'sub_city' AND l.sub_city_id = mp.id) OR (mp.kind = 'city' AND l.sub_city_id IS NULL AND l.city_id = mp.id))), 0) AS n,
           mp.sim
      FROM matched_places mp
     WHERE mp.sim >= 0.4
  ),
  hoods AS (
    SELECT 'neighborhood'::text AS kind, NULL::uuid AS id,
           (SELECT mode() WITHIN GROUP (ORDER BY btrim(l2.neighborhood))
              FROM public.listings l2 JOIN public.listing_search_documents d2 ON d2.listing_id = l2.id
             WHERE d2.hood_norm = h.hood_norm AND d2.sub_city_id = h.sub_city_id
               AND public.listing_is_discoverable(l2.status, l2.deleted_at)) AS label,
           NULL::text AS label_am, s.name AS parent, s.id AS parent_id, h.n,
           CASE WHEN (' ' || h.hood_norm) LIKE ('% ' || q.text || '%') THEN 1.0
                ELSE extensions.word_similarity(q.text, h.hood_norm) END AS sim
      FROM live h JOIN public.sub_cities s ON s.id = h.sub_city_id, q
     WHERE h.hood_norm IS NOT NULL AND h.hood_norm <> '' AND h.n >= 2 AND q.text <> ''
  ),
  hood_rows AS (SELECT * FROM hoods WHERE sim >= 0.45 AND label IS NOT NULL),
  listing_rows AS (
    SELECT 'listing'::text AS kind, m.id, m.title AS label, NULL::text AS label_am, m.subcity_name AS parent, NULL::uuid AS parent_id,
           NULL::bigint AS n,
           (SELECT lm.storage_url FROM public.listing_media lm
             WHERE lm.listing_id = m.id AND lm.media_type = 'image' AND lm.status = 'ready' AND lm.pending_revision_id IS NULL
             ORDER BY lm.is_primary DESC, lm.sort_order, lm.id LIMIT 1) AS image,
           m.price, m.purpose::text AS purpose, m.ranked_at
      FROM public.mobile_listings m JOIN public.listing_search_documents d ON d.listing_id = m.id, q
     WHERE cardinality(q.terms) > 0
       AND (SELECT bool_and(d.tsv @@ to_tsquery('simple', t || ':*')) FROM unnest(q.terms) t)
       AND (SELECT bool_or((' ' || d.title_norm) LIKE ('% ' || t || '%')) FROM unnest(q.terms) t)
     ORDER BY m.ranked_at DESC NULLS LAST, m.id
     LIMIT 3
  )
  SELECT kind, id, label, label_am, parent, parent_id, n, rank::integer, NULL::text, NULL::numeric, NULL::text FROM (
    SELECT pr.*, row_number() OVER (ORDER BY pr.sim DESC, pr.n DESC, pr.kind DESC, pr.label) AS rank FROM place_rows pr
  ) x WHERE rank <= (SELECT lim FROM q)
  UNION ALL
  SELECT kind, id, label, label_am, parent, parent_id, n, rank::integer, NULL, NULL, NULL FROM (
    SELECT hr.*, row_number() OVER (ORDER BY hr.sim DESC, hr.n DESC, hr.label) AS rank FROM hood_rows hr
  ) y WHERE rank <= 4
  UNION ALL
  SELECT kind, id, label, label_am, parent, parent_id, n,
         (row_number() OVER (ORDER BY ranked_at DESC NULLS LAST, id))::integer, image, price, purpose
    FROM listing_rows
$function$;

-- 7. Grants --------------------------------------------------------------------------------------------------------------------------
-- The reads are guest-callable (the marketplace is). Everything that writes is the triggers' and the owner's.
DO $grants$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    '_search_refresh_documents(uuid[])', '_search_refresh_place_words()', 'fn_search_listing_document()', 'fn_search_place_documents()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    '_search_normalize(text)', '_search_kind_words(text, text)', '_search_place_words(text, text, text[])', '_search_words(text)',
    '_search_osa_distance(text, text)', '_search_correct(text)', '_search_rewrite(text)', '_listing_search(jsonb, integer, integer)',
    '_listing_search_count(jsonb)', '_listing_search_suggest(text, integer)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO anon, authenticated, service_role', f);
  END LOOP;
END
$grants$;

-- 8. The flag ------------------------------------------------------------------------------------------------------------------------
INSERT INTO public.feature_flags (key, enabled, audience, description)
VALUES ('v2_smart_search', false, '{}'::jsonb, 'Smart search: typo-tolerant, English and Amharic, natural-language filters, suggestions and the synced map.')
ON CONFLICT (key) DO NOTHING;

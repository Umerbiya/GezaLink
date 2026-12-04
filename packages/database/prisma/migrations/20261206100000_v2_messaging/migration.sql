-- v2 S5.1: messaging core (spec engagement §1, decision R10).
--
-- One thread per (listing, seeker) between a seeker and the lister, with images, edits, read receipts, block, report and the
-- realtime notifications the SSE bus fans out. What is in this file, in order:
--
--   1. The tables: conversations, messages, conversation_participants, user_blocks, message_hides, message_reports. Row security
--      lets a participant READ their own thread and nobody else's; nothing is written by a plain INSERT / UPDATE / DELETE, every write is
--      one of the doors below (`authenticated` has no write grant).
--   2. The guard entity `conversation` (open <-> closed <-> blocked). `_conversation_sync` is the only writer: it derives the status
--      from two facts (a block between the pair, the listing no longer discoverable) and writes the system message the thread shows.
--   3. The doors the lister and the seeker use: open, send, edit, delete (5 minutes, for everyone), hide (for yourself), mark read,
--      archive / mute, block / unblock, report. Each starts with `_chat_uid()`: an active `user`, never staff.
--   4. The reads that cross `profiles` (`authenticated` has no grant on it): the inbox, one thread's header, the unread count, the
--      blocked list. They return a name, an avatar and badges, never a phone number or an email.
--   5. The moderator's window: a thread is readable by staff only while it has an open report, and each read writes an audit row.
--   6. Realtime: triggers that `pg_notify` the topics `conversation:<id>` and `inbox:<profile>` on the one `gezalink_realtime` channel.
--   7. Push and the digest: the debounce claim and the 12-hour unread candidates (service role, used by `apps/api`).
--   8. Retention (decision Q8): a deleted account's messages are soft-deleted at once and hard-deleted after 90 days.
--
-- Offers and viewings (S5.2, S5.3) post `offer` / `viewing` cards into a thread; the `ref_offer_id` / `ref_viewing_id` columns are plain
-- uuids until those tables exist, and the matching foreign keys join them in those phases.

-- 1. tables ---------------------------------------------------------------------------------------------------------------------
CREATE TYPE "ConversationStatus" AS ENUM ('open', 'closed', 'blocked');
CREATE TYPE "MessageKind" AS ENUM ('text', 'image', 'offer', 'viewing', 'system');
CREATE TYPE "MessageReportStatus" AS ENUM ('open', 'resolved', 'dismissed');

-- `closed_reason` is why a thread is not open: `blocked`, or the listing's status (`paused`, `rented`, `sold`, `expired`, `removed`, ...).
CREATE TABLE public.conversations (
  id               uuid                 PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id       uuid                 NOT NULL REFERENCES public.listings (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  seeker_id        uuid                 NOT NULL REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE CASCADE,
  lister_id        uuid                 NOT NULL REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE CASCADE,
  status           "ConversationStatus" NOT NULL DEFAULT 'open',
  closed_reason    text,
  last_message_at  timestamptz,
  created_at       timestamptz          NOT NULL DEFAULT clock_timestamp(),
  updated_at       timestamptz          NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT conversations_listing_seeker_key UNIQUE (listing_id, seeker_id),
  CONSTRAINT conversations_two_people CHECK (seeker_id <> lister_id),
  CONSTRAINT conversations_closed_reason_format CHECK (closed_reason IS NULL OR closed_reason ~ '^[a-z][a-z0-9_]*$')
);
COMMENT ON TABLE public.conversations IS 'One thread per (listing, seeker) (spec engagement §1). The status is derived (a block, the listing leaving the marketplace) and written only by _conversation_sync under the guard entity `conversation`.';
CREATE INDEX conversations_seeker_idx ON public.conversations (seeker_id, last_message_at DESC NULLS LAST);
CREATE INDEX conversations_lister_idx ON public.conversations (lister_id, last_message_at DESC NULLS LAST);
CREATE INDEX conversations_listing_idx ON public.conversations (listing_id);

-- Every key of a message sits under its own conversation's prefix in the PRIVATE bucket, with no path trick.
CREATE OR REPLACE FUNCTION public._message_keys_ok(p_conversation uuid, p_keys text[])
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT NOT EXISTS (
    SELECT 1 FROM unnest(p_keys) AS k
     WHERE k NOT LIKE 'messages/' || p_conversation::text || '/%' OR k LIKE '%..%' OR char_length(k) > 200)
$function$;

-- `seq` is the total order of a thread (and the read pointer's comparison); the id is what the API exposes. A soft-deleted message
-- keeps its row (the thread shows "message deleted") but has no body. `client_id` makes a retried send (an offline queue, a flaky
-- connection) one message.
CREATE TABLE public.messages (
  id               uuid           PRIMARY KEY DEFAULT gen_random_uuid(),
  seq              bigint         GENERATED ALWAYS AS IDENTITY,
  conversation_id  uuid           NOT NULL REFERENCES public.conversations (id) ON UPDATE CASCADE ON DELETE CASCADE,
  sender_id        uuid           REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE CASCADE,
  kind             "MessageKind"  NOT NULL,
  body             text,
  attachment_keys  text[]         NOT NULL DEFAULT '{}',
  ref_offer_id     uuid,
  ref_viewing_id   uuid,
  system_code      text,
  system_vars      jsonb          NOT NULL DEFAULT '{}',
  client_id        uuid,
  created_at       timestamptz    NOT NULL DEFAULT clock_timestamp(),
  edited_at        timestamptz,
  deleted_at       timestamptz,
  CONSTRAINT messages_seq_key UNIQUE (seq),
  CONSTRAINT messages_body_length CHECK (body IS NULL OR char_length(body) BETWEEN 1 AND 2000),
  CONSTRAINT messages_attachment_count CHECK (cardinality(attachment_keys) <= 5),
  CONSTRAINT messages_attachment_keys CHECK (public._message_keys_ok(conversation_id, attachment_keys)),
  CONSTRAINT messages_system_code_format CHECK (system_code IS NULL OR system_code ~ '^[a-z][a-z0-9_]*$'),
  CONSTRAINT messages_shape CHECK (
    deleted_at IS NOT NULL OR CASE kind
      WHEN 'text'    THEN sender_id IS NOT NULL AND body IS NOT NULL AND cardinality(attachment_keys) = 0
      WHEN 'image'   THEN sender_id IS NOT NULL AND cardinality(attachment_keys) BETWEEN 1 AND 5
      WHEN 'offer'   THEN ref_offer_id IS NOT NULL
      WHEN 'viewing' THEN ref_viewing_id IS NOT NULL
      WHEN 'system'  THEN sender_id IS NULL AND system_code IS NOT NULL
    END)
);
COMMENT ON TABLE public.messages IS 'A message in a thread (spec engagement §1). Written only by the doors of the S5.1 migration; a participant reads it through row security. Images live in the private bucket under messages/<conversation>/.';
CREATE INDEX messages_conversation_seq_idx ON public.messages (conversation_id, seq DESC);
CREATE UNIQUE INDEX messages_client_id_key ON public.messages (conversation_id, sender_id, client_id) WHERE client_id IS NOT NULL;
CREATE INDEX messages_sender_idx ON public.messages (sender_id) WHERE sender_id IS NOT NULL;

-- `last_push_at` is the push debounce (one push per thread per recipient per 2 minutes), `digest_through_seq` is the newest message a
-- digest email already counted. Both are bookkeeping of the sender side; the person's own switches are `muted` and `archived`.
CREATE TABLE public.conversation_participants (
  conversation_id      uuid         NOT NULL REFERENCES public.conversations (id) ON UPDATE CASCADE ON DELETE CASCADE,
  profile_id           uuid         NOT NULL REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE CASCADE,
  last_read_message_id uuid         REFERENCES public.messages (id) ON UPDATE CASCADE ON DELETE SET NULL,
  muted                boolean      NOT NULL DEFAULT false,
  archived             boolean      NOT NULL DEFAULT false,
  last_push_at         timestamptz,
  digest_through_seq   bigint       NOT NULL DEFAULT 0,
  created_at           timestamptz  NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT conversation_participants_pkey PRIMARY KEY (conversation_id, profile_id)
);
COMMENT ON TABLE public.conversation_participants IS 'Each side of a thread: the read pointer, mute and archive. Two rows per conversation, written by _open_conversation and the doors.';
CREATE INDEX conversation_participants_profile_idx ON public.conversation_participants (profile_id);

-- A block, one way. Only the blocker can read the row: the blocked person never learns of it (they see "You can't reply").
CREATE TABLE public.user_blocks (
  blocker_id  uuid         NOT NULL REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE CASCADE,
  blocked_id  uuid         NOT NULL REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE CASCADE,
  created_at  timestamptz  NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT user_blocks_pkey PRIMARY KEY (blocker_id, blocked_id),
  CONSTRAINT user_blocks_not_self CHECK (blocker_id <> blocked_id)
);
CREATE INDEX user_blocks_blocked_idx ON public.user_blocks (blocked_id);

-- "Delete for me": after the five-minute window a message can only be hidden from your own view.
CREATE TABLE public.message_hides (
  message_id  uuid         NOT NULL REFERENCES public.messages (id) ON UPDATE CASCADE ON DELETE CASCADE,
  profile_id  uuid         NOT NULL REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE CASCADE,
  created_at  timestamptz  NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT message_hides_pkey PRIMARY KEY (message_id, profile_id)
);

-- A report puts the thread in the moderator's queue. The body is copied at report time, so deleting the message afterwards does not
-- remove the evidence; the snapshot is read only through the staff function below, and only while the report is open.
CREATE TABLE public.message_reports (
  id                        uuid                   PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id           uuid                   NOT NULL REFERENCES public.conversations (id) ON UPDATE CASCADE ON DELETE CASCADE,
  message_id                uuid                   NOT NULL REFERENCES public.messages (id) ON UPDATE CASCADE ON DELETE CASCADE,
  reporter_id               uuid                   NOT NULL REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE CASCADE,
  reason                    text                   NOT NULL,
  note                      text,
  status                    "MessageReportStatus"  NOT NULL DEFAULT 'open',
  body_snapshot             text,
  attachment_keys_snapshot  text[]                 NOT NULL DEFAULT '{}',
  resolved_by               uuid                   REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE SET NULL,
  resolved_at               timestamptz,
  resolution_note           text,
  created_at                timestamptz            NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT message_reports_message_reporter_key UNIQUE (message_id, reporter_id),
  CONSTRAINT message_reports_reason CHECK (reason IN ('spam', 'harassment', 'scam', 'inappropriate', 'other')),
  CONSTRAINT message_reports_note_length CHECK (note IS NULL OR char_length(note) <= 500),
  CONSTRAINT message_reports_resolution_note_length CHECK (resolution_note IS NULL OR char_length(resolution_note) <= 1000)
);
COMMENT ON TABLE public.message_reports IS 'A reported message (spec engagement §1 Safety, decision R10). An open row makes its thread readable by moderators, once, audited.';
CREATE INDEX message_reports_status_idx ON public.message_reports (status, created_at);
CREATE INDEX message_reports_conversation_idx ON public.message_reports (conversation_id, status);

-- 2. the guard entity -----------------------------------------------------------------------------------------------------------
-- open <-> closed (the listing left the marketplace, or came back), open | closed <-> blocked (a block between the pair, lifted).
INSERT INTO public.workflow_guard_mode (entity, mode) VALUES ('conversation', 'enforce');
INSERT INTO public.workflow_transitions (entity, from_status, to_status) VALUES
  ('conversation', 'open',    'closed'),
  ('conversation', 'closed',  'open'),
  ('conversation', 'open',    'blocked'),
  ('conversation', 'blocked', 'open'),
  ('conversation', 'closed',  'blocked'),
  ('conversation', 'blocked', 'closed');
CREATE TRIGGER trg_conversations_transition_guard
  BEFORE UPDATE OF status ON public.conversations
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.fn_guard_status_transition('conversation', 'status');

-- 3. row security and grants ----------------------------------------------------------------------------------------------------
ALTER TABLE public.conversations              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages                   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_participants  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_blocks                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_hides              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_reports            ENABLE ROW LEVEL SECURITY;

GRANT ALL ON public.conversations, public.messages, public.conversation_participants, public.user_blocks,
             public.message_hides, public.message_reports TO service_role;
-- A participant reads; nobody writes but the doors. The thread's two people are the only readers, whatever their role.
GRANT SELECT ON public.conversations, public.messages, public.conversation_participants, public.user_blocks,
                public.message_hides, public.message_reports TO authenticated;

CREATE POLICY conversations_select ON public.conversations FOR SELECT TO authenticated
  USING (auth.uid() IN (seeker_id, lister_id));
CREATE POLICY messages_select ON public.messages FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.conversations c WHERE c.id = conversation_id AND auth.uid() IN (c.seeker_id, c.lister_id)));
CREATE POLICY conversation_participants_select ON public.conversation_participants FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.conversations c WHERE c.id = conversation_id AND auth.uid() IN (c.seeker_id, c.lister_id)));
CREATE POLICY user_blocks_select ON public.user_blocks FOR SELECT TO authenticated USING (blocker_id = auth.uid());
CREATE POLICY message_hides_select ON public.message_hides FOR SELECT TO authenticated USING (profile_id = auth.uid());
CREATE POLICY message_reports_select ON public.message_reports FOR SELECT TO authenticated USING (reporter_id = auth.uid());

-- 4. helpers --------------------------------------------------------------------------------------------------------------------
-- The caller, who must be an active `user`. Staff cannot chat (spec roles §1), a suspended user keeps reads only, a deleted one nothing.
CREATE OR REPLACE FUNCTION public._chat_uid()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v     record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT p.role::text AS role, p.status::text AS status, p.deleted_at INTO v FROM public.profiles p WHERE p.id = v_uid;
  IF NOT FOUND OR v.deleted_at IS NOT NULL OR v.status = 'deleted' OR v.role <> 'user' THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v.status <> 'active' THEN
    RAISE EXCEPTION 'account_suspended';
  END IF;
  RETURN v_uid;
END
$function$;

CREATE OR REPLACE FUNCTION public._has_verified_phone(p_profile uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.verifications v WHERE v.profile_id = p_profile AND v.kind = 'phone' AND v.status = 'approved')
$function$;

-- Is there a block between two people, either way? Offers and viewings (S5.2, S5.3) ask this too.
CREATE OR REPLACE FUNCTION public._pair_blocked(p_a uuid, p_b uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.user_blocks b
                  WHERE (b.blocker_id = p_a AND b.blocked_id = p_b) OR (b.blocker_id = p_b AND b.blocked_id = p_a))
$function$;

CREATE OR REPLACE FUNCTION public._message_edit_window()
 RETURNS interval
 LANGUAGE sql
 IMMUTABLE
AS $function$ SELECT interval '5 minutes' $function$;

-- The participant row of the caller, or `conversation_not_found`: a thread that exists but is not yours looks exactly like one that does not.
CREATE OR REPLACE FUNCTION public._chat_conversation(p_conv uuid, p_uid uuid, p_lock boolean DEFAULT false)
 RETURNS public.conversations
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v public.conversations;
BEGIN
  IF p_lock THEN
    SELECT c.* INTO v FROM public.conversations c WHERE c.id = p_conv AND p_uid IN (c.seeker_id, c.lister_id) FOR UPDATE;
  ELSE
    SELECT c.* INTO v FROM public.conversations c WHERE c.id = p_conv AND p_uid IN (c.seeker_id, c.lister_id);
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'conversation_not_found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v;
END
$function$;

-- A system line in the thread ("this listing is no longer available"). `system_code` and `system_vars` are rendered by each client in the
-- reader's language; the thread surfaces in the inbox like any new message.
CREATE OR REPLACE FUNCTION public._conversation_system_message(p_conv uuid, p_code text, p_vars jsonb DEFAULT '{}')
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.messages (conversation_id, sender_id, kind, system_code, system_vars)
  VALUES (p_conv, NULL, 'system', p_code, coalesce(p_vars, '{}')) RETURNING id INTO v_id;
  UPDATE public.conversations SET last_message_at = clock_timestamp(), updated_at = clock_timestamp() WHERE id = p_conv;
  RETURN v_id;
END
$function$;

-- 5. the status: derived, written here only -------------------------------------------------------------------------------------
-- blocked beats closed beats open. A thread whose listing is not discoverable (paused, rented, sold, expired, removed, archived, ...) is
-- readable but closed to new messages; it opens again when the listing does. Returns the status after the sync.
CREATE OR REPLACE FUNCTION public._conversation_sync(p_conv uuid)
 RETURNS "ConversationStatus"
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v        record;
  v_target "ConversationStatus";
  v_reason text;
  v_prev   text := coalesce(current_setting('gezalink.transition', true), '');
BEGIN
  SELECT c.id, c.status, c.closed_reason, c.seeker_id, c.lister_id, l.status AS listing_status, l.deleted_at AS listing_deleted_at
    INTO v
    FROM public.conversations c JOIN public.listings l ON l.id = c.listing_id
   WHERE c.id = p_conv FOR UPDATE OF c;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF public._pair_blocked(v.seeker_id, v.lister_id) THEN
    v_target := 'blocked';
    v_reason := 'blocked';
  ELSIF NOT public.listing_is_discoverable(v.listing_status, v.listing_deleted_at) THEN
    v_target := 'closed';
    v_reason := CASE WHEN v.listing_deleted_at IS NOT NULL THEN 'removed' ELSE v.listing_status::text END;
  ELSE
    v_target := 'open';
    v_reason := NULL;
  END IF;

  IF v_target = v.status AND v_reason IS NOT DISTINCT FROM v.closed_reason THEN
    RETURN v.status;
  END IF;

  PERFORM set_config('gezalink.transition', 'conversation', true);
  UPDATE public.conversations SET status = v_target, closed_reason = v_reason, updated_at = clock_timestamp() WHERE id = p_conv;
  PERFORM set_config('gezalink.transition', v_prev, true);

  -- the thread says so when its listing leaves, changes how it left, or returns (a block says nothing: the other side must not learn of it)
  IF v_target = 'closed' THEN
    PERFORM public._conversation_system_message(p_conv, 'listing_unavailable', jsonb_build_object('reason', v_reason));
  ELSIF v_target = 'open' AND v.status = 'closed' THEN
    PERFORM public._conversation_system_message(p_conv, 'listing_available');
  END IF;
  RETURN v_target;
END
$function$;

-- Every thread of a listing follows the listing: closed when it is not discoverable, open when it is again.
CREATE OR REPLACE FUNCTION public.fn_conversations_follow_listing()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  FOR v_id IN SELECT c.id FROM public.conversations c WHERE c.listing_id = NEW.id ORDER BY c.id LOOP
    PERFORM public._conversation_sync(v_id);
  END LOOP;
  RETURN NULL;
END
$function$;
CREATE TRIGGER trg_conversations_follow_listing
  AFTER UPDATE OF status, deleted_at ON public.listings
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at)
  EXECUTE FUNCTION public.fn_conversations_follow_listing();

-- 6. the doors ------------------------------------------------------------------------------------------------------------------
-- The lister of a listing the caller may message: any discoverable listing, or the caller's own. `authenticated` cannot read `listings` (the
-- marketplace reads the `mobile_listings` view), and a thread's authorization needs the lister's id: this hands over that one fact and nothing else.
CREATE OR REPLACE FUNCTION public._listing_lister(p_listing uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT l.owner_id FROM public.listings l
   WHERE l.id = p_listing AND (public.listing_is_discoverable(l.status, l.deleted_at) OR l.owner_id = auth.uid())
$function$;

-- Open the thread of the caller with the listing's lister, or return the one that exists (idempotent, even when it is closed or blocked:
-- it stays readable). A new thread needs a verified phone and a listing that is discoverable now, and no block between the pair.
CREATE OR REPLACE FUNCTION public._open_conversation(p_listing uuid)
 RETURNS TABLE(conversation_id uuid, created boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := public._chat_uid();
  v_l     record;
  v_id    uuid;
BEGIN
  SELECT l.id, l.owner_id, l.status, l.deleted_at INTO v_l FROM public.listings l WHERE l.id = p_listing;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_l.owner_id = v_uid THEN
    RAISE EXCEPTION 'cannot_message_own_listing';
  END IF;
  IF NOT public._has_verified_phone(v_uid) THEN
    RAISE EXCEPTION 'phone_not_verified';
  END IF;

  SELECT c.id INTO v_id FROM public.conversations c WHERE c.listing_id = p_listing AND c.seeker_id = v_uid;
  IF FOUND THEN
    RETURN QUERY SELECT v_id, false;
    RETURN;
  END IF;

  IF NOT public.listing_is_discoverable(v_l.status, v_l.deleted_at) THEN
    RAISE EXCEPTION 'listing_unavailable';
  END IF;
  IF public._pair_blocked(v_uid, v_l.owner_id) THEN
    RAISE EXCEPTION 'conversation_blocked';
  END IF;
  -- the lister must be someone who can receive: not staff, not deleted
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_l.owner_id AND p.role = 'user' AND p.status <> 'deleted' AND p.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'listing_unavailable';
  END IF;

  INSERT INTO public.conversations (listing_id, seeker_id, lister_id) VALUES (p_listing, v_uid, v_l.owner_id)
  ON CONFLICT (listing_id, seeker_id) DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    -- a concurrent open of the same pair won the insert
    SELECT c.id INTO v_id FROM public.conversations c WHERE c.listing_id = p_listing AND c.seeker_id = v_uid;
    RETURN QUERY SELECT v_id, false;
    RETURN;
  END IF;
  INSERT INTO public.conversation_participants (conversation_id, profile_id) VALUES (v_id, v_uid), (v_id, v_l.owner_id);
  RETURN QUERY SELECT v_id, true;
END
$function$;

-- Send a text or an image message. Idempotent on `p_client_id`: a retry returns the message the first call wrote. The sender's own read
-- pointer moves to it, the other side's archive is lifted (a new message brings an archived thread back), and the push job is queued.
CREATE OR REPLACE FUNCTION public._send_message(p_conv uuid, p_body text, p_attachment_keys text[] DEFAULT '{}', p_client_id uuid DEFAULT NULL)
 RETURNS TABLE(message_id uuid, created boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid       uuid := public._chat_uid();
  v_c         public.conversations;
  v_body      text := nullif(btrim(coalesce(p_body, '')), '');
  v_keys      text[] := coalesce(p_attachment_keys, '{}');
  v_id        uuid;
  v_at        timestamptz := clock_timestamp();
  v_recipient uuid;
BEGIN
  v_c := public._chat_conversation(p_conv, v_uid, true);

  IF p_client_id IS NOT NULL THEN
    SELECT m.id INTO v_id FROM public.messages m WHERE m.conversation_id = p_conv AND m.sender_id = v_uid AND m.client_id = p_client_id;
    IF FOUND THEN
      RETURN QUERY SELECT v_id, false;
      RETURN;
    END IF;
  END IF;

  IF v_c.status = 'blocked' THEN
    RAISE EXCEPTION 'conversation_blocked';
  ELSIF v_c.status = 'closed' THEN
    RAISE EXCEPTION 'conversation_closed';
  END IF;
  IF NOT public._has_verified_phone(v_uid) THEN
    RAISE EXCEPTION 'phone_not_verified';
  END IF;
  IF v_body IS NULL AND cardinality(v_keys) = 0 THEN
    RAISE EXCEPTION 'invalid_message';
  END IF;
  IF v_body IS NOT NULL AND char_length(v_body) > 2000 THEN
    RAISE EXCEPTION 'message_too_long';
  END IF;
  IF cardinality(v_keys) > 5 THEN
    RAISE EXCEPTION 'too_many_attachments';
  END IF;
  IF NOT public._message_keys_ok(p_conv, v_keys) THEN
    RAISE EXCEPTION 'invalid_attachment_key';
  END IF;

  INSERT INTO public.messages (conversation_id, sender_id, kind, body, attachment_keys, client_id, created_at)
  VALUES (p_conv, v_uid, CASE WHEN cardinality(v_keys) > 0 THEN 'image' ELSE 'text' END::"MessageKind", v_body, v_keys, p_client_id, v_at)
  RETURNING id INTO v_id;

  UPDATE public.conversations SET last_message_at = v_at, updated_at = v_at WHERE id = p_conv;
  UPDATE public.conversation_participants SET last_read_message_id = v_id WHERE conversation_id = p_conv AND profile_id = v_uid;
  v_recipient := CASE WHEN v_c.seeker_id = v_uid THEN v_c.lister_id ELSE v_c.seeker_id END;
  UPDATE public.conversation_participants SET archived = false WHERE conversation_id = p_conv AND profile_id = v_recipient AND archived;

  INSERT INTO public.job_outbox (kind, payload)
  VALUES ('message.push', jsonb_build_object('conversation_id', p_conv, 'message_id', v_id, 'recipient_id', v_recipient, 'sender_id', v_uid));

  RETURN QUERY SELECT v_id, true;
END
$function$;

-- Edit the text of your own message within five minutes of sending it.
CREATE OR REPLACE FUNCTION public._edit_message(p_message uuid, p_body text)
 RETURNS timestamptz
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid  uuid := public._chat_uid();
  v_m    record;
  v_c    public.conversations;
  v_body text := nullif(btrim(coalesce(p_body, '')), '');
  v_at   timestamptz := clock_timestamp();
BEGIN
  SELECT m.id, m.conversation_id, m.sender_id, m.kind, m.deleted_at, m.created_at, m.attachment_keys INTO v_m
    FROM public.messages m WHERE m.id = p_message;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'message_not_found' USING ERRCODE = 'P0002';
  END IF;
  v_c := public._chat_conversation(v_m.conversation_id, v_uid, true);
  IF v_m.sender_id IS DISTINCT FROM v_uid OR v_m.kind NOT IN ('text', 'image') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_m.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'message_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_at - v_m.created_at > public._message_edit_window() THEN
    RAISE EXCEPTION 'edit_window_closed';
  END IF;
  IF v_c.status = 'blocked' THEN
    RAISE EXCEPTION 'conversation_blocked';
  ELSIF v_c.status = 'closed' THEN
    RAISE EXCEPTION 'conversation_closed';
  END IF;
  IF v_body IS NULL AND v_m.kind = 'text' THEN
    RAISE EXCEPTION 'invalid_message';
  END IF;
  IF v_body IS NOT NULL AND char_length(v_body) > 2000 THEN
    RAISE EXCEPTION 'message_too_long';
  END IF;
  UPDATE public.messages SET body = v_body, edited_at = v_at WHERE id = p_message;
  RETURN v_at;
END
$function$;

-- Delete your own message for everyone, within five minutes. The row stays (the thread shows that a message was deleted); the body and the
-- attachments go. Returns the attachment keys to remove from storage: none when the message has an open report, whose snapshot keeps them.
CREATE OR REPLACE FUNCTION public._delete_message(p_message uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid  uuid := public._chat_uid();
  v_m    record;
  v_keys text[];
BEGIN
  SELECT m.id, m.conversation_id, m.sender_id, m.kind, m.deleted_at, m.created_at, m.attachment_keys INTO v_m
    FROM public.messages m WHERE m.id = p_message;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'message_not_found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public._chat_conversation(v_m.conversation_id, v_uid, true);
  IF v_m.sender_id IS DISTINCT FROM v_uid OR v_m.kind NOT IN ('text', 'image') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_m.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'message_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF clock_timestamp() - v_m.created_at > public._message_edit_window() THEN
    RAISE EXCEPTION 'delete_window_closed';
  END IF;
  v_keys := CASE WHEN EXISTS (SELECT 1 FROM public.message_reports r WHERE r.message_id = p_message AND r.status = 'open')
                 THEN '{}' ELSE v_m.attachment_keys END;
  UPDATE public.messages SET body = NULL, attachment_keys = '{}', deleted_at = clock_timestamp() WHERE id = p_message;
  RETURN v_keys;
END
$function$;

-- Hide a message from your own view (always allowed on a thread you are in; the other side still sees it).
CREATE OR REPLACE FUNCTION public._hide_message(p_message uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := public._chat_uid();
  v_conv uuid;
BEGIN
  SELECT m.conversation_id INTO v_conv FROM public.messages m WHERE m.id = p_message;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'message_not_found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public._chat_conversation(v_conv, v_uid);
  INSERT INTO public.message_hides (message_id, profile_id) VALUES (p_message, v_uid) ON CONFLICT DO NOTHING;
END
$function$;

-- Move the caller's read pointer up to `p_upto` (the newest message when NULL). It only moves forward. Returns the pointer after the call.
CREATE OR REPLACE FUNCTION public._mark_conversation_read(p_conv uuid, p_upto uuid DEFAULT NULL)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid     uuid := public._chat_uid();
  v_target  record;
  v_current bigint;
  v_last    uuid;
BEGIN
  PERFORM public._chat_conversation(p_conv, v_uid);
  IF p_upto IS NULL THEN
    SELECT m.id, m.seq INTO v_target FROM public.messages m WHERE m.conversation_id = p_conv ORDER BY m.seq DESC LIMIT 1;
  ELSE
    SELECT m.id, m.seq INTO v_target FROM public.messages m WHERE m.conversation_id = p_conv AND m.id = p_upto;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'message_not_found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  SELECT p.last_read_message_id INTO v_last FROM public.conversation_participants p WHERE p.conversation_id = p_conv AND p.profile_id = v_uid;
  IF v_target.id IS NULL THEN
    RETURN v_last;
  END IF;
  SELECT m.seq INTO v_current FROM public.messages m WHERE m.id = v_last;
  IF v_current IS NULL OR v_target.seq > v_current THEN
    UPDATE public.conversation_participants SET last_read_message_id = v_target.id WHERE conversation_id = p_conv AND profile_id = v_uid;
    RETURN v_target.id;
  END IF;
  RETURN v_last;
END
$function$;

-- Archive or mute your side of a thread; NULL leaves a switch as it is. An archived thread returns on the next message from the other side.
CREATE OR REPLACE FUNCTION public._set_conversation_flags(p_conv uuid, p_archived boolean DEFAULT NULL, p_muted boolean DEFAULT NULL)
 RETURNS TABLE(archived boolean, muted boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := public._chat_uid();
BEGIN
  PERFORM public._chat_conversation(p_conv, v_uid);
  RETURN QUERY
    UPDATE public.conversation_participants p
       SET archived = coalesce(p_archived, p.archived), muted = coalesce(p_muted, p.muted)
     WHERE p.conversation_id = p_conv AND p.profile_id = v_uid
    RETURNING p.archived, p.muted;
END
$function$;

-- Block a person: no new messages either way in any thread of the pair (offers and viewings ask `_pair_blocked` too), and the blocker no
-- longer sees the thread in the inbox. Idempotent.
CREATE OR REPLACE FUNCTION public._block_user(p_blocked uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := public._chat_uid();
  v_id  uuid;
BEGIN
  IF p_blocked = v_uid THEN
    RAISE EXCEPTION 'cannot_block_self';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_blocked AND p.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'profile_not_found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.user_blocks (blocker_id, blocked_id) VALUES (v_uid, p_blocked) ON CONFLICT DO NOTHING;
  FOR v_id IN SELECT c.id FROM public.conversations c
               WHERE (c.seeker_id = v_uid AND c.lister_id = p_blocked) OR (c.seeker_id = p_blocked AND c.lister_id = v_uid) ORDER BY c.id LOOP
    PERFORM public._conversation_sync(v_id);
  END LOOP;
END
$function$;

CREATE OR REPLACE FUNCTION public._unblock_user(p_blocked uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := public._chat_uid();
  v_id  uuid;
BEGIN
  DELETE FROM public.user_blocks WHERE blocker_id = v_uid AND blocked_id = p_blocked;
  FOR v_id IN SELECT c.id FROM public.conversations c
               WHERE (c.seeker_id = v_uid AND c.lister_id = p_blocked) OR (c.seeker_id = p_blocked AND c.lister_id = v_uid) ORDER BY c.id LOOP
    PERFORM public._conversation_sync(v_id);
  END LOOP;
END
$function$;

-- Report a message of the other side. The report puts the thread in the moderators' queue; the body is copied so a later delete does not
-- erase the evidence. One report per person per message (a second call returns the first).
CREATE OR REPLACE FUNCTION public._report_message(p_message uuid, p_reason text, p_note text DEFAULT NULL)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid  uuid := public._chat_uid();
  v_m    record;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_id   uuid;
BEGIN
  SELECT m.id, m.conversation_id, m.sender_id, m.kind, m.body, m.attachment_keys INTO v_m FROM public.messages m WHERE m.id = p_message;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'message_not_found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public._chat_conversation(v_m.conversation_id, v_uid);
  IF v_m.sender_id IS NULL OR v_m.kind = 'system' THEN
    RAISE EXCEPTION 'invalid_message';
  END IF;
  IF v_m.sender_id = v_uid THEN
    RAISE EXCEPTION 'cannot_report_own_message';
  END IF;
  IF p_reason IS NULL OR p_reason NOT IN ('spam', 'harassment', 'scam', 'inappropriate', 'other') THEN
    RAISE EXCEPTION 'invalid_reason';
  END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_note';
  END IF;

  SELECT r.id INTO v_id FROM public.message_reports r WHERE r.message_id = p_message AND r.reporter_id = v_uid;
  IF FOUND THEN
    RETURN v_id;
  END IF;
  INSERT INTO public.message_reports (conversation_id, message_id, reporter_id, reason, note, body_snapshot, attachment_keys_snapshot)
  VALUES (v_m.conversation_id, p_message, v_uid, p_reason, v_note, v_m.body, v_m.attachment_keys) RETURNING id INTO v_id;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
  VALUES ('message_reported', 'conversation', v_m.conversation_id, v_uid,
          jsonb_build_object('report_id', v_id, 'message_id', p_message, 'reason', p_reason));
  RETURN v_id;
END
$function$;

-- 7. reads that cross `profiles` ------------------------------------------------------------------------------------------------
-- The other person of a thread as the reader may know them: a name (an agency's business name wins), an avatar key, the badges. Never a
-- phone number, an email or a role.
CREATE OR REPLACE FUNCTION public._chat_counterpart(p_profile uuid)
 RETURNS TABLE(name text, avatar text, trust_badges text[], status_badges text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(ag.business_name, p.full_name) AS name,
         coalesce(ag.logo_key, p.avatar_url) AS avatar,
         public._profile_trust_badges(p.id) AS trust_badges,
         ARRAY(SELECT s.badge
                 FROM (SELECT public._profile_member_badge(p.id) AS badge, 0 AS ord
                        WHERE public._profile_member_badge(p.id) IS NOT NULL
                       UNION ALL SELECT 'responds_quickly'::text, 1 WHERE coalesce(a.responds_quickly, false)
                       UNION ALL SELECT 'member_since'::text, 2) s
                ORDER BY s.ord) AS status_badges
    FROM public.profiles p
    LEFT JOIN public.agency_profiles ag ON ag.profile_id = p.id
    LEFT JOIN public.profile_activity_stats a ON a.profile_id = p.id
   WHERE p.id = p_profile
$function$;

-- One row per thread of the caller: the shape of the inbox list and of a thread's header.
CREATE OR REPLACE FUNCTION public._chat_rows(p_uid uuid, p_conv uuid, p_box text, p_q text, p_before timestamptz, p_limit integer)
 RETURNS TABLE(
   conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text, listing_photo text,
   my_role text, status text, closed_reason text,
   counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[],
   last_message_at timestamptz, last_message_kind text, last_message_body text, last_message_sender_id uuid, last_message_deleted boolean,
   unread_count integer, muted boolean, archived boolean, last_read_message_id uuid, counterpart_last_read_message_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT c.id, l.id, l.title, l.price, l.purpose::text, l.status::text,
         (SELECT lm.storage_url FROM public.listing_media lm WHERE lm.listing_id = l.id AND lm.media_type = 'image' AND lm.status = 'ready'
           ORDER BY lm.is_primary DESC, lm.sort_order, lm.id LIMIT 1),
         CASE WHEN c.seeker_id = p_uid THEN 'seeker' ELSE 'lister' END,
         c.status::text, c.closed_reason,
         cp.id, cpi.name, cpi.avatar, cpi.trust_badges, cpi.status_badges,
         c.last_message_at,
         lmsg.kind::text, CASE WHEN lmsg.deleted_at IS NULL THEN lmsg.body END, lmsg.sender_id, lmsg.deleted_at IS NOT NULL,
         (SELECT count(*)::integer FROM public.messages m
           WHERE m.conversation_id = c.id AND m.kind <> 'system' AND m.sender_id IS NOT NULL AND m.sender_id <> p_uid AND m.deleted_at IS NULL
             AND m.seq > coalesce((SELECT rm.seq FROM public.messages rm WHERE rm.id = me.last_read_message_id), 0)
             AND NOT EXISTS (SELECT 1 FROM public.message_hides h WHERE h.message_id = m.id AND h.profile_id = p_uid)),
         me.muted, me.archived, me.last_read_message_id, them.last_read_message_id
    FROM public.conversations c
    JOIN public.listings l ON l.id = c.listing_id
    JOIN public.conversation_participants me ON me.conversation_id = c.id AND me.profile_id = p_uid
    JOIN public.conversation_participants them ON them.conversation_id = c.id AND them.profile_id <> p_uid
    CROSS JOIN LATERAL (SELECT CASE WHEN c.seeker_id = p_uid THEN c.lister_id ELSE c.seeker_id END AS id) cp
    CROSS JOIN LATERAL public._chat_counterpart(cp.id) cpi
    LEFT JOIN LATERAL (
      SELECT m.kind, m.body, m.sender_id, m.deleted_at FROM public.messages m
       WHERE m.conversation_id = c.id AND NOT EXISTS (SELECT 1 FROM public.message_hides h WHERE h.message_id = m.id AND h.profile_id = p_uid)
       ORDER BY m.seq DESC LIMIT 1) lmsg ON true
   WHERE p_uid IN (c.seeker_id, c.lister_id)
     AND (p_conv IS NULL OR c.id = p_conv)
     AND (p_conv IS NOT NULL OR c.last_message_at IS NOT NULL)
     AND (p_conv IS NOT NULL OR NOT EXISTS (SELECT 1 FROM public.user_blocks b WHERE b.blocker_id = p_uid AND b.blocked_id = cp.id))
     AND (p_conv IS NOT NULL OR CASE coalesce(p_box, 'all')
            WHEN 'archived' THEN me.archived
            WHEN 'buying'   THEN NOT me.archived AND c.seeker_id = p_uid
            WHEN 'listings' THEN NOT me.archived AND c.lister_id = p_uid
            ELSE NOT me.archived END)
     AND (p_q IS NULL OR l.title ILIKE '%' || replace(replace(replace(p_q, '\', '\\'), '%', '\%'), '_', '\_') || '%'
                      OR cpi.name ILIKE '%' || replace(replace(replace(p_q, '\', '\\'), '%', '\%'), '_', '\_') || '%')
     AND (p_before IS NULL OR c.last_message_at < p_before)
   ORDER BY c.last_message_at DESC NULLS LAST, c.id
   LIMIT least(greatest(coalesce(p_limit, 30), 1), 100)
$function$;

CREATE OR REPLACE FUNCTION public._my_inbox(p_box text DEFAULT 'all', p_q text DEFAULT NULL, p_limit integer DEFAULT 30, p_before timestamptz DEFAULT NULL)
 RETURNS TABLE(
   conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text, listing_photo text,
   my_role text, status text, closed_reason text,
   counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[],
   last_message_at timestamptz, last_message_kind text, last_message_body text, last_message_sender_id uuid, last_message_deleted boolean,
   unread_count integer, muted boolean, archived boolean, last_read_message_id uuid, counterpart_last_read_message_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  IF p_box IS NOT NULL AND p_box NOT IN ('all', 'buying', 'listings', 'archived') THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;
  RETURN QUERY SELECT * FROM public._chat_rows(v_uid, NULL, p_box, nullif(btrim(coalesce(p_q, '')), ''), p_before, p_limit);
END
$function$;

CREATE OR REPLACE FUNCTION public._my_conversation(p_conv uuid)
 RETURNS TABLE(
   conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text, listing_photo text,
   my_role text, status text, closed_reason text,
   counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[],
   last_message_at timestamptz, last_message_kind text, last_message_body text, last_message_sender_id uuid, last_message_deleted boolean,
   unread_count integer, muted boolean, archived boolean, last_read_message_id uuid, counterpart_last_read_message_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  RETURN QUERY SELECT * FROM public._chat_rows(v_uid, p_conv, NULL, NULL, NULL, 1);
END
$function$;

-- The badge on the Inbox tab: unread messages in threads that are not archived or muted.
CREATE OR REPLACE FUNCTION public._my_unread_count()
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_n   integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT coalesce(sum(r.unread_count), 0)::integer INTO v_n
    FROM public._chat_rows(v_uid, NULL, 'all', NULL, NULL, 100) r WHERE NOT r.muted;
  RETURN v_n;
END
$function$;

CREATE OR REPLACE FUNCTION public._my_blocked_users()
 RETURNS TABLE(profile_id uuid, name text, avatar text, blocked_at timestamptz)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  RETURN QUERY
    SELECT b.blocked_id, coalesce(ag.business_name, p.full_name), coalesce(ag.logo_key, p.avatar_url), b.created_at
      FROM public.user_blocks b
      JOIN public.profiles p ON p.id = b.blocked_id
      LEFT JOIN public.agency_profiles ag ON ag.profile_id = p.id
     WHERE b.blocker_id = v_uid
     ORDER BY b.created_at DESC;
END
$function$;

-- 8. the moderator's window ------------------------------------------------------------------------------------------------------
-- Staff read a thread only while it has an open report, and the matrix cell for Admin is no wider here than for a moderator. Reports hold
-- the evidence; the queue shows no message text.
CREATE OR REPLACE FUNCTION public._moderation_reported_conversations(p_limit integer DEFAULT 50)
 RETURNS TABLE(conversation_id uuid, listing_id uuid, listing_title text, open_reports integer, first_reported_at timestamptz, last_reported_at timestamptz, reasons text[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['moderator', 'admin']);
  RETURN QUERY
    SELECT r.conversation_id, l.id, l.title, count(*)::integer, min(r.created_at), max(r.created_at),
           ARRAY(SELECT DISTINCT r2.reason FROM public.message_reports r2 WHERE r2.conversation_id = r.conversation_id AND r2.status = 'open' ORDER BY 1)
      FROM public.message_reports r
      JOIN public.conversations c ON c.id = r.conversation_id
      JOIN public.listings l ON l.id = c.listing_id
     WHERE r.status = 'open'
     GROUP BY r.conversation_id, l.id, l.title
     ORDER BY min(r.created_at)
     LIMIT least(greatest(coalesce(p_limit, 50), 1), 200);
END
$function$;

-- Does the thread have an open report? The fact `conversation.read_reported` is decided on; staff only.
CREATE OR REPLACE FUNCTION public._conversation_has_open_report(p_conv uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['moderator', 'admin']);
  RETURN EXISTS (SELECT 1 FROM public.message_reports r WHERE r.conversation_id = p_conv AND r.status = 'open');
END
$function$;

CREATE OR REPLACE FUNCTION public._moderation_read_conversation(p_conv uuid, p_limit integer DEFAULT 200)
 RETURNS TABLE(message_id uuid, seq bigint, sender_id uuid, kind text, body text, attachment_keys text[], system_code text, created_at timestamptz,
               deleted boolean, reported boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_staff uuid := public._require_staff(ARRAY['moderator', 'admin']);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.message_reports r WHERE r.conversation_id = p_conv AND r.status = 'open') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, note)
  VALUES ('conversation_read_by_staff', 'conversation', p_conv, v_staff, 'open report');
  RETURN QUERY
    SELECT m.id, m.seq, m.sender_id, m.kind::text,
           coalesce(m.body, rep.body_snapshot),
           CASE WHEN cardinality(m.attachment_keys) > 0 THEN m.attachment_keys ELSE coalesce(rep.attachment_keys_snapshot, '{}') END,
           m.system_code, m.created_at, m.deleted_at IS NOT NULL, rep.message_id IS NOT NULL
      FROM public.messages m
      LEFT JOIN LATERAL (SELECT r.message_id, r.body_snapshot, r.attachment_keys_snapshot FROM public.message_reports r
                          WHERE r.message_id = m.id AND r.status = 'open' ORDER BY r.created_at LIMIT 1) rep ON true
     WHERE m.conversation_id = p_conv
     ORDER BY m.seq DESC
     LIMIT least(greatest(coalesce(p_limit, 200), 1), 500);
END
$function$;

-- Close every open report of a thread: `resolved` (acted on) or `dismissed` (nothing wrong). The thread leaves the queue and is no longer readable.
CREATE OR REPLACE FUNCTION public._resolve_conversation_reports(p_conv uuid, p_outcome text, p_note text DEFAULT NULL)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_staff uuid := public._require_staff(ARRAY['moderator', 'admin']);
  v_note  text := nullif(btrim(coalesce(p_note, '')), '');
  v_n     integer;
BEGIN
  IF p_outcome NOT IN ('resolved', 'dismissed') THEN
    RAISE EXCEPTION 'invalid_outcome';
  END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 1000 THEN
    RAISE EXCEPTION 'invalid_note';
  END IF;
  UPDATE public.message_reports SET status = p_outcome::"MessageReportStatus", resolved_by = v_staff, resolved_at = clock_timestamp(), resolution_note = v_note
   WHERE conversation_id = p_conv AND status = 'open';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value, note)
  VALUES ('message_reports_' || p_outcome, 'conversation', p_conv, v_staff, jsonb_build_object('reports', v_n), v_note);
  RETURN v_n;
END
$function$;

-- 9. realtime -------------------------------------------------------------------------------------------------------------------
-- The bus fans a topic out to whoever listens; a client that hears one refetches. `conversation:<id>` is for the open thread, `inbox:<profile>`
-- for the list and the unread badge (both people, so a second device of the sender catches up too).
CREATE OR REPLACE FUNCTION public.fn_notify_message()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_c record;
BEGIN
  SELECT c.seeker_id, c.lister_id INTO v_c FROM public.conversations c WHERE c.id = NEW.conversation_id;
  PERFORM pg_notify('gezalink_realtime', json_build_object('topic', 'conversation:' || NEW.conversation_id)::text);
  IF TG_OP = 'INSERT' AND FOUND THEN
    PERFORM pg_notify('gezalink_realtime', json_build_object('topic', 'inbox:' || v_c.seeker_id)::text);
    PERFORM pg_notify('gezalink_realtime', json_build_object('topic', 'inbox:' || v_c.lister_id)::text);
  END IF;
  RETURN NULL;
END
$function$;
CREATE TRIGGER trg_notify_message AFTER INSERT OR UPDATE ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.fn_notify_message();

-- A read pointer moving is what the other side's "seen" tick is; the reader's own other devices update their badge.
CREATE OR REPLACE FUNCTION public.fn_notify_participant()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.last_read_message_id IS DISTINCT FROM OLD.last_read_message_id
     OR NEW.archived IS DISTINCT FROM OLD.archived OR NEW.muted IS DISTINCT FROM OLD.muted THEN
    PERFORM pg_notify('gezalink_realtime', json_build_object('topic', 'conversation:' || NEW.conversation_id)::text);
    PERFORM pg_notify('gezalink_realtime', json_build_object('topic', 'inbox:' || NEW.profile_id)::text);
  END IF;
  RETURN NULL;
END
$function$;
CREATE TRIGGER trg_notify_participant AFTER UPDATE ON public.conversation_participants
  FOR EACH ROW EXECUTE FUNCTION public.fn_notify_participant();

CREATE OR REPLACE FUNCTION public.fn_notify_conversation()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  PERFORM pg_notify('gezalink_realtime', json_build_object('topic', 'conversation:' || NEW.id)::text);
  PERFORM pg_notify('gezalink_realtime', json_build_object('topic', 'inbox:' || NEW.seeker_id)::text);
  PERFORM pg_notify('gezalink_realtime', json_build_object('topic', 'inbox:' || NEW.lister_id)::text);
  RETURN NULL;
END
$function$;
CREATE TRIGGER trg_notify_conversation AFTER UPDATE OF status ON public.conversations
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.fn_notify_conversation();

-- 10. push and digest (service role: `apps/api` only) ---------------------------------------------------------------------------
-- One push per thread per recipient per window: the first caller in a window wins, atomically (a row update), so two replicas or a retried
-- job cannot both send. A muted thread never claims.
CREATE OR REPLACE FUNCTION public._message_push_claim(p_conv uuid, p_recipient uuid, p_window interval DEFAULT interval '2 minutes')
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_n integer;
BEGIN
  UPDATE public.conversation_participants p SET last_push_at = clock_timestamp()
   WHERE p.conversation_id = p_conv AND p.profile_id = p_recipient AND NOT p.muted
     AND (p.last_push_at IS NULL OR p.last_push_at < clock_timestamp() - p_window);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n > 0;
END
$function$;

-- The people with unread messages older than `p_after`, one row per thread: what the digest email lists. A thread already counted by a digest
-- (`digest_through_seq`) is not counted again, a muted, blocked or closed-by-block thread, a deleted message and a system line never are.
CREATE OR REPLACE FUNCTION public._digest_candidates(p_after interval DEFAULT interval '12 hours', p_limit integer DEFAULT 500)
 RETURNS TABLE(recipient_id uuid, email text, locale text, prefs jsonb, conversation_id uuid, listing_title text, counterpart_name text,
               unread_count integer, newest_seq bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT me.profile_id, pr.email, pr.notification_prefs ->> 'locale', pr.notification_prefs, c.id, l.title,
         coalesce(ag.business_name, cpp.full_name), u.n, u.newest
    FROM public.conversation_participants me
    JOIN public.conversations c ON c.id = me.conversation_id
    JOIN public.listings l ON l.id = c.listing_id
    JOIN public.profiles pr ON pr.id = me.profile_id
    JOIN public.profiles cpp ON cpp.id = CASE WHEN c.seeker_id = me.profile_id THEN c.lister_id ELSE c.seeker_id END
    LEFT JOIN public.agency_profiles ag ON ag.profile_id = cpp.id
    CROSS JOIN LATERAL (
      SELECT count(*)::integer AS n, max(m.seq) AS newest, min(m.created_at) AS oldest
        FROM public.messages m
       WHERE m.conversation_id = c.id AND m.kind <> 'system' AND m.sender_id IS NOT NULL AND m.sender_id <> me.profile_id AND m.deleted_at IS NULL
         AND m.seq > greatest(coalesce((SELECT rm.seq FROM public.messages rm WHERE rm.id = me.last_read_message_id), 0), me.digest_through_seq)
         AND NOT EXISTS (SELECT 1 FROM public.message_hides h WHERE h.message_id = m.id AND h.profile_id = me.profile_id)) u
   WHERE u.n > 0 AND u.oldest < clock_timestamp() - p_after
     AND NOT me.muted AND c.status <> 'blocked'
     AND pr.status = 'active' AND pr.deleted_at IS NULL AND pr.email IS NOT NULL AND pr.email NOT LIKE '%@phone.gezalink.invalid'
   ORDER BY me.profile_id, u.newest
   LIMIT least(greatest(coalesce(p_limit, 500), 1), 2000)
$function$;

-- `p_items` is [{"conversation_id": ..., "profile_id": ..., "through_seq": ...}]: what the digest the caller just sent counted.
CREATE OR REPLACE FUNCTION public._mark_digest_sent(p_items jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_n integer;
BEGIN
  UPDATE public.conversation_participants p
     SET digest_through_seq = greatest(p.digest_through_seq, i.through_seq)
    FROM jsonb_to_recordset(p_items) AS i(conversation_id uuid, profile_id uuid, through_seq bigint)
   WHERE p.conversation_id = i.conversation_id AND p.profile_id = i.profile_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$function$;

-- 11. retention (decision Q8) ----------------------------------------------------------------------------------------------------
-- An account that is deleted takes its messages with it: soft-deleted at once (no body, never shown), hard-deleted after 90 days by the
-- cron. The attachment keys stay on the row until then so the cron can remove the objects.
CREATE OR REPLACE FUNCTION public.fn_messages_follow_account()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.messages SET body = NULL, deleted_at = clock_timestamp() WHERE sender_id = NEW.id AND deleted_at IS NULL;
  RETURN NULL;
END
$function$;
CREATE TRIGGER trg_messages_follow_account
  AFTER UPDATE OF status, deleted_at ON public.profiles
  FOR EACH ROW WHEN ((NEW.status = 'deleted' AND OLD.status IS DISTINCT FROM NEW.status) OR (NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL))
  EXECUTE FUNCTION public.fn_messages_follow_account();

-- The messages of accounts deleted more than `p_after` ago, with the objects to remove. Hard-deleted by `_purge_messages` once the objects are gone.
CREATE OR REPLACE FUNCTION public._messages_due_for_purge(p_after interval DEFAULT interval '90 days', p_limit integer DEFAULT 200)
 RETURNS TABLE(message_id uuid, attachment_keys text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT m.id, m.attachment_keys
    FROM public.messages m JOIN public.profiles p ON p.id = m.sender_id
   WHERE m.deleted_at < clock_timestamp() - p_after AND (p.status = 'deleted' OR p.deleted_at IS NOT NULL)
   ORDER BY m.deleted_at
   LIMIT least(greatest(coalesce(p_limit, 200), 1), 1000)
$function$;

CREATE OR REPLACE FUNCTION public._purge_messages(p_ids uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_n integer;
BEGIN
  DELETE FROM public.messages m USING public.profiles p
   WHERE m.id = ANY (p_ids) AND p.id = m.sender_id AND (p.status = 'deleted' OR p.deleted_at IS NOT NULL)
     AND m.deleted_at < clock_timestamp() - interval '90 days';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$function$;

-- 12. grants --------------------------------------------------------------------------------------------------------------------
-- The doors and the caller-scoped reads: `authenticated` (each starts by asking who the caller is) and the service role. The push, digest and
-- purge functions are the service role's alone; the moderator's functions ask `_require_staff` first.
DO $grants$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    '_chat_uid()', '_has_verified_phone(uuid)', '_pair_blocked(uuid, uuid)', '_chat_conversation(uuid, uuid, boolean)',
    '_conversation_system_message(uuid, text, jsonb)', '_conversation_sync(uuid)', 'fn_conversations_follow_listing()',
    '_listing_lister(uuid)', '_open_conversation(uuid)', '_send_message(uuid, text, text[], uuid)', '_edit_message(uuid, text)', '_delete_message(uuid)',
    '_hide_message(uuid)', '_mark_conversation_read(uuid, uuid)', '_set_conversation_flags(uuid, boolean, boolean)',
    '_block_user(uuid)', '_unblock_user(uuid)', '_report_message(uuid, text, text)', '_chat_counterpart(uuid)',
    '_chat_rows(uuid, uuid, text, text, timestamptz, integer)', '_my_inbox(text, text, integer, timestamptz)', '_my_conversation(uuid)',
    '_my_unread_count()', '_my_blocked_users()', '_moderation_reported_conversations(integer)', '_moderation_read_conversation(uuid, integer)', '_conversation_has_open_report(uuid)',
    '_resolve_conversation_reports(uuid, text, text)', '_message_push_claim(uuid, uuid, interval)', '_digest_candidates(interval, integer)',
    '_mark_digest_sent(jsonb)', 'fn_messages_follow_account()', '_messages_due_for_purge(interval, integer)', '_purge_messages(uuid[])'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    '_chat_uid()', '_has_verified_phone(uuid)', '_pair_blocked(uuid, uuid)', '_listing_lister(uuid)',
    '_open_conversation(uuid)', '_send_message(uuid, text, text[], uuid)', '_edit_message(uuid, text)', '_delete_message(uuid)',
    '_hide_message(uuid)', '_mark_conversation_read(uuid, uuid)', '_set_conversation_flags(uuid, boolean, boolean)',
    '_block_user(uuid)', '_unblock_user(uuid)', '_report_message(uuid, text, text)',
    '_my_inbox(text, text, integer, timestamptz)', '_my_conversation(uuid)', '_my_unread_count()', '_my_blocked_users()',
    '_moderation_reported_conversations(integer)', '_moderation_read_conversation(uuid, integer)', '_conversation_has_open_report(uuid)',
    '_resolve_conversation_reports(uuid, text, text)'
  ] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END
$grants$;

CREATE TABLE public.clinics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid UNIQUE,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
  name text NOT NULL,
  doctor_name text NOT NULL,
  slot_duration_mins integer NOT NULL DEFAULT 30 CHECK (slot_duration_mins IN (30, 60, 90)),
  max_patients_per_slot integer NOT NULL DEFAULT 3 CHECK (max_patients_per_slot BETWEEN 1 AND 10),
  booking_window_days integer NOT NULL DEFAULT 7 CHECK (booking_window_days IN (0, 3, 7, 14)),
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.clinics TO service_role;
ALTER TABLE public.clinics ENABLE ROW LEVEL SECURITY;

INSERT INTO public.clinics (id, slug, name, doctor_name, slot_duration_mins, max_patients_per_slot, booking_window_days, timezone)
SELECT '00000000-0000-4000-8000-000000000001', 'city-care-clinic', name, doctor_name, slot_duration_mins, max_patients_per_slot, booking_window_days, timezone
FROM public.clinic_settings WHERE id = 1;

COMMENT ON TABLE public.clinic_settings IS 'DEPRECATED: replaced by clinics (one row per doctor account)';

ALTER TABLE public.weekly_schedules ADD COLUMN clinic_id uuid REFERENCES public.clinics(id) ON DELETE CASCADE;
ALTER TABLE public.date_overrides ADD COLUMN clinic_id uuid REFERENCES public.clinics(id) ON DELETE CASCADE;
ALTER TABLE public.emergency_events ADD COLUMN clinic_id uuid REFERENCES public.clinics(id) ON DELETE CASCADE;
ALTER TABLE public.patients ADD COLUMN clinic_id uuid REFERENCES public.clinics(id) ON DELETE CASCADE;
ALTER TABLE public.bookings ADD COLUMN clinic_id uuid REFERENCES public.clinics(id) ON DELETE CASCADE;
ALTER TABLE public.chat_messages ADD COLUMN clinic_id uuid REFERENCES public.clinics(id) ON DELETE CASCADE;

UPDATE public.weekly_schedules SET clinic_id = '00000000-0000-4000-8000-000000000001' WHERE clinic_id IS NULL;
UPDATE public.date_overrides SET clinic_id = '00000000-0000-4000-8000-000000000001' WHERE clinic_id IS NULL;
UPDATE public.emergency_events SET clinic_id = '00000000-0000-4000-8000-000000000001' WHERE clinic_id IS NULL;
UPDATE public.patients SET clinic_id = '00000000-0000-4000-8000-000000000001' WHERE clinic_id IS NULL;
UPDATE public.bookings SET clinic_id = '00000000-0000-4000-8000-000000000001' WHERE clinic_id IS NULL;
UPDATE public.chat_messages SET clinic_id = '00000000-0000-4000-8000-000000000001' WHERE clinic_id IS NULL;

ALTER TABLE public.weekly_schedules ALTER COLUMN clinic_id SET NOT NULL;
ALTER TABLE public.date_overrides ALTER COLUMN clinic_id SET NOT NULL;
ALTER TABLE public.emergency_events ALTER COLUMN clinic_id SET NOT NULL;
ALTER TABLE public.patients ALTER COLUMN clinic_id SET NOT NULL;
ALTER TABLE public.bookings ALTER COLUMN clinic_id SET NOT NULL;
ALTER TABLE public.chat_messages ALTER COLUMN clinic_id SET NOT NULL;

ALTER TABLE public.weekly_schedules DROP CONSTRAINT weekly_schedules_pkey, ADD PRIMARY KEY (clinic_id, day_of_week);
ALTER TABLE public.patients DROP CONSTRAINT patients_pkey, ADD PRIMARY KEY (clinic_id, phone);
ALTER TABLE public.date_overrides DROP CONSTRAINT date_overrides_date_key, ADD CONSTRAINT date_overrides_clinic_date_key UNIQUE (clinic_id, date);

CREATE INDEX emergency_events_clinic_date_idx ON public.emergency_events (clinic_id, date);
CREATE INDEX bookings_clinic_date_slot_idx ON public.bookings (clinic_id, date, slot_start_time);
CREATE INDEX bookings_clinic_phone_idx ON public.bookings (clinic_id, patient_phone);
CREATE INDEX chat_messages_clinic_phone_created_idx ON public.chat_messages (clinic_id, patient_phone, created_at);

DROP FUNCTION public.clinic_book(text, text, date, text, text, text);
DROP FUNCTION public.clinic_move(uuid, date, text, text);
DROP FUNCTION public.clinic_set_status(uuid, text);
DROP FUNCTION public.clinic_trigger_emergency(date, text, jsonb, text);
DROP FUNCTION public.clinic_slot_blocked(date, text, text);

CREATE FUNCTION public.clinic_slot_blocked(p_clinic uuid, p_date date, p_start text, p_end text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.emergency_events e
    WHERE e.clinic_id = p_clinic AND e.date = p_date AND e.is_active
      AND (e.scope = 'FULL_DAY' OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(e.blocked_ranges) r
        WHERE r->>'start' < p_end AND r->>'end' > p_start
      ))
  );
$$;

CREATE FUNCTION public.clinic_book(p_clinic uuid, p_name text, p_phone text, p_date date, p_start text, p_end text, p_source text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_count integer;
  v_capacity integer;
  v_row public.bookings;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('clinic-day|' || p_clinic::text || '|' || p_date::text, 0));
  SELECT max_patients_per_slot INTO v_capacity FROM public.clinics WHERE id = p_clinic;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  END IF;
  IF public.clinic_slot_blocked(p_clinic, p_date, p_start, p_end) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'SLOT_BLOCKED');
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.bookings
    WHERE clinic_id = p_clinic AND date = p_date AND patient_phone = p_phone
      AND slot_start_time < p_end AND slot_end_time > p_start
      AND status IN ('CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'NO_SHOW')
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'DUPLICATE');
  END IF;
  SELECT count(*) INTO v_count FROM public.bookings
  WHERE clinic_id = p_clinic AND date = p_date AND slot_start_time < p_end AND slot_end_time > p_start
    AND status IN ('CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'NO_SHOW');
  IF v_count >= v_capacity THEN
    RETURN jsonb_build_object('ok', false, 'error', 'SLOT_FULL', 'booked_count', v_count);
  END IF;
  INSERT INTO public.bookings (clinic_id, patient_name, patient_phone, date, slot_start_time, slot_end_time, source, status)
  VALUES (p_clinic, p_name, p_phone, p_date, p_start, p_end, p_source, 'CONFIRMED')
  RETURNING * INTO v_row;
  RETURN jsonb_build_object('ok', true, 'booking', to_jsonb(v_row), 'booked_count', v_count + 1);
END;
$$;

CREATE FUNCTION public.clinic_move(p_clinic uuid, p_id uuid, p_date date, p_start text, p_end text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_count integer;
  v_capacity integer;
  v_row public.bookings;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('clinic-day|' || p_clinic::text || '|' || p_date::text, 0));
  SELECT max_patients_per_slot INTO v_capacity FROM public.clinics WHERE id = p_clinic;
  SELECT * INTO v_row FROM public.bookings WHERE id = p_id AND clinic_id = p_clinic FOR UPDATE;
  IF NOT FOUND OR v_capacity IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  END IF;
  IF v_row.status NOT IN ('CONFIRMED', 'PENDING_RESCHEDULE') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_MOVABLE', 'status', v_row.status);
  END IF;
  IF v_row.date = p_date AND v_row.slot_start_time = p_start AND v_row.status = 'CONFIRMED' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'SAME_SLOT');
  END IF;
  IF public.clinic_slot_blocked(p_clinic, p_date, p_start, p_end) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'SLOT_BLOCKED');
  END IF;
  SELECT count(*) INTO v_count FROM public.bookings
  WHERE clinic_id = p_clinic AND id <> p_id AND date = p_date AND slot_start_time < p_end AND slot_end_time > p_start
    AND status IN ('CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'NO_SHOW');
  IF v_count >= v_capacity THEN
    RETURN jsonb_build_object('ok', false, 'error', 'SLOT_FULL', 'booked_count', v_count);
  END IF;
  UPDATE public.bookings SET
    date = p_date, slot_start_time = p_start, slot_end_time = p_end, status = 'CONFIRMED',
    emergency_response = CASE WHEN emergency_event_id IS NOT NULL AND emergency_response = 'PENDING' THEN 'RESCHEDULED' ELSE emergency_response END,
    updated_at = now()
  WHERE id = p_id RETURNING * INTO v_row;
  RETURN jsonb_build_object('ok', true, 'booking', to_jsonb(v_row));
END;
$$;

CREATE FUNCTION public.clinic_set_status(p_clinic uuid, p_id uuid, p_status text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_count integer;
  v_capacity integer;
  v_row public.bookings;
BEGIN
  SELECT * INTO v_row FROM public.bookings WHERE id = p_id AND clinic_id = p_clinic;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('clinic-day|' || p_clinic::text || '|' || v_row.date::text, 0));
  SELECT max_patients_per_slot INTO v_capacity FROM public.clinics WHERE id = p_clinic;
  SELECT * INTO v_row FROM public.bookings WHERE id = p_id AND clinic_id = p_clinic FOR UPDATE;
  IF p_status IN ('CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'NO_SHOW')
     AND v_row.status IN ('CANCELLED', 'PENDING_RESCHEDULE') THEN
    IF public.clinic_slot_blocked(p_clinic, v_row.date, v_row.slot_start_time, v_row.slot_end_time) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'SLOT_BLOCKED');
    END IF;
    SELECT count(*) INTO v_count FROM public.bookings
    WHERE clinic_id = p_clinic AND id <> p_id AND date = v_row.date
      AND slot_start_time < v_row.slot_end_time AND slot_end_time > v_row.slot_start_time
      AND status IN ('CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'NO_SHOW');
    IF v_count >= v_capacity THEN
      RETURN jsonb_build_object('ok', false, 'error', 'SLOT_FULL', 'booked_count', v_count);
    END IF;
  END IF;
  UPDATE public.bookings SET
    status = p_status,
    emergency_response = CASE
      WHEN emergency_event_id IS NOT NULL AND emergency_response = 'PENDING' AND p_status = 'CANCELLED' THEN 'CANCELLED'
      ELSE emergency_response END,
    updated_at = now()
  WHERE id = p_id RETURNING * INTO v_row;
  RETURN jsonb_build_object('ok', true, 'booking', to_jsonb(v_row));
END;
$$;

CREATE FUNCTION public.clinic_trigger_emergency(p_clinic uuid, p_date date, p_scope text, p_ranges jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_id uuid;
  v_affected jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('clinic-day|' || p_clinic::text || '|' || p_date::text, 0));
  INSERT INTO public.emergency_events (clinic_id, date, scope, blocked_slots, blocked_ranges, reason)
  VALUES (
    p_clinic, p_date, p_scope,
    COALESCE((SELECT jsonb_agg(r->>'start') FROM jsonb_array_elements(p_ranges) r), '[]'::jsonb),
    p_ranges, p_reason
  ) RETURNING id INTO v_id;
  WITH upd AS (
    UPDATE public.bookings b SET
      status = 'PENDING_RESCHEDULE', emergency_event_id = v_id, emergency_response = 'PENDING', updated_at = now()
    WHERE b.clinic_id = p_clinic AND b.date = p_date AND b.status IN ('CONFIRMED', 'CHECKED_IN')
      AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_ranges) r
        WHERE b.slot_start_time < r->>'end' AND b.slot_end_time > r->>'start'
      )
    RETURNING b.*
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(upd)), '[]'::jsonb) INTO v_affected FROM upd;
  RETURN jsonb_build_object('event_id', v_id, 'affected', v_affected);
END;
$$;

-- Sample patients and four bookings for today, so a new or reset clinic looks alive.
CREATE FUNCTION public.clinic_seed_samples(p_clinic uuid)
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_today date;
BEGIN
  SELECT (now() AT TIME ZONE timezone)::date INTO v_today FROM public.clinics WHERE id = p_clinic;
  IF v_today IS NULL THEN RETURN; END IF;
  INSERT INTO public.patients (clinic_id, phone, name) VALUES
    (p_clinic, '+91-9876543210', 'Rahul Verma'),
    (p_clinic, '+91-9876500001', 'Priya Nair')
  ON CONFLICT DO NOTHING;
  INSERT INTO public.bookings (clinic_id, patient_name, patient_phone, date, slot_start_time, slot_end_time, source, status) VALUES
    (p_clinic, 'Anita Desai', '+91-9820011223', v_today, '10:30', '11:00', 'WALK_IN', 'CHECKED_IN'),
    (p_clinic, 'Rahul Verma', '+91-9876543210', v_today, '11:30', '12:00', 'AI_WHATSAPP', 'CONFIRMED'),
    (p_clinic, 'Vikram Singh', '+91-9811144556', v_today, '17:30', '18:00', 'AI_WHATSAPP', 'CONFIRMED'),
    (p_clinic, 'Priya Nair', '+91-9876500001', v_today, '17:30', '18:00', 'AI_WHATSAPP', 'CONFIRMED');
END;
$$;

-- Returns the account's clinic, creating it on first use. The first account takes over the
-- clinic that existed before accounts were added.
CREATE FUNCTION public.clinic_ensure(p_owner uuid, p_name text, p_doctor text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_id uuid;
  v_name text := COALESCE(NULLIF(btrim(p_name), ''), 'My Clinic');
  v_doctor text := COALESCE(NULLIF(btrim(p_doctor), ''), 'Doctor');
  v_base text;
  v_shifts jsonb := '[{"label":"Morning","start":"10:00","end":"13:00","enabled":true},{"label":"Evening","start":"17:00","end":"20:00","enabled":true}]'::jsonb;
BEGIN
  SELECT id INTO v_id FROM public.clinics WHERE owner_id = p_owner;
  IF FOUND THEN
    RETURN jsonb_build_object('clinic_id', v_id, 'created', false);
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('clinic-ensure', 0));
  SELECT id INTO v_id FROM public.clinics WHERE owner_id = p_owner;
  IF FOUND THEN
    RETURN jsonb_build_object('clinic_id', v_id, 'created', false);
  END IF;
  UPDATE public.clinics SET owner_id = p_owner, updated_at = now()
  WHERE id = (SELECT id FROM public.clinics WHERE owner_id IS NULL ORDER BY created_at LIMIT 1)
  RETURNING id INTO v_id;
  IF v_id IS NOT NULL THEN
    RETURN jsonb_build_object('clinic_id', v_id, 'created', false);
  END IF;
  v_base := btrim(left(regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g'), 40), '-');
  IF length(v_base) < 2 THEN v_base := 'clinic'; END IF;
  INSERT INTO public.clinics (owner_id, slug, name, doctor_name)
  VALUES (p_owner, v_base || '-' || substr(md5(gen_random_uuid()::text), 1, 6), left(v_name, 80), left(v_doctor, 80))
  RETURNING id INTO v_id;
  INSERT INTO public.weekly_schedules (clinic_id, day_of_week, is_open, shifts_json)
  SELECT v_id, d, true, v_shifts FROM generate_series(0, 6) d;
  PERFORM public.clinic_seed_samples(v_id);
  RETURN jsonb_build_object('clinic_id', v_id, 'created', true);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.clinic_slot_blocked(uuid, date, text, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.clinic_book(uuid, text, text, date, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.clinic_move(uuid, uuid, date, text, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.clinic_set_status(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.clinic_trigger_emergency(uuid, date, text, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.clinic_seed_samples(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.clinic_ensure(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clinic_slot_blocked(uuid, date, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.clinic_book(uuid, text, text, date, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.clinic_move(uuid, uuid, date, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.clinic_set_status(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.clinic_trigger_emergency(uuid, date, text, jsonb, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.clinic_seed_samples(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.clinic_ensure(uuid, text, text) TO service_role;
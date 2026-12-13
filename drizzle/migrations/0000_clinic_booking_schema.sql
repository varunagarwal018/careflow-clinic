CREATE SEQUENCE public.booking_token_seq START 1041;

CREATE TABLE public.clinic_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  name text NOT NULL,
  doctor_name text NOT NULL,
  slot_duration_mins integer NOT NULL DEFAULT 30 CHECK (slot_duration_mins IN (30, 60, 90)),
  max_patients_per_slot integer NOT NULL DEFAULT 3 CHECK (max_patients_per_slot BETWEEN 1 AND 10),
  booking_window_days integer NOT NULL DEFAULT 7 CHECK (booking_window_days IN (0, 3, 7, 14)),
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.weekly_schedules (
  day_of_week integer PRIMARY KEY CHECK (day_of_week BETWEEN 0 AND 6),
  is_open boolean NOT NULL DEFAULT true,
  shifts_json jsonb NOT NULL DEFAULT '[]'::jsonb
);

CREATE TABLE public.date_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date date NOT NULL UNIQUE,
  is_closed boolean NOT NULL DEFAULT true,
  custom_shifts_json jsonb,
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.emergency_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date date NOT NULL,
  scope text NOT NULL CHECK (scope IN ('FULL_DAY', 'SLOTS')),
  blocked_slots jsonb NOT NULL DEFAULT '[]'::jsonb,
  reason text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX emergency_events_date_idx ON public.emergency_events (date);

CREATE TABLE public.patients (
  phone text PRIMARY KEY,
  name text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_code text NOT NULL UNIQUE DEFAULT ('CC-' || nextval('public.booking_token_seq')),
  patient_name text NOT NULL,
  patient_phone text NOT NULL,
  date date NOT NULL,
  slot_start_time text NOT NULL CHECK (slot_start_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  slot_end_time text NOT NULL CHECK (slot_end_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  source text NOT NULL CHECK (source IN ('AI_WHATSAPP', 'WALK_IN')),
  status text NOT NULL DEFAULT 'CONFIRMED' CHECK (status IN ('CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'NO_SHOW', 'CANCELLED', 'PENDING_RESCHEDULE')),
  emergency_event_id uuid REFERENCES public.emergency_events(id) ON DELETE SET NULL,
  emergency_response text CHECK (emergency_response IN ('PENDING', 'RESCHEDULED', 'CANCELLED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bookings_date_slot_idx ON public.bookings (date, slot_start_time);
CREATE INDEX bookings_phone_idx ON public.bookings (patient_phone);
CREATE INDEX bookings_emergency_idx ON public.bookings (emergency_event_id);

CREATE TABLE public.chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_phone text NOT NULL,
  sender text NOT NULL CHECK (sender IN ('PATIENT', 'AI', 'SYSTEM_EMERGENCY')),
  text text NOT NULL,
  metadata_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_messages_phone_created_idx ON public.chat_messages (patient_phone, created_at);

GRANT ALL ON public.clinic_settings, public.weekly_schedules, public.date_overrides, public.emergency_events, public.patients, public.bookings, public.chat_messages TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.booking_token_seq TO service_role;

ALTER TABLE public.clinic_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.weekly_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.date_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.emergency_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;

-- Atomic booking: one lock per clinic day, then count overlapping active bookings.
CREATE FUNCTION public.clinic_book(p_name text, p_phone text, p_date date, p_start text, p_end text, p_capacity integer, p_source text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_count integer;
  v_row public.bookings;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('clinic-day|' || p_date::text, 0));
  IF EXISTS (
    SELECT 1 FROM public.bookings
    WHERE date = p_date AND patient_phone = p_phone
      AND slot_start_time < p_end AND slot_end_time > p_start
      AND status IN ('CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'NO_SHOW')
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'DUPLICATE');
  END IF;
  SELECT count(*) INTO v_count FROM public.bookings
  WHERE date = p_date AND slot_start_time < p_end AND slot_end_time > p_start
    AND status IN ('CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'NO_SHOW');
  IF v_count >= p_capacity THEN
    RETURN jsonb_build_object('ok', false, 'error', 'SLOT_FULL', 'booked_count', v_count);
  END IF;
  INSERT INTO public.bookings (patient_name, patient_phone, date, slot_start_time, slot_end_time, source, status)
  VALUES (p_name, p_phone, p_date, p_start, p_end, p_source, 'CONFIRMED')
  RETURNING * INTO v_row;
  RETURN jsonb_build_object('ok', true, 'booking', to_jsonb(v_row), 'booked_count', v_count + 1);
END;
$$;

-- Atomic move: checks capacity on the new slot, then frees the old one by moving the row.
CREATE FUNCTION public.clinic_move(p_id uuid, p_date date, p_start text, p_end text, p_capacity integer)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_count integer;
  v_row public.bookings;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('clinic-day|' || p_date::text, 0));
  SELECT * INTO v_row FROM public.bookings WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  END IF;
  IF v_row.status NOT IN ('CONFIRMED', 'PENDING_RESCHEDULE') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_MOVABLE', 'status', v_row.status);
  END IF;
  IF v_row.date = p_date AND v_row.slot_start_time = p_start AND v_row.status = 'CONFIRMED' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'SAME_SLOT');
  END IF;
  SELECT count(*) INTO v_count FROM public.bookings
  WHERE id <> p_id AND date = p_date AND slot_start_time < p_end AND slot_end_time > p_start
    AND status IN ('CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'NO_SHOW');
  IF v_count >= p_capacity THEN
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

-- Status change: re-activating a cancelled / pending booking re-checks capacity.
CREATE FUNCTION public.clinic_set_status(p_id uuid, p_status text, p_capacity integer)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_count integer;
  v_row public.bookings;
BEGIN
  SELECT * INTO v_row FROM public.bookings WHERE id = p_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('clinic-day|' || v_row.date::text, 0));
  SELECT * INTO v_row FROM public.bookings WHERE id = p_id FOR UPDATE;
  IF p_status IN ('CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'NO_SHOW')
     AND v_row.status IN ('CANCELLED', 'PENDING_RESCHEDULE') THEN
    SELECT count(*) INTO v_count FROM public.bookings
    WHERE id <> p_id AND date = v_row.date
      AND slot_start_time < v_row.slot_end_time AND slot_end_time > v_row.slot_start_time
      AND status IN ('CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'NO_SHOW');
    IF v_count >= p_capacity THEN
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

REVOKE EXECUTE ON FUNCTION public.clinic_book(text, text, date, text, text, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.clinic_move(uuid, date, text, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.clinic_set_status(uuid, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clinic_book(text, text, date, text, text, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.clinic_move(uuid, date, text, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.clinic_set_status(uuid, text, integer) TO service_role;

-- Seed data
INSERT INTO public.clinic_settings (id, name, doctor_name, slot_duration_mins, max_patients_per_slot, booking_window_days, timezone)
VALUES (1, 'City Care Clinic', 'Dr. Sharma', 30, 3, 7, 'Asia/Kolkata');

INSERT INTO public.weekly_schedules (day_of_week, is_open, shifts_json) VALUES
  (0, true, '[{"label":"Morning","start":"10:00","end":"13:00","enabled":true},{"label":"Evening","start":"17:00","end":"20:00","enabled":true}]'),
  (1, true, '[{"label":"Morning","start":"10:00","end":"13:00","enabled":true},{"label":"Evening","start":"17:00","end":"20:00","enabled":true}]'),
  (2, true, '[{"label":"Morning","start":"10:00","end":"13:00","enabled":true},{"label":"Evening","start":"17:00","end":"20:00","enabled":true}]'),
  (3, true, '[{"label":"Morning","start":"10:00","end":"13:00","enabled":true},{"label":"Evening","start":"17:00","end":"20:00","enabled":true}]'),
  (4, true, '[{"label":"Morning","start":"10:00","end":"13:00","enabled":true},{"label":"Evening","start":"17:00","end":"20:00","enabled":true}]'),
  (5, true, '[{"label":"Morning","start":"10:00","end":"13:00","enabled":true},{"label":"Evening","start":"17:00","end":"20:00","enabled":true}]'),
  (6, true, '[{"label":"Morning","start":"10:00","end":"13:00","enabled":true},{"label":"Evening","start":"17:00","end":"20:00","enabled":true}]');

INSERT INTO public.patients (phone, name) VALUES
  ('+91-9876543210', 'Rahul Verma'),
  ('+91-9876500001', 'Priya Nair');

INSERT INTO public.bookings (patient_name, patient_phone, date, slot_start_time, slot_end_time, source, status) VALUES
  ('Anita Desai', '+91-9820011223', (now() AT TIME ZONE 'Asia/Kolkata')::date, '10:30', '11:00', 'WALK_IN', 'CHECKED_IN'),
  ('Rahul Verma', '+91-9876543210', (now() AT TIME ZONE 'Asia/Kolkata')::date, '11:30', '12:00', 'AI_WHATSAPP', 'CONFIRMED'),
  ('Vikram Singh', '+91-9811144556', (now() AT TIME ZONE 'Asia/Kolkata')::date, '17:30', '18:00', 'AI_WHATSAPP', 'CONFIRMED'),
  ('Priya Nair', '+91-9876500001', (now() AT TIME ZONE 'Asia/Kolkata')::date, '17:30', '18:00', 'AI_WHATSAPP', 'CONFIRMED');
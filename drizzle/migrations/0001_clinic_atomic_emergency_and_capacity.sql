ALTER TABLE public.emergency_events ADD COLUMN blocked_ranges jsonb NOT NULL DEFAULT '[]'::jsonb;

UPDATE public.emergency_events e
SET blocked_ranges = COALESCE((
  SELECT jsonb_agg(jsonb_build_object('start', s, 'end', to_char(s::time + interval '30 minutes', 'HH24:MI')))
  FROM jsonb_array_elements_text(e.blocked_slots) s
), '[]'::jsonb);

DROP FUNCTION public.clinic_book(text, text, date, text, text, integer, text);
DROP FUNCTION public.clinic_move(uuid, date, text, text, integer);
DROP FUNCTION public.clinic_set_status(uuid, text, integer);

CREATE FUNCTION public.clinic_slot_blocked(p_date date, p_start text, p_end text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.emergency_events e
    WHERE e.date = p_date AND e.is_active
      AND (e.scope = 'FULL_DAY' OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(e.blocked_ranges) r
        WHERE r->>'start' < p_end AND r->>'end' > p_start
      ))
  );
$$;

CREATE FUNCTION public.clinic_book(p_name text, p_phone text, p_date date, p_start text, p_end text, p_source text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_count integer;
  v_capacity integer;
  v_row public.bookings;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('clinic-day|' || p_date::text, 0));
  SELECT max_patients_per_slot INTO v_capacity FROM public.clinic_settings WHERE id = 1;
  IF public.clinic_slot_blocked(p_date, p_start, p_end) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'SLOT_BLOCKED');
  END IF;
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
  IF v_count >= v_capacity THEN
    RETURN jsonb_build_object('ok', false, 'error', 'SLOT_FULL', 'booked_count', v_count);
  END IF;
  INSERT INTO public.bookings (patient_name, patient_phone, date, slot_start_time, slot_end_time, source, status)
  VALUES (p_name, p_phone, p_date, p_start, p_end, p_source, 'CONFIRMED')
  RETURNING * INTO v_row;
  RETURN jsonb_build_object('ok', true, 'booking', to_jsonb(v_row), 'booked_count', v_count + 1);
END;
$$;

CREATE FUNCTION public.clinic_move(p_id uuid, p_date date, p_start text, p_end text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_count integer;
  v_capacity integer;
  v_row public.bookings;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('clinic-day|' || p_date::text, 0));
  SELECT max_patients_per_slot INTO v_capacity FROM public.clinic_settings WHERE id = 1;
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
  IF public.clinic_slot_blocked(p_date, p_start, p_end) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'SLOT_BLOCKED');
  END IF;
  SELECT count(*) INTO v_count FROM public.bookings
  WHERE id <> p_id AND date = p_date AND slot_start_time < p_end AND slot_end_time > p_start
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

CREATE FUNCTION public.clinic_set_status(p_id uuid, p_status text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_count integer;
  v_capacity integer;
  v_row public.bookings;
BEGIN
  SELECT * INTO v_row FROM public.bookings WHERE id = p_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('clinic-day|' || v_row.date::text, 0));
  SELECT max_patients_per_slot INTO v_capacity FROM public.clinic_settings WHERE id = 1;
  SELECT * INTO v_row FROM public.bookings WHERE id = p_id FOR UPDATE;
  IF p_status IN ('CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'NO_SHOW')
     AND v_row.status IN ('CANCELLED', 'PENDING_RESCHEDULE') THEN
    IF public.clinic_slot_blocked(v_row.date, v_row.slot_start_time, v_row.slot_end_time) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'SLOT_BLOCKED');
    END IF;
    SELECT count(*) INTO v_count FROM public.bookings
    WHERE id <> p_id AND date = v_row.date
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

-- Blocks the ranges and marks every affected booking under the same day lock bookings use.
CREATE FUNCTION public.clinic_trigger_emergency(p_date date, p_scope text, p_ranges jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_id uuid;
  v_affected jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('clinic-day|' || p_date::text, 0));
  INSERT INTO public.emergency_events (date, scope, blocked_slots, blocked_ranges, reason)
  VALUES (
    p_date, p_scope,
    COALESCE((SELECT jsonb_agg(r->>'start') FROM jsonb_array_elements(p_ranges) r), '[]'::jsonb),
    p_ranges, p_reason
  ) RETURNING id INTO v_id;
  WITH upd AS (
    UPDATE public.bookings b SET
      status = 'PENDING_RESCHEDULE', emergency_event_id = v_id, emergency_response = 'PENDING', updated_at = now()
    WHERE b.date = p_date AND b.status IN ('CONFIRMED', 'CHECKED_IN')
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

REVOKE EXECUTE ON FUNCTION public.clinic_slot_blocked(date, text, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.clinic_book(text, text, date, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.clinic_move(uuid, date, text, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.clinic_set_status(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.clinic_trigger_emergency(date, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clinic_slot_blocked(date, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.clinic_book(text, text, date, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.clinic_move(uuid, date, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.clinic_set_status(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.clinic_trigger_emergency(date, text, jsonb, text) TO service_role;
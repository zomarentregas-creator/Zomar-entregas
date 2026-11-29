-- Rastreio ao vivo: destino geocodificado + última posição do entregador.
-- Tabela privada: só se escreve por funções do servidor, com validação.
CREATE TABLE IF NOT EXISTS public.delivery_geo (
  delivery_id  uuid PRIMARY KEY REFERENCES public.deliveries(id) ON DELETE CASCADE,
  dest_lat     double precision,
  dest_lng     double precision,
  cur_lat      double precision,
  cur_lng      double precision,
  cur_accuracy real,
  cur_heading  real,
  cur_speed    real,
  cur_at       timestamptz
);
ALTER TABLE public.delivery_geo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.delivery_geo FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.delivery_geo TO authenticated;

DROP POLICY IF EXISTS delivery_geo_select ON public.delivery_geo;
CREATE POLICY delivery_geo_select ON public.delivery_geo
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR EXISTS (SELECT 1 FROM public.deliveries d
                WHERE d.id = delivery_geo.delivery_id
                  AND (d.entrepreneur_id = (SELECT auth.uid()) OR d.deliverer_id = (SELECT auth.uid())))
  );

-- O dono define o destino (geocodificado no navegador, uma vez)
CREATE OR REPLACE FUNCTION public.set_delivery_destination(
  p_delivery_id uuid, p_lat double precision, p_lng double precision)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE d record;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Não autorizado.');
  END IF;
  IF p_lat IS NULL OR p_lng IS NULL
     OR NOT (p_lat BETWEEN -27.5 AND -10 AND p_lng BETWEEN 30 AND 41.5) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Coordenadas inválidas.');
  END IF;
  SELECT entrepreneur_id, current_status INTO d FROM public.deliveries WHERE id = p_delivery_id;
  IF NOT FOUND OR d.entrepreneur_id <> auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sem permissão.');
  END IF;
  IF d.current_status IN ('completed', 'cancelled') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Entrega encerrada.');
  END IF;
  INSERT INTO public.delivery_geo (delivery_id, dest_lat, dest_lng)
  VALUES (p_delivery_id, p_lat, p_lng)
  ON CONFLICT (delivery_id) DO UPDATE SET dest_lat = EXCLUDED.dest_lat, dest_lng = EXCLUDED.dest_lng;
  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION public.set_delivery_destination(uuid, double precision, double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_delivery_destination(uuid, double precision, double precision) TO authenticated;

-- O entregador atribuído actualiza a posição enquanto a entrega está em curso
CREATE OR REPLACE FUNCTION public.update_delivery_location(
  p_delivery_id uuid, p_lat double precision, p_lng double precision,
  p_accuracy real DEFAULT NULL, p_heading real DEFAULT NULL, p_speed real DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE d record; v_last timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Não autorizado.');
  END IF;
  IF p_lat IS NULL OR p_lng IS NULL
     OR NOT (p_lat BETWEEN -27.5 AND -10 AND p_lng BETWEEN 30 AND 41.5) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Coordenadas inválidas.');
  END IF;
  SELECT deliverer_id, current_status INTO d FROM public.deliveries WHERE id = p_delivery_id;
  IF NOT FOUND OR d.deliverer_id IS DISTINCT FROM auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sem permissão.');
  END IF;
  IF d.current_status <> 'in_progress' THEN
    RETURN jsonb_build_object('success', false, 'error', 'A entrega não está em curso.');
  END IF;

  SELECT cur_at INTO v_last FROM public.delivery_geo WHERE delivery_id = p_delivery_id;
  IF v_last IS NOT NULL AND v_last > now() - interval '4 seconds' THEN
    RETURN jsonb_build_object('success', true, 'throttled', true);
  END IF;

  INSERT INTO public.delivery_geo (delivery_id, cur_lat, cur_lng, cur_accuracy, cur_heading, cur_speed, cur_at)
  VALUES (p_delivery_id, p_lat, p_lng,
          CASE WHEN p_accuracy BETWEEN 0 AND 100000 THEN p_accuracy END,
          CASE WHEN p_heading  BETWEEN 0 AND 360    THEN p_heading  END,
          CASE WHEN p_speed    BETWEEN 0 AND 100    THEN p_speed    END,
          now())
  ON CONFLICT (delivery_id) DO UPDATE
    SET cur_lat = EXCLUDED.cur_lat, cur_lng = EXCLUDED.cur_lng,
        cur_accuracy = EXCLUDED.cur_accuracy, cur_heading = EXCLUDED.cur_heading,
        cur_speed = EXCLUDED.cur_speed, cur_at = EXCLUDED.cur_at;
  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION public.update_delivery_location(uuid, double precision, double precision, real, real, real) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_delivery_location(uuid, double precision, double precision, real, real, real) TO authenticated;

-- A posição deixa de existir assim que a entrega sai de "em curso"
CREATE OR REPLACE FUNCTION public.clear_delivery_geo()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.current_status IN ('completed', 'cancelled') THEN
    DELETE FROM public.delivery_geo WHERE delivery_id = NEW.id;
  ELSIF NEW.current_status <> 'in_progress' THEN
    UPDATE public.delivery_geo
       SET cur_lat = NULL, cur_lng = NULL, cur_accuracy = NULL,
           cur_heading = NULL, cur_speed = NULL, cur_at = NULL
     WHERE delivery_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.clear_delivery_geo() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_clear_delivery_geo ON public.deliveries;
CREATE TRIGGER trg_clear_delivery_geo
  AFTER UPDATE OF current_status ON public.deliveries
  FOR EACH ROW
  WHEN (OLD.current_status IS DISTINCT FROM NEW.current_status)
  EXECUTE FUNCTION public.clear_delivery_geo();

-- Consulta pública: acrescenta posição (arredondada ~11 m) e ETA, só em curso
CREATE OR REPLACE FUNCTION public.track_delivery(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  d record;
  g record;
  v_name text;
  v_cps jsonb;
  v_loc jsonb;
  v_km double precision;
  v_a double precision;
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_hdr jsonb;
  v_ip text;
  v_key text;
  v_fails int;
  v_max constant int := 30;
  v_window constant interval := interval '10 minutes';
BEGIN
  BEGIN
    v_hdr := nullif(current_setting('request.headers', true), '')::jsonb;
  EXCEPTION WHEN OTHERS THEN
    v_hdr := NULL;
  END;
  v_ip := coalesce(
    nullif(btrim(v_hdr->>'cf-connecting-ip'), ''),
    nullif(btrim(regexp_replace(coalesce(v_hdr->>'x-forwarded-for', ''), '^.*,', '')), ''),
    'desconhecido');
  v_key := encode(extensions.digest(v_ip, 'sha256'), 'hex');

  SELECT fails INTO v_fails FROM public.tracking_attempts
   WHERE client_hash = v_key AND window_start > now() - v_window;
  IF coalesce(v_fails, 0) >= v_max THEN
    RETURN jsonb_build_object('found', false, 'rate_limited', true);
  END IF;

  SELECT * INTO d FROM public.deliveries WHERE tracking_code = v_code;
  IF NOT FOUND THEN
    INSERT INTO public.tracking_attempts (client_hash, window_start, fails)
    VALUES (v_key, now(), 1)
    ON CONFLICT (client_hash) DO UPDATE
      SET fails = CASE WHEN public.tracking_attempts.window_start > now() - v_window
                       THEN public.tracking_attempts.fails + 1 ELSE 1 END,
          window_start = CASE WHEN public.tracking_attempts.window_start > now() - v_window
                              THEN public.tracking_attempts.window_start ELSE now() END;
    DELETE FROM public.tracking_attempts WHERE window_start < now() - interval '1 day';
    RETURN jsonb_build_object('found', false);
  END IF;

  IF d.deliverer_id IS NOT NULL THEN
    SELECT split_part(btrim(full_name), ' ', 1) INTO v_name FROM public.profiles WHERE user_id = d.deliverer_id;
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('status', c.status, 'description', c.description, 'at', c.created_at)
                            ORDER BY c.created_at), '[]'::jsonb)
    INTO v_cps FROM public.delivery_checkpoints c WHERE c.delivery_id = d.id;

  -- posição ao vivo (só enquanto em curso e recente)
  SELECT * INTO g FROM public.delivery_geo WHERE delivery_id = d.id;
  IF d.current_status = 'in_progress' AND g.cur_lat IS NOT NULL
     AND g.cur_at > now() - interval '10 minutes' THEN
    v_loc := jsonb_build_object(
      'lat', round(g.cur_lat::numeric, 4),
      'lng', round(g.cur_lng::numeric, 4),
      'updated_at', g.cur_at);
    IF g.dest_lat IS NOT NULL AND g.dest_lng IS NOT NULL THEN
      v_a := power(sin(radians(g.dest_lat - g.cur_lat) / 2), 2)
           + cos(radians(g.cur_lat)) * cos(radians(g.dest_lat))
             * power(sin(radians(g.dest_lng - g.cur_lng) / 2), 2);
      v_km := 2 * 6371 * asin(sqrt(least(1, v_a)));
      v_loc := v_loc || jsonb_build_object(
        'distance_km', round(v_km::numeric, 1),
        -- linha recta x1,35 (ruas) a ~22 km/h (trânsito urbano)
        'eta_minutes', greatest(1, ceil(v_km * 1.35 / 22 * 60)::int));
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'found', true,
    'status', d.current_status,
    'item_type', d.item_type,
    'origin_area', btrim(regexp_replace(d.origin_address, '^.*,', '')),
    'destination_area', btrim(regexp_replace(d.destination_address, '^.*,', '')),
    'created_at', d.created_at,
    'picked_up_at', d.picked_up_at,
    'delivered_at', coalesce(d.delivered_at, d.completed_at),
    'scheduled_at', d.scheduled_at,
    'deliverer_first_name', nullif(v_name, ''),
    'checkpoints', v_cps,
    'location', v_loc);
END;
$function$;

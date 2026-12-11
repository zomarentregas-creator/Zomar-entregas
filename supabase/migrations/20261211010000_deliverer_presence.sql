-- Entregadores online + mais próximos (parte 1: só informação, sem seleção).
-- "Online" = o entregador ligou o botão e a app enviou a posição há menos de 3 minutos.
-- A posição fica guardada arredondada (~110 m), nunca é lida directamente pelos clientes:
-- só estas funções, que devolvem distâncias arredondadas e limitam as consultas.

CREATE TABLE IF NOT EXISTS public.deliverer_presence (
  user_id    uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  lat        double precision NOT NULL,
  lng        double precision NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.deliverer_presence ENABLE ROW LEVEL SECURITY;  -- sem políticas: só via funções

CREATE TABLE IF NOT EXISTS public.nearby_query_log (
  user_id uuid NOT NULL,
  at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS nearby_query_log_idx ON public.nearby_query_log (user_id, at DESC);
ALTER TABLE public.nearby_query_log ENABLE ROW LEVEL SECURITY;

-- Entregador liga/desliga o "online" e envia a posição (batimento de ~60 s)
CREATE OR REPLACE FUNCTION public.set_my_presence(
  p_online boolean, p_lat double precision DEFAULT NULL, p_lng double precision DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_last timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Não autorizado.');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE user_id = v_uid AND role = 'deliverer' AND status = 'ativo') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Apenas entregadores activos.');
  END IF;

  IF NOT COALESCE(p_online, false) THEN
    UPDATE public.delivery_persons SET available = false, updated_at = now() WHERE user_id = v_uid;
    DELETE FROM public.deliverer_presence WHERE user_id = v_uid;
    RETURN jsonb_build_object('success', true, 'online', false);
  END IF;

  IF p_lat IS NULL OR p_lng IS NULL
     OR p_lat < -27 OR p_lat > -10 OR p_lng < 30 OR p_lng > 41 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Localização inválida.');
  END IF;

  SELECT updated_at INTO v_last FROM public.deliverer_presence WHERE user_id = v_uid;
  IF v_last IS NOT NULL AND v_last > now() - interval '15 seconds' THEN
    RETURN jsonb_build_object('success', true, 'online', true, 'throttled', true);
  END IF;

  UPDATE public.delivery_persons SET available = true, updated_at = now() WHERE user_id = v_uid;
  INSERT INTO public.deliverer_presence (user_id, lat, lng, updated_at)
  VALUES (v_uid, round(p_lat::numeric, 3), round(p_lng::numeric, 3), now())
  ON CONFLICT (user_id) DO UPDATE
    SET lat = EXCLUDED.lat, lng = EXCLUDED.lng, updated_at = now();
  RETURN jsonb_build_object('success', true, 'online', true);
END $$;
REVOKE ALL ON FUNCTION public.set_my_presence(boolean, double precision, double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_my_presence(boolean, double precision, double precision) TO authenticated;

-- Quantos entregadores estão online (empreendedores e admin)
CREATE OR REPLACE FUNCTION public.online_deliverers_count()
RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_uid uuid := auth.uid(); v_n integer;
BEGIN
  IF v_uid IS NULL THEN RETURN 0; END IF;
  IF NOT (public.is_admin() OR EXISTS (SELECT 1 FROM public.profiles WHERE user_id = v_uid AND role = 'entrepreneur')) THEN
    RETURN 0;
  END IF;
  SELECT count(*) INTO v_n
  FROM public.deliverer_presence p
  JOIN public.profiles pr ON pr.user_id = p.user_id AND pr.role = 'deliverer' AND pr.status = 'ativo'
  WHERE p.updated_at > now() - interval '3 minutes';
  RETURN v_n;
END $$;
REVOKE ALL ON FUNCTION public.online_deliverers_count() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.online_deliverers_count() TO authenticated;

-- Entregadores online perto de um ponto (sem coordenadas; distância arredondada para cima a 0,5 km)
CREATE OR REPLACE FUNCTION public.nearby_deliverers(
  p_lat double precision, p_lng double precision, p_radius_km numeric DEFAULT 5)
RETURNS TABLE (
  deliverer_id uuid, first_name text, vehicle_type text, distance_km numeric,
  rating_avg numeric, rating_count integer, deliveries_done integer, verified boolean, busy boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_radius numeric := LEAST(GREATEST(COALESCE(p_radius_km, 5), 1), 15);
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Não autorizado.' USING ERRCODE = '42501'; END IF;
  IF NOT (public.is_admin() OR EXISTS (SELECT 1 FROM public.profiles WHERE user_id = v_uid AND role = 'entrepreneur')) THEN
    RAISE EXCEPTION 'Apenas empreendedores.' USING ERRCODE = '42501';
  END IF;
  IF p_lat IS NULL OR p_lng IS NULL OR p_lat < -27 OR p_lat > -10 OR p_lng < 30 OR p_lng > 41 THEN
    RAISE EXCEPTION 'Localização inválida.' USING ERRCODE = '22023';
  END IF;

  -- Limite de consultas: impede triangular um entregador com muitas consultas de pontos diferentes
  DELETE FROM public.nearby_query_log WHERE user_id = v_uid AND at < now() - interval '1 hour';
  IF (SELECT count(*) FROM public.nearby_query_log WHERE user_id = v_uid) >= 40 THEN
    RAISE EXCEPTION 'RATE_LIMIT_NEARBY' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.nearby_query_log (user_id) VALUES (v_uid);

  RETURN QUERY
  SELECT s.uid, s.fname, s.vehicle, ceil(s.d * 2) / 2, s.r_avg, s.r_cnt, s.done, s.verified, s.busy
  FROM (
    SELECT p.user_id AS uid,
           NULLIF(split_part(btrim(pr.full_name), ' ', 1), '') AS fname,
           dp.vehicle_type AS vehicle,
           (6371 * 2 * asin(sqrt(
              power(sin(radians(p.lat - p_lat) / 2), 2) +
              cos(radians(p_lat)) * cos(radians(p.lat)) * power(sin(radians(p.lng - p_lng) / 2), 2)
           )))::numeric AS d,
           (SELECT round(avg(r.stars)::numeric, 1) FROM public.delivery_ratings r WHERE r.deliverer_id = p.user_id) AS r_avg,
           (SELECT count(*)::integer FROM public.delivery_ratings r WHERE r.deliverer_id = p.user_id) AS r_cnt,
           (SELECT count(*)::integer FROM public.deliveries d2 WHERE d2.deliverer_id = p.user_id AND d2.current_status = 'completed') AS done,
           COALESCE(dp.document_verified, false) AS verified,
           EXISTS (SELECT 1 FROM public.deliveries d3 WHERE d3.deliverer_id = p.user_id AND d3.current_status IN ('accepted', 'in_progress')) AS busy
    FROM public.deliverer_presence p
    JOIN public.profiles pr ON pr.user_id = p.user_id AND pr.role = 'deliverer' AND pr.status = 'ativo'
    LEFT JOIN public.delivery_persons dp ON dp.user_id = p.user_id
    WHERE p.updated_at > now() - interval '3 minutes'
  ) s
  WHERE s.d <= v_radius
  ORDER BY s.d ASC
  LIMIT 10;
END $$;
REVOKE ALL ON FUNCTION public.nearby_deliverers(double precision, double precision, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nearby_deliverers(double precision, double precision, numeric) TO authenticated;

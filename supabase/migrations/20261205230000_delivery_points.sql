-- Coordenadas reais da recolha e da entrega (escolhidas nas sugestões de endereço ou "a minha localização").
ALTER TABLE public.delivery_geo
  ADD COLUMN IF NOT EXISTS origin_lat double precision,
  ADD COLUMN IF NOT EXISTS origin_lng double precision;

CREATE OR REPLACE FUNCTION public.set_delivery_points(
  p_delivery_id uuid,
  p_origin_lat double precision DEFAULT NULL, p_origin_lng double precision DEFAULT NULL,
  p_dest_lat double precision DEFAULT NULL,   p_dest_lng double precision DEFAULT NULL)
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
  IF (p_origin_lat IS NOT NULL AND NOT (p_origin_lat BETWEEN -27.5 AND -10 AND p_origin_lng BETWEEN 30 AND 41.5))
     OR (p_dest_lat IS NOT NULL AND NOT (p_dest_lat BETWEEN -27.5 AND -10 AND p_dest_lng BETWEEN 30 AND 41.5)) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Coordenadas inválidas.');
  END IF;
  SELECT entrepreneur_id, current_status INTO d FROM public.deliveries WHERE id = p_delivery_id;
  IF NOT FOUND OR d.entrepreneur_id <> auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sem permissão.');
  END IF;
  IF d.current_status IN ('completed', 'cancelled') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Entrega encerrada.');
  END IF;
  INSERT INTO public.delivery_geo (delivery_id, origin_lat, origin_lng, dest_lat, dest_lng)
  VALUES (p_delivery_id, p_origin_lat, p_origin_lng, p_dest_lat, p_dest_lng)
  ON CONFLICT (delivery_id) DO UPDATE SET
    origin_lat = COALESCE(EXCLUDED.origin_lat, public.delivery_geo.origin_lat),
    origin_lng = COALESCE(EXCLUDED.origin_lng, public.delivery_geo.origin_lng),
    dest_lat   = COALESCE(EXCLUDED.dest_lat,   public.delivery_geo.dest_lat),
    dest_lng   = COALESCE(EXCLUDED.dest_lng,   public.delivery_geo.dest_lng);
  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION public.set_delivery_points(uuid, double precision, double precision, double precision, double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_delivery_points(uuid, double precision, double precision, double precision, double precision) TO authenticated;

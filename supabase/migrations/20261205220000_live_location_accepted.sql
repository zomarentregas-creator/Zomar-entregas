-- Localização em tempo real também na ida à recolha (estado 'accepted'), não só após a recolha.
-- A consulta pública (track_delivery) continua a mostrar a posição só em 'in_progress'.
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
  IF d.current_status NOT IN ('accepted', 'in_progress') THEN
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

-- A posição só é limpa quando a entrega deixa de estar atribuída/em curso
CREATE OR REPLACE FUNCTION public.clear_delivery_geo()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.current_status IN ('completed', 'cancelled') THEN
    DELETE FROM public.delivery_geo WHERE delivery_id = NEW.id;
  ELSIF NEW.current_status NOT IN ('accepted', 'in_progress') THEN
    UPDATE public.delivery_geo
       SET cur_lat = NULL, cur_lng = NULL, cur_accuracy = NULL,
           cur_heading = NULL, cur_speed = NULL, cur_at = NULL
     WHERE delivery_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.clear_delivery_geo() FROM PUBLIC, anon, authenticated;

-- Atualizações em tempo real da posição para o dono/entregador (RLS aplica-se)
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'delivery_geo') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.delivery_geo;
  END IF;
END $$;

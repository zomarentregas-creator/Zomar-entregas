-- Pontuação de entregadores por qualidade (0–10) — avaliações dos clientes, actividade e problemas.
-- A pontuação é guardada em profiles.trust_score (já mostrada no dashboard/perfil) e só o servidor a altera.

CREATE TABLE IF NOT EXISTS public.delivery_ratings (
  delivery_id     uuid PRIMARY KEY REFERENCES public.deliveries(id) ON DELETE CASCADE,
  deliverer_id    uuid NOT NULL,
  entrepreneur_id uuid NOT NULL,
  stars           smallint NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment         text CHECK (comment IS NULL OR char_length(comment) <= 300),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS delivery_ratings_deliverer_idx ON public.delivery_ratings (deliverer_id);

ALTER TABLE public.delivery_ratings ENABLE ROW LEVEL SECURITY;
-- Leitura: as duas partes e o admin. Escrita: só via rate_delivery().
CREATE POLICY delivery_ratings_select ON public.delivery_ratings FOR SELECT TO authenticated
  USING (entrepreneur_id = (SELECT auth.uid()) OR deliverer_id = (SELECT auth.uid()) OR public.is_admin());
REVOKE ALL ON public.delivery_ratings FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.delivery_ratings FROM authenticated;
GRANT SELECT ON public.delivery_ratings TO authenticated;

-- Fórmula (0–10):
--   avaliações  = 0.7 × média bayesiana das estrelas (×2), prior 7.15 com peso 3  → novo entregador começa em ≈5.0
--   actividade  = até 3 pontos, linear até 40 entregas concluídas
--   problemas   = menos até 3 pontos, proporcional a problemas/(concluídas+problemas)
CREATE OR REPLACE FUNCTION public.compute_deliverer_score(p_user uuid)
RETURNS numeric LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_done int; v_prob int; v_n int; v_sum numeric; v_rating numeric; v_act numeric; v_pen numeric;
BEGIN
  SELECT count(*) FILTER (WHERE current_status = 'completed'),
         count(*) FILTER (WHERE current_status = 'problem')
    INTO v_done, v_prob FROM public.deliveries WHERE deliverer_id = p_user;
  SELECT count(*), COALESCE(sum(stars) * 2, 0) INTO v_n, v_sum
    FROM public.delivery_ratings WHERE deliverer_id = p_user;
  v_rating := 0.7 * ((v_sum + 7.15 * 3) / (v_n + 3));
  v_act    := 3 * LEAST(v_done, 40) / 40.0;
  v_pen    := CASE WHEN v_done + v_prob = 0 THEN 0 ELSE 3 * v_prob::numeric / (v_done + v_prob) END;
  RETURN round(GREATEST(0, LEAST(10, v_rating + v_act - v_pen)), 1);
END $$;
REVOKE ALL ON FUNCTION public.compute_deliverer_score(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.refresh_deliverer_score(p_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v numeric;
BEGIN
  IF p_user IS NULL THEN RETURN; END IF;
  v := public.compute_deliverer_score(p_user);
  UPDATE public.profiles SET trust_score = v WHERE user_id = p_user AND role = 'deliverer';
  UPDATE public.delivery_persons SET trust_score = v WHERE user_id = p_user;
END $$;
REVOKE ALL ON FUNCTION public.refresh_deliverer_score(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.trg_refresh_score_from_delivery()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.current_status IN ('completed', 'problem') AND NEW.current_status IS DISTINCT FROM OLD.current_status THEN
    PERFORM public.refresh_deliverer_score(NEW.deliverer_id);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.trg_refresh_score_from_delivery() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_score_from_delivery ON public.deliveries;
CREATE TRIGGER trg_score_from_delivery AFTER UPDATE OF current_status ON public.deliveries
  FOR EACH ROW EXECUTE FUNCTION public.trg_refresh_score_from_delivery();

CREATE OR REPLACE FUNCTION public.trg_refresh_score_from_rating()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.refresh_deliverer_score(NEW.deliverer_id);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.trg_refresh_score_from_rating() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_score_from_rating ON public.delivery_ratings;
CREATE TRIGGER trg_score_from_rating AFTER INSERT ON public.delivery_ratings
  FOR EACH ROW EXECUTE FUNCTION public.trg_refresh_score_from_rating();

-- O empreendedor avalia uma entrega concluída (uma vez).
CREATE OR REPLACE FUNCTION public.rate_delivery(p_delivery uuid, p_stars int, p_comment text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d record;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sessão inválida.' USING ERRCODE = '42501'; END IF;
  IF p_stars IS NULL OR p_stars < 1 OR p_stars > 5 THEN RAISE EXCEPTION 'Avaliação deve ser de 1 a 5.'; END IF;
  SELECT id, entrepreneur_id, deliverer_id, current_status INTO d FROM public.deliveries WHERE id = p_delivery;
  IF NOT FOUND OR d.entrepreneur_id <> auth.uid() THEN RAISE EXCEPTION 'Entrega não encontrada.' USING ERRCODE = '42501'; END IF;
  IF d.current_status <> 'completed' OR d.deliverer_id IS NULL THEN RAISE EXCEPTION 'Só podes avaliar entregas concluídas.'; END IF;
  IF EXISTS (SELECT 1 FROM public.delivery_ratings WHERE delivery_id = p_delivery) THEN
    RAISE EXCEPTION 'Esta entrega já foi avaliada.';
  END IF;
  INSERT INTO public.delivery_ratings (delivery_id, deliverer_id, entrepreneur_id, stars, comment)
    VALUES (p_delivery, d.deliverer_id, d.entrepreneur_id, p_stars, NULLIF(btrim(p_comment), ''));
  INSERT INTO public.notifications (user_id, type, title, message)
    VALUES (d.deliverer_id, 'info', 'Nova avaliação', 'Recebeste ' || p_stars || ' de 5 estrelas numa entrega.');
END $$;
REVOKE ALL ON FUNCTION public.rate_delivery(uuid, int, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rate_delivery(uuid, int, text) TO authenticated;

-- Resumo para o dashboard do entregador.
CREATE OR REPLACE FUNCTION public.my_deliverer_stats()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'score',      COALESCE((SELECT trust_score FROM public.profiles WHERE user_id = auth.uid()), 5),
    'completed',  (SELECT count(*) FROM public.deliveries WHERE deliverer_id = auth.uid() AND current_status = 'completed'),
    'problems',   (SELECT count(*) FROM public.deliveries WHERE deliverer_id = auth.uid() AND current_status = 'problem'),
    'rating_avg', (SELECT round(avg(stars), 1) FROM public.delivery_ratings WHERE deliverer_id = auth.uid()),
    'rating_n',   (SELECT count(*) FROM public.delivery_ratings WHERE deliverer_id = auth.uid())
  ) WHERE auth.uid() IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.my_deliverer_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_deliverer_stats() TO authenticated;

-- Recalcula os entregadores existentes.
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT user_id FROM public.profiles WHERE role = 'deliverer' LOOP
    PERFORM public.refresh_deliverer_score(r.user_id);
  END LOOP;
END $$;

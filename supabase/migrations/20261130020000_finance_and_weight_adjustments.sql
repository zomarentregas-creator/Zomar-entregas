-- Painel financeiro do admin + correcção de peso na recolha

-- ============ A) Resumo financeiro (só admin) ============
CREATE OR REPLACE FUNCTION public.admin_finance_summary(p_days integer DEFAULT 30)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_since timestamptz;
  r jsonb;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas administradores.' USING ERRCODE = '42501';
  END IF;
  v_since := CASE WHEN p_days IS NULL OR p_days <= 0 THEN '-infinity'::timestamptz
                  ELSE now() - make_interval(days => p_days) END;

  SELECT jsonb_build_object(
    'days', p_days,
    -- entradas de dinheiro
    'packs_cash',   COALESCE((SELECT SUM(price) FROM public.credit_purchases WHERE status='confirmed' AND confirmed_at >= v_since),0),
    'packs_count',  (SELECT COUNT(*) FROM public.credit_purchases WHERE status='confirmed' AND confirmed_at >= v_since),
    'plans_cash',   COALESCE((SELECT SUM(price) FROM public.subscriptions WHERE activated_at IS NOT NULL AND activated_at >= v_since),0),
    'plans_count',  (SELECT COUNT(*) FROM public.subscriptions WHERE activated_at IS NOT NULL AND activated_at >= v_since),
    -- entregas concluídas no período
    'completed_count', (SELECT COUNT(*) FROM public.deliveries WHERE current_status='completed' AND COALESCE(completed_at, delivered_at, created_at) >= v_since),
    'fees_from_credit', COALESCE((SELECT SUM(credit_charged) FROM public.deliveries WHERE current_status='completed' AND credit_charged > 0 AND COALESCE(completed_at, delivered_at, created_at) >= v_since),0),
    'earnings_credit',  COALESCE((SELECT SUM(COALESCE(deliverer_earning, round(estimated_value*0.8,2))) FROM public.deliveries WHERE current_status='completed' AND credit_charged > 0 AND COALESCE(completed_at, delivered_at, created_at) >= v_since),0),
    'plan_covered_count', (SELECT COUNT(*) FROM public.deliveries WHERE current_status='completed' AND credit_charged = 0 AND COALESCE(completed_at, delivered_at, created_at) >= v_since),
    'plan_covered_cost',  COALESCE((SELECT SUM(COALESCE(deliverer_earning, round(estimated_value*0.8,2))) FROM public.deliveries WHERE current_status='completed' AND credit_charged = 0 AND COALESCE(completed_at, delivered_at, created_at) >= v_since),0),
    -- levantamentos
    'wd_pending',   COALESCE((SELECT SUM(amount) FROM public.withdrawals WHERE status IN ('pending','approved')),0),
    'wd_paid',      COALESCE((SELECT SUM(amount) FROM public.withdrawals WHERE status='completed' AND COALESCE(completed_at, processed_at, requested_at) >= v_since),0),
    -- responsabilidades (posição actual)
    'client_credit_liability', COALESCE((SELECT SUM(balance) FROM public.delivery_credits),0),
    'deliverer_owed', GREATEST(
        COALESCE((SELECT SUM(COALESCE(deliverer_earning, round(estimated_value*0.8,2))) FROM public.deliveries WHERE current_status='completed' AND deliverer_id IS NOT NULL),0)
        - COALESCE((SELECT SUM(amount) FROM public.withdrawals WHERE status IN ('pending','approved','completed')),0), 0),
    'packs_pending_count', (SELECT COUNT(*) FROM public.credit_purchases WHERE status='pending'),
    'packs_pending_cash',  COALESCE((SELECT SUM(price) FROM public.credit_purchases WHERE status='pending'),0)
  ) INTO r;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION public.admin_finance_summary(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_finance_summary(integer) TO authenticated;

-- ============ B) Correcção de peso ============
CREATE TABLE IF NOT EXISTS public.delivery_weight_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id uuid NOT NULL REFERENCES public.deliveries(id) ON DELETE CASCADE,
  proposed_by uuid NOT NULL,
  old_weight numeric, old_sensitive boolean NOT NULL,
  new_weight numeric NOT NULL CHECK (new_weight > 0),
  new_sensitive boolean NOT NULL,
  old_fee numeric NOT NULL, new_fee numeric NOT NULL,
  reason text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_adjustment_per_delivery
  ON public.delivery_weight_adjustments(delivery_id) WHERE status = 'pending';
ALTER TABLE public.delivery_weight_adjustments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS dwa_select ON public.delivery_weight_adjustments;
CREATE POLICY dwa_select ON public.delivery_weight_adjustments FOR SELECT TO authenticated
USING (public.is_admin() OR EXISTS (
  SELECT 1 FROM public.deliveries d WHERE d.id = delivery_id
    AND (d.entrepreneur_id = (SELECT auth.uid()) OR d.deliverer_id = (SELECT auth.uid()))));
REVOKE INSERT, UPDATE, DELETE ON public.delivery_weight_adjustments FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.propose_weight_adjustment(p_delivery uuid, p_weight numeric, p_sensitive boolean, p_reason text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE d public.deliveries%ROWTYPE; pr public.delivery_pricing%ROWTYPE; v_new numeric; v_old numeric; v_id uuid;
BEGIN
  SELECT * INTO d FROM public.deliveries WHERE id = p_delivery FOR UPDATE;
  IF NOT FOUND OR d.deliverer_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Só o entregador desta entrega pode propor a correcção.' USING ERRCODE='42501';
  END IF;
  IF d.current_status NOT IN ('accepted','in_progress') THEN
    RAISE EXCEPTION 'A correcção só pode ser proposta antes da recolha.' USING ERRCODE='P0001';
  END IF;
  SELECT * INTO pr FROM public.delivery_pricing;
  IF p_weight IS NULL OR p_weight <= 0 OR p_weight > pr.max_kg THEN
    RAISE EXCEPTION 'Peso inválido (máximo % kg).', pr.max_kg USING ERRCODE='P0001';
  END IF;
  v_new := public.compute_delivery_fee(p_weight, COALESCE(p_sensitive,false));
  v_old := COALESCE(d.delivery_fee, 0);
  IF d.weight_kg IS NOT NULL AND v_new = v_old AND COALESCE(p_sensitive,false) = d.is_sensitive THEN
    RAISE EXCEPTION 'A taxa não muda com esse peso.' USING ERRCODE='P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.delivery_weight_adjustments WHERE delivery_id = p_delivery AND status='pending') THEN
    RAISE EXCEPTION 'Já existe uma correcção pendente.' USING ERRCODE='P0001';
  END IF;
  INSERT INTO public.delivery_weight_adjustments(delivery_id, proposed_by, old_weight, old_sensitive, new_weight, new_sensitive, old_fee, new_fee, reason)
  VALUES (p_delivery, auth.uid(), d.weight_kg, d.is_sensitive, p_weight, COALESCE(p_sensitive,false), v_old, v_new, NULLIF(left(btrim(COALESCE(p_reason,'')),300),''))
  RETURNING id INTO v_id;
  INSERT INTO public.notifications(user_id, title, message, type, delivery_id)
  VALUES (d.entrepreneur_id, 'Correcção de peso proposta',
    format('O entregador mediu %s kg (declarado: %s kg). Nova taxa: %s MT (antes %s MT). Aprove ou rejeite nos detalhes da entrega.',
      p_weight, COALESCE(d.weight_kg::text,'—'), v_new, v_old), 'warning', p_delivery);
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.decide_weight_adjustment(p_id uuid, p_approve boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE a public.delivery_weight_adjustments%ROWTYPE; d public.deliveries%ROWTYPE; pr public.delivery_pricing%ROWTYPE;
        v_diff numeric; v_bal numeric; v_charge numeric;
BEGIN
  SELECT * INTO a FROM public.delivery_weight_adjustments WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Correcção não encontrada.' USING ERRCODE='P0001'; END IF;
  SELECT * INTO d FROM public.deliveries WHERE id = a.delivery_id FOR UPDATE;
  IF d.entrepreneur_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Só o dono da entrega pode decidir.' USING ERRCODE='42501';
  END IF;
  IF a.status <> 'pending' THEN RAISE EXCEPTION 'Esta correcção já foi decidida.' USING ERRCODE='P0001'; END IF;

  IF NOT p_approve THEN
    UPDATE public.delivery_weight_adjustments SET status='rejected', decided_at=now() WHERE id = p_id;
    IF d.deliverer_id IS NOT NULL THEN
      INSERT INTO public.notifications(user_id, title, message, type, delivery_id)
      VALUES (d.deliverer_id, 'Correcção de peso rejeitada', 'O empreendedor manteve o peso declarado. Fale com ele ou reporte um problema.', 'info', d.id);
    END IF;
    RETURN jsonb_build_object('status','rejected');
  END IF;

  IF d.current_status NOT IN ('accepted','in_progress') THEN
    RAISE EXCEPTION 'A entrega já foi recolhida ou terminada.' USING ERRCODE='P0001';
  END IF;
  SELECT * INTO pr FROM public.delivery_pricing;
  v_diff := a.new_fee - COALESCE(d.delivery_fee, 0);
  -- só cobra/devolve se a entrega foi paga do saldo
  IF d.credit_charged > 0 THEN
    v_charge := v_diff;
    IF v_charge > 0 THEN
      SELECT balance INTO v_bal FROM public.delivery_credits WHERE user_id = d.entrepreneur_id FOR UPDATE;
      IF COALESCE(v_bal,0) < v_charge THEN
        RAISE EXCEPTION 'Saldo insuficiente para a diferença de % MT. Compre um pacote e aprove de novo.', v_charge USING ERRCODE='P0001';
      END IF;
    END IF;
    IF v_charge <> 0 THEN
      UPDATE public.delivery_credits SET balance = balance - v_charge, updated_at = now() WHERE user_id = d.entrepreneur_id;
      INSERT INTO public.credit_ledger(user_id, delta, reason, delivery_id) VALUES (d.entrepreneur_id, -v_charge, 'adjustment', d.id);
    END IF;
  ELSE
    v_charge := 0;
  END IF;

  UPDATE public.deliveries SET
    weight_kg = a.new_weight, is_sensitive = a.new_sensitive, delivery_fee = a.new_fee,
    deliverer_earning = round(a.new_fee * pr.deliverer_share, 2),
    credit_charged = CASE WHEN d.credit_charged > 0 THEN d.credit_charged + v_charge ELSE 0 END,
    updated_at = now()
  WHERE id = d.id;
  UPDATE public.delivery_weight_adjustments SET status='approved', decided_at=now() WHERE id = p_id;
  IF d.deliverer_id IS NOT NULL THEN
    INSERT INTO public.notifications(user_id, title, message, type, delivery_id)
    VALUES (d.deliverer_id, 'Correcção de peso aprovada', format('Nova taxa %s MT. O seu ganho nesta entrega passa a %s MT.', a.new_fee, round(a.new_fee*pr.deliverer_share,2)), 'success', d.id);
  END IF;
  RETURN jsonb_build_object('status','approved','charged', v_charge);
END $$;

REVOKE ALL ON FUNCTION public.propose_weight_adjustment(uuid,numeric,boolean,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.decide_weight_adjustment(uuid,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.propose_weight_adjustment(uuid,numeric,boolean,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.decide_weight_adjustment(uuid,boolean) TO authenticated;

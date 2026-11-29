-- Planos passam a dar desconto nas taxas; a taxa sai sempre do saldo pré-pago.
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS fee_discount_pct numeric NOT NULL DEFAULT 0
  CHECK (fee_discount_pct >= 0 AND fee_discount_pct <= 30);
UPDATE public.plans SET fee_discount_pct = CASE id WHEN 'plan_basic' THEN 5 WHEN 'plan_professional' THEN 10 WHEN 'plan_enterprise' THEN 10 ELSE 0 END;
UPDATE public.plans SET features = jsonb_build_array('5% de desconto em todas as taxas de entrega','Suporte por e-mail em 24h','Rastreamento básico','Cobertura até 30 000 MZN') WHERE id='plan_basic';
UPDATE public.plans SET features = jsonb_build_array('10% de desconto em todas as taxas de entrega','Suporte prioritário em 12h','Rastreamento em tempo real','Cobertura até 100 000 MZN','API básica') WHERE id='plan_professional';
UPDATE public.plans SET features = jsonb_build_array('10% de desconto em todas as taxas de entrega','Suporte 24/7','Cobertura até 500 000 MZN','API completa','Gestor dedicado') WHERE id='plan_enterprise';

CREATE OR REPLACE FUNCTION public.enforce_delivery_subscription_quota()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  v_sub uuid; v_pct numeric; v_fee numeric; v_charge numeric; v_balance numeric;
BEGIN
  IF NEW.weight_kg IS NULL THEN
    RAISE EXCEPTION 'Indique o peso do produto para calcular a taxa.' USING ERRCODE = 'P0001';
  END IF;
  SELECT s.id, p.fee_discount_pct INTO v_sub, v_pct
    FROM public.subscriptions s LEFT JOIN public.plans p ON p.id = s.plan_id
    WHERE s.user_id = NEW.entrepreneur_id AND s.status IN ('active','trialing')
      AND (s.end_date IS NULL OR s.end_date > now())
    ORDER BY s.created_at DESC LIMIT 1
    FOR UPDATE OF s;
  v_pct := COALESCE(v_pct, 0);
  v_fee := public.compute_delivery_fee(NEW.weight_kg, NEW.is_sensitive);
  v_charge := round(v_fee * (1 - v_pct / 100), 2);
  SELECT balance INTO v_balance FROM public.delivery_credits WHERE user_id = NEW.entrepreneur_id FOR UPDATE;
  IF COALESCE(v_balance, 0) < v_charge THEN
    RAISE EXCEPTION 'Saldo insuficiente: a taxa é % MT e o seu saldo é % MT. Compre um pacote.', v_charge, COALESCE(v_balance, 0)
      USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.delivery_credits SET balance = balance - v_charge, updated_at = now() WHERE user_id = NEW.entrepreneur_id;
  INSERT INTO public.credit_ledger (user_id, delta, reason, delivery_id) VALUES (NEW.entrepreneur_id, -v_charge, 'delivery', NEW.id);
  NEW.credit_charged := v_charge;
  IF v_sub IS NOT NULL THEN
    UPDATE public.subscriptions SET current_usage = COALESCE(current_usage, 0) + 1, updated_at = now() WHERE id = v_sub;
  END IF;
  RETURN NEW;
END;
$function$;

-- Correcção de peso: a diferença respeita o desconto com que a entrega foi cobrada (proporção credit_charged / delivery_fee)
CREATE OR REPLACE FUNCTION public.decide_weight_adjustment(p_id uuid, p_approve boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE a public.delivery_weight_adjustments%ROWTYPE; d public.deliveries%ROWTYPE; pr public.delivery_pricing%ROWTYPE;
        v_bal numeric; v_charge numeric; v_new_charge numeric;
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
  IF d.credit_charged > 0 AND COALESCE(d.delivery_fee, 0) > 0 THEN
    v_new_charge := round(a.new_fee * d.credit_charged / d.delivery_fee, 2);
    v_charge := v_new_charge - d.credit_charged;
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
    v_charge := 0; v_new_charge := COALESCE(d.credit_charged, 0);
  END IF;

  UPDATE public.deliveries SET
    weight_kg = a.new_weight, is_sensitive = a.new_sensitive, delivery_fee = a.new_fee,
    deliverer_earning = round(a.new_fee * pr.deliverer_share, 2),
    credit_charged = v_new_charge,
    updated_at = now()
  WHERE id = d.id;
  UPDATE public.delivery_weight_adjustments SET status='approved', decided_at=now() WHERE id = p_id;
  IF d.deliverer_id IS NOT NULL THEN
    INSERT INTO public.notifications(user_id, title, message, type, delivery_id)
    VALUES (d.deliverer_id, 'Correcção de peso aprovada', format('Nova taxa %s MT. O seu ganho nesta entrega passa a %s MT.', a.new_fee, round(a.new_fee*pr.deliverer_share,2)), 'success', d.id);
  END IF;
  RETURN jsonb_build_object('status','approved','charged', v_charge);
END $$;

-- Bónus de hora de ponta: nas horas de maior procura o cliente paga um extra fixo na taxa
-- e esse extra vai inteiro para o entregador (a comissão da ZOMAR só incide sobre o resto).
-- Hora usada: início da janela (entregas agendadas) ou o momento da criação. Fuso: Africa/Maputo.

ALTER TABLE public.delivery_pricing
  ADD COLUMN IF NOT EXISTS peak_fee numeric(10,2) NOT NULL DEFAULT 50 CHECK (peak_fee >= 0 AND peak_fee <= 500),
  ADD COLUMN IF NOT EXISTS peak_enabled boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS public.peak_windows (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label      text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 40),
  days       smallint[] NOT NULL CHECK (cardinality(days) BETWEEN 1 AND 7 AND days <@ ARRAY[1,2,3,4,5,6,7]::smallint[]),
  start_time time NOT NULL,
  end_time   time NOT NULL,
  CHECK (end_time > start_time)
);
ALTER TABLE public.peak_windows ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS peak_windows_read ON public.peak_windows;
CREATE POLICY peak_windows_read ON public.peak_windows FOR SELECT TO authenticated USING (true);
REVOKE ALL ON public.peak_windows FROM PUBLIC, anon;
GRANT SELECT ON public.peak_windows TO authenticated;

INSERT INTO public.peak_windows (label, days, start_time, end_time)
SELECT v.label, v.days, v.s, v.e FROM (VALUES
  ('Manhã', ARRAY[1,2,3,4,5]::smallint[], '07:00'::time, '09:00'::time),
  ('Tarde', ARRAY[1,2,3,4,5]::smallint[], '16:30'::time, '19:00'::time)
) AS v(label, days, s, e)
WHERE NOT EXISTS (SELECT 1 FROM public.peak_windows);

ALTER TABLE public.deliveries ADD COLUMN IF NOT EXISTS peak_fee numeric(10,2) NOT NULL DEFAULT 0;

-- Extra de hora de ponta numa data/hora
CREATE OR REPLACE FUNCTION public.peak_fee_at(p_at timestamptz)
RETURNS numeric LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE c record; loc timestamp; v_dow int; v_t time;
BEGIN
  SELECT peak_fee, peak_enabled INTO c FROM public.delivery_pricing WHERE id;
  IF NOT FOUND OR NOT c.peak_enabled OR c.peak_fee <= 0 THEN RETURN 0; END IF;
  loc := p_at AT TIME ZONE 'Africa/Maputo';
  v_dow := extract(isodow FROM loc)::int;
  v_t := loc::time;
  IF EXISTS (SELECT 1 FROM public.peak_windows WHERE v_dow = ANY(days) AND v_t >= start_time AND v_t < end_time) THEN
    RETURN c.peak_fee;
  END IF;
  RETURN 0;
END $$;
REVOKE ALL ON FUNCTION public.peak_fee_at(timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.peak_fee_at(timestamptz) TO authenticated;

-- Ganho do entregador: quota normal sobre a taxa sem o extra + 100% do extra
CREATE OR REPLACE FUNCTION public.earning_for_fee(p_fee numeric, p_peak numeric)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT round((p_fee - COALESCE(p_peak, 0)) * deliverer_share + COALESCE(p_peak, 0), 2)
  FROM public.delivery_pricing WHERE id;
$$;
REVOKE ALL ON FUNCTION public.earning_for_fee(numeric, numeric) FROM PUBLIC, anon, authenticated;

-- Taxa gravada na entrega
CREATE OR REPLACE FUNCTION public.set_delivery_fee()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.weight_kg IS NULL THEN
    NEW.delivery_fee := NULL; NEW.deliverer_earning := NULL; NEW.distance_fee := 0; NEW.peak_fee := 0;
  ELSE
    NEW.distance_fee := public.zone_distance_fee(NEW.origin_zone, NEW.destination_zone);
    NEW.peak_fee := public.peak_fee_at(COALESCE(NEW.scheduled_at, now()));
    NEW.delivery_fee := public.compute_delivery_fee(NEW.weight_kg, NEW.is_sensitive) + NEW.distance_fee + NEW.peak_fee;
    NEW.deliverer_earning := public.earning_for_fee(NEW.delivery_fee, NEW.peak_fee);
  END IF;
  RETURN NEW;
END $$;

-- Cobrança do saldo (corre antes de set_delivery_fee, por isso calcula o mesmo valor)
CREATE OR REPLACE FUNCTION public.enforce_delivery_subscription_quota()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  v_sub uuid; v_pct numeric; v_fee numeric; v_charge numeric; v_balance numeric;
BEGIN
  IF NEW.weight_kg IS NULL THEN
    RAISE EXCEPTION 'Indique o peso do produto para calcular a taxa.' USING ERRCODE = 'P0001';
  END IF;
  v_fee := public.compute_delivery_fee(NEW.weight_kg, NEW.is_sensitive)
         + public.zone_distance_fee(NEW.origin_zone, NEW.destination_zone)
         + public.peak_fee_at(COALESCE(NEW.scheduled_at, now()));
  SELECT s.id, p.fee_discount_pct INTO v_sub, v_pct
    FROM public.subscriptions s LEFT JOIN public.plans p ON p.id = s.plan_id
    WHERE s.user_id = NEW.entrepreneur_id AND s.status IN ('active','trialing')
      AND (s.end_date IS NULL OR s.end_date > now())
    ORDER BY s.created_at DESC LIMIT 1
    FOR UPDATE OF s;
  v_pct := COALESCE(v_pct, 0);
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

-- Correcção de peso: a taxa nova mantém o extra de hora de ponta da entrega
CREATE OR REPLACE FUNCTION public.propose_weight_adjustment(p_delivery uuid, p_weight numeric, p_sensitive boolean, p_reason text DEFAULT NULL::text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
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
  v_new := public.compute_delivery_fee(p_weight, COALESCE(p_sensitive,false)) + COALESCE(d.distance_fee, 0) + COALESCE(d.peak_fee, 0);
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
END $function$;

CREATE OR REPLACE FUNCTION public.decide_weight_adjustment(p_id uuid, p_approve boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE a public.delivery_weight_adjustments%ROWTYPE; d public.deliveries%ROWTYPE;
        v_bal numeric; v_charge numeric; v_new_charge numeric; v_earn numeric;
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

  v_earn := public.earning_for_fee(a.new_fee, d.peak_fee);
  UPDATE public.deliveries SET
    weight_kg = a.new_weight, is_sensitive = a.new_sensitive, delivery_fee = a.new_fee,
    deliverer_earning = v_earn,
    credit_charged = v_new_charge,
    updated_at = now()
  WHERE id = d.id;
  UPDATE public.delivery_weight_adjustments SET status='approved', decided_at=now() WHERE id = p_id;
  IF d.deliverer_id IS NOT NULL THEN
    INSERT INTO public.notifications(user_id, title, message, type, delivery_id)
    VALUES (d.deliverer_id, 'Correcção de peso aprovada', format('Nova taxa %s MT. O seu ganho nesta entrega passa a %s MT.', a.new_fee, v_earn), 'success', d.id);
  END IF;
  RETURN jsonb_build_object('status','approved','charged', v_charge);
END $function$;

-- O extra de hora de ponta não pode ser alterado por quem não é admin
CREATE OR REPLACE FUNCTION public.guard_delivery_changes()
RETURNS trigger LANGUAGE plpgsql SET search_path TO '' AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF current_user IN ('authenticated', 'anon') AND NOT COALESCE(public.is_admin(), false) THEN
    IF NEW.entrepreneur_id IS DISTINCT FROM OLD.entrepreneur_id THEN
      RAISE EXCEPTION 'Campo protegido da entrega.' USING ERRCODE = '42501';
    END IF;
    IF NEW.weight_kg IS DISTINCT FROM OLD.weight_kg
       OR NEW.is_sensitive IS DISTINCT FROM OLD.is_sensitive
       OR NEW.delivery_fee IS DISTINCT FROM OLD.delivery_fee
       OR NEW.deliverer_earning IS DISTINCT FROM OLD.deliverer_earning
       OR NEW.credit_charged IS DISTINCT FROM OLD.credit_charged
       OR NEW.peak_fee IS DISTINCT FROM OLD.peak_fee THEN
      RAISE EXCEPTION 'A taxa da entrega não pode ser alterada.' USING ERRCODE = '42501';
    END IF;
    IF NEW.estimated_value IS DISTINCT FROM OLD.estimated_value
       AND (v_uid IS DISTINCT FROM OLD.entrepreneur_id OR OLD.deliverer_id IS NOT NULL) THEN
      RAISE EXCEPTION 'O valor da entrega não pode ser alterado.' USING ERRCODE = '42501';
    END IF;
    IF v_uid IS DISTINCT FROM OLD.entrepreneur_id
       AND (NEW.item_type           IS DISTINCT FROM OLD.item_type
         OR NEW.origin_address      IS DISTINCT FROM OLD.origin_address
         OR NEW.destination_address IS DISTINCT FROM OLD.destination_address
         OR NEW.notes               IS DISTINCT FROM OLD.notes) THEN
      RAISE EXCEPTION 'Só o dono pode alterar os dados do pedido.' USING ERRCODE = '42501';
    END IF;
    IF OLD.current_status IN ('completed', 'cancelled')
       AND NEW.current_status IS DISTINCT FROM OLD.current_status THEN
      RAISE EXCEPTION 'Esta entrega já está encerrada.' USING ERRCODE = '42501';
    END IF;
    IF NEW.current_status IS DISTINCT FROM OLD.current_status
       AND NEW.current_status = 'completed' THEN
      RAISE EXCEPTION 'A entrega só pode ser concluída com o código de confirmação.'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.deliverer_id IS DISTINCT FROM OLD.deliverer_id THEN
      IF NOT (OLD.deliverer_id IS NULL AND NEW.deliverer_id = v_uid) THEN
        RAISE EXCEPTION 'Atribuição de entregador inválida.' USING ERRCODE = '42501';
      END IF;
      IF OLD.current_status NOT IN ('created', 'scheduled') THEN
        RAISE EXCEPTION 'Esta entrega já não está disponível.' USING ERRCODE = '42501';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = v_uid AND p.role = 'deliverer') THEN
        RAISE EXCEPTION 'Só entregadores podem aceitar entregas.' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- Admin: valor do extra, ligar/desligar e janelas (substitui todas de uma vez)
CREATE OR REPLACE FUNCTION public.admin_set_peak_config(p_fee numeric, p_enabled boolean, p_windows jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE w jsonb; v_days smallint[];
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Apenas administradores.' USING ERRCODE = '42501'; END IF;
  IF p_fee IS NULL OR p_fee < 0 OR p_fee > 500 THEN RAISE EXCEPTION 'O extra deve estar entre 0 e 500 MT.'; END IF;
  IF jsonb_typeof(p_windows) <> 'array' OR jsonb_array_length(p_windows) > 10 THEN
    RAISE EXCEPTION 'Janelas inválidas (máximo 10).';
  END IF;
  DELETE FROM public.peak_windows WHERE true;
  FOR w IN SELECT * FROM jsonb_array_elements(p_windows) LOOP
    SELECT array_agg(x::smallint) INTO v_days FROM jsonb_array_elements_text(w->'days') AS x;
    INSERT INTO public.peak_windows (label, days, start_time, end_time)
    VALUES (w->>'label', v_days, (w->>'start')::time, (w->>'end')::time);
  END LOOP;
  UPDATE public.delivery_pricing SET peak_fee = p_fee, peak_enabled = COALESCE(p_enabled, true) WHERE id;
END $$;
REVOKE ALL ON FUNCTION public.admin_set_peak_config(numeric, boolean, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_peak_config(numeric, boolean, jsonb) TO authenticated;

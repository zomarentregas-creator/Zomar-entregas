-- Compensação por tempo de espera no destino.
-- O entregador marca "Cheguei"; passada a tolerância, o cliente paga um extra por escalão (com tecto),
-- descontado do saldo pré-pago ao concluir (nunca mais do que o saldo). 100% para o entregador.

DO $$
DECLARE c text;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.credit_ledger'::regclass AND contype = 'c'
             AND pg_get_constraintdef(oid) ILIKE '%reason%' LOOP
    EXECUTE format('ALTER TABLE public.credit_ledger DROP CONSTRAINT %I', c);
  END LOOP;
  ALTER TABLE public.credit_ledger
    ADD CONSTRAINT credit_ledger_reason_check CHECK (reason IN ('purchase', 'delivery', 'refund', 'adjustment', 'tip', 'wait'));
END $$;

ALTER TABLE public.delivery_pricing
  ADD COLUMN IF NOT EXISTS wait_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS wait_grace_min integer NOT NULL DEFAULT 10 CHECK (wait_grace_min BETWEEN 0 AND 120),
  ADD COLUMN IF NOT EXISTS wait_step_min integer NOT NULL DEFAULT 5 CHECK (wait_step_min BETWEEN 1 AND 60),
  ADD COLUMN IF NOT EXISTS wait_fee_per_step numeric(10,2) NOT NULL DEFAULT 10 CHECK (wait_fee_per_step BETWEEN 0 AND 200),
  ADD COLUMN IF NOT EXISTS wait_max_fee numeric(10,2) NOT NULL DEFAULT 60 CHECK (wait_max_fee BETWEEN 0 AND 500);

ALTER TABLE public.deliveries
  ADD COLUMN IF NOT EXISTS arrived_at timestamptz,
  ADD COLUMN IF NOT EXISTS wait_fee numeric(10,2) NOT NULL DEFAULT 0;

-- Entregador marca a chegada ao destino (só depois da recolha)
CREATE OR REPLACE FUNCTION public.mark_arrived(p_delivery uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d public.deliveries%ROWTYPE; w record; v_at timestamptz;
BEGIN
  SELECT * INTO d FROM public.deliveries WHERE id = p_delivery FOR UPDATE;
  IF NOT FOUND OR d.deliverer_id IS DISTINCT FROM auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Esta entrega não lhe está atribuída.');
  END IF;
  IF d.current_status <> 'in_progress' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Só pode marcar a chegada depois de recolher o item.');
  END IF;
  IF d.arrived_at IS NOT NULL THEN
    RETURN jsonb_build_object('success', true, 'arrived_at', d.arrived_at);
  END IF;
  UPDATE public.deliveries SET arrived_at = now(), updated_at = now() WHERE id = d.id RETURNING arrived_at INTO v_at;
  SELECT * INTO w FROM public.delivery_pricing;
  IF w.wait_enabled THEN
    INSERT INTO public.notifications (user_id, type, title, message, delivery_id)
    VALUES (d.entrepreneur_id, 'info', 'O entregador chegou ao destino',
      format('Tem %s min de tolerância; depois cobram-se %s MT a cada %s min de espera (máx. %s MT), descontados do teu saldo.',
             w.wait_grace_min, w.wait_fee_per_step::int, w.wait_step_min, w.wait_max_fee::int), d.id);
  END IF;
  RETURN jsonb_build_object('success', true, 'arrived_at', v_at);
END $$;
REVOKE ALL ON FUNCTION public.mark_arrived(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_arrived(uuid) TO authenticated;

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
       OR NEW.peak_fee IS DISTINCT FROM OLD.peak_fee
       OR NEW.wait_fee IS DISTINCT FROM OLD.wait_fee
       OR NEW.arrived_at IS DISTINCT FROM OLD.arrived_at THEN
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

CREATE OR REPLACE FUNCTION public.verify_delivery_code(
  p_delivery_id uuid, p_code text, p_deliverer_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  d            record;
  s            record;
  v_code       text := upper(btrim(coalesce(p_code, '')));
  v_max        constant int := 5;
  v_lock_min   constant int := 15;
  v_attempts   int;
  v_wait       numeric := 0;
  v_mins       int;
  v_bal        numeric;
  w            record;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Não autorizado.');
  END IF;
  IF p_deliverer_id IS NOT NULL AND p_deliverer_id <> auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sem permissão.');
  END IF;

  SELECT * INTO d FROM public.deliveries WHERE id = p_delivery_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Entrega não encontrada.');
  END IF;
  IF d.deliverer_id IS DISTINCT FROM auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Esta entrega não lhe está atribuída.');
  END IF;
  IF d.current_status = 'completed' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Esta entrega já foi concluída.');
  END IF;
  IF d.current_status <> 'in_progress' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Confirme primeiro a recolha do item.');
  END IF;

  SELECT * INTO s FROM public.delivery_secrets WHERE delivery_id = d.id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Esta entrega não tem código. Contacte o suporte.');
  END IF;

  IF s.code_locked_until IS NOT NULL AND s.code_locked_until > now() THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', format('Demasiadas tentativas. Tente novamente em %s min.',
                      GREATEST(1, CEIL(EXTRACT(EPOCH FROM (s.code_locked_until - now())) / 60)::int))
    );
  END IF;

  IF v_code <> '' AND v_code = upper(s.delivery_code) THEN
    -- Compensação por espera no destino (paga pelo cliente do saldo; 100% para o entregador)
    IF d.arrived_at IS NOT NULL THEN
      SELECT wait_enabled, wait_grace_min, wait_step_min, wait_fee_per_step, wait_max_fee INTO w FROM public.delivery_pricing;
      IF w.wait_enabled THEN
        v_mins := floor(extract(epoch FROM (now() - d.arrived_at)) / 60)::int;
        v_wait := least(w.wait_max_fee, floor(greatest(0, v_mins - w.wait_grace_min)::numeric / w.wait_step_min) * w.wait_fee_per_step);
        IF v_wait > 0 THEN
          SELECT balance INTO v_bal FROM public.delivery_credits WHERE user_id = d.entrepreneur_id FOR UPDATE;
          v_wait := least(v_wait, floor(COALESCE(v_bal, 0)));
          IF v_wait > 0 THEN
            UPDATE public.delivery_credits SET balance = balance - v_wait, updated_at = now() WHERE user_id = d.entrepreneur_id;
            INSERT INTO public.credit_ledger (user_id, delta, reason, delivery_id) VALUES (d.entrepreneur_id, -v_wait, 'wait', d.id);
            INSERT INTO public.notifications (user_id, type, title, message, delivery_id)
              VALUES (d.entrepreneur_id, 'info', 'Tempo de espera cobrado',
                      format('O entregador esperou %s min no destino. Foram descontados %s MT do teu saldo (vão para o entregador).', v_mins, v_wait::int), d.id);
          END IF;
        END IF;
      END IF;
    END IF;
    UPDATE public.deliveries
       SET current_status = 'completed',
           completed_at   = now(),
           delivered_at   = now(),
           wait_fee       = v_wait,
           updated_at     = now()
     WHERE id = d.id;
    UPDATE public.delivery_secrets
       SET code_attempts = 0, code_locked_until = NULL
     WHERE delivery_id = d.id;
    RETURN jsonb_build_object('success', true);
  END IF;

  v_attempts := COALESCE(s.code_attempts, 0) + 1;
  IF v_attempts >= v_max THEN
    UPDATE public.delivery_secrets
       SET code_attempts = 0,
           code_locked_until = now() + make_interval(mins => v_lock_min)
     WHERE delivery_id = d.id;
    RETURN jsonb_build_object(
      'success', false,
      'error', format('Código incorrecto. Verificação bloqueada por %s min.', v_lock_min)
    );
  END IF;

  UPDATE public.delivery_secrets SET code_attempts = v_attempts WHERE delivery_id = d.id;
  RETURN jsonb_build_object(
    'success', false,
    'error', format('Código incorrecto. Restam %s tentativa(s).', v_max - v_attempts)
  );
END;
$$;

-- Saldo do entregador inclui as esperas
CREATE OR REPLACE FUNCTION public.deliverer_available_balance()
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT GREATEST(
    COALESCE((SELECT SUM(COALESCE(deliverer_earning, round(estimated_value * 0.8, 2)) + COALESCE(wait_fee, 0))
                FROM public.deliveries
               WHERE deliverer_id = auth.uid() AND current_status = 'completed'), 0)
    + COALESCE((SELECT SUM(amount) FROM public.delivery_tips WHERE deliverer_id = auth.uid()), 0)
    - COALESCE((SELECT SUM(amount) FROM public.withdrawals
               WHERE user_id = auth.uid() AND status IN ('pending', 'approved', 'completed')), 0),
    0
  );
$$;

CREATE OR REPLACE FUNCTION public.admin_finance_summary(p_days integer DEFAULT 30)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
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
    'packs_cash',   COALESCE((SELECT SUM(price) FROM public.credit_purchases WHERE status='confirmed' AND confirmed_at >= v_since),0),
    'packs_count',  (SELECT COUNT(*) FROM public.credit_purchases WHERE status='confirmed' AND confirmed_at >= v_since),
    'plans_cash',   COALESCE((SELECT SUM(price) FROM public.subscriptions WHERE activated_at IS NOT NULL AND activated_at >= v_since),0),
    'plans_count',  (SELECT COUNT(*) FROM public.subscriptions WHERE activated_at IS NOT NULL AND activated_at >= v_since),
    'completed_count', (SELECT COUNT(*) FROM public.deliveries WHERE current_status='completed' AND COALESCE(completed_at, delivered_at, created_at) >= v_since),
    'fees_from_credit', COALESCE((SELECT SUM(credit_charged) FROM public.deliveries WHERE current_status='completed' AND credit_charged > 0 AND COALESCE(completed_at, delivered_at, created_at) >= v_since),0),
    'earnings_credit',  COALESCE((SELECT SUM(COALESCE(deliverer_earning, round(estimated_value*0.8,2))) FROM public.deliveries WHERE current_status='completed' AND credit_charged > 0 AND COALESCE(completed_at, delivered_at, created_at) >= v_since),0),
    'plan_covered_count', (SELECT COUNT(*) FROM public.deliveries WHERE current_status='completed' AND credit_charged = 0 AND COALESCE(completed_at, delivered_at, created_at) >= v_since),
    'plan_covered_cost',  COALESCE((SELECT SUM(COALESCE(deliverer_earning, round(estimated_value*0.8,2))) FROM public.deliveries WHERE current_status='completed' AND credit_charged = 0 AND COALESCE(completed_at, delivered_at, created_at) >= v_since),0),
    'tips_total',   COALESCE((SELECT SUM(amount) FROM public.delivery_tips WHERE created_at >= v_since),0),
    'tips_count',   (SELECT COUNT(*) FROM public.delivery_tips WHERE created_at >= v_since),
    'waits_total',  COALESCE((SELECT SUM(wait_fee) FROM public.deliveries WHERE wait_fee > 0 AND COALESCE(completed_at, created_at) >= v_since),0),
    'waits_count',  (SELECT COUNT(*) FROM public.deliveries WHERE wait_fee > 0 AND COALESCE(completed_at, created_at) >= v_since),
    'wd_pending',   COALESCE((SELECT SUM(amount) FROM public.withdrawals WHERE status IN ('pending','approved')),0),
    'wd_paid',      COALESCE((SELECT SUM(amount) FROM public.withdrawals WHERE status='completed' AND COALESCE(completed_at, processed_at, requested_at) >= v_since),0),
    'client_credit_liability', COALESCE((SELECT SUM(balance) FROM public.delivery_credits),0),
    'deliverer_owed', GREATEST(
        COALESCE((SELECT SUM(COALESCE(deliverer_earning, round(estimated_value*0.8,2))) FROM public.deliveries WHERE current_status='completed' AND deliverer_id IS NOT NULL),0)
        + COALESCE((SELECT SUM(amount) FROM public.delivery_tips),0)
        + COALESCE((SELECT SUM(wait_fee) FROM public.deliveries WHERE current_status='completed' AND deliverer_id IS NOT NULL),0)
        - COALESCE((SELECT SUM(amount) FROM public.withdrawals WHERE status IN ('pending','approved','completed')),0), 0),
    'packs_pending_count', (SELECT COUNT(*) FROM public.credit_purchases WHERE status='pending'),
    'packs_pending_cash',  COALESCE((SELECT SUM(price) FROM public.credit_purchases WHERE status='pending'),0)
  ) INTO r;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION public.admin_finance_summary(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_finance_summary(integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_set_wait_config(p_enabled boolean, p_grace integer, p_step integer, p_fee numeric, p_max numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Apenas administradores.' USING ERRCODE = '42501'; END IF;
  IF p_grace NOT BETWEEN 0 AND 120 OR p_step NOT BETWEEN 1 AND 60 OR p_fee NOT BETWEEN 0 AND 200 OR p_max NOT BETWEEN 0 AND 500 THEN
    RAISE EXCEPTION 'Valores fora dos limites.';
  END IF;
  UPDATE public.delivery_pricing SET wait_enabled = COALESCE(p_enabled, true), wait_grace_min = p_grace,
    wait_step_min = p_step, wait_fee_per_step = p_fee, wait_max_fee = p_max WHERE id;
END $$;
REVOKE ALL ON FUNCTION public.admin_set_wait_config(boolean, integer, integer, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_wait_config(boolean, integer, integer, numeric, numeric) TO authenticated;

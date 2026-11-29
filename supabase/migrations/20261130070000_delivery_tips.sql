-- Gorjeta ao entregador: o empreendedor paga do saldo pré-pago, depois da entrega concluída.
-- O entregador recebe 100% (a ZOMAR não retém comissão sobre gorjetas).

-- A) Razão 'tip' no registo de movimentos
DO $$
DECLARE c text;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.credit_ledger'::regclass AND contype = 'c'
             AND pg_get_constraintdef(oid) ILIKE '%reason%' LOOP
    EXECUTE format('ALTER TABLE public.credit_ledger DROP CONSTRAINT %I', c);
  END LOOP;
  ALTER TABLE public.credit_ledger
    ADD CONSTRAINT credit_ledger_reason_check CHECK (reason IN ('purchase', 'delivery', 'refund', 'adjustment', 'tip'));
END $$;

-- B) Tabela de gorjetas (uma por entrega)
CREATE TABLE IF NOT EXISTS public.delivery_tips (
  delivery_id     uuid PRIMARY KEY REFERENCES public.deliveries(id) ON DELETE CASCADE,
  deliverer_id    uuid NOT NULL,
  entrepreneur_id uuid NOT NULL,
  amount          numeric(10,2) NOT NULL CHECK (amount >= 10 AND amount <= 1000),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS delivery_tips_deliverer_idx ON public.delivery_tips (deliverer_id);
ALTER TABLE public.delivery_tips ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS delivery_tips_select ON public.delivery_tips;
CREATE POLICY delivery_tips_select ON public.delivery_tips FOR SELECT TO authenticated
  USING (entrepreneur_id = (SELECT auth.uid()) OR deliverer_id = (SELECT auth.uid()) OR public.is_admin());
REVOKE ALL ON public.delivery_tips FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.delivery_tips FROM authenticated;
GRANT SELECT ON public.delivery_tips TO authenticated;

-- C) Dar gorjeta (dono da entrega, entrega concluída, uma vez, com saldo)
CREATE OR REPLACE FUNCTION public.tip_delivery(p_delivery uuid, p_amount numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d record; v_bal numeric; v_amt numeric;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sessão inválida.' USING ERRCODE = '42501'; END IF;
  IF p_amount IS NULL OR p_amount <> trunc(p_amount) OR p_amount < 10 OR p_amount > 1000 THEN
    RAISE EXCEPTION 'A gorjeta deve ser um valor inteiro entre 10 e 1000 MT.';
  END IF;
  v_amt := p_amount;
  SELECT id, entrepreneur_id, deliverer_id, current_status INTO d FROM public.deliveries WHERE id = p_delivery;
  IF NOT FOUND OR d.entrepreneur_id <> auth.uid() THEN RAISE EXCEPTION 'Entrega não encontrada.' USING ERRCODE = '42501'; END IF;
  IF d.current_status <> 'completed' OR d.deliverer_id IS NULL THEN RAISE EXCEPTION 'Só podes dar gorjeta em entregas concluídas.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 1));
  IF EXISTS (SELECT 1 FROM public.delivery_tips WHERE delivery_id = p_delivery) THEN
    RAISE EXCEPTION 'Já deste gorjeta nesta entrega.';
  END IF;
  SELECT balance INTO v_bal FROM public.delivery_credits WHERE user_id = auth.uid() FOR UPDATE;
  IF COALESCE(v_bal, 0) < v_amt THEN
    RAISE EXCEPTION 'Saldo insuficiente (% MT). Compra um pacote para dar gorjeta.', COALESCE(v_bal, 0);
  END IF;
  UPDATE public.delivery_credits SET balance = balance - v_amt, updated_at = now() WHERE user_id = auth.uid();
  INSERT INTO public.credit_ledger (user_id, delta, reason, delivery_id) VALUES (auth.uid(), -v_amt, 'tip', p_delivery);
  INSERT INTO public.delivery_tips (delivery_id, deliverer_id, entrepreneur_id, amount)
    VALUES (p_delivery, d.deliverer_id, d.entrepreneur_id, v_amt);
  INSERT INTO public.notifications (user_id, type, title, message)
    VALUES (d.deliverer_id, 'success', 'Recebeste uma gorjeta', 'O cliente deu-te ' || v_amt::int || ' MT de gorjeta. Já está no teu saldo.');
  RETURN jsonb_build_object('success', true, 'amount', v_amt);
END $$;
REVOKE ALL ON FUNCTION public.tip_delivery(uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tip_delivery(uuid, numeric) TO authenticated;

-- D) Saldo do entregador passa a incluir gorjetas
CREATE OR REPLACE FUNCTION public.deliverer_available_balance()
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT GREATEST(
    COALESCE((SELECT SUM(COALESCE(deliverer_earning, round(estimated_value * 0.8, 2)))
                FROM public.deliveries
               WHERE deliverer_id = auth.uid() AND current_status = 'completed'), 0)
    + COALESCE((SELECT SUM(amount) FROM public.delivery_tips WHERE deliverer_id = auth.uid()), 0)
    - COALESCE((SELECT SUM(amount) FROM public.withdrawals
               WHERE user_id = auth.uid() AND status IN ('pending', 'approved', 'completed')), 0),
    0
  );
$$;

-- E) Resumo financeiro: gorjetas entram no que se deve aos entregadores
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
    'wd_pending',   COALESCE((SELECT SUM(amount) FROM public.withdrawals WHERE status IN ('pending','approved')),0),
    'wd_paid',      COALESCE((SELECT SUM(amount) FROM public.withdrawals WHERE status='completed' AND COALESCE(completed_at, processed_at, requested_at) >= v_since),0),
    'client_credit_liability', COALESCE((SELECT SUM(balance) FROM public.delivery_credits),0),
    'deliverer_owed', GREATEST(
        COALESCE((SELECT SUM(COALESCE(deliverer_earning, round(estimated_value*0.8,2))) FROM public.deliveries WHERE current_status='completed' AND deliverer_id IS NOT NULL),0)
        + COALESCE((SELECT SUM(amount) FROM public.delivery_tips),0)
        - COALESCE((SELECT SUM(amount) FROM public.withdrawals WHERE status IN ('pending','approved','completed')),0), 0),
    'packs_pending_count', (SELECT COUNT(*) FROM public.credit_purchases WHERE status='pending'),
    'packs_pending_cash',  COALESCE((SELECT SUM(price) FROM public.credit_purchases WHERE status='pending'),0)
  ) INTO r;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION public.admin_finance_summary(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_finance_summary(integer) TO authenticated;

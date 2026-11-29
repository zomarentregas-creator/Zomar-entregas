-- Pacotes pré-pagos de taxas de entrega (para empreendedores sem plano mensal).
-- O empreendedor compra créditos em MT (pagamento confirmado manualmente pelo admin);
-- cada entrega criada sem plano desconta a sua taxa real (peso/sensibilidade).
-- Quem tem plano activo com entregas disponíveis continua como antes (plano cobre).
-- Cancelar antes de haver entregador devolve o crédito.

-- ── Tabelas ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.credit_packs (
  id            text PRIMARY KEY,
  name          text NOT NULL,
  price         numeric(10,2) NOT NULL CHECK (price > 0),
  credit_amount numeric(10,2) NOT NULL CHECK (credit_amount > 0),
  sort_order    int NOT NULL DEFAULT 0,
  active        boolean NOT NULL DEFAULT true
);
INSERT INTO public.credit_packs (id, name, price, credit_amount, sort_order) VALUES
  ('pack_750',  'Pacote 750 MT',  750,  750,  1),
  ('pack_1500', 'Pacote 1500 MT', 1500, 1500, 2),
  ('pack_3000', 'Pacote 3000 MT', 3000, 3000, 3)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.delivery_credits (
  user_id    uuid PRIMARY KEY,
  balance    numeric(12,2) NOT NULL DEFAULT 0 CHECK (balance >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.credit_ledger (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL,
  delta       numeric(12,2) NOT NULL,
  reason      text NOT NULL CHECK (reason IN ('purchase', 'delivery', 'refund', 'adjustment')),
  delivery_id uuid,
  purchase_id uuid,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS credit_ledger_user_idx ON public.credit_ledger (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.credit_purchases (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL,
  pack_id       text NOT NULL REFERENCES public.credit_packs(id),
  pack_name     text NOT NULL,
  price         numeric(10,2) NOT NULL,
  credit_amount numeric(10,2) NOT NULL,
  reference     text NOT NULL,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected', 'canceled')),
  reject_reason text,
  payment_ref   text,
  confirmed_by  uuid,
  confirmed_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS credit_purchases_user_idx ON public.credit_purchases (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS credit_purchases_status_idx ON public.credit_purchases (status, created_at DESC);

ALTER TABLE public.deliveries ADD COLUMN IF NOT EXISTS credit_charged numeric(10,2) NOT NULL DEFAULT 0;

-- ── RLS: só leitura do que é seu; escritas só via funções ───────────────────
ALTER TABLE public.credit_packs     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_credits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credit_ledger    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credit_purchases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.credit_packs, public.delivery_credits, public.credit_ledger, public.credit_purchases
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.credit_packs, public.delivery_credits, public.credit_ledger, public.credit_purchases
  TO authenticated;

DROP POLICY IF EXISTS credit_packs_read ON public.credit_packs;
CREATE POLICY credit_packs_read ON public.credit_packs FOR SELECT TO authenticated
  USING (active OR public.is_admin());
DROP POLICY IF EXISTS delivery_credits_read ON public.delivery_credits;
CREATE POLICY delivery_credits_read ON public.delivery_credits FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.is_admin());
DROP POLICY IF EXISTS credit_ledger_read ON public.credit_ledger;
CREATE POLICY credit_ledger_read ON public.credit_ledger FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.is_admin());
DROP POLICY IF EXISTS credit_purchases_read ON public.credit_purchases;
CREATE POLICY credit_purchases_read ON public.credit_purchases FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.is_admin());

-- ── Pedido de pacote (empreendedor) ─────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.request_credit_pack(p_pack_id text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_pack record;
  v_ref text;
  v_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Não autorizado.');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE user_id = v_uid AND role = 'entrepreneur') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Apenas empreendedores podem comprar pacotes.');
  END IF;
  SELECT * INTO v_pack FROM public.credit_packs WHERE id = p_pack_id AND active;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Pacote inválido.');
  END IF;
  IF (SELECT count(*) FROM public.credit_purchases
       WHERE user_id = v_uid AND created_at > now() - interval '1 day') >= 5 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Demasiados pedidos hoje. Fale connosco pelo WhatsApp.');
  END IF;

  UPDATE public.credit_purchases SET status = 'canceled'
    WHERE user_id = v_uid AND status = 'pending';

  v_ref := 'ZOMAR-CR-' || upper(left(replace(v_uid::text, '-', ''), 4))
           || '-' || upper(left(md5(random()::text || clock_timestamp()::text), 4));

  INSERT INTO public.credit_purchases (user_id, pack_id, pack_name, price, credit_amount, reference)
  VALUES (v_uid, v_pack.id, v_pack.name, v_pack.price, v_pack.credit_amount, v_ref)
  RETURNING id INTO v_id;

  INSERT INTO public.notifications (user_id, title, message, type, read)
  SELECT p.user_id, '🧾 Novo pedido de pacote',
         'Pedido ' || v_ref || ' (' || v_pack.name || '). Confirme o comprovativo recebido por WhatsApp e confirme o pagamento.',
         'payment', false
  FROM public.profiles p WHERE p.role = 'admin';

  INSERT INTO public.activity_logs (user_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (v_uid, v_uid, 'credit_pack_requested', 'credit_purchase', v_id,
          jsonb_build_object('pack', v_pack.id, 'price', v_pack.price, 'ref', v_ref));

  RETURN jsonb_build_object('success', true, 'id', v_id, 'ref', v_ref,
                            'pack_name', v_pack.name, 'price', v_pack.price);
END $$;
REVOKE ALL ON FUNCTION public.request_credit_pack(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_credit_pack(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_pending_credit_purchase()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Não autorizado.');
  END IF;
  UPDATE public.credit_purchases SET status = 'canceled'
    WHERE user_id = auth.uid() AND status = 'pending';
  RETURN jsonb_build_object('success', true);
END $$;
REVOKE ALL ON FUNCTION public.cancel_pending_credit_purchase() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_pending_credit_purchase() TO authenticated;

-- ── Admin: confirmar / rejeitar ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_confirm_credit_purchase(p_id uuid, p_payment_ref text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_p record;
  v_new numeric;
BEGIN
  IF NOT public.is_admin() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Apenas administradores.');
  END IF;
  SELECT * INTO v_p FROM public.credit_purchases WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR v_p.status <> 'pending' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Pedido não encontrado ou já tratado.');
  END IF;

  UPDATE public.credit_purchases
     SET status = 'confirmed', confirmed_by = auth.uid(), confirmed_at = now(),
         payment_ref = left(nullif(btrim(coalesce(p_payment_ref, '')), ''), 80)
   WHERE id = p_id;

  INSERT INTO public.delivery_credits (user_id, balance)
  VALUES (v_p.user_id, v_p.credit_amount)
  ON CONFLICT (user_id) DO UPDATE
    SET balance = public.delivery_credits.balance + EXCLUDED.balance, updated_at = now()
  RETURNING balance INTO v_new;

  INSERT INTO public.credit_ledger (user_id, delta, reason, purchase_id)
  VALUES (v_p.user_id, v_p.credit_amount, 'purchase', v_p.id);

  INSERT INTO public.transactions
    (user_id, amount, currency, status, payment_method, transaction_date, description)
  VALUES
    (v_p.user_id, v_p.price, 'MZN', 'completed', 'mobile_money', now(),
     'Pacote pré-pago confirmado — ' || v_p.pack_name || ' · Ref. ' || v_p.reference);

  INSERT INTO public.notifications (user_id, title, message, type, read)
  VALUES (v_p.user_id, '✅ Pacote activado!',
          'Adicionámos ' || v_p.credit_amount::text || ' MT à sua conta. Saldo: ' || v_new::text || ' MT. Já pode criar entregas.',
          'payment', false);

  INSERT INTO public.activity_logs (user_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (v_p.user_id, auth.uid(), 'credit_purchase_confirmed', 'credit_purchase', v_p.id,
          jsonb_build_object('pack', v_p.pack_id, 'credit', v_p.credit_amount, 'ref', v_p.reference));

  RETURN jsonb_build_object('success', true, 'balance', v_new);
END $$;
REVOKE ALL ON FUNCTION public.admin_confirm_credit_purchase(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_confirm_credit_purchase(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_reject_credit_purchase(p_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_p record;
  v_reason text := btrim(coalesce(p_reason, ''));
BEGIN
  IF NOT public.is_admin() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Apenas administradores.');
  END IF;
  IF char_length(v_reason) < 5 OR char_length(v_reason) > 300 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Indique o motivo (5 a 300 caracteres).');
  END IF;
  SELECT * INTO v_p FROM public.credit_purchases WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR v_p.status <> 'pending' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Pedido não encontrado ou já tratado.');
  END IF;
  UPDATE public.credit_purchases SET status = 'rejected', reject_reason = v_reason WHERE id = p_id;

  INSERT INTO public.notifications (user_id, title, message, type, read)
  VALUES (v_p.user_id, 'Pedido de pacote não confirmado',
          'O seu pedido (' || v_p.pack_name || ') não foi confirmado: ' || v_reason
            || ' Pode fazer um novo pedido ou falar connosco pelo WhatsApp.',
          'warning', false);

  INSERT INTO public.activity_logs (user_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (v_p.user_id, auth.uid(), 'credit_purchase_rejected', 'credit_purchase', v_p.id,
          jsonb_build_object('reason', v_reason));
  RETURN jsonb_build_object('success', true);
END $$;
REVOKE ALL ON FUNCTION public.admin_reject_credit_purchase(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reject_credit_purchase(uuid, text) TO authenticated;

-- ── Criação de entrega: plano activo cobre; senão desconta a taxa do saldo ──
CREATE OR REPLACE FUNCTION public.enforce_delivery_subscription_quota()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_subscription_id uuid;
  v_max_deliveries integer;
  v_current_usage integer;
  v_fee numeric;
  v_balance numeric;
BEGIN
  SELECT id, max_deliveries, current_usage
    INTO v_subscription_id, v_max_deliveries, v_current_usage
    FROM public.subscriptions
    WHERE user_id = NEW.entrepreneur_id
      AND status IN ('active', 'trialing')
      AND (end_date IS NULL OR end_date > now())
    ORDER BY created_at DESC
    LIMIT 1
    FOR UPDATE;

  -- Plano activo com entregas disponíveis: o plano cobre
  IF v_subscription_id IS NOT NULL AND COALESCE(v_current_usage, 0) < v_max_deliveries THEN
    UPDATE public.subscriptions
      SET current_usage = COALESCE(current_usage, 0) + 1, updated_at = now()
      WHERE id = v_subscription_id;
    RETURN NEW;
  END IF;

  -- Sem plano utilizável: paga com o saldo de pacotes pré-pagos
  IF NEW.weight_kg IS NULL THEN
    IF v_subscription_id IS NULL THEN
      RAISE EXCEPTION 'Não existe uma assinatura activa para criar entregas.' USING ERRCODE = 'P0001';
    END IF;
    RAISE EXCEPTION 'O limite de entregas do seu plano foi atingido.' USING ERRCODE = 'P0001';
  END IF;

  v_fee := public.compute_delivery_fee(NEW.weight_kg, NEW.is_sensitive);

  SELECT balance INTO v_balance FROM public.delivery_credits
    WHERE user_id = NEW.entrepreneur_id FOR UPDATE;

  IF COALESCE(v_balance, 0) < v_fee THEN
    IF v_subscription_id IS NOT NULL THEN
      RAISE EXCEPTION 'O limite de entregas do seu plano foi atingido e o saldo não chega para esta taxa (% MT).', v_fee
        USING ERRCODE = 'P0001';
    END IF;
    RAISE EXCEPTION 'Saldo insuficiente: a taxa é % MT e o seu saldo é % MT. Compre um pacote.',
      v_fee, COALESCE(v_balance, 0) USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.delivery_credits
    SET balance = balance - v_fee, updated_at = now()
    WHERE user_id = NEW.entrepreneur_id;
  INSERT INTO public.credit_ledger (user_id, delta, reason, delivery_id)
  VALUES (NEW.entrepreneur_id, -v_fee, 'delivery', NEW.id);
  NEW.credit_charged := v_fee;

  RETURN NEW;
END;
$$;

-- Devolve o crédito se a entrega for cancelada antes de ter entregador
CREATE OR REPLACE FUNCTION public.refund_credit_on_cancel()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NEW.current_status = 'cancelled' AND OLD.current_status IS DISTINCT FROM 'cancelled'
     AND OLD.credit_charged > 0 AND OLD.deliverer_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.credit_ledger WHERE delivery_id = OLD.id AND reason = 'refund') THEN
    UPDATE public.delivery_credits
      SET balance = balance + OLD.credit_charged, updated_at = now()
      WHERE user_id = OLD.entrepreneur_id;
    INSERT INTO public.credit_ledger (user_id, delta, reason, delivery_id)
    VALUES (OLD.entrepreneur_id, OLD.credit_charged, 'refund', OLD.id);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.refund_credit_on_cancel() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_refund_credit_on_cancel ON public.deliveries;
CREATE TRIGGER trg_refund_credit_on_cancel AFTER UPDATE OF current_status ON public.deliveries
  FOR EACH ROW EXECUTE FUNCTION public.refund_credit_on_cancel();

-- credit_charged também fica protegido contra alterações de não-admins
CREATE OR REPLACE FUNCTION public.guard_delivery_changes()
RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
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
       OR NEW.credit_charged IS DISTINCT FROM OLD.credit_charged THEN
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
$$;

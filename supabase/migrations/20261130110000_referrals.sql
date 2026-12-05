-- Indicações: cada cliente tem um código; quando o convidado conclui a primeira entrega,
-- ambos recebem saldo pré-pago (não levantável). Limites e valor definidos pelo admin.

DO $$
DECLARE c text;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.credit_ledger'::regclass AND contype = 'c'
             AND pg_get_constraintdef(oid) ILIKE '%reason%' LOOP
    EXECUTE format('ALTER TABLE public.credit_ledger DROP CONSTRAINT %I', c);
  END LOOP;
  ALTER TABLE public.credit_ledger
    ADD CONSTRAINT credit_ledger_reason_check CHECK (reason IN ('purchase', 'delivery', 'refund', 'adjustment', 'tip', 'wait', 'referral'));
END $$;

ALTER TABLE public.delivery_pricing
  ADD COLUMN IF NOT EXISTS referral_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS referral_reward numeric(10,2) NOT NULL DEFAULT 50 CHECK (referral_reward BETWEEN 0 AND 500),
  ADD COLUMN IF NOT EXISTS referral_max integer NOT NULL DEFAULT 10 CHECK (referral_max BETWEEN 0 AND 100);

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS referral_code text;
CREATE UNIQUE INDEX IF NOT EXISTS profiles_referral_code_key ON public.profiles (referral_code) WHERE referral_code IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.referrals (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_id uuid NOT NULL,
  referred_id uuid NOT NULL UNIQUE,
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'rewarded')),
  reward      numeric(10,2) NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  rewarded_at timestamptz,
  CHECK (referrer_id <> referred_id)
);
CREATE INDEX IF NOT EXISTS referrals_referrer_idx ON public.referrals (referrer_id);
ALTER TABLE public.referrals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS referrals_select ON public.referrals;
CREATE POLICY referrals_select ON public.referrals FOR SELECT TO authenticated
  USING (referrer_id = auth.uid() OR referred_id = auth.uid() OR public.is_admin());
REVOKE ALL ON public.referrals FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.referrals FROM authenticated;
GRANT SELECT ON public.referrals TO authenticated;

-- O meu código (criado na primeira vez) e as minhas estatísticas
CREATE OR REPLACE FUNCTION public.my_referral()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_code text; v_try int := 0; cfg record; v_pending boolean;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NULL; END IF;
  SELECT referral_code INTO v_code FROM public.profiles WHERE user_id = auth.uid();
  IF NOT FOUND THEN RETURN NULL; END IF;
  WHILE v_code IS NULL AND v_try < 20 LOOP
    v_try := v_try + 1;
    v_code := 'Z' || translate(upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6)), '0O1I', 'WXYK');
    BEGIN
      UPDATE public.profiles SET referral_code = v_code WHERE user_id = auth.uid() AND referral_code IS NULL;
    EXCEPTION WHEN unique_violation THEN v_code := NULL;
    END;
    IF v_code IS NOT NULL THEN
      SELECT referral_code INTO v_code FROM public.profiles WHERE user_id = auth.uid();
    END IF;
  END LOOP;
  SELECT referral_enabled, referral_reward, referral_max INTO cfg FROM public.delivery_pricing;
  SELECT EXISTS (SELECT 1 FROM public.referrals WHERE referred_id = auth.uid() AND status = 'pending') INTO v_pending;
  RETURN jsonb_build_object(
    'code', v_code, 'enabled', cfg.referral_enabled, 'reward', cfg.referral_reward, 'max', cfg.referral_max,
    'invited',  (SELECT count(*) FROM public.referrals WHERE referrer_id = auth.uid()),
    'rewarded', (SELECT count(*) FROM public.referrals WHERE referrer_id = auth.uid() AND status = 'rewarded'),
    'earned',   COALESCE((SELECT sum(reward) FROM public.referrals WHERE referrer_id = auth.uid() AND status = 'rewarded'), 0),
    'i_was_invited_pending', v_pending
  );
END $$;
REVOKE ALL ON FUNCTION public.my_referral() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_referral() TO authenticated;

-- O convidado regista o código (só conta de empreendedor nova e sem entregas)
CREATE OR REPLACE FUNCTION public.claim_referral(p_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE me record; ref record; cfg record; v_code text := upper(btrim(COALESCE(p_code, '')));
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('success', false, 'error', 'Não autorizado.'); END IF;
  SELECT * INTO cfg FROM public.delivery_pricing;
  IF NOT cfg.referral_enabled THEN RETURN jsonb_build_object('success', false, 'error', 'As indicações estão desactivadas.'); END IF;
  SELECT user_id, role, phone, created_at INTO me FROM public.profiles WHERE user_id = auth.uid();
  IF NOT FOUND OR me.role <> 'entrepreneur' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Só clientes podem usar um código de convite.');
  END IF;
  IF EXISTS (SELECT 1 FROM public.referrals WHERE referred_id = auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Já usaste um código de convite.');
  END IF;
  IF me.created_at < now() - interval '14 days' OR EXISTS (SELECT 1 FROM public.deliveries WHERE entrepreneur_id = auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'O código só pode ser usado por contas novas, antes da primeira entrega.');
  END IF;
  SELECT user_id, role, phone INTO ref FROM public.profiles WHERE referral_code = v_code;
  IF NOT FOUND OR ref.user_id = auth.uid() OR ref.role <> 'entrepreneur'
     OR (COALESCE(btrim(me.phone), '') <> '' AND btrim(me.phone) = btrim(COALESCE(ref.phone, ''))) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Código inválido.');
  END IF;
  IF (SELECT count(*) FROM public.referrals WHERE referrer_id = ref.user_id) >= cfg.referral_max THEN
    RETURN jsonb_build_object('success', false, 'error', 'Este código já atingiu o limite de convites.');
  END IF;
  INSERT INTO public.referrals (referrer_id, referred_id) VALUES (ref.user_id, auth.uid());
  RETURN jsonb_build_object('success', true, 'reward', cfg.referral_reward);
END $$;
REVOKE ALL ON FUNCTION public.claim_referral(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_referral(text) TO authenticated;

-- Recompensa quando o convidado conclui a primeira entrega paga
CREATE OR REPLACE FUNCTION public.reward_referral_on_complete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r public.referrals%ROWTYPE; cfg record;
BEGIN
  IF NEW.current_status <> 'completed' OR OLD.current_status = 'completed' THEN RETURN NEW; END IF;
  IF COALESCE(NEW.delivery_fee, 0) < 100 THEN RETURN NEW; END IF;
  SELECT * INTO r FROM public.referrals WHERE referred_id = NEW.entrepreneur_id AND status = 'pending' FOR UPDATE;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF NEW.deliverer_id IS NULL OR NEW.deliverer_id IN (r.referrer_id, r.referred_id) THEN RETURN NEW; END IF;
  SELECT * INTO cfg FROM public.delivery_pricing;
  IF NOT cfg.referral_enabled OR cfg.referral_reward <= 0 THEN RETURN NEW; END IF;

  INSERT INTO public.delivery_credits (user_id, balance) VALUES (r.referrer_id, cfg.referral_reward), (r.referred_id, cfg.referral_reward)
    ON CONFLICT (user_id) DO UPDATE SET balance = public.delivery_credits.balance + EXCLUDED.balance, updated_at = now();
  INSERT INTO public.credit_ledger (user_id, delta, reason, delivery_id)
    VALUES (r.referrer_id, cfg.referral_reward, 'referral', NEW.id), (r.referred_id, cfg.referral_reward, 'referral', NEW.id);
  UPDATE public.referrals SET status = 'rewarded', reward = cfg.referral_reward, rewarded_at = now() WHERE id = r.id;
  INSERT INTO public.notifications (user_id, type, title, message) VALUES
    (r.referrer_id, 'success', 'Indicação premiada', format('O teu convidado concluiu a primeira entrega. Ganhaste %s MT de saldo.', cfg.referral_reward::int)),
    (r.referred_id, 'success', 'Bónus de boas-vindas', format('Primeira entrega concluída! Ganhaste %s MT de saldo pelo convite.', cfg.referral_reward::int));
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.reward_referral_on_complete() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_reward_referral ON public.deliveries;
CREATE TRIGGER trg_reward_referral AFTER UPDATE OF current_status ON public.deliveries
  FOR EACH ROW EXECUTE FUNCTION public.reward_referral_on_complete();

-- Admin: configuração e totais
CREATE OR REPLACE FUNCTION public.admin_set_referral_config(p_enabled boolean, p_reward numeric, p_max integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Apenas administradores.' USING ERRCODE = '42501'; END IF;
  IF p_reward IS NULL OR p_reward NOT BETWEEN 0 AND 500 OR p_max IS NULL OR p_max NOT BETWEEN 0 AND 100 THEN
    RAISE EXCEPTION 'Valores fora dos limites.';
  END IF;
  UPDATE public.delivery_pricing SET referral_enabled = COALESCE(p_enabled, true), referral_reward = p_reward, referral_max = p_max WHERE id;
END $$;
REVOKE ALL ON FUNCTION public.admin_set_referral_config(boolean, numeric, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_referral_config(boolean, numeric, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_referral_stats()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Apenas administradores.' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'pending',  (SELECT count(*) FROM public.referrals WHERE status = 'pending'),
    'rewarded', (SELECT count(*) FROM public.referrals WHERE status = 'rewarded'),
    'cost',     COALESCE((SELECT sum(reward) * 2 FROM public.referrals WHERE status = 'rewarded'), 0)
  );
END $$;
REVOKE ALL ON FUNCTION public.admin_referral_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_referral_stats() TO authenticated;

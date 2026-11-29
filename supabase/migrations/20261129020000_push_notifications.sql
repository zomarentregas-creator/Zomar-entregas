-- Notificações push (alertas no telemóvel mesmo com a app fechada).
-- Gratuito: Web Push (VAPID). A chave PRIVADA VAPID fica no Vault com o nome
-- 'zomar_vapid_private' (definida à parte; nunca no repositório).

CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- ── Subscrições (uma por dispositivo/navegador) ─────────────────────────────
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL,
  endpoint   text NOT NULL UNIQUE,
  p256dh     text NOT NULL,
  auth       text NOT NULL,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON public.push_subscriptions (user_id);
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_subscriptions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.push_subscriptions TO authenticated;
DROP POLICY IF EXISTS push_subscriptions_own ON public.push_subscriptions;
CREATE POLICY push_subscriptions_own ON public.push_subscriptions
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

CREATE OR REPLACE FUNCTION public.save_push_subscription(
  p_endpoint text, p_p256dh text, p_auth text, p_user_agent text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sessão inválida.');
  END IF;
  IF p_endpoint IS NULL OR p_endpoint !~ '^https://' OR length(p_endpoint) > 1000
     OR coalesce(length(p_p256dh), 0) NOT BETWEEN 10 AND 200
     OR coalesce(length(p_auth), 0) NOT BETWEEN 10 AND 100 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Subscrição inválida.');
  END IF;
  -- o mesmo dispositivo pode mudar de conta: passa para o utilizador actual
  INSERT INTO public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  VALUES (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300))
  ON CONFLICT (endpoint) DO UPDATE
    SET user_id = auth.uid(), p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth,
        user_agent = EXCLUDED.user_agent;
  -- limite por conta (dispositivos mais antigos saem)
  DELETE FROM public.push_subscriptions
   WHERE user_id = auth.uid()
     AND id NOT IN (SELECT id FROM public.push_subscriptions
                     WHERE user_id = auth.uid() ORDER BY created_at DESC LIMIT 5);
  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION public.save_push_subscription(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_push_subscription(text, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.remove_push_subscription(p_endpoint text)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  DELETE FROM public.push_subscriptions WHERE endpoint = p_endpoint AND user_id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.remove_push_subscription(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_push_subscription(text) TO authenticated;

-- ── Segredo partilhado trigger → função de envio (só no Vault) ──────────────
DO $v$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'zomar_push_hook') THEN
    PERFORM vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'zomar_push_hook');
  END IF;
END $v$;

-- Só a função de envio (service_role) lê a configuração
CREATE OR REPLACE FUNCTION public.get_push_config()
RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'hook_secret',   (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'zomar_push_hook'),
    'vapid_private', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'zomar_vapid_private')
  );
$$;
REVOKE ALL ON FUNCTION public.get_push_config() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_push_config() TO service_role;

-- ── Trigger: cada notificação nova dispara o envio (nunca bloqueia o INSERT) ─
CREATE OR REPLACE FUNCTION public.notify_push_on_insert()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_secret text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.push_subscriptions WHERE user_id = NEW.user_id) THEN
    RETURN NEW;
  END IF;
  BEGIN
    SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'zomar_push_hook';
    PERFORM net.http_post(
      url     := 'https://gcqakslxtszbimxqlbxa.supabase.co/functions/v1/send-push',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-hook-secret', v_secret),
      body    := jsonb_build_object('notification_id', NEW.id),
      timeout_milliseconds := 5000
    );
  EXCEPTION WHEN OTHERS THEN
    NULL; -- o push é um extra: a notificação in-app já foi guardada
  END;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.notify_push_on_insert() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_notifications_push ON public.notifications;
CREATE TRIGGER trg_notifications_push
  AFTER INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.notify_push_on_insert();

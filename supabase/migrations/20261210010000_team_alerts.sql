-- Avisos automáticos à equipa (Telegram): novo pedido, entrega concluída/com problema,
-- pedido de créditos/plano. O envio é feito pela Edge Function `notify-team`, chamada
-- por pg_net com o mesmo segredo do push (cofre `zomar_push_hook`). Não leva dados
-- pessoais: só ids; a função lê o resto no servidor e envia texto mínimo.

CREATE OR REPLACE FUNCTION public.team_alert(p_event text, p_ref uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_secret text;
BEGIN
  BEGIN
    SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'zomar_push_hook';
    IF v_secret IS NULL THEN RETURN; END IF;
    PERFORM net.http_post(
      url     := 'https://gcqakslxtszbimxqlbxa.supabase.co/functions/v1/notify-team',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-hook-secret', v_secret),
      body    := jsonb_build_object('event', p_event, 'ref', p_ref),
      timeout_milliseconds := 5000
    );
  EXCEPTION WHEN OTHERS THEN
    NULL; -- um aviso falhado nunca pode bloquear o pedido do cliente
  END;
END $$;
REVOKE ALL ON FUNCTION public.team_alert(text, uuid) FROM PUBLIC, anon, authenticated;

-- Nova entrega por aceitar
CREATE OR REPLACE FUNCTION public.team_alert_new_delivery()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NEW.current_status = 'created' AND NEW.deliverer_id IS NULL THEN
    PERFORM public.team_alert('new_delivery', NEW.id);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.team_alert_new_delivery() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_team_alert_new_delivery ON public.deliveries;
CREATE TRIGGER trg_team_alert_new_delivery
  AFTER INSERT ON public.deliveries
  FOR EACH ROW EXECUTE FUNCTION public.team_alert_new_delivery();

-- Entrega concluída ou com problema
CREATE OR REPLACE FUNCTION public.team_alert_delivery_status()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NEW.current_status IS DISTINCT FROM OLD.current_status THEN
    IF NEW.current_status = 'completed' THEN
      PERFORM public.team_alert('delivery_completed', NEW.id);
    ELSIF NEW.current_status = 'problem' THEN
      PERFORM public.team_alert('delivery_problem', NEW.id);
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.team_alert_delivery_status() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_team_alert_delivery_status ON public.deliveries;
CREATE TRIGGER trg_team_alert_delivery_status
  AFTER UPDATE OF current_status ON public.deliveries
  FOR EACH ROW EXECUTE FUNCTION public.team_alert_delivery_status();

-- Pedido de pacote de créditos
CREATE OR REPLACE FUNCTION public.team_alert_credit_purchase()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NEW.status = 'pending' THEN
    PERFORM public.team_alert('credit_request', NEW.id);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.team_alert_credit_purchase() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_team_alert_credit_purchase ON public.credit_purchases;
CREATE TRIGGER trg_team_alert_credit_purchase
  AFTER INSERT ON public.credit_purchases
  FOR EACH ROW EXECUTE FUNCTION public.team_alert_credit_purchase();

-- Pedido de plano (pagamento manual)
CREATE OR REPLACE FUNCTION public.team_alert_plan_request()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NEW.status = 'pending' THEN
    PERFORM public.team_alert('plan_request', NEW.id);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.team_alert_plan_request() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_team_alert_plan_request ON public.subscriptions;
CREATE TRIGGER trg_team_alert_plan_request
  AFTER INSERT ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.team_alert_plan_request();

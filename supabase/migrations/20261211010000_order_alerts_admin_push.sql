-- Alertas de pedido novo também para os admins (no telemóvel, mesmo com a app fechada).
--
-- Até aqui: cada entrega nova gerava notificação (→ push) só para os entregadores; o pedido
-- de créditos gerava notificação para os admins, mas nenhum admin tinha o push activado
-- (o convite não aparecia no painel de admin). Agora:
--   1. Entrega nova → notificação também para os admins (o push sai pelo trigger existente
--      `trg_notifications_push`).
--   2. Entrega por aceitar há mais de 5 min → segundo aviso aos entregadores e aviso aos
--      admins, no mesmo cron que já avisa o Telegram (cada entrega só uma vez).
--   3. `send_test_push()` — o próprio utilizador envia um alerta de teste a si mesmo
--      (para confirmar que o telemóvel recebe). Limite: 1 por minuto.

-- ── 1. Entrega nova → admins ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.notify_admins_new_delivery()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NEW.current_status = 'created' AND NEW.deliverer_id IS NULL THEN
    BEGIN
      INSERT INTO public.notifications (user_id, title, message, type, read, delivery_id)
      SELECT p.user_id,
             '🚚 Novo pedido de entrega',
             '"' || left(coalesce(NEW.item_type, 'item'), 60) || '" · ' || left(coalesce(NEW.origin_address, ''), 80)
               || ' (#' || upper(left(NEW.id::text, 8)) || '). Confirme que um entregador aceita.',
             'delivery_status', false, NEW.id
      FROM public.profiles p
      WHERE p.role = 'admin';
    EXCEPTION WHEN OTHERS THEN
      NULL; -- um aviso falhado nunca pode bloquear o pedido do cliente
    END;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.notify_admins_new_delivery() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_notify_admins_new_delivery ON public.deliveries;
CREATE TRIGGER trg_notify_admins_new_delivery
  AFTER INSERT ON public.deliveries
  FOR EACH ROW EXECUTE FUNCTION public.notify_admins_new_delivery();

-- ── 2. Por aceitar há mais de 5 min → entregadores (2.º aviso) e admins ─────
CREATE OR REPLACE FUNCTION public.team_alert_unaccepted()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT d.id, d.item_type, d.origin_address FROM public.deliveries d
    WHERE d.current_status = 'created' AND d.deliverer_id IS NULL
      AND d.created_at < now() - interval '5 minutes'
      AND d.created_at > now() - interval '2 hours'
      AND NOT EXISTS (SELECT 1 FROM public.team_alerted_deliveries t WHERE t.delivery_id = d.id)
    LIMIT 10
  LOOP
    INSERT INTO public.team_alerted_deliveries (delivery_id) VALUES (r.id) ON CONFLICT DO NOTHING;
    PERFORM public.team_alert('unaccepted', r.id);

    BEGIN
      INSERT INTO public.notifications (user_id, title, message, type, read, delivery_id)
      SELECT p.user_id,
             '⏰ Entrega ainda à espera',
             '"' || left(coalesce(r.item_type, 'item'), 60) || '" · ' || left(coalesce(r.origin_address, ''), 80)
               || '. Ainda ninguém aceitou. Aceite já!',
             'delivery_status', false, r.id
      FROM public.profiles p
      WHERE p.role = 'deliverer' AND p.status = 'ativo'
        AND public.wants_notification(p.user_id, 'new_delivery');

      INSERT INTO public.notifications (user_id, title, message, type, read, delivery_id)
      SELECT p.user_id,
             '⚠️ Sem entregador há mais de 5 min',
             '"' || left(coalesce(r.item_type, 'item'), 60) || '" (#' || upper(left(r.id::text, 8))
               || '). Ligue a um entregador ou contacte o cliente.',
             'warning', false, r.id
      FROM public.profiles p
      WHERE p.role = 'admin';
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.team_alert_unaccepted() FROM PUBLIC, anon, authenticated;

-- ── 3. Alerta de teste (o utilizador a si mesmo) ────────────────────────────
CREATE OR REPLACE FUNCTION public.send_test_push()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sessão inválida.');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.push_subscriptions WHERE user_id = v_uid) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Este telemóvel ainda não tem os alertas activados.');
  END IF;
  IF EXISTS (SELECT 1 FROM public.notifications
              WHERE user_id = v_uid AND title = '🔔 Alerta de teste'
                AND created_at > now() - interval '1 minute') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Aguarde um minuto antes de enviar outro teste.');
  END IF;
  INSERT INTO public.notifications (user_id, title, message, type, read)
  VALUES (v_uid, '🔔 Alerta de teste',
          'Está tudo certo: este dispositivo recebe os alertas da ZOMAR mesmo com a app fechada.',
          'info', false);
  RETURN jsonb_build_object('success', true);
END $$;
REVOKE ALL ON FUNCTION public.send_test_push() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_test_push() TO authenticated;

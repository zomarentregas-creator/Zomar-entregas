-- Aviso "pedido sem entregador": entrega por aceitar há mais de 5 minutos.
-- Corre todos os minutos (pg_cron). Cada entrega só é avisada uma vez.
CREATE EXTENSION IF NOT EXISTS pg_cron;

CREATE TABLE IF NOT EXISTS public.team_alerted_deliveries (
  delivery_id uuid PRIMARY KEY,
  alerted_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.team_alerted_deliveries ENABLE ROW LEVEL SECURITY; -- sem políticas: só o servidor

CREATE OR REPLACE FUNCTION public.team_alert_unaccepted()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT d.id FROM public.deliveries d
    WHERE d.current_status = 'created' AND d.deliverer_id IS NULL
      AND d.created_at < now() - interval '5 minutes'
      AND d.created_at > now() - interval '2 hours'
      AND NOT EXISTS (SELECT 1 FROM public.team_alerted_deliveries t WHERE t.delivery_id = d.id)
    LIMIT 10
  LOOP
    INSERT INTO public.team_alerted_deliveries (delivery_id) VALUES (r.id) ON CONFLICT DO NOTHING;
    PERFORM public.team_alert('unaccepted', r.id);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.team_alert_unaccepted() FROM PUBLIC, anon, authenticated;

SELECT cron.unschedule('zomar-team-alert-unaccepted')
  WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'zomar-team-alert-unaccepted');
SELECT cron.schedule('zomar-team-alert-unaccepted', '* * * * *', $$SELECT public.team_alert_unaccepted()$$);

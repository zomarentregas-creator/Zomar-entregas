-- Tarifa por zonas: taxa = taxa de peso + extra pela distância entre zonas (Maputo, Matola, KaTembe, Boane)
CREATE TABLE IF NOT EXISTS public.delivery_zones (
  id text PRIMARY KEY,
  name text NOT NULL,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  detour_km numeric NOT NULL DEFAULT 0 CHECK (detour_km >= 0),
  sort integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS public.distance_bands (
  up_to_km numeric PRIMARY KEY CHECK (up_to_km > 0),
  extra_fee numeric NOT NULL CHECK (extra_fee >= 0)
);
ALTER TABLE public.delivery_zones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.distance_bands ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS zones_read ON public.delivery_zones;
DROP POLICY IF EXISTS zones_admin ON public.delivery_zones;
DROP POLICY IF EXISTS bands_read ON public.distance_bands;
DROP POLICY IF EXISTS bands_admin ON public.distance_bands;
CREATE POLICY zones_read ON public.delivery_zones FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY zones_admin ON public.delivery_zones FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY bands_read ON public.distance_bands FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY bands_admin ON public.distance_bands FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Coordenadas aproximadas (centro de cada zona) — validar num mapa e ajustar se preciso
INSERT INTO public.delivery_zones(id, name, lat, lng, detour_km, sort) VALUES
 ('maputo_cidade',     'Maputo – Baixa e cidade (Polana, Sommerschield, Alto-Maé, Malhangalene)', -25.957, 32.585, 0, 1),
 ('maputo_periferia',  'Maputo – Periferia (Maxaquene, Mavalane, Zimpeto, Magoanine)',           -25.900, 32.600, 0, 2),
 ('katembe',           'KaTembe',                                                                -26.000, 32.560, 12, 3),
 ('matola_norte',      'Matola – Machava, Infulene e Liberdade',                                 -25.925, 32.500, 0, 4),
 ('matola_centro',     'Matola – Fomento, Gare e centro',                                        -25.962, 32.459, 0, 5),
 ('matola_rio',        'Matola – Rio, Malhampsene e Mussumbuluco',                               -25.930, 32.370, 0, 6),
 ('boane',             'Boane',                                                                  -26.044, 32.326, 0, 7)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.distance_bands(up_to_km, extra_fee) VALUES (3,0),(9,40),(18,80),(28,130),(45,200) ON CONFLICT DO NOTHING;

ALTER TABLE public.deliveries
  ADD COLUMN IF NOT EXISTS origin_zone text REFERENCES public.delivery_zones(id),
  ADD COLUMN IF NOT EXISTS destination_zone text REFERENCES public.delivery_zones(id),
  ADD COLUMN IF NOT EXISTS distance_fee numeric NOT NULL DEFAULT 0;

-- Extra de distância entre duas zonas (distância em linha recta x 1,25 + desvio das zonas com ponte/ferry)
CREATE OR REPLACE FUNCTION public.zone_distance_fee(p_origin text, p_dest text)
RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE a public.delivery_zones%ROWTYPE; b public.delivery_zones%ROWTYPE; km numeric; f numeric; mx numeric;
BEGIN
  IF p_origin IS NULL OR p_dest IS NULL THEN
    RAISE EXCEPTION 'Escolha a zona de recolha e a zona de entrega.' USING ERRCODE='P0001';
  END IF;
  SELECT * INTO a FROM public.delivery_zones WHERE id = p_origin AND active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Zona de recolha inválida.' USING ERRCODE='P0001'; END IF;
  SELECT * INTO b FROM public.delivery_zones WHERE id = p_dest AND active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Zona de entrega inválida.' USING ERRCODE='P0001'; END IF;
  IF p_origin = p_dest THEN RETURN 0; END IF;
  km := 6371 * 2 * asin(sqrt(
          power(sin(radians(b.lat - a.lat) / 2), 2) +
          cos(radians(a.lat)) * cos(radians(b.lat)) * power(sin(radians(b.lng - a.lng) / 2), 2)))
        * 1.25 + a.detour_km + b.detour_km;
  SELECT extra_fee INTO f FROM public.distance_bands WHERE up_to_km >= km ORDER BY up_to_km LIMIT 1;
  IF NOT FOUND THEN
    SELECT max(up_to_km) INTO mx FROM public.distance_bands;
    RAISE EXCEPTION 'Fora da área de cobertura (máx. % km).', mx USING ERRCODE='P0001';
  END IF;
  RETURN f;
END $$;
REVOKE ALL ON FUNCTION public.zone_distance_fee(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.zone_distance_fee(text,text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_delivery_fee()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE v_share numeric;
BEGIN
  IF NEW.weight_kg IS NULL THEN
    NEW.delivery_fee := NULL; NEW.deliverer_earning := NULL; NEW.distance_fee := 0;
  ELSE
    NEW.distance_fee := public.zone_distance_fee(NEW.origin_zone, NEW.destination_zone);
    NEW.delivery_fee := public.compute_delivery_fee(NEW.weight_kg, NEW.is_sensitive) + NEW.distance_fee;
    SELECT deliverer_share INTO v_share FROM public.delivery_pricing WHERE id;
    NEW.deliverer_earning := round(NEW.delivery_fee * v_share, 2);
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.enforce_delivery_subscription_quota()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  v_sub uuid; v_pct numeric; v_fee numeric; v_charge numeric; v_balance numeric;
BEGIN
  IF NEW.weight_kg IS NULL THEN
    RAISE EXCEPTION 'Indique o peso do produto para calcular a taxa.' USING ERRCODE = 'P0001';
  END IF;
  v_fee := public.compute_delivery_fee(NEW.weight_kg, NEW.is_sensitive) + public.zone_distance_fee(NEW.origin_zone, NEW.destination_zone);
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

-- zonas e extra de distância não mudam depois de criada a entrega (só admin)
CREATE OR REPLACE FUNCTION public.protect_delivery_zones()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF current_user IN ('authenticated','anon') AND NOT public.is_admin()
     AND (NEW.origin_zone IS DISTINCT FROM OLD.origin_zone
          OR NEW.destination_zone IS DISTINCT FROM OLD.destination_zone
          OR NEW.distance_fee IS DISTINCT FROM OLD.distance_fee) THEN
    RAISE EXCEPTION 'As zonas da entrega não podem ser alteradas.' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_protect_delivery_zones ON public.deliveries;
CREATE TRIGGER trg_protect_delivery_zones BEFORE UPDATE ON public.deliveries FOR EACH ROW EXECUTE FUNCTION public.protect_delivery_zones();

-- Correcção de peso mantém o extra de distância
CREATE OR REPLACE FUNCTION public.propose_weight_adjustment(p_delivery uuid, p_weight numeric, p_sensitive boolean, p_reason text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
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
  v_new := public.compute_delivery_fee(p_weight, COALESCE(p_sensitive,false)) + COALESCE(d.distance_fee, 0);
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
END $$;

-- Taxa de entrega por peso/sensibilidade + fotos do produto.
-- Regra: 150 MT até 4 kg; +30 MT por cada kg acima (arredondado para cima);
-- +30 MT se o produto for sensível/frágil (mesmo abaixo do peso base).
-- O entregador ganha 80% da taxa (definição em delivery_pricing.deliverer_share).
-- Entregas antigas (sem taxa) mantêm a regra anterior (80% do valor declarado).

-- ── Parâmetros de preço (uma só linha, editável pelo admin) ─────────────────
CREATE TABLE IF NOT EXISTS public.delivery_pricing (
  id             boolean PRIMARY KEY DEFAULT true CHECK (id),
  base_fee       numeric(10,2) NOT NULL DEFAULT 150 CHECK (base_fee > 0),
  base_kg        numeric(6,2)  NOT NULL DEFAULT 4   CHECK (base_kg > 0),
  extra_per_kg   numeric(10,2) NOT NULL DEFAULT 30  CHECK (extra_per_kg >= 0),
  sensitive_fee  numeric(10,2) NOT NULL DEFAULT 30  CHECK (sensitive_fee >= 0),
  max_kg         numeric(6,2)  NOT NULL DEFAULT 20  CHECK (max_kg >= 1),
  deliverer_share numeric(4,3) NOT NULL DEFAULT 0.80 CHECK (deliverer_share BETWEEN 0 AND 1),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.delivery_pricing (id) VALUES (true) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.delivery_pricing ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.delivery_pricing FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON public.delivery_pricing TO authenticated;
DROP POLICY IF EXISTS delivery_pricing_read ON public.delivery_pricing;
CREATE POLICY delivery_pricing_read ON public.delivery_pricing FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS delivery_pricing_admin_upd ON public.delivery_pricing;
CREATE POLICY delivery_pricing_admin_upd ON public.delivery_pricing FOR UPDATE TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ── Colunas novas nas entregas ──────────────────────────────────────────────
ALTER TABLE public.deliveries
  ADD COLUMN IF NOT EXISTS weight_kg         numeric(6,2) CHECK (weight_kg IS NULL OR weight_kg > 0),
  ADD COLUMN IF NOT EXISTS is_sensitive      boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS item_category     text CHECK (item_category IS NULL OR item_category IN
      ('roupa', 'calcado', 'eletronico', 'acessorios', 'documentos', 'outro')),
  ADD COLUMN IF NOT EXISTS delivery_fee      numeric(10,2),
  ADD COLUMN IF NOT EXISTS deliverer_earning numeric(10,2);

-- ── Cálculo da taxa (única fonte de verdade) ────────────────────────────────
CREATE OR REPLACE FUNCTION public.compute_delivery_fee(p_weight numeric, p_sensitive boolean)
RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE c record; v_fee numeric;
BEGIN
  SELECT * INTO c FROM public.delivery_pricing WHERE id;
  IF p_weight IS NULL OR p_weight <= 0 THEN
    RAISE EXCEPTION 'Indique o peso do produto.' USING ERRCODE = 'P0001';
  END IF;
  IF p_weight > c.max_kg THEN
    RAISE EXCEPTION 'Peso acima de % kg: contacte a ZOMAR.', c.max_kg USING ERRCODE = 'P0001';
  END IF;
  v_fee := c.base_fee + c.extra_per_kg * ceil(greatest(0, p_weight - c.base_kg))
           + CASE WHEN coalesce(p_sensitive, false) THEN c.sensitive_fee ELSE 0 END;
  RETURN round(v_fee, 2);
END $$;
REVOKE ALL ON FUNCTION public.compute_delivery_fee(numeric, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.compute_delivery_fee(numeric, boolean) TO authenticated;

-- A taxa e o ganho são sempre calculados no servidor (o cliente não os define)
CREATE OR REPLACE FUNCTION public.set_delivery_fee()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_share numeric;
BEGIN
  IF NEW.weight_kg IS NULL THEN
    NEW.delivery_fee := NULL;
    NEW.deliverer_earning := NULL;
  ELSE
    NEW.delivery_fee := public.compute_delivery_fee(NEW.weight_kg, NEW.is_sensitive);
    SELECT deliverer_share INTO v_share FROM public.delivery_pricing WHERE id;
    NEW.deliverer_earning := round(NEW.delivery_fee * v_share, 2);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.set_delivery_fee() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_set_delivery_fee ON public.deliveries;
CREATE TRIGGER trg_set_delivery_fee BEFORE INSERT ON public.deliveries
  FOR EACH ROW EXECUTE FUNCTION public.set_delivery_fee();

-- Saldo do entregador: ganho novo, ou 80% do valor declarado nas entregas antigas
CREATE OR REPLACE FUNCTION public.deliverer_available_balance()
RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT GREATEST(
    COALESCE((SELECT SUM(COALESCE(deliverer_earning, round(estimated_value * 0.8, 2)))
                FROM public.deliveries
               WHERE deliverer_id = auth.uid() AND current_status = 'completed'), 0)
    -
    COALESCE((SELECT SUM(amount)
                FROM public.withdrawals
               WHERE user_id = auth.uid() AND status IN ('pending', 'approved', 'completed')), 0),
    0
  );
$$;

-- Guarda: peso, sensibilidade, taxa e ganho não mudam depois de criados (só o admin)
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
       OR NEW.deliverer_earning IS DISTINCT FROM OLD.deliverer_earning THEN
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

-- ── Fotos do produto ────────────────────────────────────────────────────────
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('delivery-items', 'delivery-items', false, 3145728, ARRAY['image/jpeg','image/png','image/webp'])
ON CONFLICT (id) DO UPDATE
  SET public = false, file_size_limit = 3145728,
      allowed_mime_types = ARRAY['image/jpeg','image/png','image/webp'];

CREATE TABLE IF NOT EXISTS public.delivery_item_photos (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id uuid NOT NULL REFERENCES public.deliveries(id) ON DELETE CASCADE,
  path        text NOT NULL UNIQUE,
  created_by  uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS delivery_item_photos_delivery_idx ON public.delivery_item_photos (delivery_id);
ALTER TABLE public.delivery_item_photos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.delivery_item_photos FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.delivery_item_photos TO authenticated;

-- Quem vê as fotos: admin, o dono, o entregador atribuído e (enquanto disponível) qualquer entregador
CREATE OR REPLACE FUNCTION public.can_view_item_photos(p_delivery_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.deliveries d
     WHERE d.id = p_delivery_id
       AND (d.entrepreneur_id = auth.uid()
            OR d.deliverer_id = auth.uid()
            OR (d.deliverer_id IS NULL AND d.current_status IN ('created', 'scheduled')
                AND public.current_role_name() = 'deliverer'))
  );
$$;
REVOKE ALL ON FUNCTION public.can_view_item_photos(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_view_item_photos(uuid) TO authenticated;

DROP POLICY IF EXISTS delivery_item_photos_select ON public.delivery_item_photos;
CREATE POLICY delivery_item_photos_select ON public.delivery_item_photos
  FOR SELECT TO authenticated USING (public.can_view_item_photos(delivery_id));

CREATE OR REPLACE FUNCTION public.add_delivery_item_photo(p_delivery_id uuid, p_path text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE d record; v_count int;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sessão inválida.');
  END IF;
  SELECT id, entrepreneur_id, current_status INTO d FROM public.deliveries WHERE id = p_delivery_id;
  IF NOT FOUND OR d.entrepreneur_id IS DISTINCT FROM auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sem permissão.');
  END IF;
  IF d.current_status IN ('completed', 'cancelled') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Entrega encerrada.');
  END IF;
  IF p_path IS NULL OR p_path !~ ('^' || p_delivery_id::text || '/[0-9a-f-]{36}\.(jpg|png|webp)$') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Caminho inválido.');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'delivery-items' AND name = p_path) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Ficheiro não encontrado.');
  END IF;
  SELECT count(*) INTO v_count FROM public.delivery_item_photos WHERE delivery_id = p_delivery_id;
  IF v_count >= 3 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Máximo de 3 fotos.');
  END IF;
  INSERT INTO public.delivery_item_photos (delivery_id, path, created_by)
  VALUES (p_delivery_id, p_path, auth.uid()) ON CONFLICT (path) DO NOTHING;
  RETURN jsonb_build_object('success', true);
END $$;
REVOKE ALL ON FUNCTION public.add_delivery_item_photo(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_delivery_item_photo(uuid, text) TO authenticated;

DROP POLICY IF EXISTS "delivery_items_insert" ON storage.objects;
CREATE POLICY "delivery_items_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'delivery-items'
    AND EXISTS (
      SELECT 1 FROM public.deliveries d
       WHERE d.id::text = (storage.foldername(name))[1]
         AND d.entrepreneur_id = (SELECT auth.uid())
         AND d.current_status NOT IN ('completed', 'cancelled')
    )
    AND (SELECT count(*) FROM storage.objects o
          WHERE o.bucket_id = 'delivery-items'
            AND (storage.foldername(o.name))[1] = (storage.foldername(name))[1]) < 3
  );

DROP POLICY IF EXISTS "delivery_items_read" ON storage.objects;
CREATE POLICY "delivery_items_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'delivery-items'
    AND public.can_view_item_photos(((storage.foldername(name))[1])::uuid)
  );

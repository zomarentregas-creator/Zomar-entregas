-- Prova de entrega com foto.
-- Bucket privado; só o entregador da entrega envia; só as partes (e admin) vêem.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('delivery-proofs', 'delivery-proofs', false, 3145728,
        ARRAY['image/jpeg','image/png','image/webp'])
ON CONFLICT (id) DO UPDATE
  SET public = false,
      file_size_limit = 3145728,
      allowed_mime_types = ARRAY['image/jpeg','image/png','image/webp'];

CREATE TABLE IF NOT EXISTS public.delivery_proofs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id uuid NOT NULL REFERENCES public.deliveries(id) ON DELETE CASCADE,
  path        text NOT NULL UNIQUE,
  created_by  uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS delivery_proofs_delivery_idx ON public.delivery_proofs (delivery_id);

ALTER TABLE public.delivery_proofs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.delivery_proofs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.delivery_proofs TO authenticated;

DROP POLICY IF EXISTS delivery_proofs_select ON public.delivery_proofs;
CREATE POLICY delivery_proofs_select ON public.delivery_proofs
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR EXISTS (SELECT 1 FROM public.deliveries d
                WHERE d.id = delivery_proofs.delivery_id
                  AND (d.entrepreneur_id = (SELECT auth.uid()) OR d.deliverer_id = (SELECT auth.uid())))
  );

-- Regista a prova (o ficheiro já foi enviado para o bucket)
CREATE OR REPLACE FUNCTION public.add_delivery_proof(p_delivery_id uuid, p_path text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE d record; v_count int;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sessão inválida.');
  END IF;
  SELECT id, deliverer_id, current_status INTO d FROM public.deliveries WHERE id = p_delivery_id;
  IF NOT FOUND OR d.deliverer_id IS DISTINCT FROM auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sem permissão.');
  END IF;
  IF d.current_status NOT IN ('in_progress', 'completed') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Entrega não está em curso.');
  END IF;
  IF p_path IS NULL OR p_path !~ ('^' || p_delivery_id::text || '/[0-9a-f-]{36}\.(jpg|png|webp)$') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Caminho inválido.');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'delivery-proofs' AND name = p_path) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Ficheiro não encontrado.');
  END IF;
  SELECT count(*) INTO v_count FROM public.delivery_proofs WHERE delivery_id = p_delivery_id;
  IF v_count >= 3 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Máximo de 3 fotos por entrega.');
  END IF;
  INSERT INTO public.delivery_proofs (delivery_id, path, created_by)
  VALUES (p_delivery_id, p_path, auth.uid())
  ON CONFLICT (path) DO NOTHING;
  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION public.add_delivery_proof(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_delivery_proof(uuid, text) TO authenticated;

-- Storage: o entregador envia para a pasta da sua entrega; as partes leem.
DROP POLICY IF EXISTS "delivery_proofs_insert" ON storage.objects;
CREATE POLICY "delivery_proofs_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'delivery-proofs'
    AND EXISTS (
      SELECT 1 FROM public.deliveries d
       WHERE d.id::text = (storage.foldername(name))[1]
         AND d.deliverer_id = (SELECT auth.uid())
         AND d.current_status IN ('in_progress', 'completed')
    )
  );

DROP POLICY IF EXISTS "delivery_proofs_read" ON storage.objects;
CREATE POLICY "delivery_proofs_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'delivery-proofs'
    AND (
      public.is_admin()
      OR EXISTS (
        SELECT 1 FROM public.deliveries d
         WHERE d.id::text = (storage.foldername(name))[1]
           AND (d.entrepreneur_id = (SELECT auth.uid()) OR d.deliverer_id = (SELECT auth.uid()))
      )
    )
  );

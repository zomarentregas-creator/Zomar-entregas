-- Auditoria de segurança (lista de 14 ataques comuns). Correcções pequenas e seguras.

-- (4/5) Valor do item: nunca negativo nem absurdo (peso/taxa já são validados no servidor).
ALTER TABLE public.deliveries
  DROP CONSTRAINT IF EXISTS deliveries_estimated_value_range;
ALTER TABLE public.deliveries
  ADD CONSTRAINT deliveries_estimated_value_range
  CHECK (estimated_value IS NULL OR (estimated_value > 0 AND estimated_value <= 30000));

-- (9) Perfil: além do papel/estado/verificação, o utilizador também não pode
-- mudar identificadores, data de criação (janela de 14 dias das indicações)
-- nem o código de indicação (gerado só pelo servidor).
CREATE OR REPLACE FUNCTION public.prevent_privileged_profile_changes()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  role_changed boolean;
BEGIN
  IF current_user IN ('authenticated', 'anon') AND NOT COALESCE(public.is_admin(), false) THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.role IS NOT NULL AND NEW.role NOT IN ('entrepreneur', 'deliverer') THEN
        RAISE EXCEPTION 'Papel inválido.' USING ERRCODE = '42501';
      END IF;
      NEW.status            := 'ativo';
      NEW.trust_score       := 5.0;
      NEW.phone_verified    := false;
      NEW.document_verified := false;
      NEW.document_status   := 'none';
      NEW.document_reject_reason := NULL;
      NEW.document_selfie_url := NULL;
      NEW.suspension_reason := NULL;
      NEW.stripe_customer_id := NULL;
      NEW.referral_code     := NULL;
      NEW.created_at        := now();
      RETURN NEW;
    END IF;
    role_changed := NEW.role IS DISTINCT FROM OLD.role
      AND NOT (OLD.role IS NULL AND NEW.role IN ('entrepreneur', 'deliverer'));
    IF role_changed
       OR NEW.status             IS DISTINCT FROM OLD.status
       OR NEW.trust_score        IS DISTINCT FROM OLD.trust_score
       OR NEW.document_verified  IS DISTINCT FROM OLD.document_verified
       OR NEW.document_type      IS DISTINCT FROM OLD.document_type
       OR NEW.document_number    IS DISTINCT FROM OLD.document_number
       OR NEW.document_url       IS DISTINCT FROM OLD.document_url
       OR NEW.document_status    IS DISTINCT FROM OLD.document_status
       OR NEW.document_reject_reason IS DISTINCT FROM OLD.document_reject_reason
       OR NEW.document_selfie_url IS DISTINCT FROM OLD.document_selfie_url
       OR NEW.suspension_reason  IS DISTINCT FROM OLD.suspension_reason
       OR NEW.phone_verified     IS DISTINCT FROM OLD.phone_verified
       OR NEW.stripe_customer_id IS DISTINCT FROM OLD.stripe_customer_id
       OR NEW.email              IS DISTINCT FROM OLD.email
       OR NEW.user_id            IS DISTINCT FROM OLD.user_id
       OR NEW.id                 IS DISTINCT FROM OLD.id
       OR NEW.created_at         IS DISTINCT FROM OLD.created_at
       OR NEW.referral_code      IS DISTINCT FROM OLD.referral_code THEN
      RAISE EXCEPTION 'Alteração de campos privilegiados do perfil não autorizada'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- Funções SECURITY DEFINER que não precisam de ser chamáveis por fora.
REVOKE EXECUTE ON FUNCTION public.enforce_deliverer_value_limit() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.zone_distance_fee(text, text) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.zone_distance_fee(text, text) TO authenticated;

-- (Storage) A política de fotos do item contava TODOS os ficheiros do bucket
-- (condição sempre verdadeira), por isso a plataforma inteira só aceitaria 3
-- fotos. Passa a contar por entrega.
DROP POLICY IF EXISTS delivery_items_insert ON storage.objects;
CREATE POLICY delivery_items_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'delivery-items'
    AND EXISTS (
      SELECT 1 FROM public.deliveries d
      WHERE d.id::text = (storage.foldername(objects.name))[1]
        AND d.entrepreneur_id = (SELECT auth.uid())
        AND d.current_status <> ALL (ARRAY['completed','cancelled'])
    )
    AND (
      SELECT count(*) FROM storage.objects o
      WHERE o.bucket_id = 'delivery-items'
        AND (storage.foldername(o.name))[1] = (storage.foldername(objects.name))[1]
    ) < 3
  );

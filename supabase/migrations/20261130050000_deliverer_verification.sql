-- Verificação de entregadores em dois níveis: não verificado só aceita entregas até um valor limite.
ALTER TABLE public.platform_settings ADD COLUMN IF NOT EXISTS unverified_deliverer_max_value numeric NOT NULL DEFAULT 1500 CHECK (unverified_deliverer_max_value >= 0);
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS document_status text NOT NULL DEFAULT 'none' CHECK (document_status IN ('none','pending','approved','rejected')),
  ADD COLUMN IF NOT EXISTS document_reject_reason text,
  ADD COLUMN IF NOT EXISTS document_selfie_url text;
UPDATE public.profiles SET document_status = 'approved' WHERE document_verified AND document_status = 'none';

-- Campos de verificação só mudam por RPC/admin
CREATE OR REPLACE FUNCTION public.prevent_privileged_profile_changes()
RETURNS trigger LANGUAGE plpgsql SET search_path TO ''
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
       OR NEW.email              IS DISTINCT FROM OLD.email THEN
      RAISE EXCEPTION 'Alteração de campos privilegiados do perfil não autorizada'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- Estado do próprio entregador
CREATE OR REPLACE FUNCTION public.my_deliverer_tier()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'verified', COALESCE(p.document_verified, false),
    'status', COALESCE(p.document_status, 'none'),
    'reject_reason', p.document_reject_reason,
    'max_value', CASE WHEN COALESCE(p.document_verified,false) THEN NULL
                      ELSE (SELECT unverified_deliverer_max_value FROM public.platform_settings ORDER BY id LIMIT 1) END)
  FROM public.profiles p WHERE p.user_id = auth.uid();
$$;

-- Submeter documento (entregador)
CREATE OR REPLACE FUNCTION public.submit_deliverer_document(p_type text, p_number text, p_path text, p_selfie_path text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_role text; v_status text; v_name text; a record;
BEGIN
  SELECT role, document_status, full_name INTO v_role, v_status, v_name FROM public.profiles WHERE user_id = auth.uid();
  IF v_role IS DISTINCT FROM 'deliverer' THEN RAISE EXCEPTION 'Apenas entregadores.' USING ERRCODE='42501'; END IF;
  IF v_status = 'approved' THEN RAISE EXCEPTION 'O teu documento já está verificado.' USING ERRCODE='P0001'; END IF;
  IF v_status = 'pending' THEN RAISE EXCEPTION 'Já enviaste um documento; aguarda a análise.' USING ERRCODE='P0001'; END IF;
  IF p_type NOT IN ('bi','passaporte','carta') THEN RAISE EXCEPTION 'Tipo de documento inválido.' USING ERRCODE='P0001'; END IF;
  IF p_number IS NULL OR length(btrim(p_number)) < 4 OR length(btrim(p_number)) > 30 THEN RAISE EXCEPTION 'Número de documento inválido.' USING ERRCODE='P0001'; END IF;
  IF p_path IS NULL OR p_selfie_path IS NULL
     OR p_path NOT LIKE auth.uid()::text || '/%' OR p_selfie_path NOT LIKE auth.uid()::text || '/%'
     OR NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'documents' AND name = p_path)
     OR NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'documents' AND name = p_selfie_path) THEN
    RAISE EXCEPTION 'Envia a foto do documento e a selfie.' USING ERRCODE='P0001';
  END IF;
  UPDATE public.profiles SET document_type = p_type, document_number = btrim(p_number), document_url = p_path,
         document_selfie_url = p_selfie_path, document_status = 'pending', document_reject_reason = NULL, document_verified = false
   WHERE user_id = auth.uid();
  FOR a IN SELECT user_id FROM public.profiles WHERE role = 'admin' LOOP
    INSERT INTO public.notifications(user_id, title, message, type)
    VALUES (a.user_id, 'Documento para verificar', format('%s enviou um documento de identificação.', COALESCE(v_name, 'Um entregador')), 'info');
  END LOOP;
END $$;

-- Revisão (admin)
CREATE OR REPLACE FUNCTION public.admin_review_document(p_user uuid, p_approve boolean, p_reason text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Apenas administradores.' USING ERRCODE='42501'; END IF;
  IF NOT p_approve AND (p_reason IS NULL OR length(btrim(p_reason)) < 3) THEN
    RAISE EXCEPTION 'Indica o motivo da rejeição.' USING ERRCODE='P0001';
  END IF;
  UPDATE public.profiles SET
    document_verified = p_approve,
    document_status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
    document_reject_reason = CASE WHEN p_approve THEN NULL ELSE left(btrim(p_reason), 300) END
  WHERE user_id = p_user AND document_status = 'pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'Não há documento pendente para este utilizador.' USING ERRCODE='P0001'; END IF;
  INSERT INTO public.notifications(user_id, title, message, type)
  VALUES (p_user,
    CASE WHEN p_approve THEN 'Conta verificada' ELSE 'Documento rejeitado' END,
    CASE WHEN p_approve THEN 'Já podes aceitar entregas de qualquer valor.' ELSE 'Motivo: ' || left(btrim(p_reason), 300) || '. Envia o documento de novo.' END,
    CASE WHEN p_approve THEN 'success' ELSE 'warning' END);
END $$;

-- Limite de valor ao aceitar entregas
CREATE OR REPLACE FUNCTION public.enforce_deliverer_value_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_limit numeric; v_ok boolean;
BEGIN
  IF OLD.deliverer_id IS NULL AND NEW.deliverer_id IS NOT NULL AND NOT COALESCE(public.is_admin(), false) THEN
    SELECT unverified_deliverer_max_value INTO v_limit FROM public.platform_settings ORDER BY id LIMIT 1;
    SELECT COALESCE(document_verified, false) INTO v_ok FROM public.profiles WHERE user_id = NEW.deliverer_id;
    IF NOT COALESCE(v_ok, false) AND NEW.estimated_value > COALESCE(v_limit, 1500) THEN
      RAISE EXCEPTION 'Esta entrega vale % MT. Verifica a tua identidade para aceitar entregas acima de % MT.', NEW.estimated_value, COALESCE(v_limit, 1500)
        USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_enforce_deliverer_value_limit ON public.deliveries;
CREATE TRIGGER trg_enforce_deliverer_value_limit BEFORE UPDATE OF deliverer_id ON public.deliveries
  FOR EACH ROW EXECUTE FUNCTION public.enforce_deliverer_value_limit();

REVOKE ALL ON FUNCTION public.my_deliverer_tier() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.submit_deliverer_document(text,text,text,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_review_document(uuid,boolean,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_deliverer_tier() TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_deliverer_document(text,text,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_review_document(uuid,boolean,text) TO authenticated;

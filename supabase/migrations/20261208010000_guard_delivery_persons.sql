-- delivery_persons: o entregador podia editar a própria linha inteira (rating, trust_score,
-- document_verified, total_deliveries, status). Passa a só poder mexer em campos operacionais.
CREATE OR REPLACE FUNCTION public.guard_delivery_persons()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
BEGIN
  IF current_user IN ('authenticated', 'anon') AND NOT COALESCE(public.is_admin(), false) THEN
    IF TG_OP = 'INSERT' THEN
      NEW.rating            := 5.0;
      NEW.total_deliveries  := 0;
      NEW.status            := 'ativo';
      NEW.document_verified := false;
      NEW.trust_score       := 5.0;
      RETURN NEW;
    END IF;
    IF NEW.user_id           IS DISTINCT FROM OLD.user_id
       OR NEW.rating           IS DISTINCT FROM OLD.rating
       OR NEW.total_deliveries IS DISTINCT FROM OLD.total_deliveries
       OR NEW.status           IS DISTINCT FROM OLD.status
       OR NEW.document_verified IS DISTINCT FROM OLD.document_verified
       OR NEW.trust_score      IS DISTINCT FROM OLD.trust_score THEN
      RAISE EXCEPTION 'Alteração de campos protegidos do entregador não autorizada'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_guard_delivery_persons ON public.delivery_persons;
CREATE TRIGGER trg_guard_delivery_persons
  BEFORE INSERT OR UPDATE ON public.delivery_persons
  FOR EACH ROW EXECUTE FUNCTION public.guard_delivery_persons();

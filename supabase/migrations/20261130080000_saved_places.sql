-- Endereços e contactos guardados do empreendedor (para preencher entregas mais depressa).

CREATE TABLE IF NOT EXISTS public.saved_places (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL DEFAULT auth.uid(),
  label         text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 40),
  address       text NOT NULL CHECK (char_length(btrim(address)) BETWEEN 5 AND 200),
  zone          text NOT NULL REFERENCES public.delivery_zones(id),
  contact_name  text CHECK (contact_name IS NULL OR char_length(contact_name) <= 60),
  contact_phone text CHECK (contact_phone IS NULL OR contact_phone ~ '^\+?[0-9 ]{8,15}$'),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS saved_places_user_idx ON public.saved_places (user_id, created_at DESC);

ALTER TABLE public.saved_places ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS saved_places_select ON public.saved_places;
DROP POLICY IF EXISTS saved_places_insert ON public.saved_places;
DROP POLICY IF EXISTS saved_places_update ON public.saved_places;
DROP POLICY IF EXISTS saved_places_delete ON public.saved_places;
CREATE POLICY saved_places_select ON public.saved_places FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY saved_places_insert ON public.saved_places FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY saved_places_update ON public.saved_places FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY saved_places_delete ON public.saved_places FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));
REVOKE ALL ON public.saved_places FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.saved_places TO authenticated;

-- Máximo de 20 por utilizador
CREATE OR REPLACE FUNCTION public.limit_saved_places()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF (SELECT count(*) FROM public.saved_places WHERE user_id = NEW.user_id) >= 20 THEN
    RAISE EXCEPTION 'Podes guardar no máximo 20 endereços. Apaga algum para guardar outro.';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.limit_saved_places() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_limit_saved_places ON public.saved_places;
CREATE TRIGGER trg_limit_saved_places BEFORE INSERT ON public.saved_places
  FOR EACH ROW EXECUTE FUNCTION public.limit_saved_places();

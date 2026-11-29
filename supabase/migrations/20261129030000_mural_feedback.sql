-- Mural da ZOMAR (promoções/novidades, só o admin publica) + Feedback
-- (empreendedores e entregadores; privado ou público; admin responde e modera).

CREATE OR REPLACE FUNCTION public.current_role_name()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT role FROM public.profiles WHERE user_id = auth.uid() LIMIT 1 $$;
REVOKE ALL ON FUNCTION public.current_role_name() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_role_name() TO authenticated;

-- ── Publicações ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.mural_posts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind       text NOT NULL DEFAULT 'news' CHECK (kind IN ('news', 'promo')),
  title      text NOT NULL CHECK (length(title) BETWEEN 3 AND 120),
  body       text NOT NULL CHECK (length(body) BETWEEN 5 AND 2000),
  link_url   text CHECK (link_url IS NULL OR (link_url ~ '^https://' AND length(link_url) <= 500)),
  audience   text NOT NULL DEFAULT 'all' CHECK (audience IN ('all', 'entrepreneur', 'deliverer')),
  pinned     boolean NOT NULL DEFAULT false,
  published  boolean NOT NULL DEFAULT true,
  ends_at    timestamptz,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.mural_posts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mural_posts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mural_posts TO authenticated;

DROP POLICY IF EXISTS mural_posts_read ON public.mural_posts;
CREATE POLICY mural_posts_read ON public.mural_posts FOR SELECT TO authenticated
  USING (public.is_admin()
         OR (published AND (ends_at IS NULL OR ends_at > now())
             AND (audience = 'all' OR audience = public.current_role_name())));
DROP POLICY IF EXISTS mural_posts_admin_ins ON public.mural_posts;
CREATE POLICY mural_posts_admin_ins ON public.mural_posts FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS mural_posts_admin_upd ON public.mural_posts;
CREATE POLICY mural_posts_admin_upd ON public.mural_posts FOR UPDATE TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS mural_posts_admin_del ON public.mural_posts;
CREATE POLICY mural_posts_admin_del ON public.mural_posts FOR DELETE TO authenticated
  USING (public.is_admin());

CREATE OR REPLACE FUNCTION public.mural_posts_touch()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$ BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
DROP TRIGGER IF EXISTS trg_mural_posts_touch ON public.mural_posts;
CREATE TRIGGER trg_mural_posts_touch BEFORE UPDATE ON public.mural_posts
  FOR EACH ROW EXECUTE FUNCTION public.mural_posts_touch();

-- Aviso (respeita a preferência "Novidades da ZOMAR") quando uma publicação sai
CREATE OR REPLACE FUNCTION public.mural_notify_post()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NEW.published AND (TG_OP = 'INSERT' OR OLD.published IS DISTINCT FROM true) THEN
    INSERT INTO public.notifications (user_id, title, message, type, read)
    SELECT p.user_id,
           CASE NEW.kind WHEN 'promo' THEN '🎁 ' ELSE '📣 ' END || left(NEW.title, 90),
           left(NEW.body, 140), 'info', false
      FROM public.profiles p
     WHERE p.role IN ('entrepreneur', 'deliverer') AND p.status = 'ativo'
       AND (NEW.audience = 'all' OR NEW.audience = p.role)
       AND public.wants_notification(p.user_id, 'system_news');
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.mural_notify_post() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_mural_notify_post ON public.mural_posts;
CREATE TRIGGER trg_mural_notify_post AFTER INSERT OR UPDATE OF published ON public.mural_posts
  FOR EACH ROW EXECUTE FUNCTION public.mural_notify_post();

-- ── Reacções às publicações ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.mural_reactions (
  post_id  uuid NOT NULL REFERENCES public.mural_posts(id) ON DELETE CASCADE,
  user_id  uuid NOT NULL,
  reaction text NOT NULL CHECK (reaction IN ('like', 'love', 'useful')),
  PRIMARY KEY (post_id, user_id)
);
ALTER TABLE public.mural_reactions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mural_reactions FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.react_to_post(p_post_id uuid, p_reaction text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('success', false, 'error', 'Sessão inválida.'); END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.mural_posts p
     WHERE p.id = p_post_id AND p.published AND (p.ends_at IS NULL OR p.ends_at > now())
       AND (p.audience = 'all' OR p.audience = public.current_role_name())
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Publicação indisponível.');
  END IF;
  IF p_reaction IS NULL THEN
    DELETE FROM public.mural_reactions WHERE post_id = p_post_id AND user_id = auth.uid();
  ELSIF p_reaction IN ('like', 'love', 'useful') THEN
    INSERT INTO public.mural_reactions (post_id, user_id, reaction) VALUES (p_post_id, auth.uid(), p_reaction)
    ON CONFLICT (post_id, user_id) DO UPDATE SET reaction = EXCLUDED.reaction;
  ELSE
    RETURN jsonb_build_object('success', false, 'error', 'Reacção inválida.');
  END IF;
  RETURN jsonb_build_object('success', true);
END $$;
REVOKE ALL ON FUNCTION public.react_to_post(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.react_to_post(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.list_mural_posts()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce(jsonb_agg(s.j ORDER BY s.pinned DESC, s.created_at DESC), '[]'::jsonb)
    FROM (
      SELECT p.pinned, p.created_at,
             jsonb_build_object(
               'id', p.id, 'kind', p.kind, 'title', p.title, 'body', p.body,
               'link_url', p.link_url, 'pinned', p.pinned, 'ends_at', p.ends_at,
               'created_at', p.created_at,
               'reactions', coalesce((SELECT jsonb_object_agg(r.reaction, r.c)
                                        FROM (SELECT reaction, count(*) AS c FROM public.mural_reactions
                                               WHERE post_id = p.id GROUP BY reaction) r), '{}'::jsonb),
               'my_reaction', (SELECT reaction FROM public.mural_reactions
                                WHERE post_id = p.id AND user_id = auth.uid())
             ) AS j
        FROM public.mural_posts p
       WHERE auth.uid() IS NOT NULL AND p.published AND (p.ends_at IS NULL OR p.ends_at > now())
         AND (p.audience = 'all' OR p.audience = public.current_role_name())
       ORDER BY p.pinned DESC, p.created_at DESC
       LIMIT 50
    ) s;
$$;
REVOKE ALL ON FUNCTION public.list_mural_posts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_mural_posts() TO authenticated;

-- ── Feedback ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.feedback (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL,
  category    text NOT NULL CHECK (category IN ('sugestao', 'problema', 'elogio', 'duvida')),
  message     text NOT NULL CHECK (length(message) BETWEEN 5 AND 1000),
  visibility  text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'public')),
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_review', 'done', 'declined')),
  admin_reply text CHECK (admin_reply IS NULL OR length(admin_reply) <= 1000),
  replied_at  timestamptz,
  hidden      boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS feedback_user_idx ON public.feedback (user_id, created_at DESC);
ALTER TABLE public.feedback ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.feedback FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.feedback TO authenticated;
DROP POLICY IF EXISTS feedback_read ON public.feedback;
CREATE POLICY feedback_read ON public.feedback FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.is_admin());

CREATE TABLE IF NOT EXISTS public.feedback_votes (
  feedback_id uuid NOT NULL REFERENCES public.feedback(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL,
  PRIMARY KEY (feedback_id, user_id)
);
ALTER TABLE public.feedback_votes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.feedback_votes FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.submit_feedback(p_category text, p_message text, p_visibility text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_msg text := btrim(coalesce(p_message, '')); v_role text; v_name text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('success', false, 'error', 'Sessão inválida.'); END IF;
  SELECT role, split_part(coalesce(full_name, ''), ' ', 1) INTO v_role, v_name
    FROM public.profiles WHERE user_id = auth.uid() LIMIT 1;
  IF v_role NOT IN ('entrepreneur', 'deliverer') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sem permissão.');
  END IF;
  IF p_category NOT IN ('sugestao', 'problema', 'elogio', 'duvida') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Categoria inválida.');
  END IF;
  IF p_visibility NOT IN ('private', 'public') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Visibilidade inválida.');
  END IF;
  IF length(v_msg) < 5 OR length(v_msg) > 1000 THEN
    RETURN jsonb_build_object('success', false, 'error', 'A mensagem deve ter entre 5 e 1000 caracteres.');
  END IF;
  IF (SELECT count(*) FROM public.feedback WHERE user_id = auth.uid() AND created_at > now() - interval '24 hours') >= 5 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Limite de 5 mensagens por dia atingido.');
  END IF;
  INSERT INTO public.feedback (user_id, category, message, visibility)
  VALUES (auth.uid(), p_category, v_msg, p_visibility);
  -- avisa os administradores
  INSERT INTO public.notifications (user_id, title, message, type, read)
  SELECT a.user_id, '💬 Novo feedback', left(coalesce(nullif(v_name, ''), 'Utilizador') || ': ' || v_msg, 140), 'info', false
    FROM public.profiles a WHERE a.role = 'admin';
  RETURN jsonb_build_object('success', true);
END $$;
REVOKE ALL ON FUNCTION public.submit_feedback(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_feedback(text, text, text) TO authenticated;

-- Feedback público (só o primeiro nome do autor)
CREATE OR REPLACE FUNCTION public.list_public_feedback()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce(jsonb_agg(s.j ORDER BY s.votes DESC, s.created_at DESC), '[]'::jsonb)
    FROM (
      SELECT f.created_at,
             (SELECT count(*) FROM public.feedback_votes v WHERE v.feedback_id = f.id) AS votes,
             jsonb_build_object(
               'id', f.id, 'category', f.category, 'message', f.message, 'status', f.status,
               'admin_reply', f.admin_reply, 'created_at', f.created_at,
               'author', coalesce(nullif(split_part(coalesce(p.full_name, ''), ' ', 1), ''), 'Utilizador'),
               'author_role', p.role,
               'votes', (SELECT count(*) FROM public.feedback_votes v WHERE v.feedback_id = f.id),
               'my_vote', EXISTS (SELECT 1 FROM public.feedback_votes v WHERE v.feedback_id = f.id AND v.user_id = auth.uid()),
               'mine', f.user_id = auth.uid()
             ) AS j
        FROM public.feedback f
        LEFT JOIN public.profiles p ON p.user_id = f.user_id
       WHERE auth.uid() IS NOT NULL AND f.visibility = 'public' AND NOT f.hidden
       ORDER BY f.created_at DESC
       LIMIT 100
    ) s;
$$;
REVOKE ALL ON FUNCTION public.list_public_feedback() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_public_feedback() TO authenticated;

CREATE OR REPLACE FUNCTION public.toggle_feedback_vote(p_feedback_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE f record; v_has boolean; v_count int;
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('success', false, 'error', 'Sessão inválida.'); END IF;
  SELECT id, user_id INTO f FROM public.feedback
   WHERE id = p_feedback_id AND visibility = 'public' AND NOT hidden;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'Indisponível.'); END IF;
  IF f.user_id = auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Não pode apoiar o seu próprio feedback.');
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.feedback_votes WHERE feedback_id = p_feedback_id AND user_id = auth.uid()) INTO v_has;
  IF v_has THEN
    DELETE FROM public.feedback_votes WHERE feedback_id = p_feedback_id AND user_id = auth.uid();
  ELSE
    INSERT INTO public.feedback_votes (feedback_id, user_id) VALUES (p_feedback_id, auth.uid());
  END IF;
  SELECT count(*) INTO v_count FROM public.feedback_votes WHERE feedback_id = p_feedback_id;
  RETURN jsonb_build_object('success', true, 'voted', NOT v_has, 'votes', v_count);
END $$;
REVOKE ALL ON FUNCTION public.toggle_feedback_vote(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.toggle_feedback_vote(uuid) TO authenticated;

-- Admin: lista tudo com o autor
CREATE OR REPLACE FUNCTION public.admin_list_feedback()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Sem permissão.'; END IF;
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'id', f.id, 'category', f.category, 'message', f.message, 'visibility', f.visibility,
             'status', f.status, 'admin_reply', f.admin_reply, 'hidden', f.hidden,
             'created_at', f.created_at, 'author', coalesce(nullif(p.full_name, ''), p.email, 'Utilizador'),
             'author_role', p.role,
             'votes', (SELECT count(*) FROM public.feedback_votes v WHERE v.feedback_id = f.id)
           ) ORDER BY f.created_at DESC), '[]'::jsonb)
      FROM (SELECT * FROM public.feedback ORDER BY created_at DESC LIMIT 200) f
      LEFT JOIN public.profiles p ON p.user_id = f.user_id
  );
END $$;
REVOKE ALL ON FUNCTION public.admin_list_feedback() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_feedback() TO authenticated;

-- Admin: estado, resposta e ocultar
CREATE OR REPLACE FUNCTION public.admin_moderate_feedback(
  p_id uuid, p_status text, p_reply text, p_hidden boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE f record; v_reply text := nullif(btrim(coalesce(p_reply, '')), '');
BEGIN
  IF NOT public.is_admin() THEN RETURN jsonb_build_object('success', false, 'error', 'Sem permissão.'); END IF;
  IF p_status NOT IN ('open', 'in_review', 'done', 'declined') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Estado inválido.');
  END IF;
  IF v_reply IS NOT NULL AND length(v_reply) > 1000 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Resposta demasiado longa.');
  END IF;
  SELECT * INTO f FROM public.feedback WHERE id = p_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'Não encontrado.'); END IF;
  UPDATE public.feedback
     SET status = p_status, admin_reply = v_reply, hidden = coalesce(p_hidden, false),
         replied_at = CASE WHEN v_reply IS DISTINCT FROM f.admin_reply AND v_reply IS NOT NULL THEN now() ELSE replied_at END
   WHERE id = p_id;
  IF v_reply IS NOT NULL AND v_reply IS DISTINCT FROM f.admin_reply THEN
    INSERT INTO public.notifications (user_id, title, message, type, read)
    VALUES (f.user_id, '💬 A ZOMAR respondeu ao seu feedback', left(v_reply, 140), 'info', false);
  END IF;
  RETURN jsonb_build_object('success', true);
END $$;
REVOKE ALL ON FUNCTION public.admin_moderate_feedback(uuid, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_moderate_feedback(uuid, text, text, boolean) TO authenticated;

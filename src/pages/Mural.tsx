// Mural da ZOMAR (novidades e promoções) + Feedback. Partilhado por empreendedores e entregadores.
import { useCallback, useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Megaphone, MessageSquare, Pin, ExternalLink, Send, Loader2, ThumbsUp, Lock, Globe, CheckCircle, AlertCircle, Sparkles } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { releasesFor, markUpdatesSeen, formatReleaseDate, type AppRole } from '../lib/changelog'

type Reaction = 'like' | 'love' | 'useful'
interface Post {
  id: string; kind: 'news' | 'promo'; title: string; body: string; link_url: string | null
  pinned: boolean; created_at: string; reactions: Partial<Record<Reaction, number>>; my_reaction: Reaction | null
}
interface PublicFb {
  id: string; category: string; message: string; status: string; admin_reply: string | null
  created_at: string; author: string; author_role: string | null; votes: number; my_vote: boolean; mine: boolean
}
interface MyFb {
  id: string; category: string; message: string; visibility: 'private' | 'public'; status: string
  admin_reply: string | null; hidden: boolean; created_at: string
}

const REACTIONS: Array<{ id: Reaction; emoji: string; label: string }> = [
  { id: 'like', emoji: '👍', label: 'Gosto' },
  { id: 'love', emoji: '❤️', label: 'Adoro' },
  { id: 'useful', emoji: '💡', label: 'Útil' },
]
const CATEGORIES = [
  { id: 'sugestao', label: '💡 Sugestão' },
  { id: 'problema', label: '🛠️ Problema' },
  { id: 'elogio', label: '👏 Elogio' },
  { id: 'duvida', label: '❓ Dúvida' },
]
const CAT_LABEL: Record<string, string> = Object.fromEntries(CATEGORIES.map(c => [c.id, c.label]))
const STATUS_LABEL: Record<string, string> = {
  open: 'Recebido', in_review: 'Em análise', done: 'Concluído', declined: 'Não avançará',
}
const ROLE_LABEL: Record<string, string> = { entrepreneur: 'Empreendedor', deliverer: 'Entregador' }

const fmt = (iso: string) => new Date(iso).toLocaleDateString('pt-PT', { day: '2-digit', month: 'short' })

export default function Mural() {
  const { user } = useAuth()
  const location = useLocation()
  const role: AppRole = location.pathname.startsWith('/deliverer') ? 'deliverer' : 'entrepreneur'
  const themeKey = role === 'deliverer' ? 'deliverer_theme' : 'entrepreneur_theme'
  const releases = releasesFor(role)
  const [isDark, setIsDark] = useState(() => localStorage.getItem(themeKey) !== 'light')
  useEffect(() => {
    const h = () => setIsDark(localStorage.getItem(themeKey) !== 'light')
    window.addEventListener('storage', h)
    return () => window.removeEventListener('storage', h)
  }, [themeKey])
  const dk = (d: string, l: string) => (isDark ? d : l)
  const card = `rounded-2xl border ${dk('bg-[#1a1a1a] border-white/8', 'bg-white border-gray-200 shadow-sm')}`
  const muted = dk('text-gray-400', 'text-gray-500')

  const [tab, setTab] = useState<'mural' | 'feedback'>('mural')
  const [posts, setPosts] = useState<Post[] | null>(null)
  const [pub, setPub] = useState<PublicFb[] | null>(null)
  const [mine, setMine] = useState<MyFb[]>([])
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null)
  const say = (msg: string, ok = true) => { setToast({ msg, ok }); setTimeout(() => setToast(null), 3500) }

  const [cat, setCat] = useState('sugestao')
  const [text, setText] = useState('')
  const [vis, setVis] = useState<'private' | 'public'>('private')
  const [sending, setSending] = useState(false)

  const loadPosts = useCallback(async () => {
    const { data } = await supabase.rpc('list_mural_posts')
    setPosts((data as Post[]) ?? [])
  }, [])
  const loadFeedback = useCallback(async () => {
    const [p, m] = await Promise.all([
      supabase.rpc('list_public_feedback'),
      user?.id
        ? supabase.from('feedback').select('id, category, message, visibility, status, admin_reply, hidden, created_at')
            .eq('user_id', user.id).order('created_at', { ascending: false }).limit(30)
        : Promise.resolve({ data: [] as MyFb[] }),
    ])
    setPub((p.data as PublicFb[]) ?? [])
    setMine((m.data as MyFb[]) ?? [])
  }, [user?.id])

  useEffect(() => { void loadPosts() }, [loadPosts])
  useEffect(() => { if (tab === 'mural') markUpdatesSeen(role) }, [tab, role])
  useEffect(() => { if (tab === 'feedback' && pub === null) void loadFeedback() }, [tab, pub, loadFeedback])

  const react = async (post: Post, r: Reaction) => {
    const next = post.my_reaction === r ? null : r
    setPosts(ps => ps && ps.map(p => {
      if (p.id !== post.id) return p
      const reactions = { ...p.reactions }
      if (p.my_reaction) reactions[p.my_reaction] = Math.max(0, (reactions[p.my_reaction] ?? 1) - 1)
      if (next) reactions[next] = (reactions[next] ?? 0) + 1
      return { ...p, reactions, my_reaction: next }
    }))
    const { data, error } = await supabase.rpc('react_to_post', { p_post_id: post.id, p_reaction: next })
    if (error || !data?.success) { say(data?.error || 'Não foi possível reagir.', false); void loadPosts() }
  }

  const submit = async () => {
    if (text.trim().length < 5) { say('Escreva pelo menos 5 caracteres.', false); return }
    setSending(true)
    const { data, error } = await supabase.rpc('submit_feedback', { p_category: cat, p_message: text.trim(), p_visibility: vis })
    setSending(false)
    if (error || !data?.success) { say(data?.error || 'Não foi possível enviar.', false); return }
    setText('')
    say('Obrigado! A sua mensagem foi enviada à ZOMAR.')
    void loadFeedback()
  }

  const vote = async (f: PublicFb) => {
    const { data, error } = await supabase.rpc('toggle_feedback_vote', { p_feedback_id: f.id })
    if (error || !data?.success) { say(data?.error || 'Não foi possível apoiar.', false); return }
    setPub(list => list && list.map(x => x.id === f.id ? { ...x, my_vote: data.voted, votes: data.votes } : x))
  }

  const tabBtn = (id: 'mural' | 'feedback', icon: React.ReactNode, label: string) => (
    <button type="button" onClick={() => setTab(id)}
      className={`flex-1 min-h-[44px] flex items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-all ${
        tab === id ? 'bg-emerald-500 text-black' : dk('text-gray-400 hover:bg-white/5', 'text-gray-600 hover:bg-gray-100')}`}>
      {icon}{label}
    </button>
  )

  return (
    <div className="max-w-2xl mx-auto space-y-4 py-4">
      {toast && (
        <div className={`fixed top-5 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 px-4 py-3 rounded-xl border text-sm font-medium shadow-lg ${
          toast.ok ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400' : 'bg-red-500/15 border-red-500/30 text-red-400'}`}>
          {toast.ok ? <CheckCircle size={15} /> : <AlertCircle size={15} />}{toast.msg}
        </div>
      )}

      <div>
        <h2 className={`text-xl font-bold ${dk('text-white', 'text-gray-900')}`}>Comunidade ZOMAR</h2>
        <p className={`text-sm mt-0.5 ${muted}`}>O que mudou na app, promoções da ZOMAR e o seu espaço para sugestões.</p>
      </div>

      <div className={`${card} p-1.5 flex gap-1.5`}>
        {tabBtn('mural', <Megaphone size={15} />, 'Novidades')}
        {tabBtn('feedback', <MessageSquare size={15} />, 'Feedback')}
      </div>

      {tab === 'mural' && (
        posts === null ? (
          <div className="flex justify-center py-10"><Loader2 className="animate-spin text-emerald-500" /></div>
        ) : posts.map(p => (
          <article key={p.id} className={`${card} p-5`}>
            <div className="flex items-center gap-2 mb-2 flex-wrap">
              <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full ${
                p.kind === 'promo' ? 'bg-amber-500/15 text-amber-500' : 'bg-blue-500/15 text-blue-500'}`}>
                {p.kind === 'promo' ? '🎁 Promoção' : '📣 Novidade'}
              </span>
              {p.pinned && <span className="text-[11px] font-semibold text-emerald-500 flex items-center gap-1"><Pin size={11} />Fixado</span>}
              <span className={`text-[11px] ml-auto ${muted}`}>{fmt(p.created_at)}</span>
            </div>
            <h3 className={`font-bold text-base ${dk('text-white', 'text-gray-900')}`}>{p.title}</h3>
            <p className={`text-sm mt-1.5 whitespace-pre-wrap leading-relaxed ${dk('text-gray-300', 'text-gray-700')}`}>{p.body}</p>
            {p.link_url && (
              <a href={p.link_url} target="_blank" rel="noopener noreferrer"
                className="mt-3 inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl text-sm font-semibold text-emerald-500 hover:bg-emerald-500/10">
                Saber mais <ExternalLink size={14} />
              </a>
            )}
            <div className="flex gap-2 mt-3 flex-wrap">
              {REACTIONS.map(r => {
                const active = p.my_reaction === r.id
                return (
                  <button key={r.id} type="button" onClick={() => react(p, r.id)} aria-pressed={active} aria-label={r.label}
                    className={`min-h-[40px] px-3 rounded-full text-sm border flex items-center gap-1.5 transition-all ${
                      active ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-500'
                             : dk('border-white/10 text-gray-300 hover:bg-white/5', 'border-gray-200 text-gray-600 hover:bg-gray-50')}`}>
                    <span>{r.emoji}</span><span className="text-xs font-semibold">{p.reactions[r.id] ?? 0}</span>
                  </button>
                )
              })}
            </div>
          </article>
        ))
      )}

      {tab === 'mural' && releases.length > 0 && (
        <section aria-labelledby="novidades-app" className="space-y-3">
          <div className="flex items-center gap-2 pt-1">
            <Sparkles size={16} className="text-emerald-500" />
            <h3 id="novidades-app" className={`font-bold text-base ${dk('text-white', 'text-gray-900')}`}>O que mudou na app</h3>
          </div>
          {releases.map((r, idx) => (
            <article key={r.version} className={`${card} p-5`}>
              <div className="flex items-center gap-2 mb-2 flex-wrap">
                <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-500">Versão {r.version}</span>
                {idx === 0 && <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-blue-500/15 text-blue-500">Mais recente</span>}
                <span className={`text-[11px] ml-auto ${muted}`}>{formatReleaseDate(r.date)}</span>
              </div>
              <h4 className={`font-bold text-base ${dk('text-white', 'text-gray-900')}`}>{r.title}</h4>
              <ul className="mt-2 space-y-2">
                {r.items.map((it, i) => (
                  <li key={i} className={`flex gap-2.5 text-sm leading-relaxed ${dk('text-gray-300', 'text-gray-700')}`}>
                    <span className="mt-2 h-1.5 w-1.5 flex-shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
                    <span>{it.text}</span>
                  </li>
                ))}
              </ul>
            </article>
          ))}
          <p className={`text-xs text-center ${muted}`}>
            Tem uma ideia ou encontrou um problema?{' '}
            <button type="button" onClick={() => setTab('feedback')} className="font-semibold text-emerald-500 hover:underline">Diga-nos no Feedback</button>
          </p>
        </section>
      )}

      {tab === 'feedback' && (
        <>
          <div className={`${card} p-5 space-y-3`}>
            <h3 className={`font-bold text-sm ${dk('text-white', 'text-gray-900')}`}>Enviar feedback</h3>
            <div className="flex gap-2 flex-wrap">
              {CATEGORIES.map(c => (
                <button key={c.id} type="button" onClick={() => setCat(c.id)}
                  className={`min-h-[40px] px-3 rounded-full text-xs font-semibold border ${
                    cat === c.id ? 'border-emerald-500 text-emerald-500 bg-emerald-500/10'
                                 : dk('border-white/10 text-gray-400', 'border-gray-200 text-gray-600')}`}>{c.label}</button>
              ))}
            </div>
            <textarea value={text} onChange={e => setText(e.target.value)} maxLength={1000} rows={4}
              placeholder="Conte-nos o que podemos melhorar…"
              className={`w-full rounded-xl border px-3 py-2.5 text-sm outline-none resize-none ${
                dk('bg-white/5 border-white/10 text-white placeholder-gray-500 focus:border-emerald-500/50',
                   'bg-gray-50 border-gray-200 text-gray-900 placeholder-gray-400 focus:border-emerald-400')}`} />
            <div className="grid grid-cols-2 gap-2">
              {([['private', <Lock size={14} key="l" />, 'Privado', 'Só a ZOMAR vê'],
                 ['public', <Globe size={14} key="g" />, 'Público', 'Outros utilizadores veem e podem apoiar']] as const).map(([id, icon, label, hint]) => (
                <button key={id} type="button" onClick={() => setVis(id)} aria-pressed={vis === id}
                  className={`text-left rounded-xl border p-3 transition-all ${
                    vis === id ? 'border-emerald-500 bg-emerald-500/10' : dk('border-white/10 hover:bg-white/5', 'border-gray-200 hover:bg-gray-50')}`}>
                  <span className={`flex items-center gap-1.5 text-sm font-semibold ${dk('text-white', 'text-gray-900')}`}>{icon}{label}</span>
                  <span className={`block text-[11px] mt-0.5 ${muted}`}>{hint}</span>
                </button>
              ))}
            </div>
            {vis === 'public' && <p className={`text-[11px] ${muted}`}>Aparece só o seu primeiro nome. Não partilhe telefones nem dados pessoais.</p>}
            <button type="button" onClick={submit} disabled={sending || text.trim().length < 5}
              className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-sm font-bold disabled:opacity-40">
              {sending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}Enviar
            </button>
          </div>

          {mine.length > 0 && (
            <div className={`${card} p-5`}>
              <h3 className={`font-bold text-sm mb-3 ${dk('text-white', 'text-gray-900')}`}>As minhas mensagens</h3>
              <ul className="space-y-3">
                {mine.map(f => (
                  <li key={f.id} className={`rounded-xl border p-3 ${dk('border-white/8', 'border-gray-100')}`}>
                    <div className="flex items-center gap-2 text-[11px] flex-wrap">
                      <span className="font-semibold">{CAT_LABEL[f.category]}</span>
                      <span className={muted}>· {f.visibility === 'public' ? 'Público' : 'Privado'}{f.hidden ? ' (oculto)' : ''}</span>
                      <span className="ml-auto px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-500 font-semibold">{STATUS_LABEL[f.status]}</span>
                    </div>
                    <p className={`text-sm mt-1.5 whitespace-pre-wrap ${dk('text-gray-300', 'text-gray-700')}`}>{f.message}</p>
                    {f.admin_reply && (
                      <p className={`text-sm mt-2 p-2.5 rounded-lg whitespace-pre-wrap ${dk('bg-emerald-500/10 text-emerald-200', 'bg-emerald-50 text-emerald-800')}`}>
                        <strong>ZOMAR:</strong> {f.admin_reply}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className={`${card} p-5`}>
            <h3 className={`font-bold text-sm mb-3 ${dk('text-white', 'text-gray-900')}`}>Ideias da comunidade</h3>
            {pub === null ? (
              <div className="flex justify-center py-6"><Loader2 className="animate-spin text-emerald-500" /></div>
            ) : pub.length === 0 ? (
              <p className={`text-sm ${muted}`}>Ainda não há mensagens públicas. Seja o primeiro!</p>
            ) : (
              <ul className="space-y-3">
                {pub.map(f => (
                  <li key={f.id} className={`rounded-xl border p-3 ${dk('border-white/8', 'border-gray-100')}`}>
                    <div className="flex items-center gap-2 text-[11px] flex-wrap">
                      <span className="font-semibold">{CAT_LABEL[f.category]}</span>
                      <span className={muted}>· {f.author}{f.author_role ? ` (${ROLE_LABEL[f.author_role] ?? ''})` : ''} · {fmt(f.created_at)}</span>
                      {f.status !== 'open' && (
                        <span className="ml-auto px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-500 font-semibold">{STATUS_LABEL[f.status]}</span>
                      )}
                    </div>
                    <p className={`text-sm mt-1.5 whitespace-pre-wrap ${dk('text-gray-300', 'text-gray-700')}`}>{f.message}</p>
                    {f.admin_reply && (
                      <p className={`text-sm mt-2 p-2.5 rounded-lg whitespace-pre-wrap ${dk('bg-emerald-500/10 text-emerald-200', 'bg-emerald-50 text-emerald-800')}`}>
                        <strong>ZOMAR:</strong> {f.admin_reply}
                      </p>
                    )}
                    <button type="button" onClick={() => vote(f)} disabled={f.mine} aria-pressed={f.my_vote}
                      className={`mt-2 min-h-[40px] px-3 rounded-full text-xs font-semibold border flex items-center gap-1.5 disabled:opacity-40 ${
                        f.my_vote ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-500'
                                  : dk('border-white/10 text-gray-300 hover:bg-white/5', 'border-gray-200 text-gray-600 hover:bg-gray-50')}`}>
                      <ThumbsUp size={13} />{f.mine ? 'A sua ideia' : f.my_vote ? 'Apoiado' : 'Apoiar'} · {f.votes}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  )
}

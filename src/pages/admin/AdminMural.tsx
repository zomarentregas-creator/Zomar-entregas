// Admin: publicar no Mural (promoções/novidades) e moderar o feedback dos utilizadores.
import { useCallback, useEffect, useState } from 'react'
import AdminLayout from '../../components/Admin/Adminlayout'
import { useTheme } from '../../contexts/ThemeContext'
import { supabase } from '../../lib/supabase'
import { Megaphone, MessageSquare, Pin, Trash2, Eye, EyeOff, Loader2, Send, CheckCircle, AlertCircle } from 'lucide-react'

interface Post {
  id: string; kind: 'news' | 'promo'; title: string; body: string; link_url: string | null
  audience: 'all' | 'entrepreneur' | 'deliverer'; pinned: boolean; published: boolean
  ends_at: string | null; created_at: string
}
interface Fb {
  id: string; category: string; message: string; visibility: 'private' | 'public'; status: string
  admin_reply: string | null; hidden: boolean; created_at: string; author: string; author_role: string | null; votes: number
}

const AUD: Record<string, string> = { all: 'Todos', entrepreneur: 'Empreendedores', deliverer: 'Entregadores' }
const STATUSES = [
  { id: 'open', label: 'Recebido' }, { id: 'in_review', label: 'Em análise' },
  { id: 'done', label: 'Concluído' }, { id: 'declined', label: 'Não avançará' },
]
const CAT: Record<string, string> = { sugestao: '💡 Sugestão', problema: '🛠️ Problema', elogio: '👏 Elogio', duvida: '❓ Dúvida' }

function FeedbackRow({ f, dk, onSaved, say }: { f: Fb; dk: (d: string, l: string) => string; onSaved: () => void; say: (m: string, ok?: boolean) => void }) {
  const [status, setStatus] = useState(f.status)
  const [reply, setReply] = useState(f.admin_reply ?? '')
  const [hidden, setHidden] = useState(f.hidden)
  const [saving, setSaving] = useState(false)
  const field = `rounded-xl border px-3 py-2 text-sm outline-none ${dk('bg-white/5 border-white/10 text-white', 'bg-gray-50 border-gray-200 text-gray-900')}`
  const save = async () => {
    setSaving(true)
    const { data, error } = await supabase.rpc('admin_moderate_feedback', { p_id: f.id, p_status: status, p_reply: reply, p_hidden: hidden })
    setSaving(false)
    if (error || !data?.success) { say(data?.error || 'Erro ao guardar.', false); return }
    say('Guardado.'); onSaved()
  }
  return (
    <li className={`rounded-xl border p-4 space-y-2 ${dk('border-white/8', 'border-gray-100')}`}>
      <div className="flex items-center gap-2 text-xs flex-wrap">
        <span className="font-semibold">{CAT[f.category]}</span>
        <span className="text-gray-500">· {f.author}{f.author_role ? ` (${f.author_role === 'deliverer' ? 'entregador' : 'empreendedor'})` : ''} · {new Date(f.created_at).toLocaleDateString('pt-PT')}</span>
        <span className={`ml-auto px-2 py-0.5 rounded-full font-semibold ${f.visibility === 'public' ? 'bg-blue-500/15 text-blue-400' : 'bg-gray-500/15 text-gray-400'}`}>
          {f.visibility === 'public' ? `Público · ${f.votes} apoio(s)` : 'Privado'}
        </span>
      </div>
      <p className={`text-sm whitespace-pre-wrap ${dk('text-gray-200', 'text-gray-800')}`}>{f.message}</p>
      <textarea value={reply} onChange={e => setReply(e.target.value)} maxLength={1000} rows={2} placeholder="Resposta da ZOMAR (o autor recebe uma notificação)" className={`${field} w-full resize-none`} />
      <div className="flex items-center gap-2 flex-wrap">
        <select value={status} onChange={e => setStatus(e.target.value)} className={field}>
          {STATUSES.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
        {f.visibility === 'public' && (
          <label className="flex items-center gap-1.5 text-xs text-gray-400 cursor-pointer">
            <input type="checkbox" checked={hidden} onChange={e => setHidden(e.target.checked)} className="accent-emerald-500" /> Ocultar do público
          </label>
        )}
        <button type="button" onClick={save} disabled={saving}
          className="ml-auto min-h-[40px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-sm font-bold disabled:opacity-40 flex items-center gap-1.5">
          {saving && <Loader2 size={14} className="animate-spin" />}Guardar
        </button>
      </div>
    </li>
  )
}

export default function AdminMural() {
  const { isDark } = useTheme()
  const dk = (d: string, l: string) => (isDark ? d : l)
  const card = `rounded-2xl border ${dk('bg-[#121212] border-white/8', 'bg-white border-gray-200')}`
  const input = `w-full rounded-xl border px-3 py-2.5 text-sm outline-none ${dk('bg-white/5 border-white/10 text-white placeholder-gray-500', 'bg-gray-50 border-gray-200 text-gray-900 placeholder-gray-400')}`

  const [tab, setTab] = useState<'posts' | 'feedback'>('posts')
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null)
  const say = (msg: string, ok = true) => { setToast({ msg, ok }); setTimeout(() => setToast(null), 3500) }

  const [posts, setPosts] = useState<Post[] | null>(null)
  const [fbs, setFbs] = useState<Fb[] | null>(null)
  const [filter, setFilter] = useState<'open' | 'all'>('open')

  const [kind, setKind] = useState<'news' | 'promo'>('promo')
  const [audience, setAudience] = useState<'all' | 'entrepreneur' | 'deliverer'>('all')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [link, setLink] = useState('')
  const [endsAt, setEndsAt] = useState('')
  const [pinned, setPinned] = useState(false)
  const [saving, setSaving] = useState(false)

  const loadPosts = useCallback(async () => {
    const { data } = await supabase.from('mural_posts').select('*').order('created_at', { ascending: false }).limit(50)
    setPosts((data as Post[]) ?? [])
  }, [])
  const loadFb = useCallback(async () => {
    const { data } = await supabase.rpc('admin_list_feedback')
    setFbs((data as Fb[]) ?? [])
  }, [])
  useEffect(() => { void loadPosts(); void loadFb() }, [loadPosts, loadFb])

  const publish = async () => {
    if (title.trim().length < 3 || body.trim().length < 5) { say('Preencha o título e o texto.', false); return }
    if (link.trim() && !/^https:\/\//i.test(link.trim())) { say('O link deve começar por https://', false); return }
    setSaving(true)
    const { error } = await supabase.from('mural_posts').insert({
      kind, audience, title: title.trim(), body: body.trim(), link_url: link.trim() || null, pinned,
      ends_at: endsAt ? new Date(endsAt + 'T23:59:59').toISOString() : null,
    })
    setSaving(false)
    if (error) { say(error.message, false); return }
    setTitle(''); setBody(''); setLink(''); setEndsAt(''); setPinned(false)
    say('Publicado no Mural.'); void loadPosts()
  }
  const patch = async (id: string, changes: Partial<Post>) => {
    const { error } = await supabase.from('mural_posts').update(changes).eq('id', id)
    if (error) say(error.message, false); else void loadPosts()
  }
  const remove = async (p: Post) => {
    if (!window.confirm(`Apagar "${p.title}"?`)) return
    const { error } = await supabase.from('mural_posts').delete().eq('id', p.id)
    if (error) say(error.message, false); else { say('Apagado.'); void loadPosts() }
  }

  const shownFb = (fbs ?? []).filter(f => filter === 'all' || f.status === 'open')
  const tabBtn = (id: 'posts' | 'feedback', icon: React.ReactNode, label: string) => (
    <button type="button" onClick={() => setTab(id)}
      className={`flex-1 min-h-[44px] flex items-center justify-center gap-2 rounded-xl text-sm font-semibold ${tab === id ? 'bg-emerald-500 text-black' : dk('text-gray-400 hover:bg-white/5', 'text-gray-600 hover:bg-gray-100')}`}>
      {icon}{label}
    </button>
  )

  return (
    <AdminLayout>
      <div className="max-w-3xl mx-auto space-y-5">
        {toast && (
          <div className={`fixed top-5 right-5 z-50 flex items-center gap-2 px-4 py-3 rounded-xl border text-sm font-medium shadow-lg ${toast.ok ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300' : 'bg-red-500/15 border-red-500/30 text-red-300'}`}>
            {toast.ok ? <CheckCircle size={15} /> : <AlertCircle size={15} />}{toast.msg}
          </div>
        )}
        <div>
          <h1 className={`text-2xl font-bold flex items-center gap-2 ${dk('text-white', 'text-gray-900')}`}><Megaphone size={22} className="text-emerald-400" />Mural e feedback</h1>
          <p className="text-sm text-gray-500 mt-0.5">Publique promoções e novidades; responda e modere o feedback dos utilizadores.</p>
        </div>

        <div className={`${card} p-1.5 flex gap-1.5`}>
          {tabBtn('posts', <Megaphone size={15} />, 'Publicações')}
          {tabBtn('feedback', <MessageSquare size={15} />, `Feedback${fbs ? ` (${fbs.filter(f => f.status === 'open').length})` : ''}`)}
        </div>

        {tab === 'posts' && (
          <>
            <div className={`${card} p-5 space-y-3`}>
              <div className="flex gap-2 flex-wrap">
                {(['promo', 'news'] as const).map(k => (
                  <button key={k} type="button" onClick={() => setKind(k)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-semibold border ${kind === k ? 'bg-emerald-500 text-black border-emerald-500' : dk('border-white/10 text-gray-400', 'border-gray-200 text-gray-600')}`}>
                    {k === 'promo' ? '🎁 Promoção' : '📣 Novidade'}
                  </button>
                ))}
                <select value={audience} onChange={e => setAudience(e.target.value as any)} className={`${input} !w-auto`}>
                  {Object.entries(AUD).map(([id, l]) => <option key={id} value={id}>{l}</option>)}
                </select>
              </div>
              <input value={title} onChange={e => setTitle(e.target.value)} maxLength={120} placeholder="Título" className={input} />
              <textarea value={body} onChange={e => setBody(e.target.value)} maxLength={2000} rows={4} placeholder="Texto da publicação" className={`${input} resize-none`} />
              <input value={link} onChange={e => setLink(e.target.value)} maxLength={500} placeholder="Link opcional (https://…)" className={input} />
              <div className="flex items-center gap-4 flex-wrap text-xs text-gray-400">
                <label className="flex items-center gap-1.5">Válida até <input type="date" value={endsAt} onChange={e => setEndsAt(e.target.value)} className={`${input} !w-auto`} /></label>
                <label className="flex items-center gap-1.5 cursor-pointer"><input type="checkbox" checked={pinned} onChange={e => setPinned(e.target.checked)} className="accent-emerald-500" />Fixar no topo</label>
              </div>
              <p className="text-[11px] text-gray-500">Quem tiver "Novidades da ZOMAR" activo nas Configurações recebe também um aviso (e alerta no telemóvel).</p>
              <button type="button" onClick={publish} disabled={saving}
                className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-sm font-bold disabled:opacity-40">
                {saving ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}Publicar
              </button>
            </div>

            <div className={`${card} p-5`}>
              <h2 className={`text-sm font-bold mb-3 ${dk('text-white', 'text-gray-900')}`}>Publicações</h2>
              {posts === null ? <Loader2 className="animate-spin text-emerald-500 mx-auto" /> : posts.length === 0 ? (
                <p className="text-xs text-gray-500">Ainda não publicou nada.</p>
              ) : (
                <ul className="divide-y divide-white/5">
                  {posts.map(p => {
                    const expired = p.ends_at && new Date(p.ends_at) < new Date()
                    return (
                      <li key={p.id} className="py-3 flex items-start gap-3">
                        <div className="min-w-0 flex-1">
                          <p className={`text-sm font-semibold truncate ${dk('text-white', 'text-gray-900')}`}>{p.kind === 'promo' ? '🎁 ' : '📣 '}{p.title}</p>
                          <p className="text-[11px] text-gray-500 mt-0.5">
                            {AUD[p.audience]} · {new Date(p.created_at).toLocaleDateString('pt-PT')}
                            {p.pinned ? ' · fixada' : ''}{!p.published ? ' · rascunho' : ''}{expired ? ' · expirada' : ''}
                          </p>
                        </div>
                        <button type="button" title={p.pinned ? 'Desafixar' : 'Fixar'} onClick={() => patch(p.id, { pinned: !p.pinned })} className={`w-10 h-10 rounded-lg flex items-center justify-center ${p.pinned ? 'text-emerald-400' : 'text-gray-500'} hover:bg-white/5`}><Pin size={15} /></button>
                        <button type="button" title={p.published ? 'Despublicar' : 'Publicar'} onClick={() => patch(p.id, { published: !p.published })} className="w-10 h-10 rounded-lg flex items-center justify-center text-gray-500 hover:bg-white/5">{p.published ? <Eye size={15} /> : <EyeOff size={15} />}</button>
                        <button type="button" title="Apagar" onClick={() => remove(p)} className="w-10 h-10 rounded-lg flex items-center justify-center text-red-400 hover:bg-red-500/10"><Trash2 size={15} /></button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </>
        )}

        {tab === 'feedback' && (
          <div className={`${card} p-5`}>
            <div className="flex gap-2 mb-3">
              {([['open', 'Por tratar'], ['all', 'Todos']] as const).map(([id, l]) => (
                <button key={id} type="button" onClick={() => setFilter(id)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold border ${filter === id ? 'bg-emerald-500 text-black border-emerald-500' : dk('border-white/10 text-gray-400', 'border-gray-200 text-gray-600')}`}>{l}</button>
              ))}
            </div>
            {fbs === null ? <Loader2 className="animate-spin text-emerald-500 mx-auto" /> : shownFb.length === 0 ? (
              <p className="text-xs text-gray-500">Sem mensagens {filter === 'open' ? 'por tratar' : ''}.</p>
            ) : (
              <ul className="space-y-3">
                {shownFb.map(f => <FeedbackRow key={f.id + f.status + (f.admin_reply ?? '') + f.hidden} f={f} dk={dk} onSaved={loadFb} say={say} />)}
              </ul>
            )}
          </div>
        )}
      </div>
    </AdminLayout>
  )
}

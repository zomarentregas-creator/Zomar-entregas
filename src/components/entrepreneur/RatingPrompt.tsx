// src/components/entrepreneur/RatingPrompt.tsx
// Modal que aparece sozinho quando uma entrega do empreendedor é concluída e ainda não foi avaliada.
// Usa a mesma função do servidor (rate_delivery) que o cartão dentro dos detalhes da entrega.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Star, Loader2, X, CheckCircle2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../contexts/AuthContext'
import { haptic } from '../../lib/haptics'

interface Pending { id: string; item_type: string | null; deliverer_id: string; deliverer_name: string }

const DISMISS_KEY = 'zomar-rating-dismissed'
const WINDOW_DAYS = 3
const LABELS = ['', 'Muito mau', 'Mau', 'Razoável', 'Bom', 'Excelente']

const readDismissed = (): string[] => {
  try { return JSON.parse(localStorage.getItem(DISMISS_KEY) || '[]') } catch { return [] }
}
const addDismissed = (id: string) => {
  try { localStorage.setItem(DISMISS_KEY, JSON.stringify([...readDismissed(), id].slice(-50))) } catch { /* ignora */ }
}

export default function RatingPrompt({ dark }: { dark: boolean }) {
  const { user } = useAuth()
  const dk = (d: string, l: string) => (dark ? d : l)
  const [pending, setPending] = useState<Pending | null>(null)
  const [stars, setStars] = useState(0)
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const showing = useRef<string | null>(null)

  const check = useCallback(async () => {
    if (!user?.id || showing.current) return
    const since = new Date(Date.now() - WINDOW_DAYS * 86_400_000).toISOString()
    const { data: dels } = await supabase.from('deliveries')
      .select('id, item_type, deliverer_id, completed_at')
      .eq('entrepreneur_id', user.id).eq('current_status', 'completed')
      .not('deliverer_id', 'is', null).gte('completed_at', since)
      .order('completed_at', { ascending: false }).limit(5)
    const list = (dels ?? []) as { id: string; item_type: string | null; deliverer_id: string }[]
    if (list.length === 0) return
    const { data: rated } = await supabase.from('delivery_ratings').select('delivery_id').in('delivery_id', list.map(d => d.id))
    const ratedIds = new Set((rated ?? []).map((r: { delivery_id: string }) => r.delivery_id))
    const skip = new Set(readDismissed())
    const next = list.find(d => !ratedIds.has(d.id) && !skip.has(d.id))
    if (!next) return
    const { data: p } = await supabase.from('profiles').select('full_name').eq('user_id', next.deliverer_id).maybeSingle()
    const first = String((p as { full_name?: string } | null)?.full_name ?? '').trim().split(/\s+/)[0] || 'o entregador'
    if (showing.current) return
    showing.current = next.id
    setStars(0); setComment(''); setErr(null); setDone(false)
    setPending({ id: next.id, item_type: next.item_type, deliverer_id: next.deliverer_id, deliverer_name: first })
    haptic.success()
  }, [user?.id])

  useEffect(() => {
    if (!user?.id) return
    void check()
    const ch = supabase.channel('rating-prompt-' + user.id)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'deliveries', filter: `entrepreneur_id=eq.${user.id}` },
        payload => { if ((payload.new as { current_status?: string }).current_status === 'completed') void check() })
      .subscribe()
    return () => { void supabase.removeChannel(ch) }
  }, [user?.id, check])

  const close = (remember: boolean) => {
    if (pending && remember) addDismissed(pending.id)
    showing.current = null
    setPending(null)
  }

  const submit = async () => {
    if (!pending || stars < 1) return
    setBusy(true); setErr(null)
    const { error } = await supabase.rpc('rate_delivery', { p_delivery: pending.id, p_stars: stars, p_comment: comment.trim() || null })
    setBusy(false)
    if (error) { setErr(error.message); haptic.error(); return }
    haptic.success()
    setDone(true)
    window.setTimeout(() => { showing.current = null; setPending(null); void check() }, 1400)
  }

  if (!pending) return null

  return (
    <div className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center bg-black/60 p-3" role="dialog" aria-modal="true" aria-label="Avaliar entrega">
      <div className={`w-full max-w-sm rounded-3xl border p-5 shadow-2xl ${dk('bg-[#111a1f] border-white/10 text-white', 'bg-white border-gray-200 text-gray-900')}`}>
        {done ? (
          <div className="text-center py-6">
            <CheckCircle2 className="mx-auto text-emerald-400 mb-3" size={40} />
            <p className="font-bold">Obrigado pela avaliação!</p>
          </div>
        ) : (
          <>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-bold text-base">Como correu a entrega?</p>
                <p className={`text-xs mt-1 ${dk('text-gray-400', 'text-gray-500')}`}>
                  {pending.item_type ? `${pending.item_type} · ` : ''}entregue por {pending.deliverer_name}
                </p>
              </div>
              <button onClick={() => close(true)} aria-label="Fechar" className={dk('text-gray-400', 'text-gray-500')}><X size={18} /></button>
            </div>

            <div className="flex justify-center gap-1.5 mt-5">
              {[1, 2, 3, 4, 5].map(i => (
                <button key={i} type="button" onClick={() => { setStars(i); haptic.tap() }} aria-label={`${i} estrelas`} className="p-1">
                  <Star size={36} className={i <= stars ? 'text-amber-400 fill-amber-400' : dk('text-white/20', 'text-gray-300')} />
                </button>
              ))}
            </div>
            <p className="text-center text-sm font-semibold h-5 mt-1 text-amber-400">{LABELS[stars]}</p>

            <textarea value={comment} onChange={e => setComment(e.target.value)} maxLength={300} rows={3}
              placeholder="Queres dizer mais alguma coisa? (opcional)"
              className={`w-full mt-3 px-3 py-2 rounded-xl text-sm border outline-none ${dk('bg-white/5 border-white/10 text-white', 'bg-white border-gray-300 text-gray-900')}`} />
            {err && <p className="text-xs text-red-400 mt-2">{err}</p>}

            <div className="flex gap-2 mt-4">
              <button onClick={() => close(true)} className={`flex-1 py-2.5 rounded-xl text-sm font-semibold border ${dk('border-white/10 text-gray-300', 'border-gray-300 text-gray-600')}`}>Agora não</button>
              <button onClick={submit} disabled={busy || stars < 1}
                className="flex-1 py-2.5 rounded-xl text-sm font-bold bg-emerald-500 text-black disabled:opacity-40 flex items-center justify-center gap-2">
                {busy && <Loader2 size={14} className="animate-spin" />} Enviar
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

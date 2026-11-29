// src/components/Common/RateDelivery.tsx
// Avaliação (1–5 estrelas) do entregador pelo empreendedor, depois de a entrega estar concluída.
import { useCallback, useEffect, useState } from 'react'
import { Star, Loader2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'

interface Props { deliveryId: string; isOwner: boolean; isDeliverer: boolean; dark: boolean }
interface Rating { stars: number; comment: string | null }

export default function RateDelivery({ deliveryId, isOwner, isDeliverer, dark }: Props) {
  const dk = (d: string, l: string) => (dark ? d : l)
  const [rating, setRating] = useState<Rating | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [stars, setStars] = useState(0)
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data } = await supabase.from('delivery_ratings').select('stars, comment').eq('delivery_id', deliveryId).maybeSingle()
    setRating((data as Rating) ?? null); setLoaded(true)
  }, [deliveryId])
  useEffect(() => { void load() }, [load])

  if (!loaded || (!isOwner && !isDeliverer)) return null
  if (!rating && !isOwner) return null

  const submit = async () => {
    if (stars < 1) return
    setBusy(true); setErr(null)
    const { error } = await supabase.rpc('rate_delivery', { p_delivery: deliveryId, p_stars: stars, p_comment: comment || null })
    setBusy(false)
    if (error) { setErr(error.message); return }
    void load()
  }
  const box = `rounded-2xl border p-4 mb-3 ${dk('bg-[#111a1f] border-white/[0.07]', 'bg-white border-gray-200 shadow-sm')}`
  const txt = dk('text-white', 'text-gray-900')
  const sub = dk('text-gray-400', 'text-gray-500')
  const row = (n: number, onPick?: (i: number) => void) => (
    <div className="flex gap-1">
      {[1, 2, 3, 4, 5].map(i => (
        <button key={i} type="button" disabled={!onPick} onClick={() => onPick?.(i)} aria-label={`${i} estrelas`}
          className="p-0.5 disabled:cursor-default">
          <Star size={onPick ? 28 : 20} className={i <= n ? 'text-amber-400 fill-amber-400' : dk('text-white/20', 'text-gray-300')} />
        </button>
      ))}
    </div>
  )

  if (rating) {
    return (
      <div className={box}>
        <p className={`font-bold text-sm mb-2 ${txt}`}>{isOwner ? 'A tua avaliação' : 'Avaliação do cliente'}</p>
        {row(rating.stars)}
        {rating.comment && <p className={`text-xs mt-2 ${sub}`}>{rating.comment}</p>}
      </div>
    )
  }
  return (
    <div className={box}>
      <p className={`font-bold text-sm mb-1 ${txt}`}>Como correu a entrega?</p>
      <p className={`text-xs mb-3 ${sub}`}>A tua avaliação ajuda os melhores entregadores a ter mais entregas.</p>
      {row(stars, setStars)}
      <textarea value={comment} onChange={e => setComment(e.target.value)} maxLength={300} rows={2} placeholder="Comentário (opcional)"
        className={`w-full mt-3 px-3 py-2 rounded-xl text-sm border outline-none ${dk('bg-white/5 border-white/10 text-white', 'bg-white border-gray-300 text-gray-900')}`} />
      {err && <p className="text-xs text-red-400 mt-2">{err}</p>}
      <button onClick={submit} disabled={busy || stars < 1}
        className="mt-3 px-5 py-2 rounded-xl text-sm font-bold bg-emerald-500 text-black disabled:opacity-40 flex items-center gap-2">
        {busy && <Loader2 size={14} className="animate-spin" />} Enviar avaliação
      </button>
    </div>
  )
}

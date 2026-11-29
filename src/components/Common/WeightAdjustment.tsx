// src/components/Common/WeightAdjustment.tsx
// Correcção de peso na recolha: o entregador propõe, o empreendedor aprova/rejeita.
import { useCallback, useEffect, useState } from 'react'
import { Scale, Loader2, Check, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { computeFee, fetchPricing, DEFAULT_PRICING, type DeliveryPricing } from '../../lib/deliveryFee'

interface Adj {
  id: string; old_weight: number | null; old_sensitive: boolean; new_weight: number; new_sensitive: boolean
  old_fee: number; new_fee: number; reason: string | null; status: 'pending' | 'approved' | 'rejected'; created_at: string
}
interface Props {
  deliveryId: string
  status: string
  weightKg: number | null | undefined
  isSensitive: boolean
  isDeliverer: boolean
  isOwner: boolean
  dark: boolean
  onChanged: () => void
}

const mt = (v: number) => `${Number(v).toLocaleString('pt-MZ')} MT`

export default function WeightAdjustment({ deliveryId, status, weightKg, isSensitive, isDeliverer, isOwner, dark, onChanged }: Props) {
  const dk = (d: string, l: string) => (dark ? d : l)
  const [adj, setAdj] = useState<Adj | null>(null)
  const [pricing, setPricing] = useState<DeliveryPricing>(DEFAULT_PRICING)
  const [open, setOpen] = useState(false)
  const [w, setW] = useState('')
  const [sens, setSens] = useState(isSensitive)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)

  const load = useCallback(async () => {
    const { data } = await supabase.from('delivery_weight_adjustments').select('*')
      .eq('delivery_id', deliveryId).order('created_at', { ascending: false }).limit(1)
    setAdj((data?.[0] as Adj) ?? null)
  }, [deliveryId])

  useEffect(() => { load() }, [load, status, weightKg])
  useEffect(() => { fetchPricing().then(setPricing).catch(() => {}) }, [])

  const beforePickup = status === 'accepted' || status === 'in_progress'
  const num = parseFloat(w.replace(',', '.'))
  const valid = Number.isFinite(num) && num > 0 && num <= pricing.max_kg
  const newFee = valid ? computeFee(pricing, num, sens) : null

  const say = (ok: boolean, t: string) => { setMsg({ ok, t }); setTimeout(() => setMsg(null), 5000) }

  const propose = async () => {
    if (!valid) return
    setBusy(true)
    const { error } = await supabase.rpc('propose_weight_adjustment', {
      p_delivery: deliveryId, p_weight: num, p_sensitive: sens, p_reason: reason || null,
    })
    setBusy(false)
    if (error) { say(false, error.message); return }
    setOpen(false); setW(''); setReason('')
    say(true, 'Correcção enviada ao empreendedor.')
    load()
  }

  const decide = async (approve: boolean) => {
    if (!adj) return
    setBusy(true)
    const { error } = await supabase.rpc('decide_weight_adjustment', { p_id: adj.id, p_approve: approve })
    setBusy(false)
    if (error) { say(false, error.message); return }
    say(true, approve ? 'Correcção aprovada.' : 'Correcção rejeitada.')
    await load(); onChanged()
  }

  const card = `rounded-2xl border p-5 ${dk('bg-[#1a1a1a] border-white/8', 'bg-white border-gray-200 shadow-sm')}`
  const title = `text-xs font-bold uppercase tracking-wider mb-3 flex items-center gap-2 ${dk('text-gray-500', 'text-gray-400')}`
  const txt = dk('text-gray-200', 'text-gray-800')
  const input = `w-full px-3 py-2 rounded-xl text-sm border outline-none ${dk('bg-white/5 border-white/10 text-white', 'bg-white border-gray-300 text-gray-900')}`

  const pending = adj?.status === 'pending' ? adj : null
  const showDeliverer = isDeliverer && beforePickup && !pending
  if (!pending && !showDeliverer && !(adj && adj.status !== 'pending')) return null

  return (
    <div className={card}>
      <h3 className={title}><Scale size={13} /> Correcção de peso</h3>

      {pending && (
        <div className={`text-sm space-y-3 ${txt}`}>
          <p>
            Peso medido: <b>{pending.new_weight} kg</b>{pending.new_sensitive ? ' · frágil' : ''}
            {' '}(declarado: {pending.old_weight ?? '—'} kg).
          </p>
          <p>Taxa: <b>{mt(pending.old_fee)}</b> → <b>{mt(pending.new_fee)}</b>
            {pending.new_fee !== pending.old_fee && <> ({pending.new_fee > pending.old_fee ? '+' : '−'}{mt(Math.abs(pending.new_fee - pending.old_fee))})</>}
          </p>
          {pending.reason && <p className={dk('text-gray-400', 'text-gray-500')}>Motivo: {pending.reason}</p>}
          {isOwner ? (
            <div className="flex gap-2">
              <button disabled={busy} onClick={() => decide(true)}
                className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-sm font-bold bg-emerald-500 text-black disabled:opacity-50">
                {busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Aprovar
              </button>
              <button disabled={busy} onClick={() => decide(false)}
                className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-sm font-bold border disabled:opacity-50 ${dk('border-white/15 text-gray-300', 'border-gray-300 text-gray-700')}`}>
                <X size={14} /> Rejeitar
              </button>
            </div>
          ) : (
            <p className={dk('text-yellow-400', 'text-yellow-700')}>A aguardar a decisão do empreendedor.</p>
          )}
        </div>
      )}

      {!pending && adj && (
        <p className={`text-sm ${dk('text-gray-400', 'text-gray-500')}`}>
          Última correcção ({adj.new_weight} kg, taxa {mt(adj.new_fee)}): {adj.status === 'approved' ? 'aprovada' : 'rejeitada'}.
        </p>
      )}

      {showDeliverer && (
        <div className={adj ? 'mt-3' : ''}>
          {!open ? (
            <button onClick={() => { setOpen(true); setSens(isSensitive) }}
              className={`w-full py-2.5 rounded-xl text-sm font-bold border ${dk('border-white/15 text-gray-200 hover:bg-white/5', 'border-gray-300 text-gray-700 hover:bg-gray-50')}`}>
              O peso não corresponde? Propor correcção
            </button>
          ) : (
            <div className="space-y-3">
              <input className={input} inputMode="decimal" placeholder={`Peso real em kg (máx. ${pricing.max_kg})`} value={w} onChange={e => setW(e.target.value)} />
              <label className={`flex items-center gap-2 text-sm ${txt}`}>
                <input type="checkbox" checked={sens} onChange={e => setSens(e.target.checked)} /> Frágil / sensível
              </label>
              <input className={input} maxLength={300} placeholder="Motivo (opcional)" value={reason} onChange={e => setReason(e.target.value)} />
              {newFee != null && (
                <p className={`text-sm ${txt}`}>Nova taxa: <b>{mt(newFee)}</b> · o seu ganho: <b>{mt(Math.round(newFee * pricing.deliverer_share * 100) / 100)}</b></p>
              )}
              <div className="flex gap-2">
                <button disabled={!valid || busy} onClick={propose}
                  className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-sm font-bold bg-blue-500 text-white disabled:opacity-40">
                  {busy && <Loader2 size={14} className="animate-spin" />} Enviar
                </button>
                <button onClick={() => setOpen(false)}
                  className={`px-4 py-2.5 rounded-xl text-sm border ${dk('border-white/15 text-gray-300', 'border-gray-300 text-gray-700')}`}>Cancelar</button>
              </div>
            </div>
          )}
        </div>
      )}

      {msg && <p className={`mt-3 text-sm ${msg.ok ? 'text-emerald-400' : 'text-red-400'}`}>{msg.t}</p>}
    </div>
  )
}

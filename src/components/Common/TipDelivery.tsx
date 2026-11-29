// src/components/Common/TipDelivery.tsx
// Gorjeta ao entregador depois de a entrega estar concluída. Paga do saldo pré-pago;
// o entregador recebe 100%.
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Heart, Loader2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../contexts/AuthContext'

interface Props { deliveryId: string; isOwner: boolean; isDeliverer: boolean; dark: boolean }

const PRESETS = [20, 50, 100]
const mt = (v: number) => `${Number(v).toLocaleString('pt-MZ')} MT`

export default function TipDelivery({ deliveryId, isOwner, isDeliverer, dark }: Props) {
  const dk = (d: string, l: string) => (dark ? d : l)
  const navigate = useNavigate()
  const { user } = useAuth()
  const [tip, setTip] = useState<number | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [balance, setBalance] = useState<number | null>(null)
  const [pick, setPick] = useState<number | null>(50)
  const [custom, setCustom] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data } = await supabase.from('delivery_tips').select('amount').eq('delivery_id', deliveryId).maybeSingle()
    setTip(data ? Number((data as { amount: number }).amount) : null)
    if (isOwner && user?.id) {
      const { data: cr } = await supabase.from('delivery_credits').select('balance').eq('user_id', user.id).maybeSingle()
      setBalance(Number((cr as { balance: number } | null)?.balance ?? 0))
    }
    setLoaded(true)
  }, [deliveryId, isOwner, user?.id])
  useEffect(() => { void load() }, [load])

  if (!loaded || (!isOwner && !isDeliverer)) return null
  if (tip == null && !isOwner) return null

  const amount = custom !== '' ? Number(custom) : pick ?? 0
  const valid = Number.isInteger(amount) && amount >= 10 && amount <= 1000
  const enough = balance != null && amount <= balance

  const submit = async () => {
    if (!valid || !enough) return
    setBusy(true); setErr(null)
    const { error } = await supabase.rpc('tip_delivery', { p_delivery: deliveryId, p_amount: amount })
    setBusy(false)
    if (error) { setErr(error.message); return }
    void load()
  }

  const box = `rounded-2xl border p-4 mb-3 ${dk('bg-[#111a1f] border-white/[0.07]', 'bg-white border-gray-200 shadow-sm')}`
  const txt = dk('text-white', 'text-gray-900')
  const sub = dk('text-gray-400', 'text-gray-500')

  if (tip != null) {
    return (
      <div className={box}>
        <p className={`font-bold text-sm flex items-center gap-2 ${txt}`}>
          <Heart size={15} className="text-rose-400 fill-rose-400" />
          {isOwner ? `Deste ${mt(tip)} de gorjeta` : `Recebeste ${mt(tip)} de gorjeta`}
        </p>
      </div>
    )
  }

  return (
    <div className={box}>
      <p className={`font-bold text-sm mb-1 flex items-center gap-2 ${txt}`}><Heart size={15} className="text-rose-400" /> Dar gorjeta ao entregador</p>
      <p className={`text-xs mb-3 ${sub}`}>Opcional. O entregador recebe 100% do valor, descontado do teu saldo{balance != null ? ` (${mt(balance)})` : ''}.</p>
      <div className="flex flex-wrap gap-2 mb-2">
        {PRESETS.map(v => (
          <button key={v} type="button" onClick={() => { setPick(v); setCustom('') }}
            className={`px-4 py-2 rounded-xl text-sm font-bold border ${custom === '' && pick === v ? 'bg-emerald-500 text-black border-emerald-500' : dk('border-white/15 text-gray-200', 'border-gray-300 text-gray-700')}`}>
            {mt(v)}
          </button>
        ))}
        <input value={custom} onChange={e => setCustom(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" placeholder="Outro valor"
          className={`w-28 px-3 py-2 rounded-xl text-sm border outline-none ${dk('bg-white/5 border-white/10 text-white', 'bg-white border-gray-300 text-gray-900')}`} />
      </div>
      {custom !== '' && !valid && <p className="text-xs text-amber-500 mb-2">Entre 10 e 1 000 MT.</p>}
      {valid && balance != null && !enough && (
        <p className="text-xs text-amber-500 mb-2">
          Saldo insuficiente. <button type="button" className="underline" onClick={() => navigate('/entrepreneur/subscription')}>Comprar pacote</button>
        </p>
      )}
      {err && <p className="text-xs text-red-400 mb-2">{err}</p>}
      <button onClick={submit} disabled={busy || !valid || !enough}
        className="px-5 py-2 rounded-xl text-sm font-bold bg-emerald-500 text-black disabled:opacity-40 flex items-center gap-2">
        {busy && <Loader2 size={14} className="animate-spin" />} Dar {valid ? mt(amount) : 'gorjeta'}
      </button>
    </div>
  )
}

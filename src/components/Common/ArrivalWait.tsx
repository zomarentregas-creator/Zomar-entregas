import React, { useEffect, useState } from 'react'
import { MapPin, Timer, Loader2 } from 'lucide-react'
import { useTheme } from '../../contexts/ThemeContext'
import { DEFAULT_WAIT, computeWait, fetchWaitConfig, markArrived, type WaitConfig } from '../../lib/waitTime'

interface Props {
  deliveryId: string
  status: string
  arrivedAt?: string | null
  waitFee?: number | string | null
  isDeliverer: boolean
  onChange: () => void
}

const fmt = (v: number) => `${v.toLocaleString('pt-MZ')} MT`

export default function ArrivalWait({ deliveryId, status, arrivedAt, waitFee, isDeliverer, onChange }: Props) {
  const { isDark } = useTheme()
  const dk = (d: string, l: string) => (isDark ? d : l)
  const [cfg, setCfg] = useState<WaitConfig>(DEFAULT_WAIT)
  const [now, setNow] = useState(Date.now())
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const active = status === 'in_progress' || status === 'picked_up'

  useEffect(() => { fetchWaitConfig().then(setCfg).catch(() => {}) }, [])
  useEffect(() => {
    if (!arrivedAt || !active) return
    const t = setInterval(() => setNow(Date.now()), 15000)
    return () => clearInterval(t)
  }, [arrivedAt, active])

  const fee = Number(waitFee || 0)
  const box = `rounded-2xl border p-4 ${dk('bg-[#1a1a1a] border-white/8', 'bg-white border-gray-200 shadow-sm')}`

  if (status === 'completed') {
    return fee > 0 ? (
      <div className={box}>
        <p className={`text-sm ${dk('text-gray-300', 'text-gray-700')}`}>
          <Timer size={14} className="inline mr-1.5 text-amber-500" />
          Tempo de espera no destino: <strong>{fmt(fee)}</strong> {isDeliverer ? '(já incluído no teu saldo)' : '(descontado do teu saldo)'}
        </p>
      </div>
    ) : null
  }
  if (!active || !cfg.enabled) return null

  if (!arrivedAt) {
    if (!isDeliverer) return null
    return (
      <div className={box}>
        <button type="button" disabled={busy}
          onClick={async () => { setBusy(true); setErr(null); const e = await markArrived(deliveryId); setBusy(false); if (e) setErr(e); else onChange() }}
          className="w-full flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-bold bg-amber-500 hover:bg-amber-400 text-black disabled:opacity-60">
          {busy ? <Loader2 size={15} className="animate-spin" /> : <MapPin size={15} />} Cheguei ao destino
        </button>
        <p className={`text-xs mt-2 ${dk('text-gray-400', 'text-gray-500')}`}>
          Marca só quando estiveres no local. Passados {cfg.graceMin} min de espera ganhas {fmt(cfg.feePerStep)} a cada {cfg.stepMin} min (máx. {fmt(cfg.maxFee)}), pagos pelo cliente.
        </p>
        {err && <p className="text-xs text-red-400 mt-2">{err}</p>}
      </div>
    )
  }

  const w = computeWait(arrivedAt, cfg, now)
  const since = new Date(arrivedAt).toLocaleTimeString('pt-MZ', { hour: '2-digit', minute: '2-digit' })
  return (
    <div className={box}>
      <p className={`text-sm font-semibold ${dk('text-white', 'text-gray-900')}`}>
        <Timer size={14} className="inline mr-1.5 text-amber-500" />
        {isDeliverer ? 'À espera desde' : 'O entregador chegou às'} {since} · {w.mins} min
      </p>
      <p className={`text-xs mt-1 ${dk('text-gray-400', 'text-gray-500')}`}>
        {w.graceLeft > 0
          ? `Ainda há ${w.graceLeft} min de tolerância, sem custo.`
          : `Espera acumulada: ${fmt(w.fee)}${w.fee >= cfg.maxFee ? ' (máximo)' : ''}. ${isDeliverer ? 'Será paga pelo cliente ao concluir.' : 'Será descontada do teu saldo ao concluir.'}`}
      </p>
    </div>
  )
}

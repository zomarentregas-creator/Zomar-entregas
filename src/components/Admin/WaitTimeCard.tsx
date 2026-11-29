import React, { useEffect, useState } from 'react'
import { Save, Loader2 } from 'lucide-react'
import { useTheme } from '../../contexts/ThemeContext'
import { fetchWaitConfig, saveWaitConfig, type WaitConfig } from '../../lib/waitTime'

export default function WaitTimeCard() {
  const { isDark } = useTheme()
  const dk = (d: string, l: string) => (isDark ? d : l)
  const [c, setC] = useState<WaitConfig | null>(null)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<{ t: 'ok' | 'err'; s: string } | null>(null)
  useEffect(() => { fetchWaitConfig().then(setC) }, [])
  if (!c) return <div className={`rounded-2xl border h-24 animate-pulse ${dk('bg-[#1a1a1a] border-white/8', 'bg-white border-gray-200')}`} />

  const input = `w-24 px-3 py-2 rounded-lg border text-sm ${dk('bg-black/30 border-white/10 text-white', 'bg-white border-gray-300 text-gray-900')}`
  const num = (k: keyof WaitConfig, label: string, step = 1) => (
    <label className="flex flex-col gap-1 text-xs">
      <span className={dk('text-gray-400', 'text-gray-500')}>{label}</span>
      <input type="number" min={0} step={step} value={c[k] as number} className={input}
        onChange={e => setC({ ...c, [k]: Number(e.target.value) })} />
    </label>
  )
  const save = async () => {
    setSaving(true); setMsg(null)
    const e = await saveWaitConfig(c)
    setSaving(false)
    setMsg(e ? { t: 'err', s: e } : { t: 'ok', s: 'Tempo de espera guardado.' })
  }
  return (
    <div className={`rounded-2xl border p-5 space-y-4 ${dk('bg-[#1a1a1a] border-white/8', 'bg-white border-gray-200 shadow-sm')}`}>
      <div>
        <h3 className={`font-semibold ${dk('text-white', 'text-gray-900')}`}>Tempo de espera no destino</h3>
        <p className={`text-xs mt-1 ${dk('text-gray-400', 'text-gray-500')}`}>
          Depois de o entregador marcar "Cheguei" e da tolerância, o cliente paga um extra por escalão (até ao máximo), do saldo, e o entregador recebe-o por inteiro.
          Se o saldo não chegar, cobra-se só o que houver. Os valores iniciais são estimativas.
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <label className="flex items-center gap-2 text-sm pb-2">
          <input type="checkbox" checked={c.enabled} onChange={e => setC({ ...c, enabled: e.target.checked })} />
          <span className={dk('text-gray-300', 'text-gray-700')}>Activa</span>
        </label>
        {num('graceMin', 'Tolerância (min)')}
        {num('stepMin', 'Escalão (min)')}
        {num('feePerStep', 'MT por escalão', 5)}
        {num('maxFee', 'Máximo (MT)', 10)}
      </div>
      {msg && <p className={`text-sm ${msg.t === 'ok' ? 'text-emerald-500' : 'text-red-400'}`}>{msg.s}</p>}
      <button type="button" onClick={save} disabled={saving}
        className="flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 text-white text-sm font-semibold disabled:opacity-60">
        {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Guardar
      </button>
    </div>
  )
}

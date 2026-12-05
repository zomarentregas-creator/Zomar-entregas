import React, { useEffect, useState } from 'react'
import { Save, Loader2 } from 'lucide-react'
import { useTheme } from '../../contexts/ThemeContext'
import { supabase } from '../../lib/supabase'

export default function ReferralConfigCard() {
  const { isDark } = useTheme()
  const dk = (d: string, l: string) => (isDark ? d : l)
  const [cfg, setCfg] = useState<{ enabled: boolean; reward: number; max: number } | null>(null)
  const [stats, setStats] = useState<{ pending: number; rewarded: number; cost: number } | null>(null)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<{ t: 'ok' | 'err'; s: string } | null>(null)

  useEffect(() => {
    supabase.from('delivery_pricing').select('referral_enabled, referral_reward, referral_max').maybeSingle()
      .then(({ data }) => setCfg({ enabled: data?.referral_enabled ?? true, reward: Number(data?.referral_reward ?? 50), max: Number(data?.referral_max ?? 10) }))
    supabase.rpc('admin_referral_stats').then(({ data }) => { if (data) setStats(data) })
  }, [])

  if (!cfg) return <div className={`rounded-2xl border h-24 animate-pulse ${dk('bg-[#1a1a1a] border-white/8', 'bg-white border-gray-200')}`} />
  const input = `w-24 px-3 py-2 rounded-lg border text-sm ${dk('bg-black/30 border-white/10 text-white', 'bg-white border-gray-300 text-gray-900')}`
  const save = async () => {
    setSaving(true); setMsg(null)
    const { error } = await supabase.rpc('admin_set_referral_config', { p_enabled: cfg.enabled, p_reward: cfg.reward, p_max: cfg.max })
    setSaving(false)
    setMsg(error ? { t: 'err', s: error.message } : { t: 'ok', s: 'Indicações guardadas.' })
  }
  return (
    <div className={`rounded-2xl border p-5 space-y-4 ${dk('bg-[#1a1a1a] border-white/8', 'bg-white border-gray-200 shadow-sm')}`}>
      <div>
        <h3 className={`font-semibold ${dk('text-white', 'text-gray-900')}`}>Indicações (convida e ganha)</h3>
        <p className={`text-xs mt-1 ${dk('text-gray-400', 'text-gray-500')}`}>
          Quando o convidado conclui a primeira entrega paga, convidador e convidado recebem este valor em saldo pré-pago (custo da ZOMAR = 2 × valor).
          O valor inicial é uma estimativa; vigia o custo e ajusta.
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <label className="flex items-center gap-2 text-sm pb-2">
          <input type="checkbox" checked={cfg.enabled} onChange={e => setCfg({ ...cfg, enabled: e.target.checked })} />
          <span className={dk('text-gray-300', 'text-gray-700')}>Activas</span>
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className={dk('text-gray-400', 'text-gray-500')}>Prémio por pessoa (MT)</span>
          <input type="number" min={0} max={500} step={5} value={cfg.reward} className={input} onChange={e => setCfg({ ...cfg, reward: Number(e.target.value) })} />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className={dk('text-gray-400', 'text-gray-500')}>Máx. convites por pessoa</span>
          <input type="number" min={0} max={100} value={cfg.max} className={input} onChange={e => setCfg({ ...cfg, max: Number(e.target.value) })} />
        </label>
      </div>
      {stats && (
        <p className={`text-xs ${dk('text-gray-400', 'text-gray-500')}`}>
          Pendentes: {stats.pending} · Premiadas: {stats.rewarded} · Custo total até agora: {Number(stats.cost).toLocaleString('pt-MZ')} MT
        </p>
      )}
      {msg && <p className={`text-sm ${msg.t === 'ok' ? 'text-emerald-500' : 'text-red-400'}`}>{msg.s}</p>}
      <button type="button" onClick={save} disabled={saving}
        className="flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 text-white text-sm font-semibold disabled:opacity-60">
        {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Guardar
      </button>
    </div>
  )
}

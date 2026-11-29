import React, { useEffect, useState } from 'react'
import { Plus, Trash2, Save, Loader2 } from 'lucide-react'
import { useTheme } from '../../contexts/ThemeContext'
import { DAY_LABELS, fetchPeakConfig, savePeakConfig, type PeakConfig } from '../../lib/peakHours'

export default function PeakHoursCard() {
  const { isDark } = useTheme()
  const dk = (d: string, l: string) => (isDark ? d : l)
  const [cfg, setCfg] = useState<PeakConfig | null>(null)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<{ t: 'ok' | 'err'; s: string } | null>(null)

  useEffect(() => { fetchPeakConfig().then(setCfg) }, [])

  if (!cfg) return <div className={`rounded-2xl border h-32 animate-pulse ${dk('bg-[#1a1a1a] border-white/8', 'bg-white border-gray-200')}`} />

  const input = `px-3 py-2 rounded-lg border text-sm ${dk('bg-black/30 border-white/10 text-white', 'bg-white border-gray-300 text-gray-900')}`
  const setWin = (i: number, patch: Partial<PeakConfig['windows'][number]>) =>
    setCfg(c => c && { ...c, windows: c.windows.map((w, k) => (k === i ? { ...w, ...patch } : w)) })
  const toggleDay = (i: number, d: number) => {
    const w = cfg.windows[i]
    setWin(i, { days: w.days.includes(d) ? w.days.filter(x => x !== d) : [...w.days, d].sort() })
  }

  const save = async () => {
    setMsg(null)
    if (cfg.windows.some(w => !w.label.trim() || !w.days.length || w.end <= w.start))
      return setMsg({ t: 'err', s: 'Cada janela precisa de nome, pelo menos um dia e fim depois do início.' })
    setSaving(true)
    const err = await savePeakConfig(cfg)
    setSaving(false)
    setMsg(err ? { t: 'err', s: err } : { t: 'ok', s: 'Hora de ponta guardada. Vale para as entregas criadas a partir de agora.' })
  }

  return (
    <div className={`rounded-2xl border p-5 space-y-4 ${dk('bg-[#1a1a1a] border-white/8', 'bg-white border-gray-200 shadow-sm')}`}>
      <div>
        <h3 className={`font-semibold ${dk('text-white', 'text-gray-900')}`}>Hora de ponta</h3>
        <p className={`text-xs mt-1 ${dk('text-gray-400', 'text-gray-500')}`}>
          Nestas janelas (hora de Maputo) o cliente paga um extra, que vai por inteiro para o entregador. Conta a hora de início da entrega (ou do agendamento).
          Os valores por omissão são estimativas — ajusta com os dados reais.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={cfg.enabled} onChange={e => setCfg({ ...cfg, enabled: e.target.checked })} />
          <span className={dk('text-gray-300', 'text-gray-700')}>Activa</span>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <span className={dk('text-gray-300', 'text-gray-700')}>Extra (MT)</span>
          <input type="number" min={0} max={500} step={5} value={cfg.fee}
            onChange={e => setCfg({ ...cfg, fee: Number(e.target.value) })} className={`${input} w-24`} />
        </label>
      </div>

      <div className="space-y-3">
        {cfg.windows.map((w, i) => (
          <div key={i} className={`rounded-xl border p-3 space-y-2 ${dk('border-white/10', 'border-gray-200')}`}>
            <div className="flex flex-wrap items-center gap-2">
              <input value={w.label} maxLength={40} onChange={e => setWin(i, { label: e.target.value })} className={`${input} w-32`} placeholder="Nome" />
              <input type="time" value={w.start} onChange={e => setWin(i, { start: e.target.value })} className={input} />
              <span className={dk('text-gray-500', 'text-gray-400')}>até</span>
              <input type="time" value={w.end} onChange={e => setWin(i, { end: e.target.value })} className={input} />
              <button type="button" onClick={() => setCfg({ ...cfg, windows: cfg.windows.filter((_, k) => k !== i) })}
                className="ml-auto p-2 text-red-400 hover:text-red-500" aria-label="Remover janela"><Trash2 size={16} /></button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {DAY_LABELS.map((l, k) => {
                const on = w.days.includes(k + 1)
                return (
                  <button type="button" key={l} onClick={() => toggleDay(i, k + 1)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium border ${on
                      ? 'bg-emerald-500 border-emerald-500 text-white'
                      : dk('border-white/10 text-gray-400', 'border-gray-300 text-gray-600')}`}>{l}</button>
                )
              })}
            </div>
          </div>
        ))}
        {cfg.windows.length < 10 && (
          <button type="button" onClick={() => setCfg({ ...cfg, windows: [...cfg.windows, { label: 'Nova', days: [1, 2, 3, 4, 5], start: '12:00', end: '14:00' }] })}
            className="flex items-center gap-1.5 text-sm text-emerald-500 font-medium"><Plus size={15} /> Adicionar janela</button>
        )}
      </div>

      {msg && <p className={`text-sm ${msg.t === 'ok' ? 'text-emerald-500' : 'text-red-400'}`}>{msg.s}</p>}
      <button type="button" onClick={save} disabled={saving}
        className="flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 text-white text-sm font-semibold disabled:opacity-60">
        {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Guardar
      </button>
    </div>
  )
}

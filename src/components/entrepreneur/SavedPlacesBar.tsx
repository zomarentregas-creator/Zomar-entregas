// Endereços guardados: escolher um para preencher a morada e a zona, ou guardar o que está no formulário.
import { useState } from 'react'
import { Bookmark, Plus, X, Loader2 } from 'lucide-react'
import { savePlace, deletePlace, type SavedPlace } from '../../lib/savedPlaces'

interface Props {
  places: SavedPlace[]
  address: string
  zone: string
  withContact?: boolean
  dark: boolean
  onPick: (p: SavedPlace) => void
  onChanged: () => void
}

export default function SavedPlacesBar({ places, address, zone, withContact, dark, onPick, onChanged }: Props) {
  const dk = (d: string, l: string) => (dark ? d : l)
  const [open, setOpen] = useState(false)
  const [label, setLabel] = useState('')
  const [cName, setCName] = useState('')
  const [cPhone, setCPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const canSave = address.trim().length >= 5 && !!zone
  const input = `px-3 py-2 rounded-xl border outline-none text-sm ${dk('bg-white/5 border-white/10 text-white placeholder-gray-600', 'bg-white border-gray-200 text-gray-900 placeholder-gray-400')}`

  const save = async () => {
    setBusy(true); setErr(null)
    const e = await savePlace({ label, address, zone, contact_name: cName || null, contact_phone: cPhone || null })
    setBusy(false)
    if (e) { setErr(/phone|telefone/i.test(e) ? 'Número inválido.' : e); return }
    setOpen(false); setLabel(''); setCName(''); setCPhone(''); onChanged()
  }

  return (
    <div className="mt-2">
      {places.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-1.5">
          {places.map(p => (
            <span key={p.id} className={`inline-flex items-center rounded-full border text-xs ${dk('border-white/12 bg-white/5 text-gray-200', 'border-gray-200 bg-white text-gray-700')}`}>
              <button type="button" onClick={() => onPick(p)} title={p.address} className="pl-3 pr-1.5 py-1.5 flex items-center gap-1">
                <Bookmark size={11} className="text-emerald-400" /> {p.label}
              </button>
              <button type="button" aria-label={`Apagar ${p.label}`} onClick={async () => { await deletePlace(p.id); onChanged() }} className="pr-2 pl-0.5 py-1.5 opacity-50 hover:opacity-100">
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
      {!open ? (
        <button type="button" disabled={!canSave} onClick={() => setOpen(true)}
          className={`text-xs flex items-center gap-1 disabled:opacity-40 ${dk('text-emerald-400', 'text-emerald-600')}`}>
          <Plus size={12} /> Guardar este endereço
        </button>
      ) : (
        <div className={`rounded-xl border p-3 space-y-2 ${dk('border-white/10', 'border-gray-200')}`}>
          <input value={label} onChange={e => setLabel(e.target.value)} maxLength={40} placeholder="Nome (ex: Loja, Casa da Ana)" className={`w-full ${input}`} />
          {withContact && (
            <div className="grid grid-cols-2 gap-2">
              <input value={cName} onChange={e => setCName(e.target.value)} maxLength={60} placeholder="Contacto (opcional)" className={input} />
              <input value={cPhone} onChange={e => setCPhone(e.target.value)} maxLength={16} inputMode="tel" placeholder="+258…" className={input} />
            </div>
          )}
          {err && <p className="text-xs text-red-400">{err}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={save} disabled={busy || label.trim().length < 1}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-emerald-500 text-black disabled:opacity-40 flex items-center gap-1.5">
              {busy && <Loader2 size={12} className="animate-spin" />} Guardar
            </button>
            <button type="button" onClick={() => setOpen(false)} className={`px-3 py-2 rounded-xl text-xs border ${dk('border-white/15 text-gray-300', 'border-gray-300 text-gray-600')}`}>Cancelar</button>
          </div>
        </div>
      )}
    </div>
  )
}

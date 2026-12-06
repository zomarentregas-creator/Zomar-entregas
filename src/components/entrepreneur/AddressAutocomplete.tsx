// Campo de endereço com sugestões de locais reais e botão "Usar a minha localização".
// Texto livre continua permitido; ao escolher uma sugestão guarda as coordenadas.
import { useEffect, useRef, useState } from 'react'
import { LocateFixed, Loader2, MapPin } from 'lucide-react'
import { currentPosition, reverseGeocode, searchPlaces, type PlaceSuggestion } from '../../lib/places'
import type { GeoPoint } from '../../lib/geo'

interface Props {
  value: string
  onChange: (text: string) => void
  onPoint: (pt: GeoPoint | null) => void
  placeholder: string
  iconClass: string
  inputClass: string
  dark: boolean
}

export default function AddressAutocomplete({ value, onChange, onPoint, placeholder, iconClass, inputClass, dark }: Props) {
  const [items, setItems] = useState<PlaceSuggestion[]>([])
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [locBusy, setLocBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const skip = useRef(false)   // não pesquisar logo após escolher uma sugestão
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (skip.current) { skip.current = false; return }
    const q = value.trim()
    if (q.length < 3) { setItems([]); return }
    const ctrl = new AbortController()
    const t = window.setTimeout(async () => {
      setBusy(true)
      try { setItems(await searchPlaces(q, ctrl.signal)); setOpen(true) }
      catch { /* sem rede ou cancelado: segue em texto livre */ }
      finally { setBusy(false) }
    }, 450)
    return () => { window.clearTimeout(t); ctrl.abort() }
  }, [value])

  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  const choose = (s: PlaceSuggestion) => {
    skip.current = true
    onChange([s.label, s.sub].filter(Boolean).join(', '))
    onPoint({ lat: s.lat, lng: s.lng })
    setItems([]); setOpen(false)
  }

  const useMyLocation = async () => {
    setMsg(null); setLocBusy(true)
    try {
      const pos = await currentPosition()
      const text = await reverseGeocode(pos)   // lança erro se o ponto estiver fora de Moçambique
      skip.current = true
      onChange(text || `Minha localização (${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)})`)
      onPoint({ lat: pos.lat, lng: pos.lng })
      setItems([]); setOpen(false)
      setMsg(`Localização obtida (precisão ±${Math.round(pos.accuracy)} m). Confirma o endereço.`)
    } catch (e: any) {
      onPoint(null)
      setMsg(e?.message || 'Não foi possível obter a localização.')
    } finally { setLocBusy(false) }
  }

  return (
    <div ref={box}>
      <div className="relative">
        <MapPin className={`absolute left-4 top-1/2 -translate-y-1/2 flex-shrink-0 ${iconClass}`} size={16} />
        <input
          type="text" value={value} placeholder={placeholder} autoComplete="off"
          onChange={e => { onChange(e.target.value); onPoint(null) }}
          onFocus={() => items.length && setOpen(true)}
          className={inputClass}
        />
        {busy && <Loader2 size={14} className="absolute right-4 top-1/2 -translate-y-1/2 animate-spin text-gray-400" />}
        {open && items.length > 0 && (
          <ul role="listbox" className={`absolute z-30 left-0 right-0 mt-1 max-h-64 overflow-auto rounded-xl border shadow-xl ${dark ? 'bg-[#111a1f] border-white/10' : 'bg-white border-gray-200'}`}>
            {items.map((s, i) => (
              <li key={i} role="option" aria-selected={false}>
                <button type="button" onClick={() => choose(s)}
                  className={`w-full text-left px-3 py-2.5 flex items-start gap-2 ${dark ? 'hover:bg-white/5' : 'hover:bg-gray-50'}`}>
                  <MapPin size={14} className="mt-0.5 flex-shrink-0 text-emerald-500" />
                  <span className="min-w-0">
                    <span className={`block text-sm font-medium truncate ${dark ? 'text-white' : 'text-gray-900'}`}>{s.label}</span>
                    {s.sub && <span className={`block text-xs truncate ${dark ? 'text-gray-400' : 'text-gray-500'}`}>{s.sub}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <button type="button" onClick={useMyLocation} disabled={locBusy}
        className={`mt-2 inline-flex items-center gap-1.5 text-xs font-semibold ${dark ? 'text-emerald-400 hover:text-emerald-300' : 'text-emerald-700 hover:text-emerald-800'}`}>
        {locBusy ? <Loader2 size={13} className="animate-spin" /> : <LocateFixed size={13} />} Usar a minha localização
      </button>
      {!msg && <p className={`mt-1 text-[11px] ${dark ? 'text-gray-500' : 'text-gray-400'}`}>Só locais em Moçambique.</p>}
      {msg && <p className={`mt-1 text-xs ${dark ? 'text-gray-400' : 'text-gray-600'}`}>{msg}</p>}
    </div>
  )
}

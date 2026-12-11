import { useEffect, useState } from 'react'
import { Bike, Star, BadgeCheck } from 'lucide-react'
import { supabase } from '../../lib/supabase'

type Row = {
  deliverer_id: string; first_name: string | null; vehicle_type: string | null; distance_km: number
  rating_avg: number | null; rating_count: number; deliveries_done: number; verified: boolean; busy: boolean
}

// Mostra quantos entregadores estão online e, com a origem escolhida, os mais próximos.
// Só informação: a escolha do entregador chega numa fase seguinte.
export default function NearbyDeliverers({ origin, dark }: { origin: { lat: number; lng: number } | null; dark: boolean }) {
  const dk = (d: string, l: string) => (dark ? d : l)
  const [count, setCount] = useState<number | null>(null)
  const [rows, setRows] = useState<Row[] | null>(null)
  const [limited, setLimited] = useState(false)

  useEffect(() => {
    let off = false
    const load = async () => {
      const { data } = await supabase.rpc('online_deliverers_count')
      if (!off && typeof data === 'number') setCount(data)
    }
    void load()
    const t = window.setInterval(load, 60_000)
    return () => { off = true; window.clearInterval(t) }
  }, [])

  const lat = origin?.lat, lng = origin?.lng
  useEffect(() => {
    if (lat == null || lng == null) { setRows(null); return }
    let off = false
    const id = window.setTimeout(async () => {
      const { data, error } = await supabase.rpc('nearby_deliverers', { p_lat: lat, p_lng: lng, p_radius_km: 8 })
      if (off) return
      if (error) { setLimited(/RATE_LIMIT/.test(error.message)); setRows(null); return }
      setLimited(false); setRows((data ?? []) as Row[])
    }, 600)
    return () => { off = true; window.clearTimeout(id) }
  }, [lat, lng])

  if (count === null) return null
  const box = `rounded-2xl border p-4 ${dk('border-white/8 bg-white/[0.02]', 'border-gray-200 bg-gray-50/60')}`

  return (
    <div className={box} aria-live="polite">
      <div className="flex items-center gap-2 text-sm">
        <span className={`w-2 h-2 rounded-full ${count > 0 ? 'bg-emerald-400 animate-pulse' : 'bg-gray-500'}`} />
        <span className={dk('text-gray-200', 'text-gray-800')}>
          {count === 0 ? 'Nenhum entregador online agora' : count === 1 ? '1 entregador online agora' : `${count} entregadores online agora`}
        </span>
      </div>
      {count === 0 && (
        <p className={`text-xs mt-1 ${dk('text-gray-500', 'text-gray-500')}`}>Pode criar o pedido na mesma: fica disponível para todos assim que alguém ficar online.</p>
      )}
      {limited && <p className="text-xs mt-2 text-amber-400">Muitas consultas seguidas. Tente de novo daqui a pouco.</p>}
      {rows && rows.length === 0 && count > 0 && (
        <p className={`text-xs mt-2 ${dk('text-gray-500', 'text-gray-500')}`}>Nenhum online a menos de 8 km da recolha.</p>
      )}
      {rows && rows.length > 0 && (
        <ul className="mt-3 space-y-2">
          {rows.slice(0, 5).map(r => (
            <li key={r.deliverer_id} className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm ${dk('bg-white/5', 'bg-white')}`}>
              <Bike size={16} className="text-emerald-400 flex-shrink-0" />
              <div className="min-w-0 flex-1">
                <p className={`font-semibold truncate ${dk('text-white', 'text-gray-900')}`}>
                  {r.first_name ?? 'Entregador'} {r.verified && <BadgeCheck size={13} className="inline text-sky-400 -mt-0.5" aria-label="Verificado" />}
                </p>
                <p className="text-xs text-gray-500">
                  {r.rating_count > 0 ? <><Star size={11} className="inline text-amber-400 -mt-0.5" /> {Number(r.rating_avg).toFixed(1)} ({r.rating_count}) · </> : 'Sem avaliações · '}
                  {r.deliveries_done} entregas{r.busy ? ' · em entrega' : ''}
                </p>
              </div>
              <span className="text-xs font-semibold text-emerald-400 whitespace-nowrap">até {r.distance_km} km</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-[11px] mt-2 text-gray-500">Distâncias aproximadas. A localização exacta não é partilhada.</p>
    </div>
  )
}

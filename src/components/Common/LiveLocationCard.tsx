// Posição do entregador em tempo real, para o dono da entrega (dentro da app).
// Lê `delivery_geo` (RLS: só dono/entregador/admin) com atualização em tempo real + sondagem de segurança.
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { MapPin } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { timeAgo } from '../../lib/tracking'

const LiveMap = lazy(() => import('../shared/LiveMap'))

interface Geo { cur_lat: number | null; cur_lng: number | null; cur_accuracy: number | null; cur_at: string | null; dest_lat: number | null; dest_lng: number | null; origin_lat: number | null; origin_lng: number | null }

const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const x = Math.sin(((b.lat - a.lat) * Math.PI) / 360) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(((b.lng - a.lng) * Math.PI) / 360) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, x)))
}

export default function LiveLocationCard({ deliveryId, status, dark }: { deliveryId: string; status: string; dark: boolean }) {
  const [geo, setGeo] = useState<Geo | null>(null)
  const [, tick] = useState(0)

  const load = useCallback(async () => {
    const { data } = await supabase.from('delivery_geo')
      .select('cur_lat,cur_lng,cur_accuracy,cur_at,dest_lat,dest_lng,origin_lat,origin_lng').eq('delivery_id', deliveryId).maybeSingle()
    setGeo((data as Geo | null) ?? null)
  }, [deliveryId])

  useEffect(() => {
    void load()
    const ch = supabase.channel(`geo-${deliveryId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'delivery_geo', filter: `delivery_id=eq.${deliveryId}` }, () => { void load() })
      .subscribe()
    const poll = window.setInterval(() => { void load() }, 15_000)   // rede de segurança
    const clock = window.setInterval(() => tick(n => n + 1), 5_000) // atualiza o "há X s"
    return () => { window.clearInterval(poll); window.clearInterval(clock); void supabase.removeChannel(ch) }
  }, [deliveryId, load])

  const card = `rounded-2xl border p-5 ${dark ? 'bg-[#111a1f] border-white/[0.07]' : 'bg-white border-gray-200 shadow-sm'}`
  const sub = dark ? 'text-gray-400' : 'text-gray-500'
  const head = (
    <h3 className={`text-xs font-bold uppercase tracking-wider mb-3 flex items-center gap-1.5 ${dark ? 'text-gray-500' : 'text-gray-400'}`}>
      <MapPin size={12} /> Entregador em tempo real
    </h3>
  )

  const fresh = geo?.cur_at ? Date.now() - new Date(geo.cur_at).getTime() < 3 * 60_000 : false
  if (!geo || geo.cur_lat == null || geo.cur_lng == null || !geo.cur_at) {
    return <div className={card}>{head}<p className={`text-sm ${sub}`}>A aguardar a localização do entregador…</p></div>
  }

  const cur = { lat: geo.cur_lat, lng: geo.cur_lng }
  // a caminho da recolha → distância à origem; depois da recolha → distância ao destino
  const target = status === 'in_progress'
    ? (geo.dest_lat != null && geo.dest_lng != null ? { lat: geo.dest_lat, lng: geo.dest_lng, what: 'do destino' } : null)
    : (geo.origin_lat != null && geo.origin_lng != null ? { lat: geo.origin_lat, lng: geo.origin_lng, what: 'da recolha' } : null)
  const toTarget = target ? km(cur, target) : null
  const eta = toTarget != null ? Math.max(1, Math.ceil((toTarget * 1.35 / 22) * 60)) : null

  return (
    <div className={card}>
      {head}
      <Suspense fallback={<div className="h-64 rounded-xl bg-gray-200/20 animate-pulse" />}>
        <LiveMap lat={cur.lat} lng={cur.lng} label="Entregador" />
      </Suspense>
      <div className={`mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs ${sub}`}>
        <span className="inline-flex items-center gap-1.5">
          <span className={`inline-block w-2 h-2 rounded-full ${fresh ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}`} aria-hidden />
          {fresh ? 'Ao vivo' : 'Sem sinal recente'} · {timeAgo(geo.cur_at)}
        </span>
        {geo.cur_accuracy != null && <span>Precisão ±{Math.round(geo.cur_accuracy)} m</span>}
        {toTarget != null && target && <span>{toTarget.toFixed(1)} km {target.what} (≈{eta} min)</span>}
      </div>
      {!fresh && <p className={`mt-2 text-xs ${dark ? 'text-amber-300' : 'text-amber-700'}`}>O entregador pode ter a app fechada ou sem rede. A última posição conhecida está no mapa.</p>}
    </div>
  )
}

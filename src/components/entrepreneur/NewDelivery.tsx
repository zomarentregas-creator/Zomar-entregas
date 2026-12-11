// src/components/entrepreneur/NewDelivery.tsx

import NearbyDeliverers from './NearbyDeliverers'
import { haptic } from '../../lib/haptics'
import { useState, useEffect, useCallback } from 'react'
import { fetchRemoteSettings } from '../../lib/preferences'
import { useNavigate, useLocation } from 'react-router-dom'
import SavedPlacesBar from './SavedPlacesBar'
import AddressAutocomplete from './AddressAutocomplete'
import type { GeoPoint } from '../../lib/geo'
import { fetchPlaces, type SavedPlace, type RepeatDraft } from '../../lib/savedPlaces'
import {
  Package, DollarSign, Shield,
  AlertCircle, CheckCircle, ArrowRight,
  Info, Truck, Lock, Loader2, KeyRound, Copy,
  RefreshCw, Calendar, Clock, ToggleLeft, ToggleRight, Camera, X, Scale,
} from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { geocodeAddress } from '../../lib/geo'
import { fetchZones, fetchZoneFee, type Zone } from '../../lib/zones'
import { useAuth } from '../../contexts/AuthContext'
import {
  DEFAULT_PRICING, ITEM_CATEGORIES, computeFee, fetchPricing, uploadItemPhoto, type DeliveryPricing,
} from '../../lib/deliveryFee'
import { fetchPeakFeeAt } from '../../lib/peakHours'
import { BASE_COVERAGE, fetchPackCoverage, packForValue, type PackCoverage } from '../../lib/coverage'
import { PAYMENT_ACCOUNTS, WHATSAPP_DISPLAY, whatsappLink } from '../../config/payments'

// ─── Cobertura por plano (alinhada com plans.ts) ──────────────────────────────
const PLAN_COVERAGE: Record<string, number> = {
  basic:        10_000,
  professional: 100_000,
  enterprise:   500_000,
}
const DEFAULT_COVERAGE = BASE_COVERAGE

// Rascunho da encomenda: guardado quando o vendedor pede um pacote superior,
// para a encontrar preenchida depois de o pagamento ser confirmado.
const draftKey = (uid: string) => `zomar_nd_draft_${uid}`
interface DeliveryDraft {
  itemType: string; originAddress: string; destinationAddress: string
  originZone: string; destZone: string; estimatedValue: string; notes: string
  itemCategory: string; weightKg: string; isSensitive: boolean
  isScheduled: boolean; scheduledDate: string; windowStart: string; windowEnd: string
}

const fmtMZN = (v: number) =>
  v.toLocaleString('pt-MZ', { style: 'currency', currency: 'MZN', minimumFractionDigits: 0 })

// Opções de hora (00:00 → 23:30, passo 30 min)
const TIME_OPTIONS: string[] = []
for (let h = 0; h < 24; h++) {
  for (const m of [0, 30]) {
    TIME_OPTIONS.push(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`)
  }
}

interface ActiveSubscription {
  id:             string
  plan_id:        string
  plan_name:      string
  max_deliveries: number
  current_usage:  number
  renewal_date:   string | null
  end_date:       string | null
  status:         string
}

const parseWeight = (v: string) => parseFloat(v.replace(',', '.'))
const fmtKg = (n: number) => String(n).replace('.', ',')

export default function NewDelivery() {
  const { user }  = useAuth()
  const navigate  = useNavigate()

  const [isDarkMode, setIsDarkMode] = useState(() =>
    localStorage.getItem('entrepreneur_theme') !== 'light'
  )
  useEffect(() => {
    const h = () => setIsDarkMode(localStorage.getItem('entrepreneur_theme') !== 'light')
    window.addEventListener('storage', h)
    return () => window.removeEventListener('storage', h)
  }, [])

  // Formulário
  const [itemType,           setItemType]           = useState('')
  const [originAddress,      setOriginAddress]      = useState('')
  const [destinationAddress, setDestinationAddress] = useState('')
  const [originPt, setOriginPt] = useState<GeoPoint | null>(null)   // coordenadas escolhidas nas sugestões
  const [destPt, setDestPt] = useState<GeoPoint | null>(null)
  const [estimatedValue,     setEstimatedValue]     = useState('')
  const [notes,              setNotes]              = useState('')
  const [itemCategory,       setItemCategory]       = useState('')
  const [weightKg,           setWeightKg]           = useState('')
  const [weightNote,         setWeightNote]         = useState<string | null>(null)
  const [isSensitive,        setIsSensitive]        = useState(false)
  const [photos,             setPhotos]             = useState<File[]>([])
  const [photoPreviews,      setPhotoPreviews]      = useState<string[]>([])
  const [photoWarning,       setPhotoWarning]       = useState<string | null>(null)
  const [pricing,            setPricing]            = useState<DeliveryPricing>(DEFAULT_PRICING)

  // Agendamento
  const [isScheduled,  setIsScheduled]  = useState(false)
  const [scheduledDate, setScheduledDate] = useState('')
  const [windowStart,  setWindowStart]  = useState('08:00')
  const [windowEnd,    setWindowEnd]    = useState('10:00')

  // Estado
  const [loading,      setLoading]      = useState(false)
  // Pré-preenche com as predefinições guardadas em Configurações (se existirem)
  useEffect(() => {
    if (!user?.id) return
    fetchRemoteSettings(user.id).then(r => {
      if (!r) return
      if (r.default_origin_address) setOriginAddress(v => v || r.default_origin_address!)
      if (r.default_item_type) setItemType(v => v || r.default_item_type!)
    })
  }, [user?.id])

  useEffect(() => { fetchPricing().then(setPricing).catch(() => {}) }, [])

  // Zonas e extra de distância (calculado no servidor)
  const [zones, setZones] = useState<Zone[]>([])
  const [originZone, setOriginZone] = useState('')
  const [destZone, setDestZone] = useState('')
  const [zoneFee, setZoneFee] = useState<number | null>(null)
  const [zoneErr, setZoneErr] = useState<string | null>(null)
  useEffect(() => { fetchZones().then(setZones).catch(() => {}) }, [])
  useEffect(() => {
    setZoneFee(null); setZoneErr(null)
    if (!originZone || !destZone) return
    let live = true
    fetchZoneFee(originZone, destZone).then(r => { if (live) { setZoneFee(r.fee); setZoneErr(r.error) } })
    return () => { live = false }
  }, [originZone, destZone])

  // Extra de hora de ponta (o servidor decide; aqui só pré-visualização)
  const [peakFee, setPeakFee] = useState(0)
  useEffect(() => {
    let live = true
    let at = new Date()
    if (isScheduled) {
      if (!scheduledDate) { setPeakFee(0); return }
      at = new Date(`${scheduledDate}T${windowStart}:00`)
      if (isNaN(at.getTime())) { setPeakFee(0); return }
    }
    fetchPeakFeeAt(at).then(v => { if (live) setPeakFee(v) })
    return () => { live = false }
  }, [isScheduled, scheduledDate, windowStart])

  // Endereços guardados e "Repetir entrega"
  const location = useLocation()
  const [places, setPlaces] = useState<SavedPlace[]>([])
  const loadPlaces = useCallback(() => { fetchPlaces().then(setPlaces).catch(() => {}) }, [])
  useEffect(() => { loadPlaces() }, [loadPlaces])
  useEffect(() => {
    const r = (location.state as { repeat?: RepeatDraft } | null)?.repeat
    if (!r) return
    setItemType(r.item_type ?? ''); setOriginAddress(r.origin_address ?? ''); setDestinationAddress(r.destination_address ?? '')
    setOriginZone(r.origin_zone ?? ''); setDestZone(r.destination_zone ?? '')
    setWeightKg(r.weight_kg != null ? String(r.weight_kg) : ''); setIsSensitive(!!r.is_sensitive)
    setItemCategory(r.item_category ?? ''); setEstimatedValue(r.estimated_value != null ? String(r.estimated_value) : '')
    setNotes(r.notes ?? '')
    navigate(location.pathname, { replace: true, state: null })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // Recupera a encomenda guardada quando o vendedor pediu um pacote superior
  useEffect(() => {
    if (!user?.id || (location.state as { repeat?: RepeatDraft } | null)?.repeat) return
    try {
      const raw = localStorage.getItem(draftKey(user.id))
      if (!raw) return
      const d = JSON.parse(raw) as DeliveryDraft
      setItemType(d.itemType ?? ''); setOriginAddress(d.originAddress ?? ''); setDestinationAddress(d.destinationAddress ?? '')
      setOriginZone(d.originZone ?? ''); setDestZone(d.destZone ?? ''); setEstimatedValue(d.estimatedValue ?? '')
      setNotes(d.notes ?? ''); setItemCategory(d.itemCategory ?? ''); setWeightKg(d.weightKg ?? '')
      setIsSensitive(!!d.isSensitive); setIsScheduled(!!d.isScheduled); setScheduledDate(d.scheduledDate ?? '')
      setWindowStart(d.windowStart || '08:00'); setWindowEnd(d.windowEnd || '10:00')
      setDraftRestored(true)
    } catch { /* rascunho inválido: ignora */ }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id])
  // Ajusta o peso ao aceite: sobe para o próximo 0,5 kg (a taxa conta kg inteiros por cima) e limita ao máximo.
  const normalizeWeight = () => {
    if (!weightKg.trim()) return
    const w = parseWeight(weightKg)
    if (isNaN(w) || w <= 0) { setWeightKg(''); setWeightNote('Indica um peso válido, por exemplo 2 ou 2,5.'); return }
    if (w > pricing.max_kg) {
      setWeightKg(String(pricing.max_kg))
      setWeightNote(`O máximo por entrega é ${fmtKg(pricing.max_kg)} kg: ajustámos ${fmtKg(w)} kg para ${fmtKg(pricing.max_kg)} kg. Se pesa mais, divide em várias entregas.`)
      return
    }
    const up = Math.max(0.5, Math.ceil(w * 2) / 2)
    if (up !== w) { setWeightKg(String(up)); setWeightNote(`Ajustámos ${fmtKg(w)} kg para ${fmtKg(up)} kg (arredondado para cima).`) }
    else setWeightKg(String(up))
  }

  const pickPlace = (kind: 'origin' | 'dest', p: SavedPlace) => {
    if (kind === 'origin') { setOriginAddress(p.address); setOriginZone(p.zone); setOriginPt(null) }
    else {
      setDestinationAddress(p.address); setDestZone(p.zone); setDestPt(null)
      if (p.contact_name || p.contact_phone) {
        const line = `Destinatário: ${[p.contact_name, p.contact_phone].filter(Boolean).join(' · ')}`
        setNotes(n => (n.includes(line) ? n : n ? `${n}\n${line}` : line))
      }
    }
  }

  // Pré-visualizações das fotos (libertadas quando mudam)
  useEffect(() => {
    const urls = photos.map(f => URL.createObjectURL(f))
    setPhotoPreviews(urls)
    return () => urls.forEach(u => URL.revokeObjectURL(u))
  }, [photos])

  const addPhotos = (list: FileList | null) => {
    if (!list) return
    const imgs = Array.from(list).filter(f => f.type.startsWith('image/'))
    setPhotos(prev => [...prev, ...imgs].slice(0, 3))
  }

  const [checkingPlan, setCheckingPlan] = useState(true)
  const [subscription, setSubscription] = useState<ActiveSubscription | null>(null)
  const [creditBalance, setCreditBalance] = useState(0)
  const [packCov, setPackCov] = useState<PackCoverage>({ coverage: BASE_COVERAGE, packs: [], pending: null })
  const [upgradeBusy, setUpgradeBusy] = useState(false)
  const [upgradeErr, setUpgradeErr] = useState<string | null>(null)
  const [draftRestored, setDraftRestored] = useState(false)
  const [discountPct, setDiscountPct] = useState(0)
  const [error,        setError]        = useState<string | null>(null)

  // Pós-criação
  const [createdId,    setCreatedId]    = useState<string | null>(null)
  const [deliveryCode, setDeliveryCode] = useState<string | null>(null)
  const [codeCopied,   setCodeCopied]   = useState(false)
  const [wasScheduled, setWasScheduled] = useState(false)

  const dk = (dark: string, light: string) => isDarkMode ? dark : light
  const todayStr = new Date().toISOString().split('T')[0]

  // ── Carregar subscrição activa ─────────────────────────────────────────────
  const loadSub = useCallback(async () => {
    if (!user?.id) return
    // Só o primeiro carregamento mostra o ecrã de espera (os recarregamentos em tempo real não piscam)
    try {
      const { data } = await supabase
        .from('subscriptions')
        .select('id, plan_id, plan_name, max_deliveries, current_usage, renewal_date, end_date, status')
        .eq('user_id', user.id)
        .in('status', ['active', 'trialing'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      setSubscription(data ?? null)
      if (data?.plan_id) {
        const { data: pl } = await supabase.from('plans').select('fee_discount_pct').eq('id', data.plan_id).maybeSingle()
        setDiscountPct(Number(pl?.fee_discount_pct || 0))
      } else setDiscountPct(0)
      const { data: cr } = await supabase.from('delivery_credits').select('balance').eq('user_id', user.id).maybeSingle()
      setCreditBalance(Number(cr?.balance || 0))
      setPackCov(await fetchPackCoverage(user.id))
    } catch {
      setSubscription(null)
    } finally {
      setCheckingPlan(false)
    }
  }, [user?.id])

  useEffect(() => { loadSub() }, [loadSub])

  // Realtime subscription
  useEffect(() => {
    if (!user?.id) return
    const ch = supabase
      .channel('nd-sub')
      .on('postgres_changes', {
        event:  '*',
        schema: 'public',
        table:  'subscriptions',
        filter: `user_id=eq.${user.id}`,
      }, loadSub)
      // Pagamento de pacote confirmado → a cobertura sobe sem recarregar a página
      .on('postgres_changes', {
        event:  '*',
        schema: 'public',
        table:  'credit_purchases',
        filter: `user_id=eq.${user.id}`,
      }, loadSub)
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [user?.id, loadSub])

  // ── Dados derivados ────────────────────────────────────────────────────────
  const planCoverage    = subscription ? (PLAN_COVERAGE[subscription.plan_id] ?? DEFAULT_COVERAGE) : DEFAULT_COVERAGE
  const maxCoverage     = Math.max(planCoverage, packCov.coverage)
  const valueNum        = parseFloat(estimatedValue)
  const overCoverage    = !isNaN(valueNum) && valueNum > maxCoverage
  const upgradePack     = overCoverage ? packForValue(packCov.packs, valueNum) : null
  // Já há um pedido pendente de um pacote que cobre este valor?
  const pendingCovers   = overCoverage && !!packCov.pending &&
    (packCov.packs.find(p => p.id === packCov.pending!.pack_id)?.coverage_amount ?? 0) >= valueNum
  const payable = (fee: number) => Math.round(fee * (1 - discountPct / 100) * 100) / 100

  // ── Validação ──────────────────────────────────────────────────────────────
  const validateWindow = (): string | null => {
    if (!scheduledDate) return 'Seleciona a data de agendamento.'
    const [sh, sm] = windowStart.split(':').map(Number)
    const [eh, em] = windowEnd.split(':').map(Number)
    const startMins = sh * 60 + sm
    const endMins   = eh * 60 + em
    if (endMins <= startMins)    return 'A hora de fim deve ser depois da hora de início.'
    if (endMins - startMins < 30) return 'A janela mínima é de 30 minutos.'
    const scheduledStart = new Date(`${scheduledDate}T${windowStart}:00`)
    if (scheduledStart <= new Date()) return 'A data e hora de início devem ser no futuro.'
    return null
  }

  const validate = (): string | null => {
    if (!itemType.trim())           return 'Tipo de item é obrigatório.'
    if (!originZone || !destZone)   return 'Escolhe a zona de recolha e a zona de entrega.'
    if (zoneErr)                    return zoneErr
    if (zoneFee == null)            return 'A calcular a taxa de distância… tenta de novo.'
    if (!originAddress.trim())      return 'Endereço de origem é obrigatório.'
    if (!destinationAddress.trim()) return 'Endereço de destino é obrigatório.'
    const w = parseWeight(weightKg)
    if (!weightKg || isNaN(w) || w <= 0) return 'Indica o peso aproximado do produto (kg).'
    if (w > pricing.max_kg) return `Acima de ${pricing.max_kg} kg: contacta a ZOMAR para combinar a entrega.`
    const val = parseFloat(estimatedValue)
    if (!estimatedValue || isNaN(val) || val <= 0) return 'Valor estimado inválido.'
    if (val > maxCoverage) {
      if (pendingCovers) return `A tua cobertura ainda vai até ${fmtMZN(maxCoverage)}. Assim que confirmarmos o pagamento do ${packCov.pending!.pack_name}, podes enviar esta encomenda.`
      if (upgradePack) return `Esta encomenda vale mais do que a tua cobertura (${fmtMZN(maxCoverage)}). Vê abaixo como passar para o ${upgradePack.name}.`
      return `Acima de ${fmtMZN(maxCoverage)} não conseguimos cobrir a encomenda. Fala connosco pelo WhatsApp para combinar.`
    }
    if (isScheduled) return validateWindow()
    return null
  }

  // ── Submeter ───────────────────────────────────────────────────────────────
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)

    const validationError = validate()
    if (validationError) { setError(validationError); return }
    const fee = payable(computeFee(pricing, parseWeight(weightKg), isSensitive) + (zoneFee ?? 0) + peakFee)
    if (creditBalance < fee) {
      setError(`Saldo insuficiente: a taxa é ${fmtMZN(fee)} e o teu saldo é ${fmtMZN(creditBalance)}. Compra um pacote.`)
      return
    }

    setLoading(true)
    try {
      const deliveryStatus = isScheduled ? 'scheduled' : 'created'

      const insertPayload: Record<string, any> = {
        entrepreneur_id:     user!.id,
        item_type:           itemType.trim(),
        // FIX: colunas corretas: origin_address / destination_address
        origin_address:      originAddress.trim(),
        destination_address: destinationAddress.trim(),
        estimated_value:     parseFloat(estimatedValue),
        notes:               notes.trim() || null,
        current_status:      deliveryStatus,
        weight_kg:           parseWeight(weightKg),
        is_sensitive:        isSensitive,
        item_category:       itemCategory || null,
        origin_zone:         originZone,
        destination_zone:    destZone,
      }

      // FIX: colunas de agendamento adicionadas ao schema
      if (isScheduled) {
        insertPayload.scheduled_date = scheduledDate
        insertPayload.window_start   = windowStart
        insertPayload.window_end     = windowEnd
        insertPayload.scheduled_at   = new Date(`${scheduledDate}T${windowStart}:00`).toISOString()
      }

      const { data: delivery, error: dErr } = await supabase
        .from('deliveries')
        .insert(insertPayload)
        // O código de confirmação vive numa tabela privada: obtém-se pela função segura
        .select('id')
        .single()

      if (dErr) throw dErr

      // O uso do plano é contado no servidor (trigger enforce_delivery_subscription_quota)

      // O histórico (checkpoints) é registado no servidor (trigger log_delivery_checkpoint)

      // Os entregadores são avisados no servidor (trigger notify_new_delivery)

      // Fotos do produto (opcionais). Se alguma falhar, a entrega fica criada e avisa-se.
      if (photos.length) {
        const results = await Promise.all(photos.map(f => uploadItemPhoto(delivery.id, f)))
        const failed = results.filter(Boolean).length
        setPhotoWarning(failed ? `${failed} foto(s) não foram enviadas. A entrega foi criada na mesma.` : null)
      } else {
        setPhotoWarning(null)
      }

      haptic.success()
      clearDraft()
      setCreatedId(delivery.id)
      void loadSub()
      // Pontos no mapa (ETA e localização em tempo real); não bloqueia nem falha a criação.
      // Usa as coordenadas escolhidas nas sugestões; se o destino foi escrito à mão, geocodifica-o.
      void (async () => {
        const dest = destPt ?? await geocodeAddress(destinationAddress)
        if (!originPt && !dest) return
        await supabase.rpc('set_delivery_points', {
          p_delivery_id: delivery.id,
          p_origin_lat: originPt?.lat ?? null, p_origin_lng: originPt?.lng ?? null,
          p_dest_lat: dest?.lat ?? null, p_dest_lng: dest?.lng ?? null,
        })
      })()
      try {
        const { data: codeRes } = await supabase.rpc('get_delivery_code', { p_delivery_id: delivery.id })
        setDeliveryCode(codeRes?.success ? (codeRes.code ?? null) : null)
      } catch { setDeliveryCode(null) }
      setWasScheduled(isScheduled)

    } catch (e: any) {
      if (e.message?.includes('RATE_LIMIT_HOUR')) {
        setError('Limite por hora atingido. Aguarda antes de criar mais entregas.')
      } else if (e.message?.includes('RATE_LIMIT_DAY')) {
        setError('Limite diário atingido.')
      } else {
        setError(e.message || 'Erro ao criar entrega. Tenta novamente.')
      }
      haptic.error()
      console.error('[NewDelivery] handleSubmit:', e)
    } finally {
      setLoading(false)
    }
  }

  // ── Pacote superior (em vez de recusar acima da cobertura) ─────────────────
  const saveDraft = () => {
    if (!user?.id) return
    const d: DeliveryDraft = {
      itemType, originAddress, destinationAddress, originZone, destZone, estimatedValue, notes,
      itemCategory, weightKg, isSensitive, isScheduled, scheduledDate, windowStart, windowEnd,
    }
    try { localStorage.setItem(draftKey(user.id), JSON.stringify(d)) } catch { /* armazenamento cheio */ }
  }
  const clearDraft = () => {
    if (user?.id) try { localStorage.removeItem(draftKey(user.id)) } catch { /* nada */ }
    setDraftRestored(false)
  }

  const requestUpgrade = async () => {
    if (!upgradePack) return
    const replaces = packCov.pending && packCov.pending.pack_id !== upgradePack.id
      ? `\n\nO teu pedido pendente do ${packCov.pending.pack_name} é substituído por este.` : ''
    if (!window.confirm(
      `Pedir o ${upgradePack.name} (${fmtMZN(upgradePack.price)})?\n\n` +
      `Recebes ${fmtMZN(upgradePack.credit_amount)} de saldo para taxas e a cobertura por entrega sobe para ${fmtMZN(upgradePack.coverage_amount)}.` +
      replaces
    )) return
    setUpgradeBusy(true); setUpgradeErr(null)
    try {
      const { data, error: rErr } = await supabase.rpc('request_credit_pack', { p_pack_id: upgradePack.id })
      if (rErr) throw rErr
      if (!data?.success) throw new Error(data?.error || 'Não foi possível registar o pedido.')
      saveDraft()
      haptic.success()
      await loadSub()
    } catch (e: unknown) {
      setUpgradeErr(e instanceof Error ? e.message : 'Erro ao registar o pedido.')
      haptic.error()
    } finally { setUpgradeBusy(false) }
  }

  const copyCode = () => {
    if (!deliveryCode) return
    navigator.clipboard.writeText(deliveryCode)
    setCodeCopied(true)
    setTimeout(() => setCodeCopied(false), 2000)
  }

  const resetForm = () => {
    setCreatedId(null); setDeliveryCode(null)
    setItemType(''); setOriginAddress(''); setDestinationAddress('')
    setEstimatedValue(''); setNotes('')
    setItemCategory(''); setWeightKg(''); setIsSensitive(false); setPhotos([]); setPhotoWarning(null)
    setIsScheduled(false); setScheduledDate('')
    setWindowStart('08:00'); setWindowEnd('10:00')
    setWasScheduled(false); setError(null)
  }

  const fmtDate = (d: string) => {
    if (!d) return ''
    const [y, m, day] = d.split('-')
    return `${day}/${m}/${y}`
  }

  // ── Ecrã de loading ────────────────────────────────────────────────────────
  if (checkingPlan) return (
    <div className="min-h-[400px] flex items-center justify-center">
      <div className="text-center">
        <Loader2 className={`animate-spin h-10 w-10 mx-auto mb-4 ${dk('text-emerald-400', 'text-emerald-600')}`} />
        <p className={`text-sm ${dk('text-gray-400', 'text-gray-500')}`}>A verificar saldo…</p>
      </div>
    </div>
  )

  // ── Sem plano ──────────────────────────────────────────────────────────────
  if (creditBalance <= 0) return (
    <div className="max-w-2xl mx-auto">
      <div className={`rounded-2xl border p-8 text-center ${dk('bg-[#121212] border-red-500/20', 'bg-white border-red-200 shadow-sm')}`}>
        <div className={`w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-4 ${dk('bg-red-500/10', 'bg-red-50')}`}>
          <Lock className="text-red-400" size={28} />
        </div>
        <h2 className={`text-xl font-bold mb-2 ${dk('text-white', 'text-gray-900')}`}>
          Saldo Necessário
        </h2>
        <p className={`text-sm mb-6 ${dk('text-gray-400', 'text-gray-500')}`}>
          Para criar entregas precisas de saldo. Compra um pacote pré-pago e faz as entregas que quiseres.
        </p>
        <button
          onClick={() => navigate('/entrepreneur/subscription')}
          className="px-6 py-3 bg-emerald-500 hover:bg-emerald-400 text-black font-bold rounded-xl transition-all"
        >
          Ver pacotes de saldo
        </button>
      </div>
    </div>
  )

  // ── Ecrã de sucesso ────────────────────────────────────────────────────────
  if (createdId) return (
    <div className="max-w-lg mx-auto space-y-4 py-4">
      <div className={`rounded-2xl border p-6 text-center ${dk('bg-[#1a1a1a] border-emerald-500/20', 'bg-white border-emerald-200 shadow-sm')}`}>
        <div className={`w-14 h-14 rounded-2xl flex items-center justify-center mx-auto mb-4 ${
          wasScheduled
            ? dk('bg-blue-500/15', 'bg-blue-50')
            : dk('bg-emerald-500/15', 'bg-emerald-50')
        }`}>
          {wasScheduled
            ? <Calendar size={28} className="text-blue-400" />
            : <CheckCircle size={28} className="text-emerald-400" />
          }
        </div>
        <h2 className={`text-xl font-bold mb-1 ${dk('text-white', 'text-gray-900')}`}>
          {wasScheduled ? 'Entrega agendada!' : 'Entrega criada!'}
        </h2>
        <p className={`text-sm ${dk('text-gray-400', 'text-gray-500')}`}>
          {wasScheduled
            ? `Ficará visível para entregadores no dia ${fmtDate(scheduledDate)} a partir das ${windowStart}.`
            : 'Já está disponível para entregadores. Guarda o código abaixo.'
          }
        </p>
        {photoWarning && (
          <p className={`mt-3 text-xs ${dk('text-yellow-300', 'text-yellow-700')}`}>{photoWarning}</p>
        )}
        {wasScheduled && (
          <div className={`mt-3 inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold ${dk('bg-blue-500/15 text-blue-300', 'bg-blue-50 text-blue-700')}`}>
            <Clock size={14} />
            Janela: {windowStart} – {windowEnd}
          </div>
        )}
      </div>

      {/* Código de confirmação */}
      {deliveryCode && (
        <div className={`rounded-2xl border p-6 ${dk('bg-[#1a1a1a] border-white/8', 'bg-white border-gray-200 shadow-sm')}`}>
          <div className="flex items-center gap-2 mb-4">
            <div className={`p-2 rounded-lg ${dk('bg-orange-500/15', 'bg-orange-50')}`}>
              <KeyRound size={15} className="text-orange-400" />
            </div>
            <div>
              <p className={`text-sm font-bold ${dk('text-white', 'text-gray-900')}`}>
                Código de Confirmação
              </p>
              <p className={`text-xs ${dk('text-gray-500', 'text-gray-400')}`}>
                O entregador precisa deste código para concluir a entrega
              </p>
            </div>
          </div>

          <div className={`rounded-xl border-2 border-dashed p-5 text-center mb-4 ${dk('border-orange-500/30 bg-orange-500/5', 'border-orange-300 bg-orange-50')}`}>
            <p className={`text-4xl font-black tracking-[0.3em] ${dk('text-orange-400', 'text-orange-600')}`}>
              {deliveryCode}
            </p>
          </div>

          <button
            onClick={copyCode}
            className={`w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-semibold transition-all ${
              codeCopied
                ? dk('bg-emerald-500/20 text-emerald-400 border border-emerald-500/30', 'bg-emerald-50 text-emerald-700 border border-emerald-200')
                : dk('bg-white/8 hover:bg-white/15 text-white border border-white/10', 'bg-gray-100 hover:bg-gray-200 text-gray-700 border border-gray-200')
            }`}
          >
            {codeCopied
              ? <><CheckCircle size={14} /> Copiado!</>
              : <><Copy size={14} /> Copiar código</>
            }
          </button>

          <div className={`mt-3 flex items-start gap-2 p-3 rounded-xl text-xs ${dk('bg-yellow-500/8 border border-yellow-500/15 text-yellow-300', 'bg-yellow-50 border border-yellow-200 text-yellow-700')}`}>
            <Shield size={12} className="flex-shrink-0 mt-0.5" />
            Partilha este código <strong>apenas com o entregador</strong> no momento da entrega ao destinatário.
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <button
          onClick={resetForm}
          className={`flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-semibold border ${dk('border-white/10 text-gray-300 hover:bg-white/5', 'border-gray-200 text-gray-600 hover:bg-gray-50')}`}
        >
          <RefreshCw size={14} /> Nova Entrega
        </button>
        <button
          onClick={() => navigate('/entrepreneur/active-deliveries')}
          className={`flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-bold ${dk('bg-emerald-500 hover:bg-emerald-400 text-black', 'bg-emerald-600 hover:bg-emerald-700 text-white')}`}
        >
          Ver Activas <ArrowRight size={14} />
        </button>
      </div>
    </div>
  )

  // ── Formulário ─────────────────────────────────────────────────────────────
  return (
    <div className="max-w-4xl mx-auto space-y-6">

      {/* Banner do plano */}
      <div className={`rounded-2xl border p-6 ${dk('bg-gradient-to-r from-emerald-500/10 to-blue-500/10 border-emerald-500/20', 'bg-gradient-to-r from-emerald-50 to-blue-50 border-emerald-200')}`}>
        <div className="flex items-start justify-between flex-wrap gap-4 mb-4">
          <div className="flex items-center gap-4">
            <div className={`p-3 rounded-xl ${dk('bg-emerald-500/20', 'bg-emerald-100')}`}>
              <Shield className="text-emerald-400" size={22} />
            </div>
            <div>
              <h3 className={`font-bold text-lg ${dk('text-white', 'text-gray-900')}`}>
                {subscription ? subscription.plan_name : 'Saldo pré-pago'}
              </h3>
              <p className={`text-sm mt-0.5 ${dk('text-gray-400', 'text-gray-500')}`}>
                <span className={dk('text-emerald-400', 'text-emerald-600')}>{fmtMZN(creditBalance)} disponíveis para taxas</span>
                {discountPct > 0 && <span className={dk('text-gray-400', 'text-gray-500')}> · {discountPct}% de desconto no plano</span>}
              </p>
            </div>
          </div>
          <div className="text-right">
            <p className={`text-xs uppercase tracking-wider ${dk('text-gray-500', 'text-gray-400')}`}>
              Cobertura máx.
            </p>
            <p className={`text-xl font-black ${dk('text-white', 'text-gray-900')}`}>
              {fmtMZN(maxCoverage)}
            </p>
          </div>
        </div>

      </div>

      {/* Formulário */}
      <form
        onSubmit={handleSubmit}
        className={`rounded-2xl border p-8 space-y-6 ${dk('bg-[#121212] border-white/5', 'bg-white border-gray-200 shadow-sm')}`}
      >
        <h2 className={`text-2xl font-bold ${dk('text-white', 'text-gray-900')}`}>
          Nova Entrega Protegida
        </h2>

        {error && (
          <div className={`p-4 rounded-xl flex items-start gap-3 ${dk('bg-red-500/10 border border-red-500/20', 'bg-red-50 border border-red-200')}`}>
            <AlertCircle className="text-red-400 flex-shrink-0 mt-0.5" size={16} />
            <p className={`text-sm ${dk('text-red-300', 'text-red-700')}`}>{error}</p>
          </div>
        )}

        {draftRestored && (
          <div className={`p-3 rounded-xl flex items-start justify-between gap-3 text-sm ${dk('bg-emerald-500/8 border border-emerald-500/20 text-emerald-200', 'bg-emerald-50 border border-emerald-200 text-emerald-800')}`}>
            <span>Recuperámos a encomenda que estavas a preparar. As fotos têm de ser adicionadas de novo.</span>
            <button
              type="button"
              onClick={() => { clearDraft(); resetForm(); setOriginZone(''); setDestZone('') }}
              className="text-xs underline flex-shrink-0"
            >
              Começar do zero
            </button>
          </div>
        )}

        {/* Tipo de item */}
        <div>
          <label className={`block text-sm font-medium mb-2 ${dk('text-gray-400', 'text-gray-600')}`}>
            Tipo de Item <span className="text-red-400">*</span>
          </label>
          <div className="relative">
            <Package className={`absolute left-4 top-1/2 -translate-y-1/2 ${dk('text-gray-500', 'text-gray-400')}`} size={16} />
            <input
              type="text"
              value={itemType}
              onChange={e => setItemType(e.target.value)}
              placeholder="Ex: Roupas, Electrónicos, Documentos…"
              className={`w-full pl-11 pr-4 py-3 rounded-xl border outline-none transition-all text-sm ${dk('bg-white/5 border-white/10 text-white placeholder-gray-600 focus:border-emerald-500/50 focus:shadow-[0_0_0_4px_rgba(16,185,129,0.12)]', 'bg-gray-50 border-gray-200 text-gray-900 placeholder-gray-400 focus:border-emerald-500 focus:bg-white shadow-sm')}`}
            />
          </div>
        </div>

        {/* Rota */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {[
            {
              label:       'Endereço de Origem',
              value:       originAddress,
              setter:      setOriginAddress,
              color:       'text-emerald-400',
              placeholder: 'Escreve a rua, bairro ou local…',
              setPt: setOriginPt,
              zone: originZone, setZone: setOriginZone, zoneLabel: 'Zona de recolha', kind: 'origin' as const,
            },
            {
              label:       'Endereço de Destino',
              value:       destinationAddress,
              setter:      setDestinationAddress,
              color:       'text-orange-400',
              placeholder: 'Escreve a rua, bairro ou local…',
              setPt: setDestPt,
              zone: destZone, setZone: setDestZone, zoneLabel: 'Zona de entrega', kind: 'dest' as const,
            },
          ].map(({ label, value, setter, setPt, color, placeholder, zone, setZone, zoneLabel, kind }) => (
            <div key={label}>
              <label className={`block text-sm font-medium mb-2 ${dk('text-gray-400', 'text-gray-600')}`}>
                {label} <span className="text-red-400">*</span>
              </label>
              <AddressAutocomplete
                value={value} onChange={setter} onPoint={setPt} placeholder={placeholder}
                iconClass={color} dark={isDarkMode}
                inputClass={`w-full pl-11 pr-4 py-3 rounded-xl border outline-none transition-all text-sm ${dk('bg-white/5 border-white/10 text-white placeholder-gray-600 focus:border-emerald-500/50 focus:shadow-[0_0_0_4px_rgba(16,185,129,0.12)]', 'bg-gray-50 border-gray-200 text-gray-900 placeholder-gray-400 focus:border-emerald-500 focus:bg-white shadow-sm')}`}
              />
              <select
                value={zone}
                onChange={e => setZone(e.target.value)}
                aria-label={zoneLabel}
                className={`mt-2 w-full px-3 py-2.5 rounded-xl border outline-none text-sm ${dk('bg-white/5 border-white/10 text-white', 'bg-gray-50 border-gray-200 text-gray-900')}`}
              >
                <option value="">{zoneLabel}…</option>
                {zones.map(z => <option key={z.id} value={z.id}>{z.name}</option>)}
              </select>
              <SavedPlacesBar
                places={places} address={value} zone={zone} withContact={kind === 'dest'}
                dark={isDarkMode} onPick={p => pickPlace(kind, p)} onChanged={loadPlaces}
              />
            </div>
          ))}
        </div>
        {zoneErr && <p className="text-xs text-red-400 -mt-2">{zoneErr}</p>}

        <NearbyDeliverers origin={originPt ? { lat: originPt.lat, lng: originPt.lng } : null} dark={isDarkMode} />

        {/* Categoria, peso e sensibilidade → taxa */}
        <div className={`rounded-2xl border p-5 space-y-4 ${dk('border-white/8 bg-white/[0.02]', 'border-gray-200 bg-gray-50/60')}`}>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className={`block text-sm font-medium mb-2 ${dk('text-gray-400', 'text-gray-600')}`}>
                Categoria <span className={`text-xs font-normal ${dk('text-gray-600', 'text-gray-400')}`}>(opcional)</span>
              </label>
              <select
                value={itemCategory}
                onChange={e => setItemCategory(e.target.value)}
                className={`w-full px-4 py-3 rounded-xl border outline-none text-sm ${dk('bg-white/5 border-white/10 text-white [color-scheme:dark]', 'bg-white border-gray-200 text-gray-900')}`}
              >
                <option value="">Seleccionar…</option>
                {ITEM_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </div>
            <div>
              <label className={`block text-sm font-medium mb-2 ${dk('text-gray-400', 'text-gray-600')}`}>
                Peso aproximado (kg) <span className="text-red-400">*</span>
              </label>
              <div className="relative">
                <Scale className={`absolute left-4 top-1/2 -translate-y-1/2 ${dk('text-gray-500', 'text-gray-400')}`} size={16} />
                <input
                  type="text" inputMode="decimal" autoComplete="off"
                  value={weightKg}
                  onChange={e => { setWeightKg(e.target.value.replace(/[^0-9.,]/g, '')); setWeightNote(null) }}
                  onBlur={normalizeWeight}
                  onKeyDown={e => { if (e.key === 'Enter') normalizeWeight() }}
                  placeholder="Ex: 2"
                  className={`w-full pl-11 pr-4 py-3 rounded-xl border outline-none text-sm ${dk('bg-white/5 border-white/10 text-white placeholder-gray-600', 'bg-white border-gray-200 text-gray-900 placeholder-gray-400')}`}
                />
              </div>
              {weightNote
                ? <p className={`text-xs mt-1 font-medium ${dk('text-amber-300', 'text-amber-700')}`}>{weightNote}</p>
                : <p className={`text-xs mt-1 ${dk('text-gray-500', 'text-gray-500')}`}>Máximo {fmtKg(pricing.max_kg)} kg. Podes usar vírgula (ex.: 2,5).</p>}
            </div>
          </div>

          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox" checked={isSensitive}
              onChange={e => setIsSensitive(e.target.checked)}
              className="mt-1 h-4 w-4 accent-emerald-500"
            />
            <span className={`text-sm ${dk('text-gray-300', 'text-gray-700')}`}>
              Produto sensível ou frágil
              <span className={`block text-xs ${dk('text-gray-500', 'text-gray-400')}`}>
                Vidro, electrónicos delicados, líquidos… (+{fmtMZN(pricing.sensitive_fee)})
              </span>
            </span>
          </label>

          {(() => {
            const w = parseWeight(weightKg)
            const ok = !isNaN(w) && w > 0 && w <= pricing.max_kg
            return (
              <div className={`rounded-xl p-4 flex items-center justify-between ${dk('bg-emerald-500/10 border border-emerald-500/20', 'bg-emerald-50 border border-emerald-200')}`}>
                <div>
                  <p className={`text-xs uppercase tracking-wider ${dk('text-gray-400', 'text-gray-500')}`}>Taxa de entrega</p>
                  <p className={`text-[11px] mt-0.5 ${dk('text-gray-500', 'text-gray-400')}`}>
                    {fmtMZN(pricing.base_fee)} até {pricing.base_kg} kg · +{fmtMZN(pricing.extra_per_kg)} por kg extra{zoneFee != null ? ` · distância entre zonas ${fmtMZN(zoneFee)}` : ' · escolhe as zonas para ver a distância'}.{discountPct > 0 && ok ? ` Desconto do plano: ${discountPct}%.` : ''}
                  </p>
                  {peakFee > 0 && (
                    <p className={`text-xs font-semibold mt-1 ${dk('text-amber-400', 'text-amber-700')}`}>
                      ⚡ Hora de ponta: +{fmtMZN(peakFee)} (vai para o entregador)
                    </p>
                  )}
                </div>
                <p className={`text-2xl font-black ${dk('text-emerald-400', 'text-emerald-700')}`}>
                  {ok && zoneFee != null ? fmtMZN(payable(computeFee(pricing, w, isSensitive) + zoneFee + peakFee)) : '—'}
                </p>
              </div>
            )
          })()}
        </div>

        {/* Fotos do produto */}
        <div>
          <label className={`block text-sm font-medium mb-2 ${dk('text-gray-400', 'text-gray-600')}`}>
            Fotos do produto{' '}
            <span className={`text-xs font-normal ${dk('text-gray-600', 'text-gray-400')}`}>(opcional, até 3)</span>
          </label>
          <div className="flex flex-wrap gap-3">
            {photoPreviews.map((u, i) => (
              <div key={u} className="relative h-20 w-20 rounded-xl overflow-hidden border border-white/10">
                <img src={u} alt={`Produto ${i + 1}`} className="h-full w-full object-cover" />
                <button
                  type="button"
                  onClick={() => setPhotos(prev => prev.filter((_, j) => j !== i))}
                  className="absolute top-1 right-1 rounded-full bg-black/70 p-0.5 text-white"
                  aria-label="Remover foto"
                >
                  <X size={12} />
                </button>
              </div>
            ))}
            {photos.length < 3 && (
              <label className={`h-20 w-20 rounded-xl border-2 border-dashed flex flex-col items-center justify-center gap-1 cursor-pointer text-[11px] ${dk('border-white/15 text-gray-500 hover:border-emerald-500/40', 'border-gray-300 text-gray-400 hover:border-emerald-500')}`}>
                <Camera size={18} />
                Adicionar
                <input
                  type="file" accept="image/*" multiple className="hidden"
                  onChange={e => { addPhotos(e.target.files); e.target.value = '' }}
                />
              </label>
            )}
          </div>
          <p className={`text-xs mt-1 ${dk('text-gray-600', 'text-gray-400')}`}>
            O entregador vê as fotos antes de aceitar.
          </p>
        </div>

        {/* Valor estimado */}
        <div>
          <label className={`block text-sm font-medium mb-2 ${dk('text-gray-400', 'text-gray-600')}`}>
            Valor Estimado (MZN) <span className="text-red-400">*</span>
          </label>
          <div className="relative">
            <DollarSign className={`absolute left-4 top-1/2 -translate-y-1/2 ${dk('text-gray-500', 'text-gray-400')}`} size={16} />
            <input
              type="number"
              step="1"
              min="1"
              value={estimatedValue}
              onChange={e => setEstimatedValue(e.target.value)}
              placeholder="0"
              className={`w-full pl-11 pr-4 py-3 rounded-xl border outline-none transition-all text-sm ${dk('bg-white/5 border-white/10 text-white placeholder-gray-600 focus:border-emerald-500/50 focus:shadow-[0_0_0_4px_rgba(16,185,129,0.12)]', 'bg-gray-50 border-gray-200 text-gray-900 placeholder-gray-400 focus:border-emerald-500 focus:bg-white shadow-sm')}`}
            />
          </div>
          <p className={`text-xs mt-1 ${dk('text-gray-600', 'text-gray-400')}`}>
            Cobertura máxima:{' '}
            <span className={`font-medium ${dk('text-emerald-400', 'text-emerald-600')}`}>
              {fmtMZN(maxCoverage)}
            </span>
          </p>

          {/* Acima da cobertura: propõe o pacote que a cobre em vez de recusar */}
          {overCoverage && (
            <div className={`mt-3 rounded-xl p-4 space-y-3 ${dk('bg-orange-500/8 border border-orange-500/20', 'bg-orange-50 border border-orange-200')}`}>
              {pendingCovers ? (
                <>
                  <div className="flex items-start gap-2">
                    <Clock size={14} className="text-orange-400 flex-shrink-0 mt-0.5" />
                    <p className={`text-sm ${dk('text-white', 'text-gray-900')}`}>
                      Pediste o <strong>{packCov.pending!.pack_name}</strong>. Assim que confirmarmos o pagamento,
                      a cobertura sobe e podes enviar esta encomenda. Ela fica guardada aqui.
                    </p>
                  </div>
                  <ol className={`text-xs space-y-1 list-decimal pl-4 ${dk('text-gray-300', 'text-gray-700')}`}>
                    <li>Envia <strong>{fmtMZN(packCov.pending!.price)}</strong> para {PAYMENT_ACCOUNTS.length ? 'a conta abaixo' : 'os dados que te enviarmos por WhatsApp'}.</li>
                    <li>Manda o comprovativo por WhatsApp com a referência <strong className="font-mono">{packCov.pending!.reference}</strong>.</li>
                  </ol>
                  {PAYMENT_ACCOUNTS.map(a => (
                    <div key={a.label} className="flex justify-between text-xs">
                      <span className={dk('text-gray-400', 'text-gray-600')}>{a.label}</span>
                      <span className={`font-mono font-medium ${dk('text-white', 'text-gray-900')}`}>{a.value}</span>
                    </div>
                  ))}
                  <a
                    href={whatsappLink(`Olá ZOMAR! Fiz o pagamento do ${packCov.pending!.pack_name} (${fmtMZN(packCov.pending!.price)}) para subir a cobertura. Referência: ${packCov.pending!.reference}. Segue o comprovativo.`)}
                    target="_blank" rel="noopener noreferrer"
                    className="block text-center py-2.5 rounded-xl text-sm font-bold bg-green-500 hover:bg-green-400 text-black"
                  >
                    Enviar comprovativo ({WHATSAPP_DISPLAY})
                  </a>
                </>
              ) : upgradePack ? (
                <>
                  <div className="flex items-start gap-2">
                    <Shield size={14} className="text-orange-400 flex-shrink-0 mt-0.5" />
                    <p className={`text-sm ${dk('text-white', 'text-gray-900')}`}>
                      Esta encomenda vale {fmtMZN(valueNum)} e a tua cobertura vai até {fmtMZN(maxCoverage)}.
                      Com o <strong>{upgradePack.name}</strong> a cobertura sobe para{' '}
                      <strong>{fmtMZN(upgradePack.coverage_amount)}</strong> e recebes{' '}
                      {fmtMZN(upgradePack.credit_amount)} de saldo para taxas.
                    </p>
                  </div>
                  {upgradeErr && <p className="text-xs text-red-400">{upgradeErr}</p>}
                  <button
                    type="button"
                    onClick={requestUpgrade}
                    disabled={upgradeBusy}
                    className="w-full py-2.5 rounded-xl text-sm font-bold bg-emerald-500 hover:bg-emerald-400 text-black flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    {upgradeBusy ? <Loader2 size={14} className="animate-spin" /> : <ArrowRight size={14} />}
                    Passar para o {upgradePack.name} ({fmtMZN(upgradePack.price)})
                  </button>
                  <p className={`text-[11px] ${dk('text-gray-500', 'text-gray-500')}`}>
                    A encomenda fica guardada. Depois de confirmarmos o pagamento, voltas aqui e envias.
                  </p>
                </>
              ) : (
                <div className="flex items-start gap-2">
                  <AlertCircle size={14} className="text-orange-400 flex-shrink-0 mt-0.5" />
                  <p className={`text-sm ${dk('text-white', 'text-gray-900')}`}>
                    Acima de {fmtMZN(maxCoverage)} não conseguimos cobrir a encomenda pela app.{' '}
                    <a
                      href={whatsappLink(`Olá ZOMAR! Quero enviar uma encomenda de ${fmtMZN(valueNum)}. Podemos combinar?`)}
                      target="_blank" rel="noopener noreferrer"
                      className="underline font-semibold text-emerald-400"
                    >
                      Fala connosco pelo WhatsApp
                    </a>{' '}para combinar.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Notas */}
        <div>
          <label className={`block text-sm font-medium mb-2 ${dk('text-gray-400', 'text-gray-600')}`}>
            Notas{' '}
            <span className={`text-xs font-normal ${dk('text-gray-600', 'text-gray-400')}`}>
              (opcional)
            </span>
          </label>
          <textarea
            value={notes}
            onChange={e => setNotes(e.target.value)}
            placeholder="Instruções especiais, horário preferido, código de acesso…"
            rows={3}
            className={`w-full px-4 py-3 rounded-xl border outline-none transition-all text-sm resize-none ${dk('bg-white/5 border-white/10 text-white placeholder-gray-600 focus:border-emerald-500/50 focus:shadow-[0_0_0_4px_rgba(16,185,129,0.12)]', 'bg-gray-50 border-gray-200 text-gray-900 placeholder-gray-400 focus:border-emerald-500 focus:bg-white shadow-sm')}`}
          />
        </div>

        {/* ── Agendamento ───────────────────────────────────────────────────── */}
        <div className={`rounded-2xl border transition-all ${
          isScheduled
            ? dk('border-blue-500/30 bg-blue-500/5', 'border-blue-200 bg-blue-50/50')
            : dk('border-white/8 bg-white/2', 'border-gray-200 bg-gray-50/50')
        }`}>
          {/* Toggle */}
          <button
            type="button"
            onClick={() => setIsScheduled(v => !v)}
            className="w-full flex items-center justify-between p-5 text-left"
          >
            <div className="flex items-center gap-3">
              <div className={`p-2 rounded-xl transition-colors ${
                isScheduled
                  ? dk('bg-blue-500/20', 'bg-blue-100')
                  : dk('bg-white/8', 'bg-gray-100')
              }`}>
                <Calendar
                  size={16}
                  className={isScheduled ? 'text-blue-400' : dk('text-gray-500', 'text-gray-400')}
                />
              </div>
              <div>
                <p className={`text-sm font-semibold ${dk('text-white', 'text-gray-900')}`}>
                  Agendar Entrega
                </p>
                <p className={`text-xs ${dk('text-gray-500', 'text-gray-400')}`}>
                  {isScheduled
                    ? 'Entrega agendada — invisível até à data/hora'
                    : 'Entrega imediata (sem agendamento)'
                  }
                </p>
              </div>
            </div>
            {isScheduled
              ? <ToggleRight size={26} className="text-blue-400 flex-shrink-0" />
              : <ToggleLeft  size={26} className={`flex-shrink-0 ${dk('text-gray-600', 'text-gray-400')}`} />
            }
          </button>

          {/* Campos de agendamento */}
          {isScheduled && (
            <div className={`px-5 pb-5 space-y-4 border-t ${dk('border-white/8', 'border-blue-100')}`}>
              <div className="pt-4">

                {/* Data */}
                <div className="mb-4">
                  <label className={`block text-sm font-medium mb-2 ${dk('text-gray-400', 'text-gray-600')}`}>
                    Data de Entrega <span className="text-red-400">*</span>
                  </label>
                  <div className="relative">
                    <Calendar
                      className={`absolute left-4 top-1/2 -translate-y-1/2 ${dk('text-gray-500', 'text-gray-400')}`}
                      size={15}
                    />
                    <input
                      type="date"
                      min={todayStr}
                      value={scheduledDate}
                      onChange={e => setScheduledDate(e.target.value)}
                      className={`w-full pl-11 pr-4 py-3 rounded-xl border outline-none transition-all text-sm ${dk('bg-white/5 border-white/10 text-white focus:border-blue-500/50 [color-scheme:dark]', 'bg-white border-gray-200 text-gray-900 focus:border-blue-500 shadow-sm')}`}
                    />
                  </div>
                </div>

                {/* Janela horária */}
                <div>
                  <label className={`block text-sm font-medium mb-2 ${dk('text-gray-400', 'text-gray-600')}`}>
                    Janela Horária <span className="text-red-400">*</span>
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    {/* Hora início */}
                    <div>
                      <p className={`text-xs mb-1.5 ${dk('text-gray-600', 'text-gray-400')}`}>
                        A partir de
                      </p>
                      <div className="relative">
                        <Clock
                          className={`absolute left-3 top-1/2 -translate-y-1/2 ${dk('text-gray-500', 'text-gray-400')}`}
                          size={14}
                        />
                        <select
                          value={windowStart}
                          onChange={e => {
                            const val = e.target.value
                            setWindowStart(val)
                            const [sh, sm] = val.split(':').map(Number)
                            const [eh, em] = windowEnd.split(':').map(Number)
                            if (eh * 60 + em <= sh * 60 + sm + 29) {
                              const idx  = TIME_OPTIONS.indexOf(val)
                              const next = TIME_OPTIONS[idx + 2] ?? '23:30'
                              setWindowEnd(next)
                            }
                          }}
                          className={`w-full pl-9 pr-3 py-3 rounded-xl border outline-none transition-all text-sm appearance-none ${dk('bg-white/5 border-white/10 text-white focus:border-blue-500/50', 'bg-white border-gray-200 text-gray-900 focus:border-blue-500 shadow-sm')}`}
                        >
                          {TIME_OPTIONS.map(t => <option key={t} value={t}>{t}</option>)}
                        </select>
                      </div>
                    </div>

                    {/* Hora fim */}
                    <div>
                      <p className={`text-xs mb-1.5 ${dk('text-gray-600', 'text-gray-400')}`}>
                        Até às
                      </p>
                      <div className="relative">
                        <Clock
                          className={`absolute left-3 top-1/2 -translate-y-1/2 ${dk('text-gray-500', 'text-gray-400')}`}
                          size={14}
                        />
                        <select
                          value={windowEnd}
                          onChange={e => setWindowEnd(e.target.value)}
                          className={`w-full pl-9 pr-3 py-3 rounded-xl border outline-none transition-all text-sm appearance-none ${dk('bg-white/5 border-white/10 text-white focus:border-blue-500/50', 'bg-white border-gray-200 text-gray-900 focus:border-blue-500 shadow-sm')}`}
                        >
                          {TIME_OPTIONS.filter(t => {
                            const [sh, sm] = windowStart.split(':').map(Number)
                            const [th, tm] = t.split(':').map(Number)
                            return th * 60 + tm >= sh * 60 + sm + 30
                          }).map(t => <option key={t} value={t}>{t}</option>)}
                        </select>
                      </div>
                    </div>
                  </div>

                  {/* Preview */}
                  {scheduledDate && (
                    <div className={`mt-3 flex items-center gap-2 p-3 rounded-xl text-xs font-medium ${dk('bg-blue-500/10 border border-blue-500/20 text-blue-300', 'bg-blue-50 border border-blue-200 text-blue-700')}`}>
                      <Calendar size={12} />
                      Entrega agendada para{' '}
                      <strong>{fmtDate(scheduledDate)}</strong> entre{' '}
                      <strong>{windowStart}</strong> e <strong>{windowEnd}</strong>
                    </div>
                  )}
                </div>

                {/* Aviso de visibilidade */}
                <div className={`mt-4 flex items-start gap-2 p-3 rounded-xl text-xs ${dk('bg-yellow-500/8 border border-yellow-500/15 text-yellow-300', 'bg-yellow-50 border border-yellow-200 text-yellow-700')}`}>
                  <Info size={12} className="flex-shrink-0 mt-0.5" />
                  Os entregadores só verão esta entrega a partir das{' '}
                  <strong>{windowStart}</strong> do dia{' '}
                  <strong>{fmtDate(scheduledDate) || '…'}</strong>.
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Info código */}
        <div className={`flex items-start gap-3 p-4 rounded-xl ${dk('bg-blue-500/8 border border-blue-500/15', 'bg-blue-50 border border-blue-200')}`}>
          <Info className="text-blue-400 flex-shrink-0 mt-0.5" size={16} />
          <p className={`text-sm leading-relaxed ${dk('text-blue-300', 'text-blue-700')}`}>
            Um <strong>código de 6 dígitos</strong> é gerado automaticamente ao criar a entrega.
            Partilha-o com o entregador — é necessário para confirmar a conclusão.
          </p>
        </div>

        {/* Botões */}
        <div className="flex gap-4">
          <button
            type="button"
            onClick={() => navigate('/entrepreneur/overview')}
            disabled={loading}
            className={`flex-1 py-3.5 rounded-xl font-bold border transition-all disabled:opacity-50 ${dk('border-white/10 text-gray-300 hover:bg-white/5', 'border-gray-200 text-gray-600 hover:bg-gray-50')}`}
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={loading}
            className={`zm-press zm-sheen flex-1 py-3.5 rounded-xl font-bold flex items-center justify-center gap-2 transition-all disabled:opacity-40 ${
              isScheduled
                ? dk('bg-blue-500 hover:bg-blue-400 text-white', 'bg-blue-600 hover:bg-blue-700 text-white')
                : dk('bg-emerald-500 hover:bg-emerald-400 text-black', 'bg-emerald-600 hover:bg-emerald-700 text-white')
            }`}
          >
            {loading ? (
              <><Loader2 size={16} className="animate-spin" /> A criar…</>
            ) : isScheduled ? (
              <><Calendar size={16} /> Agendar Entrega <ArrowRight size={16} /></>
            ) : (
              <><Truck size={16} /> Criar Entrega <ArrowRight size={16} /></>
            )}
          </button>
        </div>
      </form>
    </div>
  )
}
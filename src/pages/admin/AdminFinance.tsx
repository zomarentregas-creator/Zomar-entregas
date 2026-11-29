// src/pages/admin/AdminFinance.tsx
// Painel financeiro: o que entra, o que a ZOMAR retém, o que deve e o custo dos planos.
import { useCallback, useEffect, useState } from 'react'
import AdminLayout from '../../components/Admin/Adminlayout'
import { useTheme } from '../../contexts/ThemeContext'
import { supabase } from '../../lib/supabase'
import { RefreshCw, Loader2 } from 'lucide-react'

interface Summary {
  packs_cash: number; packs_count: number; plans_cash: number; plans_count: number
  completed_count: number; fees_from_credit: number; earnings_credit: number
  plan_covered_count: number; plan_covered_cost: number
  wd_pending: number; wd_paid: number
  client_credit_liability: number; deliverer_owed: number
  packs_pending_count: number; packs_pending_cash: number
  tips_total?: number; tips_count?: number
  waits_total?: number; waits_count?: number
}

const fmt = (v: number) => new Intl.NumberFormat('pt-MZ', { style: 'currency', currency: 'MZN', maximumFractionDigits: 0 }).format(v || 0)
const PERIODS = [{ d: 7, l: '7 dias' }, { d: 30, l: '30 dias' }, { d: 90, l: '90 dias' }, { d: 0, l: 'Tudo' }]

export default function AdminFinance() {
  const { isDark } = useTheme()
  const dk = (d: string, l: string) => (isDark ? d : l)
  const [days, setDays] = useState(30)
  const [s, setS] = useState<Summary | null>(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true); setErr(null)
    const { data, error } = await supabase.rpc('admin_finance_summary', { p_days: days })
    if (error) setErr('Não foi possível carregar o resumo financeiro.')
    else setS(data as Summary)
    setLoading(false)
  }, [days])
  useEffect(() => { load() }, [load])

  const card = `rounded-2xl border p-5 ${dk('bg-[#1a1a1a] border-white/8', 'bg-white border-gray-200 shadow-sm')}`
  const lbl = dk('text-gray-400', 'text-gray-500')
  const val = dk('text-white', 'text-gray-900')

  const Row = ({ k, v, strong, tone }: { k: string; v: number; strong?: boolean; tone?: 'pos' | 'neg' }) => (
    <div className="flex items-center justify-between py-1.5 text-sm">
      <span className={lbl}>{k}</span>
      <span className={`${strong ? 'font-bold' : 'font-medium'} ${tone === 'pos' ? 'text-emerald-400' : tone === 'neg' ? 'text-red-400' : val}`}>{fmt(v)}</span>
    </div>
  )

  const kept = s ? s.fees_from_credit - s.earnings_credit : 0
  const net = s ? kept - s.plan_covered_cost : 0
  const cashIn = s ? s.packs_cash + s.plans_cash : 0

  return (
    <AdminLayout>
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className={`text-xl font-bold ${val}`}>Financeiro</h1>
          <div className="flex items-center gap-2">
            <div className={`flex rounded-xl p-1 ${dk('bg-white/5', 'bg-gray-100')}`}>
              {PERIODS.map(p => (
                <button key={p.d} onClick={() => setDays(p.d)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${days === p.d ? 'bg-emerald-500 text-black' : lbl}`}>{p.l}</button>
              ))}
            </div>
            <button onClick={load} aria-label="Actualizar" className={`p-2 rounded-xl ${dk('bg-white/5 text-gray-300', 'bg-gray-100 text-gray-700')}`}>
              {loading ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
            </button>
          </div>
        </div>

        {err && <p className="text-sm text-red-400">{err}</p>}

        {s && (
          <>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className={card}>
                <p className={`text-xs uppercase tracking-wider ${lbl}`}>Dinheiro recebido</p>
                <p className={`text-2xl font-bold mt-1 ${val}`}>{fmt(cashIn)}</p>
                <p className={`text-xs mt-1 ${lbl}`}>{s.packs_count} pacote(s) · {s.plans_count} plano(s)</p>
              </div>
              <div className={card}>
                <p className={`text-xs uppercase tracking-wider ${lbl}`}>Retido nas taxas pagas do saldo</p>
                <p className={`text-2xl font-bold mt-1 ${kept >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{fmt(kept)}</p>
                <p className={`text-xs mt-1 ${lbl}`}>Taxas − ganhos dos entregadores (entregas concluídas)</p>
              </div>
              <div className={card}>
                <p className={`text-xs uppercase tracking-wider ${lbl}`}>Custo das entregas cobertas por plano</p>
                <p className="text-2xl font-bold mt-1 text-red-400">{fmt(s.plan_covered_cost)}</p>
                <p className={`text-xs mt-1 ${lbl}`}>{s.plan_covered_count} entrega(s) — a ZOMAR paga o entregador sem receber taxa</p>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className={card}>
                <h2 className={`text-sm font-bold mb-2 ${val}`}>Entradas</h2>
                <Row k="Pacotes de taxas confirmados" v={s.packs_cash} />
                <Row k="Planos mensais activados" v={s.plans_cash} />
                <Row k="Total recebido" v={cashIn} strong tone="pos" />
                <Row k={`Pacotes à espera de confirmação (${s.packs_pending_count})`} v={s.packs_pending_cash} />
              </div>
              <div className={card}>
                <h2 className={`text-sm font-bold mb-2 ${val}`}>Resultado das entregas concluídas</h2>
                <Row k="Taxas cobradas do saldo" v={s.fees_from_credit} />
                <Row k="Ganhos dos entregadores (saldo)" v={-s.earnings_credit} />
                <Row k="Retido pela ZOMAR" v={kept} strong tone={kept >= 0 ? 'pos' : 'neg'} />
                <Row k="Custo das entregas cobertas por plano" v={-s.plan_covered_cost} tone="neg" />
                <Row k="Margem das entregas" v={net} strong tone={net >= 0 ? 'pos' : 'neg'} />
                <p className={`text-xs mt-2 ${lbl}`}>A receita dos planos mensais está em “Entradas”; não entra nesta margem.</p>
              </div>
              <div className={card}>
                <h2 className={`text-sm font-bold mb-2 ${val}`}>Levantamentos dos entregadores</h2>
                <Row k="Pagos no período" v={s.wd_paid} />
                <Row k="Por pagar (pendentes e aprovados)" v={s.wd_pending} tone="neg" />
                <Row k={`Gorjetas dadas aos entregadores (${s.tips_count ?? 0}, sem comissão)`} v={s.tips_total ?? 0} />
                <Row k={`Esperas pagas aos entregadores (${s.waits_count ?? 0}, sem comissão)`} v={s.waits_total ?? 0} />
              </div>
              <div className={card}>
                <h2 className={`text-sm font-bold mb-2 ${val}`}>Responsabilidades agora</h2>
                <Row k="Saldo dos empreendedores (taxas pré-pagas)" v={s.client_credit_liability} />
                <Row k="Ganhos dos entregadores ainda não levantados" v={s.deliverer_owed} />
                <p className={`text-xs mt-2 ${lbl}`}>
                  Dinheiro que a ZOMAR deve em serviço (saldos) ou em pagamentos (ganhos). Não é lucro.
                </p>
              </div>
            </div>
            <p className={`text-xs ${lbl}`}>{s.completed_count} entrega(s) concluída(s) no período. Entregas antigas, sem taxa registada, entram só pelo ganho do entregador.</p>
          </>
        )}
      </div>
    </AdminLayout>
  )
}

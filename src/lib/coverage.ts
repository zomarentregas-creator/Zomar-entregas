// src/lib/coverage.ts
// Cobertura por entrega na fase sem planos: vem do maior pacote de créditos já confirmado.
import { supabase } from './supabase'

/** Cobertura de quem ainda não comprou nenhum pacote (e tecto quando os pacotes não dizem nada). */
export const BASE_COVERAGE = 10_000

export interface CoveragePack {
  id: string
  name: string
  price: number
  credit_amount: number
  coverage_amount: number
}

export interface PendingPurchase {
  id: string
  pack_id: string
  pack_name: string
  price: number
  reference: string
}

export interface PackCoverage {
  /** Cobertura que os pacotes confirmados dão (nunca abaixo de BASE_COVERAGE). */
  coverage: number
  /** Pacotes activos, do mais barato ao mais caro, com a cobertura de cada um. */
  packs: CoveragePack[]
  /** Pedido de pacote à espera de confirmação do pagamento, se houver. */
  pending: PendingPurchase | null
}

export async function fetchPackCoverage(userId: string): Promise<PackCoverage> {
  const [p, pu] = await Promise.all([
    supabase.from('credit_packs')
      .select('id, name, price, credit_amount, coverage_amount')
      .eq('active', true).order('sort_order'),
    supabase.from('credit_purchases')
      .select('id, pack_id, pack_name, price, reference, status')
      .eq('user_id', userId).in('status', ['confirmed', 'pending'])
      .order('created_at', { ascending: false }).limit(200),
  ])
  const packs = ((p.data as CoveragePack[]) || []).map(x => ({
    ...x,
    price: Number(x.price),
    credit_amount: Number(x.credit_amount),
    coverage_amount: Number(x.coverage_amount ?? BASE_COVERAGE),
  }))
  const purchases = (pu.data as (PendingPurchase & { status: string })[]) || []
  const confirmed = new Set(purchases.filter(r => r.status === 'confirmed').map(r => r.pack_id))
  const coverage = packs
    .filter(x => confirmed.has(x.id))
    .reduce((m, x) => Math.max(m, x.coverage_amount), BASE_COVERAGE)
  const pend = purchases.find(r => r.status === 'pending') || null
  return {
    coverage,
    packs,
    pending: pend ? { id: pend.id, pack_id: pend.pack_id, pack_name: pend.pack_name, price: Number(pend.price), reference: pend.reference } : null,
  }
}

/** Pacote mais barato que cobre o valor indicado, ou null se nenhum chega. */
export const packForValue = (packs: CoveragePack[], value: number): CoveragePack | null =>
  [...packs].sort((a, b) => a.price - b.price).find(p => p.coverage_amount >= value) ?? null

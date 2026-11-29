import { supabase } from './supabase'

export interface WaitConfig {
  enabled: boolean; graceMin: number; stepMin: number; feePerStep: number; maxFee: number
}
export const DEFAULT_WAIT: WaitConfig = { enabled: true, graceMin: 10, stepMin: 5, feePerStep: 10, maxFee: 60 }

export async function fetchWaitConfig(): Promise<WaitConfig> {
  const { data } = await supabase
    .from('delivery_pricing')
    .select('wait_enabled, wait_grace_min, wait_step_min, wait_fee_per_step, wait_max_fee')
    .maybeSingle()
  if (!data) return DEFAULT_WAIT
  return {
    enabled: data.wait_enabled ?? true,
    graceMin: Number(data.wait_grace_min), stepMin: Number(data.wait_step_min),
    feePerStep: Number(data.wait_fee_per_step), maxFee: Number(data.wait_max_fee),
  }
}

/** Mesma regra do servidor (só pré-visualização; o servidor decide ao concluir). */
export function computeWait(arrivedAt: string, c: WaitConfig, now = Date.now()) {
  const mins = Math.max(0, Math.floor((now - new Date(arrivedAt).getTime()) / 60000))
  const steps = Math.floor(Math.max(0, mins - c.graceMin) / Math.max(1, c.stepMin))
  const fee = c.enabled ? Math.min(c.maxFee, steps * c.feePerStep) : 0
  return { mins, fee, graceLeft: Math.max(0, c.graceMin - mins) }
}

export async function markArrived(deliveryId: string): Promise<string | null> {
  const { data, error } = await supabase.rpc('mark_arrived', { p_delivery: deliveryId })
  if (error) return error.message
  return data?.success ? null : (data?.error || 'Não foi possível marcar a chegada.')
}

export async function saveWaitConfig(c: WaitConfig): Promise<string | null> {
  const { error } = await supabase.rpc('admin_set_wait_config', {
    p_enabled: c.enabled, p_grace: c.graceMin, p_step: c.stepMin, p_fee: c.feePerStep, p_max: c.maxFee,
  })
  return error ? error.message : null
}

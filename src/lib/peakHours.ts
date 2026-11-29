import { supabase } from './supabase'

export interface PeakWindow { label: string; days: number[]; start: string; end: string }
export interface PeakConfig { fee: number; enabled: boolean; windows: PeakWindow[] }

export const DAY_LABELS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'] // índice 0 = dia 1 (ISO)

const hhmm = (t: string) => t.slice(0, 5)

/** Extra de hora de ponta (calculado no servidor) para o instante dado; 0 se não for hora de ponta. */
export async function fetchPeakFeeAt(at: Date): Promise<number> {
  const { data, error } = await supabase.rpc('peak_fee_at', { p_at: at.toISOString() })
  if (error) return 0
  return Number(data || 0)
}

export async function fetchPeakConfig(): Promise<PeakConfig> {
  const [{ data: p }, { data: w }] = await Promise.all([
    supabase.from('delivery_pricing').select('peak_fee, peak_enabled').maybeSingle(),
    supabase.from('peak_windows').select('label, days, start_time, end_time').order('start_time'),
  ])
  return {
    fee: Number(p?.peak_fee ?? 50),
    enabled: p?.peak_enabled ?? true,
    windows: (w || []).map((r: any) => ({
      label: r.label, days: (r.days as number[]).slice().sort(), start: hhmm(r.start_time), end: hhmm(r.end_time),
    })),
  }
}

/** Devolve null se correu bem, ou a mensagem de erro. */
export async function savePeakConfig(c: PeakConfig): Promise<string | null> {
  const { error } = await supabase.rpc('admin_set_peak_config', {
    p_fee: c.fee, p_enabled: c.enabled, p_windows: c.windows,
  })
  return error ? error.message : null
}

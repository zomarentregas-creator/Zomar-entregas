// Nível do entregador a partir da pontuação (0–10) e do nº de entregas concluídas.
export interface DelivererStats {
  score: number; completed: number; problems: number; rating_avg: number | null; rating_n: number
}
export interface Level { key: 'novo' | 'bronze' | 'prata' | 'ouro'; label: string; color: string; next?: string }

export function delivererLevel(s: Pick<DelivererStats, 'score' | 'completed'>): Level {
  if (s.completed >= 20 && s.score >= 8) return { key: 'ouro', label: 'Ouro', color: '#f59e0b' }
  if (s.completed >= 8 && s.score >= 6.5) return { key: 'prata', label: 'Prata', color: '#94a3b8', next: 'Ouro: 20 entregas concluídas e nota 8 ou mais' }
  if (s.completed >= 3) return { key: 'bronze', label: 'Bronze', color: '#c2814b', next: 'Prata: 8 entregas concluídas e nota 6,5 ou mais' }
  return { key: 'novo', label: 'Novo', color: '#10b981', next: 'Bronze: 3 entregas concluídas' }
}

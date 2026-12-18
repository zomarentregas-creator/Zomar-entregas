// Novidades da app: o que mudou em cada actualização.
// Para anunciar uma actualização nova, acrescente uma entrada NO TOPO de RELEASES
// (versão nova, data AAAA-MM-DD, título curto e itens). Quem ainda não a viu
// passa a ver um ponto verde no menu "Comunidade" até abrir as Novidades.
import { useEffect, useState } from 'react'

export type Audience = 'all' | 'entrepreneur' | 'deliverer'
export type AppRole = 'entrepreneur' | 'deliverer'

export interface ChangeItem { text: string; for: Audience }
export interface Release { version: string; date: string; title: string; items: ChangeItem[] }

export const RELEASES: Release[] = [
  {
    version: '1.4',
    date: '2026-12-11',
    title: 'Entregadores online e encomendas de valor mais alto',
    items: [
      { for: 'entrepreneur', text: 'Ao criar uma encomenda, vê quantos entregadores estão online e quais estão mais perto da recolha.' },
      { for: 'entrepreneur', text: 'Se o valor da encomenda passar o que a sua conta cobre, a app mostra o pacote que a cobre, em vez de recusar. Sem pacote, até 3 000 MT; com o pacote de 1 500 MT, até 6 000 MT; com o de 3 000 MT, até 10 000 MT.' },
      { for: 'deliverer', text: 'Novo botão Online no topo: ligue-o quando estiver disponível e passa a aparecer aos empreendedores perto de si.' },
    ],
  },
  {
    version: '1.3',
    date: '2026-12-07',
    title: 'Avaliar o entregador e escolher locais mais depressa',
    items: [
      { for: 'entrepreneur', text: 'Depois de cada entrega, pode avaliar o entregador.' },
      { for: 'entrepreneur', text: 'Ao escrever a recolha ou o destino, a app sugere locais reais e pode usar a sua localização actual. Só aparecem locais em Moçambique.' },
      { for: 'entrepreneur', text: 'O peso acerta-se sozinho (mínimo 0,5 kg) e já aceita vírgula, por exemplo 1,5.' },
      { for: 'all', text: 'Mais protecção nas contas e nos dados de entregadores e encomendas.' },
    ],
  },
  {
    version: '1.2',
    date: '2026-12-05',
    title: 'Instalar a app e acompanhar o entregador no mapa',
    items: [
      { for: 'entrepreneur', text: 'Acompanhe no mapa onde está o entregador, desde que aceita a entrega.' },
      { for: 'all', text: 'Botão "Instalar app" nas Configurações, também no iPhone.' },
      { for: 'all', text: 'O telemóvel vibra nas acções importantes. Pode desligar nas Configurações.' },
      { for: 'entrepreneur', text: 'Sem planos nesta fase: carrega saldo e paga só as entregas que faz.' },
      { for: 'entrepreneur', text: 'O botão "Pedir entrega" passou a chamar-se "Enviar encomenda".' },
      { for: 'entrepreneur', text: 'Convida e ganha: quando um amigo se regista com o seu link e conclui a primeira entrega, os dois ganham saldo.' },
    ],
  },
  {
    version: '1.1',
    date: '2026-11-29',
    title: 'Taxas por zona, gorjetas e ganhos extra',
    items: [
      { for: 'entrepreneur', text: 'A taxa de entrega depende da zona (Maputo, Matola, KaTembe, Boane), do peso e de o produto ser sensível.' },
      { for: 'entrepreneur', text: 'Pacotes pré-pagos de taxas, para quem não tem plano.' },
      { for: 'entrepreneur', text: 'Endereços guardados e botão "Repetir" para enviar de novo para o mesmo sítio.' },
      { for: 'entrepreneur', text: 'Pode dar gorjeta ao entregador no fim da entrega, entre 10 e 1 000 MT.' },
      { for: 'deliverer', text: 'Os clientes podem dar-lhe gorjeta no fim da entrega.' },
      { for: 'deliverer', text: 'Bónus de hora de ponta: o extra pago pelo cliente vai todo para o entregador.' },
      { for: 'deliverer', text: 'Se esperar muito no destino, recebe uma compensação paga pelo cliente. Marque a chegada só quando estiver no local.' },
      { for: 'deliverer', text: 'Verificação de identidade (documento e selfie). Antes de ser verificado, aceita entregas até um limite de valor.' },
      { for: 'deliverer', text: 'Nível do entregador pela qualidade: avaliações, actividade e problemas.' },
      { for: 'all', text: 'Nova página Comunidade, com novidades e espaço para sugestões.' },
    ],
  },
]

/** Actualizações com pelo menos um item para este papel, cada uma só com os itens que lhe dizem respeito. */
export function releasesFor(role: AppRole): Release[] {
  return RELEASES
    .map(r => ({ ...r, items: r.items.filter(i => i.for === 'all' || i.for === role) }))
    .filter(r => r.items.length > 0)
}

const KEY = (role: AppRole) => `zomar_novidades_vistas_${role}`
const EVENT = 'zomar-novidades-vistas'

export function latestVersionFor(role: AppRole): string | null {
  return releasesFor(role)[0]?.version ?? null
}

export function hasUnseenUpdates(role: AppRole): boolean {
  const latest = latestVersionFor(role)
  if (!latest) return false
  try { return localStorage.getItem(KEY(role)) !== latest } catch { return false }
}

export function markUpdatesSeen(role: AppRole): void {
  const latest = latestVersionFor(role)
  if (!latest) return
  try { localStorage.setItem(KEY(role), latest) } catch { /* sem armazenamento: ignora */ }
  window.dispatchEvent(new Event(EVENT))
}

/** true enquanto houver uma actualização que esta pessoa ainda não viu. */
export function useUnseenUpdates(role: AppRole): boolean {
  const [unseen, setUnseen] = useState(() => hasUnseenUpdates(role))
  useEffect(() => {
    const h = () => setUnseen(hasUnseenUpdates(role))
    h()
    window.addEventListener(EVENT, h)
    window.addEventListener('storage', h)
    return () => { window.removeEventListener(EVENT, h); window.removeEventListener('storage', h) }
  }, [role])
  return unseen
}

export const formatReleaseDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('pt-PT', { day: 'numeric', month: 'long', year: 'numeric' })

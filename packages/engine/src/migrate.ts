// Estados gravados por versões anteriores do jogo, trazidos para o formato atual. Hoje só a
// venda simples pendente no formato antigo (direction/position/amount), que uma sala aberta
// na hora de uma publicação pode ter gravado; a partida salva no aparelho nunca tem proposta
// pendente (é gravada no fim do turno).

import type { GameState, TradePending, TradeTerms } from './types';

interface LegacyTrade {
  type: 'trade';
  proposer: number;
  other: number;
  direction?: 'buy' | 'sell';
  position?: number;
  amount?: number;
  give?: number[];
}

/** Devolve o estado no formato atual (o mesmo objeto, se já estava). */
export function upgradeState(state: GameState): GameState {
  const pending = state.pending as unknown as LegacyTrade | null;
  if (pending?.type !== 'trade' || Array.isArray(pending.give)) return state;
  const { direction, position = -1, amount = 0, ...rest } = pending;
  const terms: TradeTerms =
    direction === 'sell'
      ? { give: [position], take: [], money: -amount }
      : { give: [], take: [position], money: amount };
  const upgraded: TradePending = { ...rest, ...terms };
  return { ...state, pending: upgraded };
}

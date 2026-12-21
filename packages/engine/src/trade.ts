// Negociação entre jogadores: venda simples (RN-090 a RN-097) e troca (RN-098).
// Compra, venda e troca viram os mesmos termos (TradeTerms): o que cada lado entrega e o
// dinheiro. A validação, a proposta e a resposta são uma só para os três. A proposta fica em
// state.pending até a outra parte responder; a fase não muda.

import { anyHouseInGroup } from './building';
import {
  activePlayers,
  currentPlayerIndex,
  isProperty,
  playerAt,
  playerProperties,
  propertyAt,
} from './state';
import { transfer } from './transfer';
import type {
  Action,
  EngineContext,
  GameEvent,
  GameState,
  Reason,
  TradePending,
  TradeTerms,
} from './types';

/** RN-075/RN-090: quem pode receber proposta do jogador da vez (nunca presos ou falidos). */
export function tradeTargets(state: GameState): number[] {
  const current = currentPlayerIndex(state);
  if (playerAt(state, current).inJail) return [];
  return activePlayers(state).filter((i) => i !== current && !playerAt(state, i).inJail);
}

/** RN-092/RN-065: sem hipoteca e sem casas em nenhuma rua do grupo. */
export function isTradable(state: GameState, position: number, ctx: EngineContext): boolean {
  if (propertyAt(state, position).mortgaged) return false;
  return !anyHouseInGroup(state, position, ctx);
}

export function tradableProperties(state: GameState, player: number, ctx: EngineContext): number[] {
  return playerProperties(state, player, ctx).filter((position) =>
    isTradable(state, position, ctx),
  );
}

/** Que tipo de negociação os termos descrevem (para a tela e a narração). */
export type TradeKind = 'buy' | 'sell' | 'swap';

export function tradeKind(terms: TradeTerms): TradeKind {
  if (terms.give.length === 0 && terms.take.length === 1 && terms.money > 0) return 'buy';
  if (terms.give.length === 1 && terms.take.length === 0 && terms.money < 0) return 'sell';
  return 'swap';
}

/** RN-091: a venda simples (comprar de / vender para) nos termos únicos da negociação. */
function simpleTerms(action: Extract<Action, { type: 'PROPOSE_TRADE' }>): TradeTerms | null {
  if (action.direction === 'buy')
    return { give: [], take: [action.position], money: action.amount };
  if (action.direction === 'sell')
    return { give: [action.position], take: [], money: -action.amount };
  return null;
}

/** Propriedades de um lado: sem repetir, do dono certo e negociáveis (RN-092, RN-065). */
function checkSide(
  state: GameState,
  ctx: EngineContext,
  positions: unknown,
  owner: number,
): Reason | null {
  if (!Array.isArray(positions)) return { code: 'invalidPosition' };
  if (new Set(positions).size !== positions.length) return { code: 'repeatedPosition' };
  for (const position of positions) {
    if (!isProperty(state, position)) return { code: 'invalidPosition' };
    if (propertyAt(state, position).owner !== owner) return { code: 'notOwner' };
    if (!isTradable(state, position, ctx)) return { code: 'propertyNotTradable' };
  }
  return null;
}

/**
 * Valida os termos de uma proposta do jogador da vez para `other`. `minMoney` é o valor
 * mínimo (em módulo) do dinheiro: um passo na venda simples (RN-093), zero na troca.
 */
function checkTerms(
  state: GameState,
  ctx: EngineContext,
  other: number,
  terms: TradeTerms,
  minMoney: number,
): Reason | null {
  const current = currentPlayerIndex(state);
  // RN-096: limite de propostas por turno (compras, vendas e trocas somadas)
  if (state.proposalsThisTurn >= ctx.rules.parameters.maxProposalsPerTurn) {
    return { code: 'proposalLimit' };
  }
  if (playerAt(state, current).inJail) return { code: 'jailedCannotTrade' }; // RN-075
  if (!tradeTargets(state).includes(other)) return { code: 'invalidTarget' };

  const sides =
    checkSide(state, ctx, terms.give, current) ?? checkSide(state, ctx, terms.take, other);
  if (sides) return sides;
  // RN-098: pelo menos uma propriedade; só dinheiro não é negociação
  if (terms.give.length + terms.take.length === 0) return { code: 'emptyTrade' };

  // RN-093: dinheiro inteiro, até o que quem paga tem em caixa
  const payer = terms.money >= 0 ? current : other;
  const max = playerAt(state, payer).money;
  const amount = Math.abs(terms.money);
  if (!Number.isInteger(terms.money) || amount < minMoney || amount > max) {
    return { code: 'invalidAmount', min: minMoney, max };
  }
  return null;
}

/** Abre a proposta: fica pendente até a resposta (RN-094). */
function openTrade(state: GameState, events: GameEvent[], other: number, terms: TradeTerms): void {
  state.proposalsThisTurn++;
  const pending: TradePending = {
    type: 'trade',
    proposer: currentPlayerIndex(state),
    other,
    give: [...terms.give],
    take: [...terms.take],
    money: terms.money,
  };
  state.pending = pending;
  events.push({
    type: 'TradeProposed',
    proposer: pending.proposer,
    other,
    give: pending.give,
    take: pending.take,
    money: pending.money,
  });
}

/** RN-090 a RN-093: venda simples, comprar de ou vender para outro jogador. */
export function proposeTrade(
  state: GameState,
  ctx: EngineContext,
  events: GameEvent[],
  action: Extract<Action, { type: 'PROPOSE_TRADE' }>,
): Reason | null {
  const terms = simpleTerms(action);
  if (!terms) return { code: 'invalidDirection' };
  const refusal = checkTerms(state, ctx, action.otherPlayer, terms, ctx.rules.parameters.tradeStep);
  if (refusal) return refusal;
  openTrade(state, events, action.otherPlayer, terms);
  return null;
}

/** RN-098: troca de propriedades, com dinheiro opcional para um dos lados. */
export function proposeSwap(
  state: GameState,
  ctx: EngineContext,
  events: GameEvent[],
  action: Extract<Action, { type: 'PROPOSE_SWAP' }>,
): Reason | null {
  const terms: TradeTerms = { give: action.give, take: action.take, money: action.money };
  const refusal = checkTerms(state, ctx, action.otherPlayer, terms, 0);
  if (refusal) return refusal;
  openTrade(state, events, action.otherPlayer, terms);
  return null;
}

/** RN-095: aceita, transfere dinheiro e propriedades na hora; recusada, nada muda. */
export function respondTrade(state: GameState, events: GameEvent[], accept: boolean): void {
  const proposal = state.pending as TradePending;
  state.pending = null;
  const { proposer, other, give, take, money } = proposal;
  if (accept) {
    if (money > 0) transfer(state, events, proposer, other, money, 'trade');
    else if (money < 0) transfer(state, events, other, proposer, -money, 'trade');
    for (const position of give) {
      propertyAt(state, position).owner = other;
      events.push({ type: 'PropertyOwnerChanged', position, from: proposer, to: other });
    }
    for (const position of take) {
      propertyAt(state, position).owner = proposer;
      events.push({ type: 'PropertyOwnerChanged', position, from: other, to: proposer });
    }
  }
  events.push({ type: 'TradeAnswered', accepted: accept, proposer, other, give, take, money });
}

// Como o adversário do computador avalia e monta negociações (compra, venda e troca).
// Uma regra só para os três: compara o que ganha com o que entrega, olhando como ficam os
// grupos de cor depois do negócio. Números de estratégia em OPPONENT (não são regras do jogo).

import { isGroupComplete } from '../rent';
import { priceOf, propertyAt } from '../state';
import type { EngineContext, GameState, TradeTerms } from '../types';

export const NEGOTIATION = {
  /** Receber uma propriedade vale um pouco acima do preço; o dobro se completa o grupo. */
  receiveFactor: 1.1,
  receiveCompletingFactor: 2,
  /** Entregar custa acima do preço: mais se a pessoa fecha um grupo ou se desfaz um par meu. */
  giveFactor: 1.2,
  giveOwnPairFactor: 2,
  giveCompletingFactor: 2.5,
} as const;

function groupOf(ctx: EngineContext, position: number): string | null {
  const space = ctx.rules.spaces[position];
  return space?.type === 'street' ? space.group : null;
}

/** Dono de cada propriedade depois do negócio (só as que mudam de mão). */
function ownersAfter(terms: TradeTerms, proposer: number, other: number): Map<number, number> {
  const moved = new Map<number, number>();
  for (const position of terms.give) moved.set(position, other);
  for (const position of terms.take) moved.set(position, proposer);
  return moved;
}

/** O grupo de `position` fica completo para `player` depois do negócio? */
function completesAfter(
  state: GameState,
  ctx: EngineContext,
  position: number,
  player: number,
  moved: Map<number, number>,
): boolean {
  const group = groupOf(ctx, position);
  if (!group) return false;
  if (isGroupComplete(state, group, player, ctx)) return false; // já era completo antes
  const positions = ctx.rules.groups[group]?.positions ?? [];
  return positions.every((p) => (moved.get(p) ?? propertyAt(state, p).owner) === player);
}

/** `player` tem duas ou mais ruas do grupo de `position` antes do negócio. */
function ownsPair(state: GameState, ctx: EngineContext, position: number, player: number): boolean {
  const group = groupOf(ctx, position);
  if (!group) return false;
  const positions = ctx.rules.groups[group]?.positions ?? [];
  return positions.filter((p) => propertyAt(state, p).owner === player).length >= 2;
}

/**
 * Saldo do negócio para `me` (a outra parte de uma proposta de `proposer`): quanto vale o que
 * recebe menos quanto custa o que entrega, em reais. Positivo ou zero = bom negócio.
 */
export function tradeBalance(
  state: GameState,
  ctx: EngineContext,
  terms: TradeTerms,
  proposer: number,
  me: number,
): number {
  const moved = ownersAfter(terms, proposer, me);
  let balance = terms.money; // o proponente paga (positivo) ou recebe (negativo)
  for (const position of terms.give) {
    const factor = completesAfter(state, ctx, position, me, moved)
      ? NEGOTIATION.receiveCompletingFactor
      : NEGOTIATION.receiveFactor;
    balance += priceOf(ctx, position) * factor;
  }
  for (const position of terms.take) {
    const factor = completesAfter(state, ctx, position, proposer, moved)
      ? NEGOTIATION.giveCompletingFactor
      : ownsPair(state, ctx, position, me)
        ? NEGOTIATION.giveOwnPairFactor
        : NEGOTIATION.giveFactor;
    balance -= priceOf(ctx, position) * factor;
  }
  return balance;
}

/**
 * Menor dinheiro (em passos de `step`) que o proponente precisa pagar para a troca
 * `give`/`take` ficar boa para a outra parte, segundo tradeBalance; 0 se já é boa sem dinheiro.
 */
export function moneyToBalance(
  state: GameState,
  ctx: EngineContext,
  give: number[],
  take: number[],
  proposer: number,
  other: number,
  step: number,
): number {
  const balance = tradeBalance(state, ctx, { give, take, money: 0 }, proposer, other);
  return balance >= 0 ? 0 : Math.ceil(-balance / step) * step;
}

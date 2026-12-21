// Adversário controlado pelo computador ("jogar contra o computador"). Diferente do robô
// da simulação (sim/bot.ts), que decide ao acaso, este joga para ganhar sem trapacear: só
// usa o que qualquer jogador vê no tabuleiro e só pede ações que o motor aceita.
// Os números abaixo são estratégia do adversário, não regras do jogo (as regras e os
// valores do jogo continuam todos no rules.json).

import { buildableStreets, houseCost, streetsWithSellableHouse } from '../building';
import { mortgageableProperties, redeemCost } from '../mortgage';
import type { RandomSource } from '../random';
import { isGroupComplete } from '../rent';
import {
  activePlayers,
  currentPlayerIndex,
  houseRuleActive,
  playerProperties,
  priceOf,
  propertyAt,
} from '../state';
import { isTradable, tradableProperties, tradeTargets } from '../trade';
import type { Action, EngineContext, GameState, TradePending } from '../types';
import { BANK } from '../types';
import { moneyToBalance, tradeBalance } from './negotiation';

export const OPPONENT = {
  /** Reserva mínima de dinheiro depois de comprar, construir ou resgatar. */
  baseReserve: 120,
  /** A reserva cresce com cada casa que os outros têm (aluguéis mais caros por aí). */
  reservePerOpponentHouse: 25,
  maxReserve: 450,
  /** Chance, por pré-rolagem, de tentar comprar a propriedade que falta num grupo. */
  proposalChance: 0.3,
  /** Quanto oferece, sobre o preço, pela propriedade que completa o grupo dele. */
  proposalPremium: 1.6,
  /** Com tantas propriedades ainda no banco, vale sair logo da prisão para comprar. */
  earlyGameUnowned: 8,
} as const;

/** Quem decide agora: a vez, a resposta a uma proposta, quem deve ou quem faliu (-1 se ninguém). */
export function decidingPlayer(state: GameState): number {
  if (state.phase === 'GAME_OVER') return -1;
  const pending = state.pending;
  if (pending?.type === 'trade') return pending.other;
  if (state.phase === 'RAISE_MONEY' && pending?.type === 'collection' && pending.debt) {
    return pending.debt.debtor;
  }
  if (state.phase === 'BANKRUPTCY' && pending?.type === 'collection' && pending.bankruptcy) {
    return pending.bankruptcy.player;
  }
  return currentPlayerIndex(state);
}

function groupOf(ctx: EngineContext, position: number): string | null {
  const space = ctx.rules.spaces[position];
  return space?.type === 'street' ? space.group : null;
}

function groupPositions(ctx: EngineContext, group: string): number[] {
  return ctx.rules.groups[group]?.positions ?? [];
}

/** Ficar com `position` completa um grupo de `player` (ele já tem todas as outras ruas). */
export function completesGroup(
  state: GameState,
  ctx: EngineContext,
  position: number,
  player: number,
): boolean {
  const group = groupOf(ctx, position);
  if (!group) return false;
  return groupPositions(ctx, group)
    .filter((p) => p !== position)
    .every((p) => propertyAt(state, p).owner === player);
}

/** Ficar com `position` impede outra pessoa de completar o grupo. */
function blocksOpponent(
  state: GameState,
  ctx: EngineContext,
  position: number,
  player: number,
): boolean {
  return activePlayers(state).some(
    (other) => other !== player && completesGroup(state, ctx, position, other),
  );
}

/** Dinheiro que o adversário guarda para pagar aluguéis sem se enrolar. */
export function reserveFor(state: GameState, ctx: EngineContext, player: number): number {
  let houses = 0;
  for (const position of ctx.index.properties) {
    const property = propertyAt(state, position);
    if (property.owner !== BANK && property.owner !== player) houses += property.houses;
  }
  return Math.min(
    OPPONENT.maxReserve,
    OPPONENT.baseReserve + houses * OPPONENT.reservePerOpponentHouse,
  );
}

function inCompleteGroup(state: GameState, ctx: EngineContext, position: number): boolean {
  const group = groupOf(ctx, position);
  const owner = propertyAt(state, position).owner;
  return group !== null && owner !== BANK && isGroupComplete(state, group, owner, ctx);
}

export function opponentDecision(
  state: GameState,
  ctx: EngineContext,
  random: RandomSource,
): Action {
  const me = decidingPlayer(state);
  const player = state.players[me];
  if (!player) return { type: 'CONFIRM' };
  const reserve = reserveFor(state, ctx, me);

  if (state.pending?.type === 'trade') return respondToTrade(state, ctx, me, reserve);

  switch (state.phase) {
    case 'TURN_START':
      return { type: 'START_TURN' };
    case 'CARD':
    case 'BANKRUPTCY':
      return { type: 'CONFIRM' };
    case 'JAIL_DECISION': {
      const unowned = ctx.index.properties.filter((p) => propertyAt(state, p).owner === BANK);
      // com a RP-03, o dono preso não cobra aluguel: quem tem propriedade rendendo sai logo
      const losesRent =
        houseRuleActive(ctx, 'RP-03') &&
        playerProperties(state, me, ctx).some((p) => !propertyAt(state, p).mortgaged);
      if (unowned.length >= OPPONENT.earlyGameUnowned || losesRent) {
        if (player.jailCards.length > 0) return { type: 'USE_JAIL_CARD' };
        if (player.money - ctx.rules.parameters.bail >= reserve) return { type: 'PAY_BAIL' };
      }
      // sem nada para alugar e com o tabuleiro já comprado: preso não cai nas casas dos
      // outros, então tenta a dupla
      return improve(state, ctx, me, reserve) ?? { type: 'ROLL_DICE' };
    }
    case 'PURCHASE_DECISION': {
      const position = player.position;
      const price = priceOf(ctx, position);
      const strategic =
        completesGroup(state, ctx, position, me) || blocksOpponent(state, ctx, position, me);
      const affordable = strategic ? player.money >= price : player.money - price >= reserve;
      return affordable ? { type: 'BUY' } : { type: 'DECLINE_PURCHASE' };
    }
    case 'PRE_ROLL':
      return (
        improve(state, ctx, me, reserve) ??
        proposal(state, ctx, me, reserve, random) ?? { type: 'ROLL_DICE' }
      );
    case 'POST_RESOLUTION':
      if (state.extraRoll) return { type: 'ROLL_DICE' };
      return improve(state, ctx, me, reserve) ?? { type: 'END_TURN' };
    case 'RAISE_MONEY':
      return raiseMoney(state, ctx, me);
    default:
      return { type: 'CONFIRM' };
  }
}

/** Resgata hipotecas e constrói, sempre guardando a reserva. */
function improve(state: GameState, ctx: EngineContext, me: number, reserve: number): Action | null {
  const money = state.players[me]?.money ?? 0;
  // primeiro o que rende mais: ruas de grupo completo hipotecadas
  const mortgaged = playerProperties(state, me, ctx)
    .filter((p) => propertyAt(state, p).mortgaged)
    .sort(
      (a, b) => Number(inCompleteGroup(state, ctx, b)) - Number(inCompleteGroup(state, ctx, a)),
    );
  for (const position of mortgaged) {
    if (money - redeemCost(ctx, position) >= reserve + 100) return { type: 'REDEEM', position };
  }
  // a rua com menos casas primeiro (o motor exige construção uniforme no grupo)
  const streets = buildableStreets(state, me, ctx).sort(
    (a, b) => propertyAt(state, a).houses - propertyAt(state, b).houses,
  );
  const street = streets[0];
  if (street !== undefined && money - houseCost(ctx, street) >= reserve) {
    return { type: 'BUILD', position: street };
  }
  return null;
}

/**
 * Tenta conseguir a rua que falta para completar um grupo: compra pagando acima do preço,
 * ou, sem dinheiro para isso, troca por uma propriedade sua que não faça falta (RN-098).
 */
function proposal(
  state: GameState,
  ctx: EngineContext,
  me: number,
  reserve: number,
  random: RandomSource,
): Action | null {
  if (state.proposalsThisTurn > 0 || random() >= OPPONENT.proposalChance) return null;
  const money = state.players[me]?.money ?? 0;
  const targets = tradeTargets(state); // RN-075/RN-090: nunca presos ou falidos
  for (const position of ctx.index.properties) {
    const owner = propertyAt(state, position).owner;
    if (!targets.includes(owner)) continue;
    if (!completesGroup(state, ctx, position, me) || !isTradable(state, position, ctx)) continue;
    const amount = Math.round(priceOf(ctx, position) * OPPONENT.proposalPremium);
    if (money - amount >= reserve) {
      return { type: 'PROPOSE_TRADE', direction: 'buy', position, amount, otherPlayer: owner };
    }
    const swap = swapFor(state, ctx, me, owner, position, money - reserve);
    if (swap) return swap;
  }
  return null;
}

/**
 * Troca uma propriedade minha por `wanted` (de `owner`), com o menor dinheiro que deixe o
 * negócio bom para a outra parte. Nunca entrega rua de um par meu nem uma propriedade que
 * complete o grupo da outra pessoa.
 */
function swapFor(
  state: GameState,
  ctx: EngineContext,
  me: number,
  owner: number,
  wanted: number,
  budget: number,
): Action | null {
  const step = ctx.rules.parameters.tradeStep;
  let best: { give: number; money: number; cost: number } | null = null;
  for (const give of tradableProperties(state, me, ctx)) {
    if (ownsPairOf(state, ctx, give, me) || completesGroup(state, ctx, give, owner)) continue;
    const money = moneyToBalance(state, ctx, [give], [wanted], me, owner, step);
    if (money > budget) continue;
    const cost = money + priceOf(ctx, give);
    if (!best || cost < best.cost) best = { give, money, cost };
  }
  if (!best) return null;
  return {
    type: 'PROPOSE_SWAP',
    otherPlayer: owner,
    give: [best.give],
    take: [wanted],
    money: best.money,
  };
}

function ownsPairOf(state: GameState, ctx: EngineContext, position: number, me: number): boolean {
  const group = groupOf(ctx, position);
  if (!group) return false;
  return groupPositions(ctx, group).filter((p) => propertyAt(state, p).owner === me).length >= 2;
}

/**
 * Resposta a uma negociação dirigida ao adversário (compra, venda ou troca): aceita se o que
 * recebe vale pelo menos o que entrega e o dinheiro que paga não fura a reserva. Apertado de
 * dinheiro, vende pelo preço de tabela.
 */
function respondToTrade(state: GameState, ctx: EngineContext, me: number, reserve: number): Action {
  const pending = state.pending as TradePending;
  const money = state.players[me]?.money ?? 0;
  const pays = Math.max(0, -pending.money);
  const fair = tradeBalance(state, ctx, pending, pending.proposer, me) >= 0;
  const keepsReserve = pays === 0 || money - pays >= reserve;
  const tableValue = pending.take.reduce((sum, p) => sum + priceOf(ctx, p), 0);
  const needsCash =
    money < reserve && pending.give.length === 0 && pending.money >= tableValue && tableValue > 0;
  return { type: 'RESPOND_TRADE', accept: (fair && keepsReserve) || needsCash };
}

/** Levanta dinheiro preservando o que rende: hipoteca avulsas, vende casas, hipoteca o resto. */
function raiseMoney(state: GameState, ctx: EngineContext, me: number): Action {
  const debt = state.pending?.type === 'collection' ? state.pending.debt : null;
  if (!debt || debt.noWayOut) return { type: 'DECLARE_BANKRUPTCY' };
  const mortgageable = mortgageableProperties(state, me, ctx);
  const loose = mortgageable
    .filter((p) => !inCompleteGroup(state, ctx, p))
    .sort((a, b) => priceOf(ctx, a) - priceOf(ctx, b));
  if (loose[0] !== undefined) return { type: 'MORTGAGE', position: loose[0] };
  const withHouses = streetsWithSellableHouse(state, me, ctx).sort(
    (a, b) => propertyAt(state, b).houses - propertyAt(state, a).houses,
  );
  if (withHouses[0] !== undefined) return { type: 'SELL_HOUSE', position: withHouses[0] };
  const rest = [...mortgageable].sort((a, b) => priceOf(ctx, a) - priceOf(ctx, b));
  if (rest[0] !== undefined) return { type: 'MORTGAGE', position: rest[0] };
  return { type: 'DECLARE_BANKRUPTCY' };
}

/**
 * Ações seguras para a fase, na ordem de tentativa, se a decisão do adversário for recusada
 * (nunca deveria acontecer; garante que a partida não pare esperando o computador).
 */
export function fallbackActions(state: GameState): Action[] {
  if (state.pending?.type === 'trade') return [{ type: 'RESPOND_TRADE', accept: false }];
  switch (state.phase) {
    case 'TURN_START':
      return [{ type: 'START_TURN' }];
    case 'PRE_ROLL':
    case 'JAIL_DECISION':
      return [{ type: 'ROLL_DICE' }];
    case 'PURCHASE_DECISION':
      return [{ type: 'DECLINE_PURCHASE' }];
    case 'POST_RESOLUTION':
      return [{ type: 'ROLL_DICE' }, { type: 'END_TURN' }];
    case 'RAISE_MONEY':
      return [{ type: 'DECLARE_BANKRUPTCY' }];
    default:
      return [{ type: 'CONFIRM' }];
  }
}

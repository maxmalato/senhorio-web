// CT-67 a CT-72: troca entre jogadores (RN-098) e a venda simples nos termos únicos.

import { describe, expect, it } from 'vitest';
import { moneyToBalance, tradeBalance } from '../src/ai/negotiation';
import { OPPONENT, opponentDecision } from '../src/ai/opponent';
import { tradeKind } from '../src/trade';
import { BANK, type Action } from '../src/types';
import {
  act,
  eventOf,
  refusalCode,
  setHouses,
  setMortgaged,
  setOwner,
  testContext,
  testState,
} from './helpers';

const swap = (give: number[], take: number[], money = 0, otherPlayer = 1): Action => ({
  type: 'PROPOSE_SWAP',
  otherPlayer,
  give,
  take,
  money,
});

/** Ana (0) tem a Estação Sul (5); Bruno (1) tem a Rua da Fonte (6) e a Estação Oeste (15). */
function setup() {
  const ctx = testContext();
  const state = testState(ctx, { players: 3 });
  setOwner(state, 5, 0);
  setOwner(state, 6, 1);
  setOwner(state, 15, 1);
  return { ctx, state };
}

describe('CT-67 · troca de uma propriedade por outra, sem dinheiro', () => {
  it('aceita: as propriedades trocam de dono e o dinheiro não muda', () => {
    const { ctx, state } = setup();
    let r = act(state, swap([5], [6]), ctx);
    expect(r.state.pending).toMatchObject({ type: 'trade', give: [5], take: [6], money: 0 });
    expect(eventOf(r.events, 'TradeProposed')).toMatchObject({ proposer: 0, other: 1 });
    r = act(r.state, { type: 'RESPOND_TRADE', accept: true }, ctx);
    expect(r.state.properties['5']!.owner).toBe(1);
    expect(r.state.properties['6']!.owner).toBe(0);
    expect(r.state.players.map((p) => p.money)).toEqual([1500, 1500, 1500]);
    expect(eventOf(r.events, 'TradeAnswered')).toMatchObject({ accepted: true, give: [5] });
  });

  it('recusada: nada muda', () => {
    const { ctx, state } = setup();
    let r = act(state, swap([5], [6]), ctx);
    r = act(r.state, { type: 'RESPOND_TRADE', accept: false }, ctx);
    expect(r.state.properties['5']!.owner).toBe(0);
    expect(r.state.properties['6']!.owner).toBe(1);
    expect(r.state.pending).toBeNull();
  });
});

describe('CT-68 · troca com dinheiro para um dos lados', () => {
  it('quem propõe paga a diferença', () => {
    const { ctx, state } = setup();
    let r = act(state, swap([5], [6, 15], 70), ctx);
    r = act(r.state, { type: 'RESPOND_TRADE', accept: true }, ctx);
    expect(r.state.players[0]!.money).toBe(1430);
    expect(r.state.players[1]!.money).toBe(1570);
    expect([5, 6, 15].map((p) => r.state.properties[String(p)]!.owner)).toEqual([1, 0, 0]);
  });

  it('quem propõe recebe a diferença (dinheiro negativo)', () => {
    const { ctx, state } = setup();
    let r = act(state, swap([5], [6], -50), ctx);
    r = act(r.state, { type: 'RESPOND_TRADE', accept: true }, ctx);
    expect(r.state.players[0]!.money).toBe(1550);
    expect(r.state.players[1]!.money).toBe(1450);
  });

  it('só dar ou só receber também vale, com ou sem dinheiro', () => {
    const { ctx, state } = setup();
    let r = act(state, swap([], [6, 15], 300), ctx);
    expect(tradeKind(r.state.pending as never)).toBe('swap');
    r = act(r.state, { type: 'RESPOND_TRADE', accept: true }, ctx);
    expect(r.state.properties['15']!.owner).toBe(0);
  });
});

describe('CT-69 · RN-098: o que a troca não aceita', () => {
  it('troca vazia, repetida, de quem não é dono, hipotecada ou com casas no grupo', () => {
    const { ctx, state } = setup();
    expect(refusalCode(state, swap([], [], 100), ctx)).toBe('emptyTrade');
    expect(refusalCode(state, swap([5, 5], [6]), ctx)).toBe('repeatedPosition');
    expect(refusalCode(state, swap([6], []), ctx)).toBe('notOwner');
    expect(refusalCode(state, swap([5], [1]), ctx)).toBe('notOwner');
    expect(refusalCode(state, swap([5], [45]), ctx)).toBe('invalidPosition');
    setMortgaged(state, 15);
    expect(refusalCode(state, swap([5], [15]), ctx)).toBe('propertyNotTradable');
    setOwner(state, 1, 0);
    setOwner(state, 3, 0);
    setHouses(state, 3, 1); // casa no grupo marrom: nenhuma rua dele entra
    expect(refusalCode(state, swap([1], [6]), ctx)).toBe('propertyNotTradable');
  });

  it('dinheiro inteiro e até o caixa de quem paga', () => {
    const { ctx, state } = setup();
    expect(refusalCode(state, swap([5], [6], 1501), ctx)).toBe('invalidAmount');
    expect(refusalCode(state, swap([5], [6], -1501), ctx)).toBe('invalidAmount');
    expect(refusalCode(state, swap([5], [6], 12.5), ctx)).toBe('invalidAmount');
  });

  it('preso não troca, e o limite de propostas soma compras, vendas e trocas (RN-096)', () => {
    const { ctx, state } = setup();
    let r = act(state, swap([5], [6]), ctx);
    r = act(r.state, { type: 'RESPOND_TRADE', accept: false }, ctx);
    const buy: Action = {
      type: 'PROPOSE_TRADE',
      direction: 'buy',
      position: 15,
      amount: 100,
      otherPlayer: 1,
    };
    r = act(r.state, buy, ctx);
    r = act(r.state, { type: 'RESPOND_TRADE', accept: false }, ctx);
    expect(refusalCode(r.state, swap([5], [6]), ctx)).toBe('proposalLimit');

    const jailed = setup();
    jailed.state.players[0]!.inJail = true;
    expect(refusalCode(jailed.state, swap([5], [6]), jailed.ctx)).toBe('jailedCannotTrade');
  });
});

describe('CT-70 · a venda simples continua igual, nos termos únicos', () => {
  it('comprar = recebe 1 e paga; vender = entrega 1 e recebe', () => {
    const { ctx, state } = setup();
    const buy = act(
      state,
      { type: 'PROPOSE_TRADE', direction: 'buy', position: 6, amount: 120, otherPlayer: 1 },
      ctx,
    );
    expect(buy.state.pending).toMatchObject({ give: [], take: [6], money: 120 });
    expect(tradeKind(buy.state.pending as never)).toBe('buy');
    const sell = act(
      state,
      { type: 'PROPOSE_TRADE', direction: 'sell', position: 5, amount: 180, otherPlayer: 1 },
      ctx,
    );
    expect(sell.state.pending).toMatchObject({ give: [5], take: [], money: -180 });
    expect(tradeKind(sell.state.pending as never)).toBe('sell');
    // a venda simples continua exigindo pelo menos um passo de dinheiro (RN-093)
    const zero: Action = {
      type: 'PROPOSE_TRADE',
      direction: 'buy',
      position: 6,
      amount: 0,
      otherPlayer: 1,
    };
    expect(refusalCode(state, zero, ctx)).toBe('invalidAmount');
  });
});

describe('CT-71 · computador: avaliar uma troca', () => {
  it('recusa entregar a peça que completa o grupo de quem propõe, sem compensar', () => {
    const { ctx, state } = setup();
    setOwner(state, 8, 0);
    setOwner(state, 9, 0); // Ana tem 8 e 9 do azul-claro; falta a 6, do Bruno
    state.pending = { type: 'trade', proposer: 0, other: 1, give: [5], take: [6], money: 0 };
    expect(opponentDecision(state, ctx, () => 0.99)).toEqual({
      type: 'RESPOND_TRADE',
      accept: false,
    });
    // compensando com dinheiro suficiente, aceita
    const money = moneyToBalance(state, ctx, [5], [6], 0, 1, 10);
    state.pending = { ...state.pending, money };
    expect(tradeBalance(state, ctx, state.pending, 0, 1)).toBeGreaterThanOrEqual(0);
    expect(opponentDecision(state, ctx, () => 0.99)).toEqual({
      type: 'RESPOND_TRADE',
      accept: true,
    });
  });

  it('vê o grupo que fica completo com duas propriedades recebidas juntas', () => {
    const { ctx, state } = setup();
    setOwner(state, 1, 0);
    setOwner(state, 3, 0); // Ana entrega o marrom inteiro ao Bruno numa troca só
    const both = { give: [1, 3], take: [15], money: 0 };
    const single = { give: [1], take: [15], money: 0 };
    // receber as duas ruas do marrom vale mais que a soma: completa o grupo do Bruno
    const gainBoth = tradeBalance(state, ctx, both, 0, 1) + 200 * 1.2;
    const gainSingle = tradeBalance(state, ctx, single, 0, 1) + 200 * 1.2;
    expect(gainBoth).toBeGreaterThan(gainSingle * 2);
  });
});

describe('CT-72 · computador: propor uma troca para completar um grupo', () => {
  it('sem dinheiro para comprar, oferece uma propriedade que não lhe faz falta', () => {
    const { ctx, state } = setup();
    setOwner(state, 8, 0);
    setOwner(state, 9, 0); // falta a Rua da Fonte (6), do Bruno
    state.players[0]!.money = 200; // comprar (1,6 × o preço) furaria a reserva
    const action = opponentDecision(state, ctx, () => 0);
    expect(action).toMatchObject({ type: 'PROPOSE_SWAP', otherPlayer: 1, take: [6], give: [5] });
    // nunca oferece rua de um par seu
    expect((action as { give: number[] }).give).not.toContain(8);
    expect(OPPONENT.proposalChance).toBeGreaterThan(0);
  });

  it('com dinheiro, prefere comprar (venda simples)', () => {
    const { ctx, state } = setup();
    setOwner(state, 8, 0);
    setOwner(state, 9, 0);
    expect(opponentDecision(state, ctx, () => 0)).toMatchObject({
      type: 'PROPOSE_TRADE',
      direction: 'buy',
      position: 6,
    });
    expect(BANK).toBe(-1);
  });
});

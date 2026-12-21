import { describe, expect, it } from 'vitest';
import { upgradeState } from '../src/migrate';
import type { GameState } from '../src/types';
import { testContext, testState } from './helpers';

describe('estado gravado por uma versão anterior', () => {
  it('venda simples pendente no formato antigo vira os termos únicos', () => {
    const state = testState(testContext(), { players: 2 });
    const legacy = (pending: object) => ({ ...state, pending }) as unknown as GameState;
    expect(
      upgradeState(
        legacy({
          type: 'trade',
          direction: 'buy',
          position: 5,
          amount: 120,
          proposer: 0,
          other: 1,
        }),
      ).pending,
    ).toEqual({ type: 'trade', proposer: 0, other: 1, give: [], take: [5], money: 120 });
    expect(
      upgradeState(
        legacy({
          type: 'trade',
          direction: 'sell',
          position: 5,
          amount: 90,
          proposer: 0,
          other: 1,
        }),
      ).pending,
    ).toEqual({ type: 'trade', proposer: 0, other: 1, give: [5], take: [], money: -90 });
  });

  it('estado já no formato atual volta como está', () => {
    const state = testState(testContext(), { players: 2 });
    expect(upgradeState(state)).toBe(state);
  });
});

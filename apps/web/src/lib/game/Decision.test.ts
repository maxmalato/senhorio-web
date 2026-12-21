import { render, screen, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Game, INSTANT_TIMINGS } from './game.svelte';
import GameScreen from './GameScreen.svelte';
import { testGame } from './test-helpers';

function gameWithBrownGroup() {
  const { ctx, state } = testGame();
  // Ana (jogador 0 na ordem sem sorteio) tem o grupo marrom completo, antes de rolar
  state.properties['1']!.owner = 0;
  state.properties['3']!.owner = 0;
  state.phase = 'PRE_ROLL';
  return new Game(state, ctx, INSTANT_TIMINGS);
}

describe('menu e construção (D-10, D-11)', () => {
  it('opções sem item possível ficam desabilitadas com o motivo', async () => {
    const user = userEvent.setup();
    render(GameScreen, { game: gameWithBrownGroup(), onend: () => {} });
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Menu/ }));
    const menu = screen.getByRole('listbox');
    expect(within(menu).getByRole('option', { name: /Construir/ })).toBeEnabled();
    expect(within(menu).getByRole('option', { name: /Vender casas/ })).toBeDisabled();
    expect(within(menu).getByText('Sem casas para vender')).toBeInTheDocument();
    expect(within(menu).getByText('Nada hipotecado')).toBeInTheDocument();
  });

  it('constrói uma casa e mostra a escada de aluguel', async () => {
    const user = userEvent.setup();
    const game = gameWithBrownGroup();
    render(GameScreen, { game, onend: () => {} });
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Menu/ }));
    await user.click(screen.getByRole('option', { name: /Construir/ }));
    expect(
      screen.getByRole('heading', { name: 'Onde construir? Casa custa R$ 50' }),
    ).toBeInTheDocument();
    // as duas ruas do grupo mostram o aluguel antes e depois da 1ª casa
    expect(screen.getAllByText('Com a 1ª casa, o aluguel vai de R$ 8 para R$ 20')).toHaveLength(2);
    await user.click(screen.getByRole('option', { name: /Travessa do Porto/ }));
    // a rua escolhida fica em destaque no tabuleiro
    expect(document.querySelector('.cell.marked')?.getAttribute('title')).toMatch(
      /^Travessa do Porto/,
    );
    // depois de escolher, o foco vai para o botão de confirmar
    expect(screen.getByRole('button', { name: 'Construir' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Construir' }));
    expect(game.state.properties['1']?.houses).toBe(1);
    expect(game.state.players[0]?.money).toBe(1450);
    // RN-052: a próxima casa só pode ir para a outra rua do grupo
    expect(screen.queryByRole('option', { name: /Travessa do Porto/ })).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Beco das Flores/ })).toBeInTheDocument();
  });

  it('Voltar fecha o menu sem confirmar nada', async () => {
    const user = userEvent.setup();
    render(GameScreen, { game: gameWithBrownGroup(), onend: () => {} });
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Menu/ }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Rolar dados' })).toBeInTheDocument();
  });
});

describe('venda simples (D-17, D-18)', () => {
  it('a resposta abre com Recusar em foco', async () => {
    const user = userEvent.setup();
    const { ctx, state } = testGame();
    state.properties['5']!.owner = 1;
    state.phase = 'PRE_ROLL';
    const game = new Game(state, ctx, INSTANT_TIMINGS);
    render(GameScreen, { game, onend: () => {} });
    await game.act({
      type: 'PROPOSE_TRADE',
      direction: 'buy',
      position: 5,
      amount: 150,
      otherPlayer: 1,
    });
    await screen.findByText('Passe o aparelho para Bruno');
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByRole('button', { name: 'Recusar' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Aceitar' }));
    expect(game.state.properties['5']?.owner).toBe(0);
  });

  it('quem recebe a proposta pode minimizar para ver o tabuleiro antes de responder', async () => {
    const user = userEvent.setup();
    const { ctx, state } = testGame();
    state.properties['5']!.owner = 1;
    state.phase = 'PRE_ROLL';
    const game = new Game(state, ctx, INSTANT_TIMINGS);
    render(GameScreen, { game, onend: () => {} });
    await game.act({
      type: 'PROPOSE_TRADE',
      direction: 'buy',
      position: 5,
      amount: 150,
      otherPlayer: 1,
    });
    await screen.findByRole('button', { name: 'Recusar' });
    await user.click(screen.getByRole('button', { name: 'Minimizar e ver o tabuleiro' }));
    expect(screen.queryByRole('button', { name: 'Recusar' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Voltar à decisão/ }));
    expect(screen.getByRole('button', { name: 'Recusar' })).toBeVisible();
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByRole('button', { name: 'Recusar' })).toHaveFocus();
    expect(game.state.pending?.type).toBe('trade');
  });
});

describe('troca (RN-098)', () => {
  it('monta a troca passo a passo, envia, e a outra pessoa vê o resumo e aceita', async () => {
    const user = userEvent.setup();
    const { ctx, state } = testGame();
    const ana = state.order[state.turn]!;
    const bruno = state.order[(state.turn + 1) % state.order.length]!;
    state.properties['5']!.owner = ana; // Estação Sul
    state.properties['6']!.owner = bruno; // Rua da Fonte
    state.phase = 'PRE_ROLL';
    const game = new Game(state, ctx, INSTANT_TIMINGS);
    render(GameScreen, { game, onend: () => {} });
    const brunoName = state.players[bruno]!.name;

    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Menu/ }));
    await user.click(screen.getByRole('option', { name: /Negociar/ }));
    await user.click(screen.getByRole('button', { name: 'Trocar com alguém' }));
    await user.click(screen.getByRole('option', { name: new RegExp(brunoName) }));

    // o que dá: seleção múltipla, marca e desmarca
    const mine = screen.getByRole('listbox', { name: 'O que você dá?' });
    expect(mine).toHaveAttribute('aria-multiselectable', 'true');
    const station = within(mine).getByRole('option', { name: /Estação Sul/ });
    await user.click(station);
    expect(station).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('button', { name: 'Continuar' }));

    // o que recebe; Voltar não perde o que já foi marcado
    await user.click(screen.getByRole('button', { name: 'Voltar' }));
    expect(screen.getByRole('option', { name: /Estação Sul/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await user.click(screen.getByRole('button', { name: 'Continuar' }));
    await user.click(screen.getByRole('option', { name: /Rua da Fonte/ }));
    await user.click(screen.getByRole('button', { name: 'Continuar' }));

    // dinheiro: você paga R$ 10 (um passo)
    await user.click(screen.getByRole('radio', { name: 'Você paga' }));
    await user.click(screen.getByRole('button', { name: 'Continuar' }));
    expect(screen.getByRole('heading', { name: `Confira a troca com ${brunoName}` })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Enviar proposta' }));
    expect(game.state.pending).toMatchObject({ type: 'trade', give: [5], take: [6], money: 10 });

    // a outra pessoa vê do ponto de vista dela, com Recusar em foco
    expect(await screen.findByText(/propõe uma troca/)).toBeInTheDocument();
    const gives = screen.getByRole('region', { name: 'Você dá' });
    const gets = screen.getByRole('region', { name: 'Você recebe' });
    expect(within(gives).getByText('Rua da Fonte')).toBeInTheDocument();
    expect(within(gets).getByText('Estação Sul')).toBeInTheDocument();
    expect(within(gets).getByText('R$ 10')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByRole('button', { name: 'Recusar' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Aceitar' }));
    expect(game.state.properties['5']?.owner).toBe(bruno);
    expect(game.state.properties['6']?.owner).toBe(ana);
  });

  it('sem nenhuma propriedade marcada, não dá para seguir', async () => {
    const user = userEvent.setup();
    const { ctx, state } = testGame();
    const bruno = state.order[(state.turn + 1) % state.order.length]!;
    state.properties['5']!.owner = state.order[state.turn]!;
    state.phase = 'PRE_ROLL';
    const game = new Game(state, ctx, INSTANT_TIMINGS);
    render(GameScreen, { game, onend: () => {} });
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Menu/ }));
    await user.click(screen.getByRole('option', { name: /Negociar/ }));
    await user.click(screen.getByRole('button', { name: 'Trocar com alguém' }));
    await user.click(screen.getByRole('option', { name: new RegExp(state.players[bruno]!.name) }));
    await user.click(screen.getByRole('button', { name: 'Continuar' }));
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeDisabled();
    expect(screen.getByText(/Escolha pelo menos uma propriedade/)).toBeInTheDocument();
  });
});

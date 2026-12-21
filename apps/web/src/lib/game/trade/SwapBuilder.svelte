<script lang="ts">
  // Trocar com alguém (RN-098), passo a passo no cartão: com quem → o que você dá → o que
  // você recebe → dinheiro → conferir e enviar. A regra é do motor: a tela só monta os termos
  // com o que o motor diz que pode entrar (tradeTargets, tradableProperties).
  import {
    tradableProperties,
    tradeTargets,
    type Action,
    type EngineContext,
    type GameState,
  } from '@senhorio/engine';
  import { brl, extra, options, propertyColor, rules, spaceName, t } from '../../rules';
  import Card from '../../ui/Card.svelte';
  import OptionList, { type Option } from '../../ui/OptionList.svelte';
  import Stepper from '../../ui/Stepper.svelte';
  import TradeSummary from './TradeSummary.svelte';

  let {
    state: s,
    ctx,
    actor,
    onsend,
    onexit,
    marked = $bindable([]),
  }: {
    state: GameState;
    ctx: EngineContext;
    /** Quem propõe (o jogador da vez). */
    actor: number;
    onsend: (action: Extract<Action, { type: 'PROPOSE_SWAP' }>) => void;
    /** Voltar além do primeiro passo: de volta à escolha entre comprar, vender e trocar. */
    onexit: () => void;
    /** Propriedades em destaque no tabuleiro. */
    marked?: number[];
  } = $props();

  type Step = 'who' | 'give' | 'take' | 'money' | 'review';
  type MoneyMode = 'none' | 'pay' | 'receive';
  const STEPS: Step[] = ['who', 'give', 'take', 'money', 'review'];
  // o passo 1 é a escolha entre comprar, vender e trocar
  const TOTAL = STEPS.length + 1;

  const p = rules.parameters;
  let step = $state<Step>('who');
  let other = $state(-1);
  let give: number[] = $state([]);
  let take: number[] = $state([]);
  let moneyMode = $state<MoneyMode>('none');
  let amount = $state(p.tradeStep);

  const name = (i: number) => s.players[i]?.name ?? '';
  const priceOf = (pos: number) => {
    const space = rules.spaces[pos];
    return space && 'price' in space ? space.price : 0;
  };
  const eyebrow = $derived(t('I-55', { n: STEPS.indexOf(step) + 2, total: TOTAL }));

  const mine = $derived(tradableProperties(s, actor, ctx));
  const theirs = $derived(other >= 0 ? tradableProperties(s, other, ctx) : []);
  const whoChoices = $derived(
    tradeTargets(s).map((o): Option => ({
      id: o,
      name: name(o),
      value: brl(s.players[o]?.money ?? 0),
      color: s.players[o]?.color,
      // sem propriedade negociável de nenhum dos lados, não há o que trocar
      disabled: mine.length === 0 && tradableProperties(s, o, ctx).length === 0,
    })),
  );
  const propertyOption = (pos: number): Option => ({
    id: pos,
    name: spaceName(pos),
    value: brl(priceOf(pos)),
    color: propertyColor(pos),
  });

  const payer = $derived(moneyMode === 'receive' ? other : actor);
  const payerMoney = $derived(s.players[payer]?.money ?? 0);
  const money = $derived(moneyMode === 'pay' ? amount : moneyMode === 'receive' ? -amount : 0);
  const hasProperty = $derived(give.length + take.length > 0);

  // destaque no tabuleiro: o que já entrou na troca
  $effect(() => {
    marked = [...give, ...take];
  });

  function toggle(list: number[], id: number): number[] {
    return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
  }
  function chooseOther(item: Option) {
    if (item.id !== other) {
      give = [];
      take = [];
      moneyMode = 'none';
    }
    other = item.id as number;
    step = 'give';
  }
  function chooseMoney(mode: MoneyMode) {
    moneyMode = mode;
    if (mode !== 'none') {
      const max = (mode === 'pay' ? s.players[actor] : s.players[other])?.money ?? 0;
      amount = Math.min(Math.max(amount, p.tradeStep), Math.max(p.tradeStep, max));
    }
  }
  function canPayWith(mode: MoneyMode): boolean {
    if (mode === 'none') return true;
    const who = mode === 'pay' ? actor : other;
    return (s.players[who]?.money ?? 0) >= p.tradeStep;
  }

  /** Volta um passo; false no primeiro (quem chamou decide para onde ir). */
  export function back(): boolean {
    const i = STEPS.indexOf(step);
    if (i <= 0) {
      onexit();
      return true;
    }
    step = STEPS[i - 1] as Step;
    return true;
  }

  function send() {
    onsend({ type: 'PROPOSE_SWAP', otherPlayer: other, give, take, money });
  }
</script>

{#if step === 'who'}
  <Card {eyebrow} title={t('D-17d')}>
    <OptionList
      label={t('D-17d')}
      items={whoChoices}
      selected={other >= 0 ? other : (whoChoices.find((o) => !o.disabled)?.id ?? null)}
      onselect={chooseOther}
    />
    <div class="actions">
      <button class="btn secondary" type="button" onclick={() => back()}>{t('I-08')}</button>
    </div>
  </Card>
{:else if step === 'give'}
  <Card {eyebrow} title={t('D-17e')}>
    <p class="hint">{extra('D-17e', 'hint')}</p>
    {#if mine.length}
      <OptionList
        label={t('D-17e')}
        items={mine.map(propertyOption)}
        checked={give}
        selected={mine[0] ?? null}
        onselect={(item) => (give = toggle(give, item.id as number))}
      />
    {:else}
      <p class="hint">{t('I-110')} · {t('I-112')}</p>
    {/if}
    <div class="actions">
      <button class="btn primary" type="button" onclick={() => (step = 'take')}>{t('I-62')}</button>
      <button class="btn secondary" type="button" onclick={() => back()}>{t('I-08')}</button>
    </div>
  </Card>
{:else if step === 'take'}
  <Card {eyebrow} title={t('D-17f', { player: name(other) })}>
    <p class="hint">{extra('D-17f', 'hint', { player: name(other) })}</p>
    {#if theirs.length}
      <OptionList
        label={t('D-17f', { player: name(other) })}
        items={theirs.map(propertyOption)}
        checked={take}
        selected={theirs[0] ?? null}
        onselect={(item) => (take = toggle(take, item.id as number))}
      />
    {:else}
      <p class="hint">{t('I-110')} · {t('I-112')}</p>
    {/if}
    {#if !hasProperty}
      <p class="reason" role="status">{t('I-111', { player: name(other) })}</p>
    {/if}
    <div class="actions">
      <button
        class="btn primary"
        type="button"
        disabled={!hasProperty}
        onclick={() => (step = 'money')}>{t('I-62')}</button
      >
      <button class="btn secondary" type="button" onclick={() => back()}>{t('I-08')}</button>
    </div>
  </Card>
{:else if step === 'money'}
  {@const labels = options('D-17g')}
  <Card {eyebrow} title={t('D-17g')}>
    <div class="segmented" role="radiogroup" aria-label={t('D-17g')}>
      {#each ['none', 'pay', 'receive'] as const as mode, i (mode)}
        <button
          type="button"
          role="radio"
          aria-checked={moneyMode === mode}
          disabled={!canPayWith(mode)}
          onclick={() => chooseMoney(mode)}>{labels[i]}</button
        >
      {/each}
    </div>
    {#if moneyMode !== 'none'}
      <Stepper
        bind:value={amount}
        min={p.tradeStep}
        max={Math.max(p.tradeStep, payerMoney)}
        step={p.tradeStep}
        fastStep={p.tradeStepFast}
        format={brl}
        label={t('I-64')}
        light
      />
      <p class="hint">{t('I-51', { step: brl(p.tradeStep), fastStep: brl(p.tradeStepFast) })}</p>
    {/if}
    <div class="actions">
      <button class="btn primary" type="button" onclick={() => (step = 'review')}
        >{t('I-62')}</button
      >
      <button class="btn secondary" type="button" onclick={() => back()}>{t('I-08')}</button>
    </div>
  </Card>
{:else}
  {@const labels = options('D-17h')}
  <Card {eyebrow} title={t('D-17h', { player: name(other) })}>
    <TradeSummary give={[...give]} receive={[...take]} pay={money} />
    <div class="actions">
      <button class="btn primary" type="button" data-default="true" onclick={send}
        >{labels[0]}</button
      >
      <button class="btn secondary" type="button" onclick={() => back()}>{labels[1]}</button>
    </div>
  </Card>
{/if}

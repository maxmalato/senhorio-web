<script lang="ts">
  // Resumo de uma negociação do ponto de vista de quem olha: o que você dá e o que você
  // recebe, com o dinheiro do lado de quem paga. Usado na confirmação e na resposta.
  import { brl, propertyColor, rules, spaceName, t } from '../../rules';

  let {
    give,
    receive,
    pay,
  }: {
    /** Propriedades que você entrega. */
    give: number[];
    /** Propriedades que você recebe. */
    receive: number[];
    /** Dinheiro que você paga (negativo: você recebe). */
    pay: number;
  } = $props();

  function priceOf(position: number): number {
    const space = rules.spaces[position];
    return space && 'price' in space ? space.price : 0;
  }

  const sides = $derived([
    { title: t('I-108'), positions: give, money: Math.max(0, pay) },
    { title: t('I-109'), positions: receive, money: Math.max(0, -pay) },
  ]);
</script>

<div class="summary">
  {#each sides as side (side.title)}
    <section aria-label={side.title}>
      <h3>{side.title}</h3>
      {#if side.positions.length === 0 && side.money === 0}
        <p class="none">{t('I-110')}</p>
      {/if}
      <ul>
        {#each side.positions as position (position)}
          <li>
            <span class="sw" style:background={propertyColor(position)}></span>
            <b>{spaceName(position)}</b>
            <span>{brl(priceOf(position))}</span>
          </li>
        {/each}
        {#if side.money > 0}
          <li class="money"><span class="sw"></span><b>{brl(side.money)}</b><span></span></li>
        {/if}
      </ul>
    </section>
  {/each}
</div>

<style>
  .summary {
    display: grid;
    gap: 0.6em;
  }
  section {
    background: var(--card-3);
    border-radius: 0.8em;
    padding: 0.55em 0.75em;
  }
  h3 {
    margin: 0 0 0.3em;
    font: 800 0.75em var(--font-body);
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--ink-2);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.25em;
  }
  li {
    display: grid;
    grid-template-columns: auto 1fr auto;
    gap: 0.6em;
    align-items: center;
  }
  .sw {
    width: 0.7em;
    height: 1.4em;
    border-radius: 0.2em;
  }
  .money .sw {
    background: var(--focus);
  }
  li span:last-child {
    font: 600 0.95em var(--font-display);
    font-variant-numeric: tabular-nums;
    color: var(--ink-2);
  }
  .none {
    margin: 0;
    color: var(--ink-2);
  }
</style>

<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import Icon from '#lib/components/ui/Icon.svelte';

	interface Props {
		decisions: string[];
		isBusy: boolean;
		onDecisionClick: (decision: string) => void;
		onAppendDecision?: (decision: string) => void;
		numbered?: boolean;
		touch?: boolean;
	}

	let { decisions, isBusy, onDecisionClick, onAppendDecision, numbered = true, touch = false }: Props = $props();
</script>

<div class={touch ? 'mt-1 space-y-2' : 'space-y-1'}>
	{#each decisions as decision, i (i)}
		<button
			class="btn preset-filled-primary-500 w-full text-left whitespace-normal line-clamp-2{touch ? ' h-11' : ''}"
			type="button"
			title={decision}
			onclick={() => onDecisionClick(decision)}
			disabled={isBusy}
		>
			<span class="flex items-center gap-2">
				<span class="flex-1 min-w-0">{numbered ? `${i + 1}. ${decision}` : decision}</span>
				{#if onAppendDecision}
					<span
						class="shrink-0 opacity-80 hover:opacity-100"
						role="button"
						tabindex={isBusy ? -1 : 0}
						aria-label={t('components.chatControls.appendDecision')}
						onclick={(e) => {
							e.stopPropagation();
							e.preventDefault();
							if (isBusy) return;
							onAppendDecision(decision);
						}}
						onkeydown={(e) => {
							if (e.key === 'Enter' || e.key === ' ') {
								e.preventDefault();
								e.stopPropagation();
								if (isBusy) return;
								onAppendDecision(decision);
							}
						}}
					>
						<Icon name="message-square-plus" class="h-4 w-4" />
					</span>
				{/if}
			</span>
		</button>
	{/each}
</div>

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
		<div class="flex items-stretch w-full">
			<button
				class="btn preset-filled-primary-500 flex-1 min-w-0 justify-start text-left whitespace-normal{onAppendDecision
					? ' rounded-r-none'
					: ''}{touch ? ' min-h-11' : ''}"
				type="button"
				title={decision}
				onclick={() => onDecisionClick(decision)}
				disabled={isBusy}
			>
				<span class="line-clamp-2">{numbered ? `${i + 1}. ${decision}` : decision}</span>
			</button>
			{#if onAppendDecision}
				<button
					type="button"
					class="btn preset-filled-primary-500 rounded-l-none border-l border-primary-contrast-500/20 px-2.5 shrink-0{touch
						? ' min-h-11'
						: ''}"
					title={t('components.chatControls.appendDecision')}
					aria-label={t('components.chatControls.appendDecision')}
					disabled={isBusy}
					onclick={() => onAppendDecision(decision)}
				>
					<Icon name="message-square-plus" class="size-4" />
				</button>
			{/if}
		</div>
	{/each}
</div>

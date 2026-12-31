<script module lang="ts">
	import type { PhaseName } from '#lib/ai/narrative-types.ts';
	import type { IconName } from '#lib/ui/icons.ts';

	/** Icon per pipeline phase (design §4.3). */
	export const PHASE_ICONS: Record<PhaseName, IconName> = {
		WRITER: 'pen-line',
		RECONCILIATION: 'history',
		REVIEWER: 'eye',
		EDITOR: 'edit',
		GAME_MASTER: 'dice-5',
		PLOT_PLANNER: 'map',
		TEMPLATE_FITTER: 'layout-template',
		SUMMARIZER: 'document',
		CHARACTER_PROFILE_COMPRESSOR: 'users',
	};

	/** i18n key per pipeline phase caption (formatPhaseName() is English-only and stays for logs). */
	export const PHASE_LABEL_KEYS: Record<PhaseName, string> = {
		WRITER: 'chat.phases.writer',
		RECONCILIATION: 'chat.phases.reconciliation',
		REVIEWER: 'chat.phases.reviewer',
		EDITOR: 'chat.phases.editor',
		GAME_MASTER: 'chat.phases.gameMaster',
		PLOT_PLANNER: 'chat.phases.plotPlanner',
		TEMPLATE_FITTER: 'chat.phases.templateFitter',
		SUMMARIZER: 'chat.phases.summarizer',
		CHARACTER_PROFILE_COMPRESSOR: 'chat.phases.profileCompressor',
	};
</script>

<script lang="ts">
	import Icon from '#lib/components/ui/Icon.svelte';
	import { t } from '#lib/i18n/index.ts';
	import type { UIScenePhase } from '#lib/ai/narrative-types.ts';
	import type { ContextKey } from '#lib/components/chat/context/context-registry.ts';

	interface Props {
		phases: UIScenePhase[];
		streamingPhases: PhaseName[];
		onOpen: (phase: PhaseName) => void;
		contexts: ContextKey[];
		onOpenContext: (context: ContextKey) => void;
	}

	let { phases, streamingPhases, onOpen, contexts, onOpenContext }: Props = $props();

	// The pipeline writes this marker into phase.content while a phase is retrying (pipeline-callbacks.ts).
	function isRetrying(phase: UIScenePhase): boolean {
		return phase.content.startsWith('Retrying (attempt');
	}
</script>

{#if phases.length > 0 || contexts.length > 0}
	<div class="flex flex-wrap items-center gap-1.5 pb-2 mb-3 border-b border-surface-200-800">
		{#each phases as phase, pi (pi)}
			{const label = $derived(t(PHASE_LABEL_KEYS[phase.phaseName]))}
			{const streaming = $derived(streamingPhases.includes(phase.phaseName))}
			{const failed = $derived(!streaming && isRetrying(phase))}
			<button
				type="button"
				class="inline-flex items-center gap-1.5 rounded-full border border-transparent px-2.5 py-1 text-xs transition-colors cursor-pointer {streaming
					? 'border-primary-500/35 bg-primary-500/10 text-primary-600-400'
					: failed
						? 'text-error-500 hover:bg-surface-200-800'
						: 'text-surface-500 hover:bg-surface-200-800 hover:text-surface-700-300'}"
				aria-label={label}
				data-tip={label}
				onclick={() => onOpen(phase.phaseName)}
			>
				{#if streaming}
					<Icon name="loader-circle" class="size-3.5 animate-spin" aria-hidden="true" />
				{:else if failed}
					<Icon name="triangle-alert" class="size-3.5" aria-hidden="true" />
				{:else}
					<Icon name={PHASE_ICONS[phase.phaseName]} class="size-3.5" aria-hidden="true" />
				{/if}
				<span class="hidden md:inline">{label}</span>
			</button>
		{/each}
		{#if contexts.length > 0}
			{const label = $derived(t('chat.context.button'))}
			<button
				type="button"
				class="ml-auto md:ml-0 inline-flex items-center gap-1.5 rounded-full border border-transparent px-2.5 py-1 text-xs transition-colors cursor-pointer text-surface-500 hover:bg-surface-200-800 hover:text-surface-700-300"
				aria-label={label}
				data-tip={label}
				onclick={() => onOpenContext(contexts[0])}
			>
				<Icon name="sliders-horizontal" class="size-3.5" aria-hidden="true" />
				<span class="hidden md:inline">{label}</span>
			</button>
		{/if}
	</div>
{/if}

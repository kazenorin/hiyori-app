<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import Icon from '#lib/components/ui/Icon.svelte';
	import { getSelectionActions } from '#lib/features/ask-about-this/selection-actions.ts';
	import type { SelectionSection } from '#lib/features/ask-about-this/selection.ts';

	interface Props {
		x: number;
		y: number;
		messageId: string;
		excerpt: string;
		onDismiss: () => void;
		isLatestEligibleScene?: boolean;
		section?: SelectionSection;
		onRelive?: (excerpt: string) => void;
	}

	let { x, y, messageId, excerpt, onDismiss, isLatestEligibleScene = false, section = 'narrative', onRelive }: Props = $props();
	let actions = $derived(getSelectionActions({ isLatestEligibleScene, section }));

	function clearNativeSelection(): void {
		window.getSelection()?.removeAllRanges();
	}
</script>

<!-- svelte-ignore a11y_interactive_supports_focus -->
<div
	class="absolute z-40 flex items-center gap-1 p-1 rounded-lg bg-surface-100-900 border border-surface-200-800 shadow-xl"
	style="left: {x}px; top: {y}px"
	role="menu"
	onmousedown={(e) => e.stopPropagation()}
	onkeydown={(e) => e.key === 'Escape' && onDismiss()}
>
	{#each actions as action (action.id)}
		<button
			class="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm text-surface-700-300 hover:bg-surface-200-800 transition-colors duration-150 cursor-pointer whitespace-nowrap"
			type="button"
			role="menuitem"
			onclick={() => {
				clearNativeSelection();
				action.run({ messageId, excerpt, close: onDismiss, isLatestEligibleScene, section, onRelive });
			}}
		>
			<Icon name={action.icon} class="w-4 h-4" />
			<span>{t(action.labelKey)}</span>
		</button>
	{/each}
</div>

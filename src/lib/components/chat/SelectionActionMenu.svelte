<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import Icon from '#lib/components/ui/Icon.svelte';
	import { getSelectionActions } from '#lib/features/ask-about-this/selection-actions.ts';
	import type { SelectionSection } from '#lib/features/ask-about-this/selection.ts';

	interface SelectionMenuPosition {
		x: number;
		y: number;
		selectionBottom: number;
		minX: number;
		maxX: number;
		minY: number;
		maxY: number;
	}

	interface Props {
		position: SelectionMenuPosition;
		messageId: string;
		excerpt: string;
		onDismiss: () => void;
		isLatestEligibleScene?: boolean;
		section?: SelectionSection;
		onRelive?: (excerpt: string) => void;
	}

	let { position, messageId, excerpt, onDismiss, isLatestEligibleScene = false, section = 'narrative', onRelive }: Props = $props();
	let actions = $derived(getSelectionActions({ isLatestEligibleScene, section }));
	let menuWidth = $state(0);
	let menuHeight = $state(0);

	const MENU_GAP = 8;
	const left = $derived(Math.max(position.minX, Math.min(position.x - menuWidth / 2, Math.max(position.minX, position.maxX - menuWidth))));
	const top = $derived.by(() => {
		const above = position.y - menuHeight - MENU_GAP;
		const preferred = above >= position.minY ? above : position.selectionBottom + MENU_GAP;
		return Math.max(position.minY, Math.min(preferred, Math.max(position.minY, position.maxY - menuHeight)));
	});
</script>

<!-- svelte-ignore a11y_interactive_supports_focus -->
<div
	class="absolute z-40 flex items-center gap-1 p-1 rounded-lg bg-surface-100-900 border border-surface-200-800 shadow-xl"
	style="left: {left}px; top: {top}px; visibility: {menuWidth > 0 && menuHeight > 0 ? 'visible' : 'hidden'}"
	bind:clientWidth={menuWidth}
	bind:clientHeight={menuHeight}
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
				action.run({ messageId, excerpt, close: onDismiss, onRelive });
			}}
		>
			<Icon name={action.icon} class="w-4 h-4" />
			<span>{t(action.labelKey)}</span>
		</button>
	{/each}
</div>

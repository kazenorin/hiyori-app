<script lang="ts" module>
	export interface CopyPanelOption {
		value: string;
		label: string;
	}
</script>

<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import Icon from '#lib/components/ui/Icon.svelte';

	interface Props {
		options: CopyPanelOption[];
		selectedValue?: string;
		placeholder?: string;
		confirmLabel?: string;
		isBusy?: boolean;
		emptyMessage?: string;
		warningMessage?: string | null;
		onConfirm: (value: string) => void;
		onCancel: () => void;
	}

	let {
		options,
		selectedValue = $bindable(''),
		placeholder,
		confirmLabel,
		isBusy = false,
		emptyMessage,
		warningMessage = null,
		onConfirm,
		onCancel,
	}: Props = $props();
</script>

<div class="border border-surface-200-800 rounded-lg p-3 mb-2 space-y-2">
	{#if options.length === 0 && emptyMessage}
		<p class="text-xs text-surface-500">{emptyMessage}</p>
		<div class="flex items-center gap-2">
			<button class="btn preset-tonal text-xs" type="button" onclick={onCancel} disabled={isBusy}>
				{t('fileManager.cancel')}
			</button>
		</div>
	{:else}
		<select
			class="w-full rounded border border-surface-200-800 bg-surface-50-950 px-3 py-1.5 text-xs text-surface-900-100"
			aria-label={placeholder ?? t('fileManager.selectStory')}
			disabled={isBusy}
			bind:value={selectedValue}
		>
			<option value="">{placeholder ?? t('fileManager.selectStory')}</option>
			{#each options as option (option.value)}
				<option value={option.value}>{option.label}</option>
			{/each}
		</select>
		{#if warningMessage}
			<p class="text-xs text-warning-500">{warningMessage}</p>
		{/if}
		<div class="flex items-center gap-2">
			<button
				class="btn preset-filled text-xs gap-1"
				type="button"
				onclick={() => onConfirm(selectedValue)}
				disabled={isBusy || !selectedValue}
			>
				<Icon name="copy-duplicate" class="size-3.5" />
				{isBusy ? t('fileManager.copying') : (confirmLabel ?? t('fileManager.copy'))}
			</button>
			<button class="btn preset-tonal text-xs" type="button" onclick={onCancel} disabled={isBusy}>
				{t('fileManager.cancel')}
			</button>
		</div>
	{/if}
</div>

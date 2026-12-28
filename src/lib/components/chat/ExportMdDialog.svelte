<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import Modal from '#lib/components/ui/Modal.svelte';
	import { toaster } from '#lib/stores/toaster.svelte.ts';
	import { getActByActLineId, traceActLineChain } from '#lib/db/acts.ts';
	import { exportActLineAsMarkdown, exportLineageAsMarkdown } from '#lib/features/story-export-load/markdown-exporter.ts';

	interface Props {
		target: { storyId: string; actLineId: string } | null;
		onClose: () => void;
	}

	let { target, onClose }: Props = $props();

	let loading = $state(false);
	let exporting = $state(false);
	let chainLength = $state(0);
	let currentAct = $state<{ actNumber: number; name: string } | null>(null);
	let loadRequestId = 0;

	let currentActLabel = $derived.by(() => {
		if (!currentAct) return '';
		const name = currentAct.name.trim();
		const label = t('common.actLabel', { n: currentAct.actNumber });
		return name ? `${label}: ${name}` : label;
	});

	$effect(() => {
		const current = target;
		const requestId = ++loadRequestId;
		loading = false;
		exporting = false;
		chainLength = 0;
		currentAct = null;
		if (!current) return;

		loading = true;
		Promise.all([traceActLineChain(current.actLineId), getActByActLineId(current.actLineId)])
			.then(([chain, act]) => {
				if (requestId !== loadRequestId) return;
				chainLength = chain.length;
				currentAct = act ? { actNumber: act.actNumber, name: act.name } : null;
			})
			.catch((err) => {
				if (requestId === loadRequestId) console.error('Failed to load export options:', err);
			})
			.finally(() => {
				if (requestId === loadRequestId) loading = false;
			});
	});

	function handleClose() {
		if (exporting) return;
		onClose();
	}

	async function runExport(exportFn: () => Promise<boolean>) {
		if (exporting || !target) return;
		exporting = true;
		try {
			const exported = await exportFn();
			onClose();
			if (exported) {
				toaster.success({ title: t('sidebar.exportMdSuccess') });
			}
		} catch (err) {
			console.error('Failed to export markdown:', err);
			toaster.error({ title: t('sidebar.exportMdFailed') });
		} finally {
			exporting = false;
		}
	}

	function handleExportCurrentAct() {
		const current = target;
		if (!current) return;
		void runExport(() => exportActLineAsMarkdown(current.actLineId));
	}

	function handleExportFullStory() {
		const current = target;
		if (!current) return;
		void runExport(() => exportLineageAsMarkdown(current.storyId, current.actLineId));
	}
</script>

<Modal open={target !== null} title={t('sidebar.exportMd')} width="md" onclose={handleClose}>
	{#snippet body()}
		<div class="flex flex-col gap-3">
			<button
				class="w-full text-left p-4 rounded-lg border border-surface-200-800 hover:bg-surface-200-800 transition-colors duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent"
				type="button"
				disabled={loading || exporting}
				onclick={handleExportCurrentAct}
			>
				<div class="font-medium text-surface-900-100 mb-1">{t('sidebar.exportMdCurrentAct')}</div>
				<div class="text-sm text-surface-600-400">
					{t('sidebar.exportMdCurrentActDescription', { act: currentActLabel })}
				</div>
			</button>
			<button
				class="w-full text-left p-4 rounded-lg border border-surface-200-800 hover:bg-surface-200-800 transition-colors duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent"
				type="button"
				disabled={loading || exporting || chainLength <= 1}
				onclick={handleExportFullStory}
			>
				<div class="font-medium text-surface-900-100 mb-1">{t('sidebar.exportMdFullStory')}</div>
				<div class="text-sm text-surface-600-400">
					{#if chainLength > 1}
						{t('sidebar.exportMdFullStoryDescription', { count: chainLength })}
					{:else}
						{t('sidebar.exportMdNoPrecedingActs')}
					{/if}
				</div>
			</button>
		</div>
	{/snippet}
	{#snippet footer()}
		<button
			class="w-full px-4 py-2 rounded-lg bg-surface-200-800 hover:bg-surface-300-700 text-surface-700-300 text-sm transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
			type="button"
			disabled={exporting}
			onclick={handleClose}
		>
			{t('sidebar.cancel')}
		</button>
	{/snippet}
</Modal>

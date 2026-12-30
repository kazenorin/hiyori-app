<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import Icon from '#lib/components/ui/Icon.svelte';
	import MarkdownContent from '#lib/components/MarkdownContent.svelte';
	import type { ReliveOriginalScene } from '#lib/db/relive-sessions.ts';

	interface Props {
		originalScene: ReliveOriginalScene;
		quotedExcerpt: string | null;
		characterNames?: string[];
		onClose?: () => void;
	}

	let { originalScene, quotedExcerpt, characterNames = [], onClose }: Props = $props();
</script>

<div class="flex flex-col min-h-0 min-w-0 flex-1">
	<div class="flex items-center justify-between gap-2 pb-2 mb-3 border-b border-surface-200-800 shrink-0">
		<div class="flex items-center gap-2 min-w-0">
			<Icon name="book-open-text" class="size-4 shrink-0 text-surface-500" aria-hidden="true" />
			<h2 class="text-xs font-medium text-surface-500 uppercase tracking-wider truncate">
				{t('chat.relive.originalScene.title')}
			</h2>
		</div>
		{#if onClose}
			<button
				type="button"
				class="inline-flex items-center justify-center size-10 md:size-8 shrink-0 rounded-(--radius-base) text-surface-500 hover:bg-surface-200-800 hover:text-primary-600-400 transition-colors cursor-pointer"
				aria-label={t('chat.relive.originalScene.close')}
				title={t('chat.relive.originalScene.close')}
				onclick={onClose}
			>
				<Icon name="x" class="size-4" />
			</button>
		{/if}
	</div>

	<div class="flex-1 overflow-y-auto min-h-0 space-y-4 pr-0.5">
		{#if quotedExcerpt}
			<div class="space-y-1.5">
				<div class="flex items-center gap-1.5 text-xs font-medium text-primary-600-400">
					<Icon name="history" class="size-3.5" aria-hidden="true" />
					<span>{t('chat.relive.status.startingFromPassage')}</span>
				</div>
				<blockquote
					class="border-l-4 border-primary-500 bg-primary-500/10 rounded-r-(--radius-base) px-3 py-2 font-display italic text-sm text-surface-700-300 whitespace-pre-wrap"
				>
					“{quotedExcerpt}”
				</blockquote>
				<p class="text-xs text-surface-600-400">{t('chat.relive.originalScene.branchHint')}</p>
			</div>
		{/if}

		<article class="space-y-4">
			<h3 class="text-xl font-display font-semibold leading-tight tracking-tight text-primary-900-100">
				{originalScene.sceneTitle || t('chat.relive.originalScene.untitled')}
			</h3>

			{#if originalScene.background}
				<div class="bg-primary-500/10 border-l-4 border-primary-700-300 pl-4 py-3 rounded-r-(--radius-base)">
					<p class="text-sm text-surface-800-200">
						<strong class="text-primary-700-300">{t('chat.relive.originalScene.background')}:</strong>
						{originalScene.background}
					</p>
				</div>
			{/if}

			<div class="leading-relaxed text-surface-800-200">
				<MarkdownContent content={originalScene.narrativeBody} {characterNames} />
			</div>

			{#if originalScene.cg}
				<aside class="text-surface-600-400 text-sm border-t border-surface-200-800 pt-4 mt-5">
					<strong class="text-primary-700-300">[{t('chat.relive.originalScene.cg')}:</strong>
					{originalScene.cg}
					<strong class="text-primary-700-300">]</strong>
				</aside>
			{/if}
		</article>
	</div>
</div>

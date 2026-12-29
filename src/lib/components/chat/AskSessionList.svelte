<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import Icon from '#lib/components/ui/Icon.svelte';
	import type { AskDraft, AskSession } from '#lib/features/ask-about-this/ask-dialog-state.svelte.ts';

	interface Props {
		variant: 'sidebar' | 'mobile';
		sessions: AskSession[];
		pendingDraft: AskDraft | null;
		activeSessionId: string | null;
		resolveSceneNumber: (messageId: string, stored: number | null) => number | null;
		onSelectSession: (sessionId: string) => void;
		onSelectDraft: () => void;
		onDeleteSession: (sessionId: string) => void;
	}

	let { variant, sessions, pendingDraft, activeSessionId, resolveSceneNumber, onSelectSession, onSelectDraft, onDeleteSession }: Props =
		$props();

	const containerClass = $derived(`flex-1 min-h-0 overflow-y-auto flex flex-col gap-1.5 ${variant === 'sidebar' ? 'p-2' : 'p-3'}`);

	function rowClass(isActive: boolean): string {
		const base = 'group relative flex items-start gap-1 rounded-(--radius-base) border transition-colors';
		if (isActive) return `${base} bg-surface-200-800 border-primary-500/50 border-l-3 border-l-primary-500`;
		return `${base} ${
			variant === 'sidebar' ? 'border-transparent hover:bg-surface-200-800/60' : 'border-surface-200-800 bg-surface-100-900/50'
		}`;
	}

	function primaryClass(): string {
		return variant === 'sidebar'
			? 'flex-1 min-w-0 text-left cursor-pointer px-2.5 py-2'
			: 'flex-1 min-w-0 text-left cursor-pointer px-3 py-3 min-h-14';
	}

	function deleteClass(): string {
		return variant === 'sidebar'
			? 'shrink-0 mt-1.5 mr-1 p-1 [@media(pointer:coarse)]:p-2 rounded-(--radius-base) text-surface-400-500 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 hover:bg-surface-300-700 hover:text-error-500 transition-all cursor-pointer'
			: 'shrink-0 self-center mr-1 flex items-center justify-center min-h-11 min-w-11 rounded-(--radius-base) text-surface-400-500 hover:bg-surface-200-800 hover:text-error-500 transition-colors cursor-pointer';
	}

	function sceneBadgeClass(isActive: boolean): string {
		return isActive ? 'preset-filled-primary-500' : 'bg-primary-500/15 text-primary-700-300';
	}

	const draftActive = $derived(activeSessionId === null);
	const draftSceneNumber = $derived(pendingDraft ? resolveSceneNumber(pendingDraft.messageId, pendingDraft.sceneNumber) : null);
	const sessionRows = $derived(
		sessions.map((session) => ({
			session,
			isActive: activeSessionId === session.id,
			sceneNumber: resolveSceneNumber(session.messageId, session.sceneNumber),
			userCount: session.thread.filter((entry) => entry.role === 'user').length,
			firstQuestion: session.thread.find((entry) => entry.role === 'user')?.content ?? '',
		}))
	);
</script>

<div class={containerClass}>
	{#if pendingDraft}
		<div class={rowClass(draftActive)}>
			<button type="button" class={primaryClass()} aria-current={draftActive ? 'true' : undefined} onclick={onSelectDraft}>
				<div class="flex items-center gap-1.5 mb-1">
					{#if draftSceneNumber !== null}
						<span
							class="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold shrink-0 {sceneBadgeClass(draftActive)}"
						>
							{t('chat.sceneLabel', { sceneNumber: draftSceneNumber })}
						</span>
					{/if}
					<span class="text-[11px] font-medium text-surface-500">{t('chat.ask.draft')}</span>
				</div>
				{#if pendingDraft.excerpt}
					<p class="text-sm font-medium line-clamp-2 leading-snug italic text-surface-600-400">“{pendingDraft.excerpt}”</p>
				{:else}
					<p class="text-sm font-medium text-surface-800-200 line-clamp-2 leading-snug">{t('chat.ask.newChat')}</p>
				{/if}
			</button>
		</div>
	{/if}

	{#each sessionRows as row (row.session.id)}
		<div class={rowClass(row.isActive)}>
			<button
				type="button"
				class={primaryClass()}
				aria-current={row.isActive ? 'true' : undefined}
				onclick={() => onSelectSession(row.session.id)}
			>
				<div class="flex items-center gap-1.5 mb-1">
					{#if row.sceneNumber !== null}
						<span
							class="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold shrink-0 {sceneBadgeClass(row.isActive)}"
						>
							{t('chat.sceneLabel', { sceneNumber: row.sceneNumber })}
						</span>
					{/if}
					<span class="text-[11px] text-surface-400-500 tabular-nums shrink-0">
						{t(row.userCount === 1 ? 'chat.ask.questionCount_one' : 'chat.ask.questionCount_other', {
							count: row.userCount,
						})}
					</span>
				</div>
				<p class="text-sm font-medium text-surface-800-200 line-clamp-2 leading-snug">{row.firstQuestion}</p>
				{#if row.session.excerpt}
					<p class="text-xs italic text-surface-500 truncate mt-0.5">“{row.session.excerpt}”</p>
				{/if}
			</button>
			<button type="button" class={deleteClass()} aria-label={t('chat.ask.deleteChat')} onclick={() => onDeleteSession(row.session.id)}>
				<Icon name="x" class={variant === 'mobile' ? 'size-4' : 'size-3.5'} />
			</button>
		</div>
	{/each}
</div>

<script lang="ts">
	import { untrack } from 'svelte';
	import {
		confirmApplyRelive,
		deleteLastReliveTurn,
		discardReliveSession,
		getCanCompileFinishedRelive,
		getCanFinishReliveEarly,
		getCanManageLastReliveTurn,
		getCanSubmitReliveResponse,
		getIsReliveActive,
		getIsReliveStreaming,
		getReliveCompiledOutput,
		getReliveCurrentChoices,
		getReliveError,
		getReliveInputDraft,
		getReliveOriginalScene,
		getReliveQuotedExcerpt,
		getReliveStatus,
		getReliveStreamingReasoning,
		getReliveStreamingText,
		getReliveTurnDirectorNote,
		getReliveTurns,
		leaveReliveMode,
		regenerateCompilation,
		regenerateLastReliveTurn,
		requestCompileRelive,
		retryReliveAction,
		returnFromPreviewToRelive,
		setReliveInputDraft,
		setReliveTurnDirectorNote,
		stopReliveGeneration,
		submitReliveResponse,
	} from '#lib/features/relive/relive.svelte.ts';
	import {
		buildReliveTurnTTSPassage,
		getReliveTurnTtsId,
		parseReliveTurnTtsId,
		shouldStopReliveTurnTts,
	} from '#lib/features/relive/relive-tts.ts';
	import type { ReliveTurn } from '#lib/db/relive-sessions.ts';
	import { getSettings, isDirectorModeEnabled, updateSettings } from '#lib/stores/settings.svelte.ts';
	import { mobileFeatures, mobileNav } from '#lib/stores/mobile-nav.svelte.ts';
	import { ttsPlayer } from '#lib/kokoro/player.svelte.ts';
	import { t } from '#lib/i18n/index.ts';
	import ChoicesSheet from '#lib/components/ChoicesSheet.svelte';
	import MobileInputSheet from '#lib/components/MobileInputSheet.svelte';
	import RightPanelShell from '#lib/components/chat/RightPanelShell.svelte';
	import DecisionChoicesList from '#lib/components/chat/DecisionChoicesList.svelte';
	import ReliveHeader from '#lib/components/relive/ReliveHeader.svelte';
	import ReliveMessageList from '#lib/components/relive/ReliveMessageList.svelte';
	import ReliveOriginalScenePanel from '#lib/components/relive/ReliveOriginalScenePanel.svelte';
	import RelivePreviewPanel from '#lib/components/relive/RelivePreviewPanel.svelte';
	import ReliveTurnDirectorNotePanel from '#lib/components/relive/ReliveTurnDirectorNotePanel.svelte';
	import Button from '#lib/components/ui/Button.svelte';

	interface Props {
		characterNames: string[];
		ttsVisible: boolean;
		ttsHasVoice: boolean;
		onPlayTts: (passage: string, playbackId: string) => void;
	}

	let { characterNames, ttsVisible, ttsHasVoice, onPlayTts }: Props = $props();

	let showOriginalScene = $state(false);
	let isApplyingRelive = $state(false);
	let reliveTextarea = $state<HTMLTextAreaElement | null>(null);

	let reliveOriginalScene = $derived(getReliveOriginalScene());
	let reliveStatus = $derived(getReliveStatus());
	let isReliveStreaming = $derived(getIsReliveStreaming());
	let reliveDirectorNotesCount = $derived(
		isDirectorModeEnabled() && reliveStatus === 'active' && getReliveTurnDirectorNote().trim().length > 0 ? 1 : 0
	);
	let canSubmitReliveInput = $derived(getCanSubmitReliveResponse());
	let reliveCompiledOutput = $derived(getReliveCompiledOutput());
	let reliveChoices = $derived(getReliveCurrentChoices());
	let playingReliveTurnId = $derived(parseReliveTurnTtsId(ttsPlayer.playingMessageId));

	function resetReliveUiOnExit(): void {
		showOriginalScene = false;
		if (mobileFeatures.isPhone) {
			mobileNav.inputSheetOpen = false;
			if (mobileNav.activeTab === 'choices') mobileNav.activeTab = 'chat';
		}
	}

	function handleLeaveRelive(): void {
		resetReliveUiOnExit();
		leaveReliveMode();
	}

	async function handleDiscardRelive(): Promise<void> {
		resetReliveUiOnExit();
		await discardReliveSession();
	}

	async function handleApplyRelive(): Promise<void> {
		if (isApplyingRelive) return;
		isApplyingRelive = true;
		try {
			await confirmApplyRelive();
			if (!getIsReliveActive()) resetReliveUiOnExit();
		} finally {
			isApplyingRelive = false;
		}
	}

	function handleReliveChoiceClick(choice: string): void {
		if (!canSubmitReliveInput) return;
		void submitReliveResponse(choice);
	}

	function handleReliveAppendChoice(choice: string): void {
		if (!canSubmitReliveInput) return;
		const current = getReliveInputDraft().trim();
		setReliveInputDraft(current ? `${current}\n${choice}` : choice);
		if (mobileFeatures.isPhone) {
			mobileNav.activeTab = 'chat';
			mobileNav.inputSheetOpen = true;
		} else {
			reliveTextarea?.focus();
		}
	}

	function handleReliveSubmit(): void {
		if (!canSubmitReliveInput) return;
		const text = getReliveInputDraft().trim();
		if (!text) return;
		void submitReliveResponse(text);
	}

	function handleReliveKeydown(e: KeyboardEvent): void {
		if (mobileFeatures.isPhone) return;
		if (e.key === 'Enter' && !e.shiftKey) {
			e.preventDefault();
			handleReliveSubmit();
		}
	}

	function toggleOriginalScene(): void {
		const next = !showOriginalScene;
		showOriginalScene = next;
		if (!next) return;
		if (mobileFeatures.isPhone) {
			mobileNav.inputSheetOpen = false;
			mobileNav.activeTab = 'chat';
		} else if (getSettings().rightPanelCollapsed) {
			updateSettings({ rightPanelCollapsed: false });
		}
	}

	function handleReliveTurnTTS(turn: ReliveTurn): void {
		onPlayTts(buildReliveTurnTTSPassage(turn), getReliveTurnTtsId(turn.id));
	}

	$effect(() => {
		if (reliveStatus !== 'active') {
			mobileNav.inputSheetOpen = false;
			mobileNav.activeTab = 'chat';
		}
	});

	$effect(() => {
		untrack(() => {
			if (ttsPlayer.playingMessageId && !parseReliveTurnTtsId(ttsPlayer.playingMessageId)) {
				ttsPlayer.stop();
			}
			if (!mobileFeatures.isPhone && getSettings().rightPanelCollapsed) {
				void updateSettings({ rightPanelCollapsed: false });
			}
		});
		return () => {
			if (parseReliveTurnTtsId(ttsPlayer.playingMessageId)) {
				ttsPlayer.stop();
			}
		};
	});

	$effect(() => {
		if (
			shouldStopReliveTurnTts({
				playingMessageId: ttsPlayer.playingMessageId,
				isReliveActive: getIsReliveActive(),
				status: reliveStatus,
				turns: getReliveTurns(),
			})
		) {
			ttsPlayer.stop();
		}
	});

	$effect(() => {
		if (!showOriginalScene || !mobileFeatures.isPhone) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') showOriginalScene = false;
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	});
</script>

{#snippet originalScenePanel()}
	{#if reliveOriginalScene}
		<ReliveOriginalScenePanel
			originalScene={reliveOriginalScene}
			quotedExcerpt={getReliveQuotedExcerpt()}
			{characterNames}
			onClose={() => (showOriginalScene = false)}
		/>
	{/if}
{/snippet}

<div class="flex-1 flex flex-col min-h-0 min-w-0">
	<ReliveHeader
		sceneTitle={reliveOriginalScene?.sceneTitle ?? ''}
		status={reliveStatus}
		isStreaming={isReliveStreaming}
		isApplying={isApplyingRelive}
		canFinishEarly={getCanFinishReliveEarly()}
		canCompileFinished={getCanCompileFinishedRelive()}
		{showOriginalScene}
		onToggleOriginalScene={toggleOriginalScene}
		onFinishEarly={() => void requestCompileRelive(true)}
		onCompileFinished={() => void requestCompileRelive(false)}
		onLeave={handleLeaveRelive}
		onDiscard={handleDiscardRelive}
	/>
	{#if reliveStatus === 'preview' && reliveCompiledOutput && reliveOriginalScene}
		<RelivePreviewPanel
			originalScene={reliveOriginalScene}
			compiledOutput={reliveCompiledOutput}
			{characterNames}
			isApplying={isApplyingRelive}
			error={getReliveError()}
			onApply={handleApplyRelive}
			onRegenerateCompile={() => void regenerateCompilation()}
			onContinueReliving={() => void returnFromPreviewToRelive()}
			onDiscard={handleDiscardRelive}
		/>
	{:else}
		<ReliveMessageList
			turns={getReliveTurns()}
			isStreaming={isReliveStreaming}
			streamingText={getReliveStreamingText()}
			streamingReasoning={getReliveStreamingReasoning()}
			status={reliveStatus}
			error={getReliveError()}
			{characterNames}
			canManageLastTurn={getCanManageLastReliveTurn()}
			onRegenerateLastTurn={() => void regenerateLastReliveTurn()}
			onDeleteLastTurn={() => void deleteLastReliveTurn()}
			onRetry={() => void retryReliveAction()}
			onReturnToRelive={() => void returnFromPreviewToRelive()}
			onCompileFinished={() => void requestCompileRelive(false)}
			{ttsVisible}
			{ttsHasVoice}
			playingTurnId={playingReliveTurnId}
			onReadTurn={handleReliveTurnTTS}
			onStopReading={() => ttsPlayer.stop()}
		/>
	{/if}
</div>

<RightPanelShell
	label={showOriginalScene ? t('chat.relive.originalScene.title') : t('chat.relive.brand')}
	notesCount={reliveDirectorNotesCount}
>
	{#if showOriginalScene && reliveOriginalScene}
		<div class="flex min-h-0 flex-1 flex-col max-h-[45vh] lg:max-h-none">
			{@render originalScenePanel()}
		</div>
	{:else}
		<div class="flex min-h-0 flex-1 flex-col gap-3">
			{#if isDirectorModeEnabled() && reliveStatus === 'active'}
				<ReliveTurnDirectorNotePanel bind:value={getReliveTurnDirectorNote, setReliveTurnDirectorNote} disabled={isReliveStreaming} />
			{/if}

			{#if reliveChoices.length > 0}
				<div class="max-h-[45%] overflow-y-auto">
					<div class="text-xs font-medium text-surface-500 uppercase tracking-wider mb-1">
						{t('components.chatControls.decisions')}
					</div>
					<DecisionChoicesList
						decisions={reliveChoices}
						isBusy={!canSubmitReliveInput}
						onDecisionClick={handleReliveChoiceClick}
						onAppendDecision={handleReliveAppendChoice}
					/>
				</div>
			{/if}

			<textarea
				bind:this={reliveTextarea}
				class="input flex-1 resize-none text-sm leading-relaxed min-h-24"
				placeholder={t('chat.relive.input.placeholder')}
				aria-label={t('chat.relive.input.ariaLabel')}
				bind:value={getReliveInputDraft, setReliveInputDraft}
				onkeydown={handleReliveKeydown}
				disabled={!canSubmitReliveInput}></textarea>

			<div>
				{#if isReliveStreaming}
					<Button variant="filled-error" fullWidth onclick={stopReliveGeneration}>{t('chat.stop')}</Button>
				{:else if !canSubmitReliveInput}
					<Button fullWidth disabled>{t('chat.send')}</Button>
				{:else}
					<Button variant="filled-primary" fullWidth disabled={!getReliveInputDraft().trim()} onclick={handleReliveSubmit}>
						{t('chat.send')}
					</Button>
				{/if}
			</div>
		</div>
	{/if}
</RightPanelShell>

{#if reliveStatus === 'active'}
	<ChoicesSheet
		decisions={reliveChoices}
		isBusy={!canSubmitReliveInput}
		onDecisionClick={handleReliveChoiceClick}
		onAppendDecision={handleReliveAppendChoice}
	/>

	<div class="md:hidden">
		<MobileInputSheet
			bind:value={getReliveInputDraft, setReliveInputDraft}
			isStreaming={isReliveStreaming}
			isDisabled={!canSubmitReliveInput && !isReliveStreaming}
			placeholder={t('chat.relive.input.placeholder')}
			showDirectorNotes={isDirectorModeEnabled()}
			onSubmit={handleReliveSubmit}
			onStop={stopReliveGeneration}
			onKeydown={handleReliveKeydown}
		>
			{#snippet directorNotesContent()}
				<ReliveTurnDirectorNotePanel
					bind:value={getReliveTurnDirectorNote, setReliveTurnDirectorNote}
					disabled={isReliveStreaming}
					bordered={false}
				/>
			{/snippet}
		</MobileInputSheet>
	</div>
{/if}

{#if showOriginalScene && reliveOriginalScene}
	<div
		class="fixed inset-0 z-60 flex flex-col bg-surface-50-950 p-4 pt-safe pb-safe md:hidden"
		role="dialog"
		aria-modal="true"
		aria-label={t('chat.relive.originalScene.title')}
	>
		{@render originalScenePanel()}
	</div>
{/if}

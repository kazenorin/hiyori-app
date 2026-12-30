<script lang="ts">
	import { untrack } from 'svelte';
	import {
		continueInterruptedRun,
		deleteLastExchange,
		deleteOrphanedUserMessages,
		discardInterruptedRun,
		getActEnded,
		getCharacterNames,
		getError,
		getInterruptedRun,
		getIsBusy,
		getIsStreaming,
		getStreamingPhases,
		getCurrentGameData,
		getMessages,
		getStoryConcluded,
		isUserMessage,
		regenerateLastResponse,
		sendMessage,
		stopStreaming,
		type UIMessage,
	} from '#lib/ai/chat.svelte.ts';
	import { hasGameDataDecisions } from '#lib/ai/chat/message-queries.ts';
	import MetadataPanel from '#lib/components/MetadataPanel.svelte';
	import {
		deleteLastWorldBuilderExchange,
		exitWorldBuilderMode,
		getError as getWorldBuilderError,
		getGameResumeInterview,
		getHasInterviewMessages,
		getIsActive as getIsWorldBuilderActive,
		getIsCompilingWorld,
		getIsNextActInterview,
		getIsStreaming as getIsWorldBuilderStreaming,
		getMessages as getWorldBuilderMessages,
		getActPlotInterview,
		getRequirementsLoadError,
		getRequirementsLoaded,
		getRequirementsOperationPending,
		getStoryName as getWorldBuilderStoryName,
		getReadyToCreate,
		regenerateLastWorldBuilderResponse,
		retryRequirementsLoad,
		sendWorldBuilderMessage,
		stopStreaming as stopWorldBuilderStreaming,
		type WorldBuilderMessage,
		getWbPhase,
	} from '#lib/features/world-builder/world-builder.svelte.ts';
	import {
		getIsCreatingStory,
		getCreateStoryError,
		setError as setCreateStoryError,
		cancelCreateStoryOptions,
		handleCreateStoryImmediate,
		handleCreateActPlotInterview,
		handleStartFromWorldBuilder,
		handleStartGameAfterInterview,
		handleStartGameFromEmptyChat,
		handleDiscussPlotFromEmptyChat,
	} from '#lib/features/world-builder/story-creation.svelte.ts';
	import {
		getIsForking,
		getForkChoiceIndex,
		handleFork,
		handleForkDirect,
		handleForkWithInterview,
		cancelForkChoice,
	} from '#lib/features/fork-controller.svelte.ts';
	import { getRegenerateChoiceIndex, handleRegenerateChoice, cancelRegenerateChoice } from '#lib/features/regenerate-controller.svelte.ts';
	import {
		getEditingIsTemplated,
		isEditingMessage,
		shouldShowStreamingCursor,
		startEditMessage,
		cancelEdit,
		saveEditMainChatMessage,
		saveEditWorldBuilderMessage,
	} from '#lib/features/message-editor.svelte.ts';
	import {
		adjustParagraphSelection,
		detectSelectionSection,
		getSelectionWithin,
		mobileBlockSelectionAt,
		type MobileBlockSelection,
		type SelectionSection,
	} from '#lib/features/ask-about-this/selection.ts';
	import { getAskSessions, openRecentAskDialog } from '#lib/features/ask-about-this/ask-dialog-state.svelte.ts';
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
		getPausedReliveSession,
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
		resumeReliveSession,
		retryReliveAction,
		returnFromPreviewToRelive,
		setReliveInputDraft,
		setReliveTurnDirectorNote,
		startReliveSession,
		stopReliveGeneration,
		submitReliveResponse,
	} from '#lib/features/relive/relive.svelte.ts';
	import { getActiveActLineId, getActiveDirectorNotes, getActiveStory, getIsSelectingStory } from '#lib/stores/stories.svelte.ts';
	import {
		settings,
		getSettings,
		updateSettings,
		isDirectorModeEnabled,
		isPlotPlannerEnabled,
		getTTSVoiceByLocale,
		getTTSSpeed,
	} from '#lib/stores/settings.svelte.ts';
	import { isTTSSupportedLocale } from '#lib/kokoro/locale-mapping.ts';
	import { ttsPlayer } from '#lib/kokoro/player.svelte.ts';
	import { buildTTSPassage } from '#lib/kokoro/passage.ts';
	import type { ReliveTurn } from '#lib/db/relive-sessions.ts';
	import {
		buildReliveTurnTTSPassage,
		getReliveTurnTtsId,
		parseReliveTurnTtsId,
		shouldStopReliveTurnTts,
	} from '#lib/features/relive/relive-tts.ts';
	import MarkdownContent from '#lib/components/MarkdownContent.svelte';
	import ChatControls from '#lib/components/ChatControls.svelte';
	import DirectorNotesPanel from '#lib/components/DirectorNotesPanel.svelte';
	import WorldBuilderControls from '#lib/components/WorldBuilderControls.svelte';
	import { hasTemplateMetadata, renderTemplate } from '#lib/ai/template-renderer.ts';
	import { loadStoryMessageTemplate, loadStoryMessageTemplateForStory } from '#lib/fs/view-templates.ts';
	import { actPlotExists as actPlotExistsHelper } from '#lib/ai/act-plot/index.ts';
	import { getActLine } from '#lib/db/act-lines.ts';

	import { t } from '#lib/i18n/index.ts';

	import ScrollToFAB from '#lib/components/ScrollToFAB.svelte';
	import MobileInputSheet from '#lib/components/MobileInputSheet.svelte';
	import ChoicesSheet from '#lib/components/ChoicesSheet.svelte';
	import PhaseStrip from '#lib/components/chat/PhaseStrip.svelte';
	import WorldBuilderPhaseStrip from '#lib/components/chat/WorldBuilderPhaseStrip.svelte';
	import SelectionActionMenu from '#lib/components/chat/SelectionActionMenu.svelte';
	import SelectionActionSheet from '#lib/components/chat/SelectionActionSheet.svelte';
	import { openContext, openPhaseDialog } from '#lib/components/chat/phase-dialog-state.svelte.ts';
	import { openWorldBuilderDialog } from '#lib/components/chat/world-builder-dialog-state.svelte.ts';
	import { getAvailableContexts, refreshAvailableContexts } from '#lib/features/context-availability.svelte.ts';
	import RightPanelShell from '#lib/components/chat/RightPanelShell.svelte';
	import DecisionChoicesList from '#lib/components/chat/DecisionChoicesList.svelte';
	import MessageActions from '#lib/components/chat/MessageActions.svelte';
	import ReadAloudButton from '#lib/components/chat/ReadAloudButton.svelte';
	import ForkChoicePanel from '#lib/components/chat/ForkChoicePanel.svelte';
	import RegenerateChoicePanel from '#lib/components/chat/RegenerateChoicePanel.svelte';
	import MessageEditForm from '#lib/components/chat/MessageEditForm.svelte';
	import ReliveHeader from '#lib/components/relive/ReliveHeader.svelte';
	import ReliveMessageList from '#lib/components/relive/ReliveMessageList.svelte';
	import ReliveOriginalScenePanel from '#lib/components/relive/ReliveOriginalScenePanel.svelte';
	import RelivePreviewPanel from '#lib/components/relive/RelivePreviewPanel.svelte';
	import ReliveTurnDirectorNotePanel from '#lib/components/relive/ReliveTurnDirectorNotePanel.svelte';
	import Icon from '#lib/components/ui/Icon.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import { mobileNav, mobileFeatures } from '#lib/stores/mobile-nav.svelte.ts';
	import { scrollToBottom } from '#lib/utils/scroll.ts';
	import { setupScrollObservers, handleStreamEndScroll } from '#lib/features/auto-scroller.svelte.ts';
	import { handleContinueToNextAct, handleEndStory } from '#lib/features/act-transition.svelte.ts';
	import { toaster } from '#lib/stores/toaster.svelte.ts';
	import type { VoiceId } from '#lib/kokoro/kokoro-hiyori/index.ts';

	let input = $state('');
	let chatContainer = $state<HTMLDivElement | null>(null);
	let wbChatContainer = $state<HTMLDivElement | null>(null);
	let copiedId = $state<string | null>(null);
	// eslint-disable-next-line svelte/prefer-writable-derived -- wasChatStreaming depends on its own previous value (stateful observer)
	let wasChatStreaming = $state(false);
	// eslint-disable-next-line svelte/prefer-writable-derived -- wasWbStreaming depends on its own previous value (stateful observer)
	let wasWbStreaming = $state(false);
	let lastMessageIdx = $derived(getMessages().findLastIndex((m: UIMessage) => m.role === 'assistant'));
	let currentGameData = $derived(getCurrentGameData());
	let currentDecisions = $derived(currentGameData?.decisions ?? []);
	let currentActivePlotThreads = $derived(currentGameData?.activePlotThreads ?? []);
	let currentDecisionContext = $derived(currentGameData?.decisionContext ?? null);
	let decisionsUnavailable = $derived(
		lastMessageIdx >= 0 && !hasGameDataDecisions(currentGameData) && !getIsBusy() && !getActEnded() && !getStoryConcluded()
	);
	let characterNames = $derived(getCharacterNames());
	let storyMessageTemplate = $state<string>('');
	let hasActPlot = $state(false);
	let showOriginalScene = $state(false);
	let isApplyingRelive = $state(false);
	let confirmingDiscardPaused = $state(false);
	let wasReliveActive = false;
	let reliveTextarea = $state<HTMLTextAreaElement | null>(null);
	let selectionMenu = $state<{
		x: number;
		y: number;
		selectionBottom: number;
		minX: number;
		maxX: number;
		minY: number;
		maxY: number;
		messageId: string;
		messageIndex: number;
		excerpt: string;
		section: SelectionSection;
		isLatestEligibleScene: boolean;
	} | null>(null);
	let mobileBlockSelection = $state<MobileBlockSelection | null>(null);
	let mobileSelectionMessageId = $state<string | null>(null);
	let mobileSelectionMessageIndex = $state<number | null>(null);
	let askSessionCount = $derived(getAskSessions().length);
	let reliveOriginalScene = $derived(getReliveOriginalScene());
	let reliveStatus = $derived(getReliveStatus());
	let isReliveStreaming = $derived(getIsReliveStreaming());
	let reliveDirectorNotesCount = $derived(
		isDirectorModeEnabled() && reliveStatus === 'active' && getReliveTurnDirectorNote().trim().length > 0 ? 1 : 0
	);
	let canSubmitReliveInput = $derived(getCanSubmitReliveResponse());
	let reliveCompiledOutput = $derived(getReliveCompiledOutput());
	let reliveChoices = $derived(getReliveCurrentChoices());
	let pausedReliveSession = $derived.by(() => {
		const session = getPausedReliveSession();
		const actLineId = getActiveActLineId();
		return session && actLineId && session.actLineId === actLineId ? session : null;
	});
	let isLatestReliveEligible = $derived.by(() => {
		if (getIsReliveActive() || getIsWorldBuilderActive()) return false;
		if (getIsBusy() || getIsStreaming() || getActEnded() || getStoryConcluded()) return false;
		const messages = getMessages();
		if (lastMessageIdx < 0 || lastMessageIdx !== messages.length - 1) return false;
		const last = messages[lastMessageIdx];
		if (!last || last.role !== 'assistant') return false;
		if (lastMessageIdx > 0 && messages[lastMessageIdx - 1]?.role !== 'user') return false;
		return true;
	});
	let canExpandPrev = $derived(
		mobileBlockSelection !== null && mobileBlockSelection.section === 'narrative' && mobileBlockSelection.startIndex > 0
	);
	let canShrinkStart = $derived(
		mobileBlockSelection !== null &&
			mobileBlockSelection.section === 'narrative' &&
			mobileBlockSelection.startIndex < mobileBlockSelection.pivotIndex
	);
	let canExpandNext = $derived(
		mobileBlockSelection !== null &&
			mobileBlockSelection.section === 'narrative' &&
			mobileBlockSelection.endIndex < mobileBlockSelection.blocks.length - 1
	);
	let canShrinkEnd = $derived(
		mobileBlockSelection !== null &&
			mobileBlockSelection.section === 'narrative' &&
			mobileBlockSelection.endIndex > mobileBlockSelection.pivotIndex
	);

	const SELECTION_MENU_MARGIN = 8;

	function dismissSelectionMenu(): void {
		selectionMenu = null;
		window.getSelection()?.removeAllRanges();
	}

	function handleStoryMouseUp(e: MouseEvent, message: UIMessage, messageIndex: number): void {
		if (e.button !== 0) return;
		if (mobileFeatures.isPhone || getIsBusy()) return;
		const container = e.currentTarget as HTMLElement;
		const captured = getSelectionWithin(container);
		const selection = window.getSelection();
		const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
		const scrollParent = chatContainer;
		if (!captured || !range || !scrollParent) {
			selectionMenu = null;
			return;
		}
		const section = detectSelectionSection(container, range);
		const parentRect = scrollParent.getBoundingClientRect();
		const minX = scrollParent.scrollLeft + SELECTION_MENU_MARGIN;
		const maxX = scrollParent.scrollLeft + scrollParent.clientWidth - SELECTION_MENU_MARGIN;
		const anchorX = captured.rect.x + captured.rect.width / 2 - parentRect.left + scrollParent.scrollLeft;
		const selectionTop = captured.rect.y - parentRect.top + scrollParent.scrollTop;
		const selectionBottom = selectionTop + captured.rect.height;
		const minY = scrollParent.scrollTop + SELECTION_MENU_MARGIN;
		const maxY = scrollParent.scrollTop + scrollParent.clientHeight - SELECTION_MENU_MARGIN;
		selectionMenu = {
			x: anchorX,
			y: selectionTop,
			selectionBottom,
			minX,
			maxX,
			minY,
			maxY,
			messageId: message.id,
			messageIndex,
			excerpt: captured.text,
			section,
			isLatestEligibleScene: isLatestReliveEligible && messageIndex === lastMessageIdx,
		};
	}

	function clearSentenceHighlight(): void {
		if (window.CSS?.highlights) window.CSS.highlights.delete('ask-sentence');
	}

	function applyMobileSelectionHighlight(range: Range): void {
		if (!window.CSS?.highlights) return;
		const HighlightCtor = (window as unknown as { Highlight?: new (range: Range) => unknown }).Highlight;
		if (!HighlightCtor) {
			clearSentenceHighlight();
			return;
		}
		window.CSS.highlights.set('ask-sentence', new HighlightCtor(range) as never);
	}

	function handleStoryTap(e: MouseEvent, message: UIMessage, messageIndex: number): void {
		if (!mobileFeatures.isPhone || getIsBusy()) return;
		const container = e.currentTarget as HTMLElement;
		const found = mobileBlockSelectionAt(container, e.target);
		if (!found) return;
		mobileBlockSelection = found;
		mobileSelectionMessageId = message.id;
		mobileSelectionMessageIndex = messageIndex;
		applyMobileSelectionHighlight(found.range);
	}

	function adjustMobileSelection(edge: 'start' | 'end', delta: -1 | 1): void {
		if (!mobileBlockSelection) return;
		const next = adjustParagraphSelection(mobileBlockSelection, edge, delta);
		if (next === mobileBlockSelection) return;
		mobileBlockSelection = next;
		applyMobileSelectionHighlight(next.range);
	}

	function closeMobileSelection(): void {
		clearSentenceHighlight();
		mobileBlockSelection = null;
		mobileSelectionMessageId = null;
		mobileSelectionMessageIndex = null;
	}

	function startReliveWithMessage(message: UIMessage, quotedExcerpt: string | null): void {
		const actLineId = getActiveActLineId();
		const story = getActiveStory();
		if (!actLineId || !story || getIsBusy()) return;
		showOriginalScene = false;
		void startReliveSession({ actLineId, storyId: story.id, message, quotedExcerpt });
	}

	function handleStartReliveFromSelection(excerpt: string): void {
		if (!isLatestReliveEligible) return;
		const messages = getMessages();
		const message = messages[messages.length - 1];
		if (!message || message.role !== 'assistant') return;
		startReliveWithMessage(message, excerpt);
	}

	function handleStartReliveFromRegenerate(message: UIMessage): void {
		if (!isLatestReliveEligible) return;
		cancelRegenerateChoice();
		startReliveWithMessage(message, null);
	}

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

	async function handleResumeRelive(): Promise<void> {
		const actLineId = getActiveActLineId();
		if (!actLineId || getIsBusy()) return;
		confirmingDiscardPaused = false;
		showOriginalScene = false;
		await resumeReliveSession(actLineId);
	}

	async function handleDiscardPausedRelive(): Promise<void> {
		const actLineId = getActiveActLineId();
		if (!actLineId || getIsBusy()) return;
		confirmingDiscardPaused = false;
		await discardReliveSession(actLineId);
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

	$effect(() => {
		if (!selectionMenu) return;
		const onDown = () => dismissSelectionMenu();
		const onKey = (e: KeyboardEvent) => e.key === 'Escape' && dismissSelectionMenu();
		window.addEventListener('mousedown', onDown);
		window.addEventListener('keydown', onKey);
		return () => {
			window.removeEventListener('mousedown', onDown);
			window.removeEventListener('keydown', onKey);
		};
	});

	$effect(() => {
		return () => clearSentenceHighlight();
	});

	$effect(() => {
		const actLineId = getActiveActLineId();
		const reliveActive = getIsReliveActive();
		const worldBuilderActive = getIsWorldBuilderActive();
		const isPhone = mobileFeatures.isPhone;
		const busy = getIsBusy();
		const activeTab = mobileNav.activeTab;
		const inputSheetOpen = mobileNav.inputSheetOpen;
		const isInteractiveMainChat =
			Boolean(actLineId) && !reliveActive && !worldBuilderActive && !busy && (!isPhone || (activeTab === 'chat' && !inputSheetOpen));
		if (isInteractiveMainChat) return;
		clearSentenceHighlight();
		mobileBlockSelection = null;
		mobileSelectionMessageId = null;
		mobileSelectionMessageIndex = null;
		selectionMenu = null;
	});

	$effect(() => {
		if (getIsReliveActive() && reliveStatus !== 'active') {
			mobileNav.inputSheetOpen = false;
			mobileNav.activeTab = 'chat';
		}
	});

	$effect(() => {
		const reliveActive = getIsReliveActive();
		const enteredRelive = !wasReliveActive && reliveActive;
		wasReliveActive = reliveActive;
		if (!enteredRelive) return;
		untrack(() => {
			if (ttsPlayer.playingMessageId && !parseReliveTurnTtsId(ttsPlayer.playingMessageId)) {
				ttsPlayer.stop();
			}
			if (!mobileFeatures.isPhone && getSettings().rightPanelCollapsed) {
				void updateSettings({ rightPanelCollapsed: false });
			}
		});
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
		void getActiveActLineId();
		void pausedReliveSession;
		confirmingDiscardPaused = false;
	});

	$effect(() => {
		const currentTtsVoice = getCurrentTtsVoice();
		if (!currentTtsVoice && ttsPlayer.playingMessageId) {
			ttsPlayer.stop();
		}
	});

	// Sync choices badge count for mobile bottom nav
	$effect(() => {
		mobileNav.choicesCount = getIsReliveActive() ? getReliveCurrentChoices().length : currentDecisions.length;
	});

	// All three inputs are synchronous reads so the effect tracks them; the async lookup inside
	// refreshAvailableContexts happens after an await and is deliberately not tracked.
	$effect(() => {
		const actLineId = getActiveActLineId();
		const plannerEnabled = isPlotPlannerEnabled();
		const hasScenePlots = getMessages().some((m) => m.scenePlot);
		void refreshAvailableContexts(actLineId, plannerEnabled, hasScenePlots);
	});

	$effect(() => {
		getActiveActLineId();
		const story = getActiveStory();
		let stale = false;
		const templatePromise = story ? loadStoryMessageTemplateForStory(story.id, story.name) : loadStoryMessageTemplate();
		templatePromise
			.then((loadedTemplate) => {
				if (!stale) storyMessageTemplate = loadedTemplate;
			})
			.catch(() => {});
		return () => {
			stale = true;
		};
	});

	// Recompute act-plot existence for the active act line whenever the act line
	// changes or the World Builder mode is entered/exited. Drives the backup hint
	// shown alongside the "Discuss about the plot" button on the empty-chat screen.
	$effect(() => {
		const actLineId = getActiveActLineId();
		const wbActive = getIsWorldBuilderActive();
		const creating = getIsCreatingStory();
		const msgCount = getMessages().length;
		const story = getActiveStory();
		if (creating) return;
		if (!actLineId || wbActive || msgCount > 0 || !story) {
			hasActPlot = false;
			return;
		}
		let stale = false;
		void (async () => {
			try {
				const actLine = await getActLine(actLineId);
				if (!actLine || stale) {
					if (!stale) hasActPlot = false;
					return;
				}
				const exists = await actPlotExistsHelper(story, actLine);
				if (!stale) hasActPlot = exists;
			} catch {
				if (!stale) hasActPlot = false;
			}
		})();
		return () => {
			stale = true;
		};
	});

	// Clear stale story-creation errors when the active act line changes outside World Builder.
	$effect(() => {
		void getActiveActLineId();
		if (!untrack(() => getIsWorldBuilderActive())) {
			setCreateStoryError(null);
		}
	});

	function handleExitWorldBuilder() {
		setCreateStoryError(null);
		exitWorldBuilderMode();
	}
	let lastWbMessageIdx = $derived(getWorldBuilderMessages().findLastIndex((m: WorldBuilderMessage) => m.role === 'assistant'));

	let updateWorldCardChecked = $state(false);
	let useDetailedContextChecked = $state(false);
	let worldBuilderStoryNameDraft = $state('');
	let worldBuilderStoryLocaleDraft = $state(settings.locale || 'en');

	let forkPlotMode = $state<'guidance' | 'phaseEvent' | null>(null);
	const wbShowPreStartBar = $derived(
		!getReadyToCreate() &&
			!getActPlotInterview() &&
			!(getIsCompilingWorld() || getIsWorldBuilderStreaming()) &&
			getWbPhase() === 'post-template'
	);

	const wbHideMobileInput = $derived(
		(getReadyToCreate() || (getActPlotInterview() && !getIsWorldBuilderStreaming())) && !wbShowPreStartBar
	);

	async function handleCopy(messageId: string, content: string) {
		try {
			await navigator.clipboard.writeText(content);
			copiedId = messageId;
			setTimeout(() => {
				copiedId = null;
			}, 1500);
			toaster.success({ title: t('chat.copied') });
		} catch {
			toaster.error({ title: t('chat.copyFailed') });
		}
	}

	function getCurrentTtsVoice(): VoiceId | null {
		return getTTSVoiceByLocale(getActiveStory()?.locale ?? settings.locale);
	}

	function playTTSPassage(passage: string, playbackId: string): void {
		if (!passage) return;
		const voice = getCurrentTtsVoice();
		if (!voice) return;
		ttsPlayer.play(passage, playbackId, voice, getTTSSpeed());
	}

	function handleTTS(message: UIMessage): void {
		playTTSPassage(buildTTSPassage(message.variables, message.content), message.id);
	}

	function handleReliveTurnTTS(turn: ReliveTurn): void {
		playTTSPassage(buildReliveTurnTTSPassage(turn), getReliveTurnTtsId(turn.id));
	}

	const ttsVisible = $derived(isTTSSupportedLocale(getActiveStory()?.locale));
	const ttsHasVoice = $derived(Boolean(getCurrentTtsVoice()));
	const playingReliveTurnId = $derived(parseReliveTurnTtsId(ttsPlayer.playingMessageId));

	async function handleRegenerate(messageId: string) {
		const actLineId = getActiveActLineId();
		if (!actLineId || getIsBusy()) return;
		await regenerateLastResponse(actLineId, messageId);
	}

	async function handleRegenerateWithDirection(messageId: string, direction: string) {
		const actLineId = getActiveActLineId();
		if (!actLineId || getIsBusy()) return;
		await regenerateLastResponse(actLineId, messageId, direction);
	}

	function openRegenerateChoice(messageIndex: number) {
		cancelForkChoice(() => {
			forkPlotMode = null;
		});
		handleRegenerateChoice(messageIndex);
	}

	function openForkChoice(messageIndex: number) {
		cancelRegenerateChoice();
		handleFork(messageIndex);
	}

	async function handleDelete() {
		const actLineId = getActiveActLineId();
		if (!actLineId || getIsBusy()) return;
		try {
			if (await deleteLastExchange(actLineId)) {
				toaster.success({ title: t('chat.deleteSuccess') });
			} else {
				toaster.error({ title: t('chat.deleteFailed') });
			}
		} catch {
			toaster.error({ title: t('chat.deleteFailed') });
		}
	}

	async function handleDeleteOrphanedUserMessages() {
		const actLineId = getActiveActLineId();
		if (!actLineId || getIsBusy()) return;
		try {
			await deleteOrphanedUserMessages(actLineId);
			toaster.success({ title: t('chat.deleteSuccess') });
		} catch {
			toaster.error({ title: t('chat.deleteFailed') });
		}
	}

	async function handleWorldBuilderRegenerate() {
		if (getIsWorldBuilderStreaming() || getRequirementsOperationPending()) return;
		await regenerateLastWorldBuilderResponse();
	}

	async function handleWorldBuilderDelete() {
		if (getIsWorldBuilderStreaming()) return;
		try {
			await deleteLastWorldBuilderExchange();
			toaster.success({ title: t('chat.deleteSuccess') });
		} catch {
			toaster.error({ title: t('chat.deleteFailed') });
		}
	}

	function handleSubmit() {
		const text = input.trim();
		if (
			!text ||
			getIsBusy() ||
			getIsWorldBuilderStreaming() ||
			getRequirementsOperationPending() ||
			(getActPlotInterview() && !getRequirementsLoaded())
		)
			return;

		if (getIsWorldBuilderActive()) {
			input = '';
			sendWorldBuilderMessage(text);
			return;
		}

		const actLineId = getActiveActLineId();
		if (!actLineId) return;
		input = '';
		sendMessage(actLineId, text);
	}

	function handleKeydown(e: KeyboardEvent) {
		// On phones, Enter inserts a newline instead of sending; use the Send button.
		if (mobileFeatures.isPhone) return;
		if (e.key === 'Enter' && !e.shiftKey) {
			e.preventDefault();
			handleSubmit();
		}
	}

	function handleGlobalKeydown(e: KeyboardEvent) {
		if (e.key === 'End') {
			const container = getIsWorldBuilderActive() ? wbChatContainer : chatContainer;
			if (container) {
				e.preventDefault();
				scrollToBottom(container);
			}
		}
	}

	function handleDecisionClick(decision: string) {
		if (getIsBusy()) return;
		const actLineId = getActiveActLineId();
		if (!actLineId) return;
		sendMessage(actLineId, decision);
	}

	function handleAppendDecision(decision: string) {
		if (getIsBusy()) return;
		const current = input.trim();
		input = current ? `${current}\n${decision}` : decision;
		if (mobileFeatures.isPhone) {
			mobileNav.activeTab = 'chat';
			mobileNav.inputSheetOpen = true;
		}
	}

	$effect(() => {
		if (!chatContainer) return;
		return setupScrollObservers(chatContainer);
	});

	$effect(() => {
		if (!wbChatContainer) return;
		return setupScrollObservers(wbChatContainer);
	});

	$effect(() => {
		wasChatStreaming = handleStreamEndScroll(chatContainer, wasChatStreaming, getIsStreaming());
	});

	$effect(() => {
		wasWbStreaming = handleStreamEndScroll(wbChatContainer, wasWbStreaming, getIsWorldBuilderStreaming());
	});
</script>

<svelte:window onkeydown={handleGlobalKeydown} />

<div class="flex-1 flex flex-col lg:flex-row min-h-0">
	{#if getIsSelectingStory()}
		<div class="flex-1 flex items-center justify-center">
			<div class="text-center space-y-3">
				<div class="text-surface-500 animate-pulse">{t('chat.loadingStory')}</div>
			</div>
		</div>
	{:else if getIsWorldBuilderActive()}
		<!-- World builder mode -->
		<div class="flex-1 flex flex-col min-h-0 min-w-0">
			<!-- Chat messages area -->
			<div bind:this={wbChatContainer} class="flex-1 overflow-y-auto p-3 md:p-4 lg:p-6 min-w-0">
				<div class="px-2 md:px-4 lg:px-8 space-y-3 md:space-y-4">
					<div class="text-center py-4">
						<h2 class="h2 font-display text-surface-700-300 mb-2">{t('chat.worldBuilder')}</h2>
						<p class="text-xs text-surface-500">{t('chat.worldBuilderPrompt')}</p>
					</div>

					{#each getWorldBuilderMessages() as message, i (message.id)}
						{#if message.role === 'user'}
							<div class="flex justify-end">
								<div class="max-w-[90%] md:max-w-[80%] min-w-0 rounded-(--radius-container) bg-primary-100-900 p-3 md:p-5">
									{#if isEditingMessage(message.id)}
										<MessageEditForm
											mode="wb-user"
											messageId={message.id}
											initial={{ content: message.content }}
											onsave={(data) => saveEditWorldBuilderMessage(message, data)}
											oncancel={cancelEdit}
										/>
									{:else}
										<div class="leading-relaxed text-primary-900-100">
											<MarkdownContent content={message.content} />
										</div>
									{/if}
									{#if !getIsWorldBuilderStreaming() && !isEditingMessage(message.id)}
										<div class="flex gap-2 mt-3 pt-3 border-t border-primary-200-800">
											<button
												class="flex items-center gap-1 text-xs text-primary-400-500 hover:text-primary-700-300 transition-colors"
												title="Edit message"
												onclick={() => startEditMessage(message, false)}
											>
												<Icon name="edit" class="w-3.5 h-3.5" />
												{t('chat.edit')}
											</button>
											<button
												class="flex items-center gap-1 text-xs text-primary-400-500 hover:text-primary-700-300 transition-colors"
												title="Copy message"
												onclick={() => handleCopy(message.id, message.content)}
											>
												<Icon name="copy" class="w-3.5 h-3.5" />
												{copiedId === message.id ? t('chat.copied') : t('chat.copy')}
											</button>
										</div>
									{/if}
								</div>
							</div>
						{:else}
							<div class="rounded-(--radius-container) bg-surface-50-950 p-3 md:p-5 shadow-message border border-surface-200-800">
								<WorldBuilderPhaseStrip
									{message}
									streaming={getIsWorldBuilderStreaming() && message.status === 'streaming' && message === getWorldBuilderMessages().at(-1)}
									onOpen={(selection) => openWorldBuilderDialog(message.id, selection)}
								/>
								{#if isEditingMessage(message.id)}
									<MessageEditForm
										mode="wb-assistant"
										messageId={message.id}
										initial={{ content: message.content }}
										onsave={(data) => saveEditWorldBuilderMessage(message, data)}
										oncancel={cancelEdit}
									/>
								{:else if message.content}
									<div class="leading-relaxed text-surface-800-200">
										<MarkdownContent content={message.content} {characterNames} />
									</div>
								{/if}
								{#if getIsWorldBuilderStreaming() && message === getWorldBuilderMessages().at(-1)}
									<span
										data-streaming-cursor
										class="inline-block w-2 h-5 bg-primary-500 animate-pulse rounded-sm {message.content ? 'mt-2' : ''}"
									></span>
								{/if}
								{#if !getIsWorldBuilderStreaming() && message.content && !isEditingMessage(message.id)}
									<div class="flex gap-2 mt-2 md:mt-3 pt-2 md:pt-3 border-t border-surface-200-800">
										<button
											class="flex items-center gap-1 text-xs text-surface-400-500 hover:text-surface-700-300 transition-colors"
											title="Edit message"
											onclick={() => startEditMessage(message, false)}
										>
											<Icon name="edit" class="w-3.5 h-3.5" />
											{t('chat.edit')}
										</button>
										<button
											class="flex items-center gap-1 text-xs text-surface-400-500 hover:text-surface-700-300 transition-colors"
											title="Copy message"
											onclick={() => handleCopy(message.id, message.content)}
										>
											<Icon name="copy" class="w-3.5 h-3.5" />
											{copiedId === message.id ? t('chat.copied') : t('chat.copy')}
										</button>
										{#if i === lastWbMessageIdx}
											<button
												class="flex items-center gap-1 text-xs text-surface-400-500 hover:text-surface-700-300 transition-colors"
												title="Regenerate response"
												disabled={getRequirementsOperationPending()}
												onclick={handleWorldBuilderRegenerate}
											>
												<Icon name="regenerate" class="w-3.5 h-3.5" />
												{t('chat.regenerate')}
											</button>
											<button
												class="flex items-center gap-1 text-xs text-surface-400-500 hover:text-error-500 transition-colors"
												title="Delete last exchange"
												onclick={handleWorldBuilderDelete}
											>
												<Icon name="trash" class="w-3.5 h-3.5" />
												{t('chat.delete')}
											</button>
										{/if}
									</div>
								{/if}
							</div>
						{/if}
					{/each}
				</div>
			</div>

			<ScrollToFAB chatContainer={wbChatContainer} />

			<!-- Pinned control section: desktop always, mobile when controls or pre-start bar needed -->
			<div class="{wbShowPreStartBar || wbHideMobileInput ? 'block' : 'hidden'} md:block">
				<WorldBuilderControls
					isReadyToStart={getReadyToCreate()}
					isCompiling={getIsCompilingWorld() || getIsWorldBuilderStreaming()}
					storyName={getWorldBuilderStoryName()}
					bind:storyNameDraft={worldBuilderStoryNameDraft}
					bind:storyLocaleDraft={worldBuilderStoryLocaleDraft}
					isCreatingStory={getIsCreatingStory()}
					createStoryError={getCreateStoryError()}
					worldBuilderError={getWorldBuilderError()}
					requirementsLoadError={getRequirementsLoadError()}
					requirementsOperationPending={getRequirementsOperationPending()}
					onRetryRequirements={() => void retryRequirementsLoad()}
					isInterviewMode={getActPlotInterview()}
					isGameResumeMode={getGameResumeInterview()}
					hasInterviewMessages={getHasInterviewMessages()}
					isStreaming={getIsWorldBuilderStreaming()}
					isPreTemplatePhase={getWbPhase() === 'pre-template'}
					showUpdateWorldCardOption={getIsNextActInterview()}
					bind:updateWorldCard={updateWorldCardChecked}
					bind:useDetailedContext={useDetailedContextChecked}
					onStart={() => handleStartFromWorldBuilder(worldBuilderStoryNameDraft, worldBuilderStoryLocaleDraft)}
					onStartImmediate={() => handleCreateStoryImmediate()}
					onStartInterview={() => {
						updateWorldCardChecked = false;
						useDetailedContextChecked = false;
						handleCreateActPlotInterview();
					}}
					onStartGame={handleStartGameAfterInterview}
					onCancel={handleExitWorldBuilder}
					onDismissOptions={cancelCreateStoryOptions}
					onRetry={getReadyToCreate()
						? () => handleCreateStoryImmediate()
						: () => handleStartFromWorldBuilder(worldBuilderStoryNameDraft, worldBuilderStoryLocaleDraft)}
					chatContainer={wbChatContainer}
				/>
			</div>
		</div>

		<!-- Right-side input panel (accordion bar at XS/SM, full-height at lg+) -->
		<RightPanelShell label={t('chat.worldBuilder')} mobileHidden={false}>
			{#snippet headerExtra()}
				<button class="text-xs text-surface-500 hover:text-error-500 transition-colors" type="button" onclick={handleExitWorldBuilder}>
					{t('chat.exit')}
				</button>
			{/snippet}

			<textarea
				class="input flex-1 resize-none text-sm leading-relaxed"
				placeholder={t('chat.worldBuilderPlaceholder')}
				aria-label="World builder input"
				bind:value={input}
				onkeydown={handleKeydown}
				disabled={getIsWorldBuilderStreaming() ||
					getRequirementsOperationPending() ||
					(getReadyToCreate() && !getActPlotInterview()) ||
					(getActPlotInterview() && !getRequirementsLoaded())}></textarea>

			<div class="mt-3">
				{#if getIsWorldBuilderStreaming()}
					<Button variant="filled-error" fullWidth onclick={stopWorldBuilderStreaming}>{t('chat.stop')}</Button>
				{:else if !getReadyToCreate() || getActPlotInterview()}
					<button
						class="btn preset-filled-primary-500 w-full"
						type="button"
						disabled={getIsWorldBuilderStreaming() ||
							getRequirementsOperationPending() ||
							(getActPlotInterview() && !getRequirementsLoaded())}
						onclick={handleSubmit}
					>
						{t('chat.send')}
					</button>
				{/if}
			</div>
		</RightPanelShell>
	{:else if getIsReliveActive()}
		<!-- Relive mode -->
		<div class="flex-1 flex flex-col min-h-0 min-w-0">
			<ReliveHeader
				sceneTitle={reliveOriginalScene?.sceneTitle ?? ''}
				status={reliveStatus}
				isStreaming={getIsReliveStreaming()}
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
					canContinueReliving={true}
					error={getReliveError()}
					onApply={handleApplyRelive}
					onRegenerateCompile={() => void regenerateCompilation()}
					onContinueReliving={() => void returnFromPreviewToRelive()}
					onDiscard={handleDiscardRelive}
				/>
			{:else}
				<ReliveMessageList
					turns={getReliveTurns()}
					isStreaming={getIsReliveStreaming()}
					streamingText={getReliveStreamingText()}
					streamingReasoning={getReliveStreamingReasoning()}
					status={reliveStatus}
					error={getReliveError()}
					{characterNames}
					canManageLastTurn={getCanManageLastReliveTurn()}
					onRegenerateLastTurn={() => void regenerateLastReliveTurn()}
					onDeleteLastTurn={() => void deleteLastReliveTurn()}
					onRetry={() => void retryReliveAction()}
					onReturnToRelive={returnFromPreviewToRelive}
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
					<ReliveOriginalScenePanel
						originalScene={reliveOriginalScene}
						quotedExcerpt={getReliveQuotedExcerpt()}
						{characterNames}
						onClose={() => (showOriginalScene = false)}
					/>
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
						{#if getIsReliveStreaming()}
							<Button variant="filled-error" fullWidth onclick={stopReliveGeneration}>{t('chat.stop')}</Button>
						{:else if !canSubmitReliveInput}
							<Button fullWidth disabled>{t('chat.send')}</Button>
						{:else}
							<button
								class="btn preset-filled-primary-500 w-full"
								type="button"
								disabled={!getReliveInputDraft().trim()}
								onclick={handleReliveSubmit}
							>
								{t('chat.send')}
							</button>
						{/if}
					</div>
				</div>
			{/if}
		</RightPanelShell>

		{#if reliveStatus === 'active'}
			<ChoicesSheet
				decisions={reliveChoices}
				activePlotThreads={[]}
				decisionContext={null}
				decisionsUnavailable={false}
				actEnded={false}
				storyConcluded={false}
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
				tabindex="-1"
				onkeydown={(e) => {
					if (e.key === 'Escape') showOriginalScene = false;
				}}
			>
				<ReliveOriginalScenePanel
					originalScene={reliveOriginalScene}
					quotedExcerpt={getReliveQuotedExcerpt()}
					{characterNames}
					onClose={() => (showOriginalScene = false)}
				/>
			</div>
		{/if}
	{:else if !getActiveActLineId()}
		<!-- Empty state — no act line selected -->
		<div class="flex-1 flex items-center justify-center">
			<div class="text-center space-y-3">
				<h2 class="h2 font-display text-surface-700-300">{t('chat.noActLineSelected')}</h2>
				<p class="text-surface-400-500 max-w-lg">{t('chat.emptyState')}</p>
			</div>
		</div>
	{:else}
		<!-- Middle column: scrollable chat + pinned controls -->
		<div class="relative flex-1 flex flex-col min-h-0 min-w-0">
			{#if pausedReliveSession}
				<div
					class="flex flex-wrap items-center gap-2 md:gap-3 border-b border-surface-200-800 bg-surface-100-900 px-3 py-2 md:px-4 shrink-0"
					role="status"
				>
					<Icon name="history" class="size-4 shrink-0 text-primary-600-400" aria-hidden="true" />
					<div class="min-w-0 flex-1">
						<p class="text-xs font-medium text-surface-700-300">{t('chat.relive.resume.title')}</p>
						<p class="truncate text-xs text-surface-500">
							{pausedReliveSession.originalScene.sceneTitle || t('chat.relive.originalScene.untitled')}
						</p>
					</div>
					<div class="flex items-center gap-1.5">
						{#if confirmingDiscardPaused}
							<button
								type="button"
								class="btn btn-sm preset-filled-error-500 min-h-10 md:min-h-8 gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
								disabled={getIsBusy()}
								onclick={handleDiscardPausedRelive}
							>
								<Icon name="trash" class="size-3.5" aria-hidden="true" />
								{t('chat.relive.resume.confirmDiscard')}
							</button>
							<button
								type="button"
								class="btn btn-sm preset-tonal min-h-10 md:min-h-8 gap-1.5"
								onclick={() => (confirmingDiscardPaused = false)}
							>
								{t('chat.relive.resume.cancel')}
							</button>
						{:else}
							<button
								type="button"
								class="btn btn-sm preset-filled-primary-500 min-h-10 md:min-h-8 gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
								disabled={getIsBusy()}
								onclick={handleResumeRelive}
							>
								<Icon name="history" class="size-3.5" aria-hidden="true" />
								{t('chat.relive.resume.resume')}
							</button>
							<button
								type="button"
								class="btn btn-sm preset-tonal min-h-10 md:min-h-8 gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
								disabled={getIsBusy()}
								onclick={() => (confirmingDiscardPaused = true)}
							>
								<Icon name="trash" class="size-3.5" aria-hidden="true" />
								{t('chat.relive.resume.discard')}
							</button>
						{/if}
					</div>
				</div>
			{/if}
			{#if askSessionCount > 0}
				<div class="hidden md:flex items-center justify-end px-4 py-1.5 border-b border-surface-200-800 bg-surface-50-950/80 shrink-0">
					<button
						type="button"
						class="inline-flex items-center gap-1.5 rounded-full bg-surface-100-900 border border-surface-200-800 px-3 py-1 text-xs font-medium text-surface-700-300 hover:border-primary-500 hover:text-primary-600-400 transition-colors cursor-pointer"
						onclick={() => openRecentAskDialog()}
					>
						<Icon name="message-circle-question" class="size-3.5" />
						<span>{t('chat.ask.recentButton')}</span>
						<span
							class="inline-flex items-center justify-center min-w-5 rounded-full bg-primary-500/15 text-primary-700-300 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums"
						>
							{askSessionCount}
						</span>
					</button>
				</div>
			{/if}
			<!-- Chat messages area -->
			<div
				bind:this={chatContainer}
				class="flex-1 overflow-y-auto p-3 md:p-4 lg:p-6 min-w-0 relative"
				onscroll={() => (selectionMenu = null)}
			>
				<div class="px-2 md:px-4 lg:px-8 space-y-3 md:space-y-4">
					{#if getMessages().length === 0}
						<div class="flex flex-col items-center justify-center py-24 text-center gap-6">
							<div>
								<h2 class="h2 font-display text-surface-700-300 mb-3">{t('chat.beginAdventure')}</h2>
								<p class="text-surface-400-500 max-w-lg">{t('chat.emptyChat')}</p>
							</div>
							<div class="flex flex-wrap items-center justify-center gap-3">
								<button
									class="btn preset-filled-success-500"
									type="button"
									disabled={getIsCreatingStory()}
									onclick={() => {
										const id = getActiveActLineId();
										if (id) handleStartGameFromEmptyChat(id);
									}}
								>
									{#if getIsCreatingStory()}
										{t('chat.generating')}
									{:else}
										{t('chat.startGame')}
									{/if}
								</button>
								<button
									class="btn preset-filled-secondary-500"
									type="button"
									disabled={getIsCreatingStory()}
									onclick={() => {
										const id = getActiveActLineId();
										if (id) handleDiscussPlotFromEmptyChat(id);
									}}
								>
									{t('chat.discussPlot')}
								</button>
							</div>
							{#if hasActPlot}
								<p class="text-xs text-surface-400-500 max-w-lg">{t('chat.discussPlotBackupHint')}</p>
							{/if}
							{#if getCreateStoryError()}
								<div class="w-full max-w-lg rounded-(--radius-container) bg-error-100-900 p-4">
									<p class="text-sm text-error-700-300">{getCreateStoryError()}</p>
								</div>
							{/if}
						</div>
					{:else}
						{#each getMessages() as message, i (message.id)}
							{#if message.role === 'user'}
								<div class="flex justify-end">
									<div class="max-w-[90%] md:max-w-[80%] min-w-0 rounded-(--radius-container) bg-primary-100-900 p-3 md:p-5">
										<div class="leading-relaxed text-primary-900-100 min-w-0">
											<MarkdownContent content={message.content} />
										</div>
										{#if !getIsBusy()}
											<div class="flex gap-2 mt-3 pt-3 border-t border-primary-200-800">
												<button
													class="text-xs text-primary-400-500 hover:text-primary-700-300 transition-colors"
													title="Copy message"
													onclick={() => handleCopy(message.id, message.content)}
												>
													{copiedId === message.id ? t('chat.copied') : t('chat.copy')}
												</button>
												{#if i === getMessages().length - 1 && isUserMessage(message)}
													<button
														class="text-xs text-error-500 hover:text-error-700 transition-colors"
														title="Delete message"
														onclick={() => handleDeleteOrphanedUserMessages()}
													>
														{t('chat.delete')}
													</button>
												{/if}
											</div>
										{/if}
									</div>
								</div>
							{:else if shouldShowStreamingCursor(message)}
								<span data-streaming-cursor class="inline-block w-2 h-5 bg-primary-500 animate-pulse rounded-sm"></span>
							{:else}
								<div class="rounded-(--radius-container) bg-surface-50-950 p-3 md:p-5 shadow-message border border-surface-200-800">
									<!-- Pipeline phase strip -->
									<PhaseStrip
										phases={message.phases ?? []}
										streamingPhases={message === getMessages().at(-1) ? getStreamingPhases() : []}
										onOpen={(phase) => openPhaseDialog(message.id, phase)}
										contexts={getAvailableContexts()}
										onOpenContext={(context) => openContext(message.id, context)}
									/>

									<!-- Main content: Editor output -->
									{#if isEditingMessage(message.id)}
										<MessageEditForm
											mode="main"
											isTemplated={getEditingIsTemplated()}
											messageId={message.id}
											initial={getEditingIsTemplated() && message.variables
												? {
														variables: {
															sceneTitle: message.variables.sceneTitle ?? '',
															background: message.variables.background ?? '',
															narrativeBody: message.variables.narrativeBody ?? '',
															cg: message.variables.cg ?? '',
														},
													}
												: { content: message.content ?? '' }}
											onsave={(data) => saveEditMainChatMessage(message, data)}
											oncancel={cancelEdit}
										/>
									{:else if message.variables && hasTemplateMetadata(message.variables)}
										<!-- svelte-ignore a11y_click_events_have_key_events -->
										<!-- svelte-ignore a11y_no_static_element_interactions -->
										<div
											class="leading-relaxed text-surface-800-200"
											onmouseup={(e) => handleStoryMouseUp(e, message, i)}
											onclick={(e) => handleStoryTap(e, message, i)}
										>
											{#if storyMessageTemplate}
												<MarkdownContent
													content={renderTemplate(
														storyMessageTemplate,
														message.variables,
														message.sceneNumber != null ? { sceneNumber: String(message.sceneNumber) } : undefined
													)}
													{characterNames}
													importantPhrases={message.importantPhrases}
												/>
											{:else}
												<MarkdownContent content={message.content} {characterNames} importantPhrases={message.importantPhrases} />
											{/if}
										</div>
									{/if}

									{#if getIsStreaming() && message === getMessages().at(-1)}
										<span data-streaming-cursor class="inline-block w-2 h-5 bg-primary-500 animate-pulse rounded-sm mt-2"></span>
									{/if}

									{#if message.metadata}
										<MetadataPanel metadata={message.metadata} />
									{/if}
									{#if !getIsBusy() && !isEditingMessage(message.id) && (message.content || i === lastMessageIdx)}
										<div class="hidden md:flex gap-2 mt-3 pt-3 border-t border-surface-200-800">
											{#if message.content}
												<button
													class="flex items-center gap-1 text-xs text-surface-400-500 hover:text-surface-700-300 transition-colors"
													title="Copy message"
													onclick={() => handleCopy(message.id, message.content)}
												>
													<Icon name="copy" class="w-3.5 h-3.5" />
													{copiedId === message.id ? t('chat.copied') : t('chat.copy')}
												</button>
											{/if}
											{#if ttsVisible && message.role === 'assistant' && message.content}
												<ReadAloudButton
													isPlaying={ttsPlayer.playingMessageId === message.id}
													hasVoice={ttsHasVoice}
													onRead={() => handleTTS(message)}
													onStop={() => ttsPlayer.stop()}
												/>
											{/if}
											{#if message.variables && hasTemplateMetadata(message.variables) && i === lastMessageIdx}
												<button
													class="flex items-center gap-1 text-xs text-surface-400-500 hover:text-surface-700-300 transition-colors"
													title="Edit message"
													onclick={() => startEditMessage(message, true)}
												>
													<Icon name="edit" class="w-3.5 h-3.5" />
													{t('chat.edit')}
												</button>
											{/if}
											{#if message.variables && hasTemplateMetadata(message.variables)}
												{#if getForkChoiceIndex() === i}
													<ForkChoicePanel
														variant="desktop"
														bind:forkPlotMode
														isForking={getIsForking()}
														isBusy={getIsBusy()}
														actions={{
															onForkDirect: () => handleForkDirect(i),
															onForkWithInterview: () => handleForkWithInterview(i, forkPlotMode),
															onCancel: () =>
																cancelForkChoice(() => {
																	forkPlotMode = null;
																}),
														}}
													/>
												{:else}
													<button
														class="flex items-center gap-1 text-xs text-surface-400-500 hover:text-surface-700-300 transition-colors"
														title="Fork from here"
														disabled={getIsForking() || getIsBusy()}
														onclick={() => openForkChoice(i)}
													>
														<Icon name="fork" class="w-3.5 h-3.5" />
														{getIsForking() ? t('chat.forking') : t('chat.fork')}
													</button>
												{/if}
											{/if}
											{#if i === lastMessageIdx}
												{#if getRegenerateChoiceIndex() === i}
													<RegenerateChoicePanel
														variant="desktop"
														isBusy={getIsBusy()}
														actions={{
															onTryAgain: () => {
																cancelRegenerateChoice();
																handleRegenerate(message.id);
															},
															onDescribeChanges: (text) => {
																cancelRegenerateChoice();
																handleRegenerateWithDirection(message.id, text);
															},
															onCancel: cancelRegenerateChoice,
															...(isLatestReliveEligible ? { onRelive: () => handleStartReliveFromRegenerate(message) } : {}),
														}}
													/>
												{:else}
													<button
														class="flex items-center gap-1 text-xs text-surface-400-500 hover:text-surface-700-300 transition-colors"
														title="Regenerate response"
														onclick={() => openRegenerateChoice(i)}
													>
														<Icon name="regenerate" class="w-3.5 h-3.5" />
														{t('chat.regenerate')}
													</button>
													<button
														class="flex items-center gap-1 text-xs text-surface-400-500 hover:text-error-500 transition-colors"
														title="Delete last exchange"
														onclick={handleDelete}
													>
														<Icon name="trash" class="w-3.5 h-3.5" />
														{t('chat.delete')}
													</button>
												{/if}
											{/if}
										</div>
									{/if}
									{#if !getIsBusy()}
										<div class="md:hidden">
											<MessageActions
												showCopy={!!message.content}
												showRead={!!(ttsVisible && message.role === 'assistant' && message.content)}
												isPlaying={ttsPlayer.playingMessageId === message.id}
												ttsEnabled={ttsHasVoice}
												showEdit={!!(message.variables && hasTemplateMetadata(message.variables) && i === lastMessageIdx)}
												showFork={!!(message.variables && hasTemplateMetadata(message.variables))}
												showRegenerate={i === lastMessageIdx}
												showDelete={i === lastMessageIdx}
												onCopy={() => handleCopy(message.id, message.content)}
												onRead={() => handleTTS(message)}
												onStop={() => ttsPlayer.stop()}
												onEdit={message.variables && hasTemplateMetadata(message.variables) && i === lastMessageIdx
													? () => startEditMessage(message, true)
													: undefined}
												onFork={message.variables && hasTemplateMetadata(message.variables) ? () => openForkChoice(i) : undefined}
												onRegenerate={i === lastMessageIdx && getRegenerateChoiceIndex() !== i ? () => openRegenerateChoice(i) : undefined}
												onDelete={i === lastMessageIdx ? handleDelete : undefined}
											/>
											{#if getForkChoiceIndex() === i}
												<ForkChoicePanel
													variant="mobile"
													bind:forkPlotMode
													isForking={getIsForking()}
													isBusy={getIsBusy()}
													actions={{
														onForkDirect: () => handleForkDirect(i),
														onForkWithInterview: () => handleForkWithInterview(i, forkPlotMode),
														onCancel: () =>
															cancelForkChoice(() => {
																forkPlotMode = null;
															}),
													}}
												/>
											{/if}
											{#if getRegenerateChoiceIndex() === i}
												<RegenerateChoicePanel
													variant="mobile"
													isBusy={getIsBusy()}
													actions={{
														onTryAgain: () => {
															cancelRegenerateChoice();
															handleRegenerate(message.id);
														},
														onDescribeChanges: (text) => {
															cancelRegenerateChoice();
															handleRegenerateWithDirection(message.id, text);
														},
														onCancel: cancelRegenerateChoice,
														...(isLatestReliveEligible ? { onRelive: () => handleStartReliveFromRegenerate(message) } : {}),
													}}
												/>
											{/if}
										</div>
									{/if}
								</div>
							{/if}
						{/each}
					{/if}

					{#if getInterruptedRun()}
						{const interrupted = $derived(getInterruptedRun())}
						{#if interrupted}
							<div class="rounded-(--radius-container) border border-warning-500/50 bg-warning-100-900 p-4 space-y-3">
								<div>
									<p class="font-medium text-warning-600-400">{t('chat.interruptedTitle')}</p>
									<p class="text-sm text-surface-600-400 mt-1">{t('chat.interruptedDescription')}</p>
								</div>
								{#if interrupted.message.content}
									<div
										class="rounded-(--radius-container) border border-surface-200-800 bg-surface-50-950 p-3 max-h-40 overflow-y-auto text-sm text-surface-700-300"
									>
										<MarkdownContent content={interrupted.message.content} />
									</div>
								{/if}
								<div class="flex flex-wrap gap-2">
									<Button variant="filled" onclick={() => continueInterruptedRun()}>{t('chat.continueGeneration')}</Button>
									<Button variant="outline" onclick={() => discardInterruptedRun()}>{t('chat.discardGeneration')}</Button>
								</div>
							</div>
						{/if}
					{/if}

					{#if getError()}
						<div class="rounded-(--radius-container) bg-error-100-900 p-4">
							<p class="text-sm text-error-700-300">{getError()}</p>
						</div>
					{/if}
				</div>

				{#if selectionMenu}
					<SelectionActionMenu
						x={selectionMenu.x}
						y={selectionMenu.y}
						selectionBottom={selectionMenu.selectionBottom}
						minX={selectionMenu.minX}
						maxX={selectionMenu.maxX}
						minY={selectionMenu.minY}
						maxY={selectionMenu.maxY}
						messageId={selectionMenu.messageId}
						excerpt={selectionMenu.excerpt}
						section={selectionMenu.section}
						isLatestEligibleScene={selectionMenu.isLatestEligibleScene}
						onDismiss={dismissSelectionMenu}
						onRelive={handleStartReliveFromSelection}
					/>
				{/if}
			</div>

			{#if mobileBlockSelection && mobileSelectionMessageId}
				<SelectionActionSheet
					messageId={mobileSelectionMessageId}
					excerpt={mobileBlockSelection.text}
					onClose={closeMobileSelection}
					section={mobileBlockSelection.section}
					isLatestEligibleScene={isLatestReliveEligible && mobileSelectionMessageIndex === lastMessageIdx}
					{canExpandPrev}
					{canShrinkStart}
					{canExpandNext}
					{canShrinkEnd}
					onAdjustSelection={adjustMobileSelection}
					onRelive={handleStartReliveFromSelection}
				/>
			{/if}

			<ScrollToFAB {chatContainer} />

			{#if getMessages().length > 0}
				<!-- Pinned control section -->
				<div class="hidden md:block">
					<ChatControls
						decisions={currentDecisions}
						activePlotThreads={currentActivePlotThreads}
						decisionContext={currentDecisionContext}
						{decisionsUnavailable}
						isStreaming={getIsStreaming()}
						isBusy={getIsBusy()}
						actEnded={getActEnded()}
						storyConcluded={getStoryConcluded()}
						onDecisionClick={handleDecisionClick}
						onAppendDecision={handleAppendDecision}
						onContinueToNextAct={handleContinueToNextAct}
						onEndStory={handleEndStory}
						{chatContainer}
					/>
				</div>

				<!-- Mobile Choices Sheet -->
				<ChoicesSheet
					decisions={currentDecisions}
					activePlotThreads={currentActivePlotThreads}
					decisionContext={currentDecisionContext}
					{decisionsUnavailable}
					actEnded={getActEnded()}
					storyConcluded={getStoryConcluded()}
					isBusy={getIsBusy()}
					onDecisionClick={handleDecisionClick}
					onAppendDecision={handleAppendDecision}
					onContinueToNextAct={handleContinueToNextAct}
					onEndStory={handleEndStory}
				/>

				<!-- Mobile Input Sheet -->
				<div class="md:hidden">
					<MobileInputSheet
						bind:value={input}
						isStreaming={getIsStreaming()}
						isDisabled={getIsBusy() || getActEnded()}
						placeholder={t('chat.chatPlaceholder')}
						showDirectorNotes={isDirectorModeEnabled()}
						onSubmit={handleSubmit}
						onStop={stopStreaming}
						onKeydown={handleKeydown}
					/>
				</div>
			{/if}
		</div>

		{#if getMessages().length > 0}
			<!-- Right-side input panel (tablet+ only, desktop side panel) -->
			<RightPanelShell label={t('chat.message')} notesCount={isDirectorModeEnabled() ? getActiveDirectorNotes().length : 0}>
				{#if isDirectorModeEnabled()}
					<DirectorNotesPanel />
				{/if}

				<textarea
					class="input flex-1 resize-none text-sm leading-relaxed"
					placeholder={t('chat.chatPlaceholder')}
					aria-label="Message input"
					bind:value={input}
					onkeydown={handleKeydown}
					disabled={getIsBusy() || getActEnded()}></textarea>

				<div class="mt-3">
					{#if getIsStreaming()}
						<Button variant="filled-error" fullWidth onclick={stopStreaming}>{t('chat.stop')}</Button>
					{:else if getActEnded()}
						<Button fullWidth disabled>{t('chat.send')}</Button>
					{:else}
						<button class="btn preset-filled-primary-500 w-full" type="button" onclick={handleSubmit}> {t('chat.send')} </button>
					{/if}
				</div>
			</RightPanelShell>
		{/if}
	{/if}
</div>

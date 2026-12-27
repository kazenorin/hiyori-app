import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => {
	const lineId = 'line-fork';
	const cloneId = 'clone-msg-1';
	const cloneVariables = {
		sceneTitle: 'Title',
		background: 'Background',
		narrativeBody: 'Narrative body.',
		turnOfEvents: null as string | null,
		cg: null,
		gameData: { activePlotThreads: ['old thread'], decisionContext: 'old context', decisions: ['Old choice'] },
	};
	return {
		lineId,
		cloneId,
		cloneVariables,
		cloneMessage: {
			id: cloneId,
			role: 'assistant',
			content: '## Scene Title\n\nTitle\n\n## Narrative Body\n\nNarrative body.',
			sceneNumber: 2,
			actSummary: 'Summary',
			variables: cloneVariables,
			createdAt: 1,
		},
		actLine: { id: lineId, actId: 'act-1', name: 'Fork', isMainLine: false, createdAt: 1, plotMode: 'phaseEvent' },
		story: { id: 'story-1', name: 'Story', locale: 'en' },
		interviewMessages: [{ id: 'i1', role: 'user', content: 'Make it different' }],
	};
});

vi.mock('#lib/stores/stories.svelte.ts', () => ({
	getActiveActLineId: () => state.lineId,
	getActiveAct: () => ({ id: 'act-1', actNumber: 1 }),
	createStoryFromWorldBuilder: vi.fn(async () => {}),
	setActPlotGenerationPhase: vi.fn(),
	getActiveStory: () => state.story,
}));

vi.mock('#lib/stores/settings.svelte.ts', () => ({ settings: { locale: 'en' } }));

vi.mock('#lib/features/world-builder/world-builder.svelte.ts', () => ({
	getStoryName: vi.fn(() => 'Story'),
	setStoryName: vi.fn(),
	getStoryLocale: vi.fn(() => 'en'),
	setStoryLocale: vi.fn(),
	getWorldContent: vi.fn(() => 'WORLD CONTENT'),
	getReadyToCreate: vi.fn(() => false),
	enterActPlotInterviewMode: vi.fn(async () => {}),
	removeLastInterviewAssistantMessage: vi.fn(async () => {}),
	exitWorldBuilderMode: vi.fn(),
	getMessages: vi.fn(() => state.interviewMessages),
	requestStart: vi.fn(async () => {}),
	getSelectedTemplateId: vi.fn(() => null),
	getRequirementsBlock: vi.fn(() => []),
	waitForRequirementsOperations: vi.fn(async () => {}),
}));

vi.mock('#lib/definitions/requirements.ts', () => ({ formatRequirementsBlockFromLines: vi.fn(() => '') }));
vi.mock('#lib/ai/chat.svelte.ts', () => ({
	loadActLineMessages: vi.fn(async () => {}),
	sendInitialNarration: vi.fn(async () => {}),
}));
vi.mock('#lib/fs/story-folders.ts', () => ({ resolveStoryFolder: vi.fn(async () => 'StoryFolder') }));
vi.mock('#lib/ai/world-generator/index.ts', () => ({
	updateWorldCard: vi.fn(async () => 'UPDATED WORLD'),
	ensureWorldFile: vi.fn(async () => 'WORLD'),
}));
vi.mock('#lib/ai/act-plot/index.ts', () => ({
	ensureActPlot: vi.fn(async () => 'ACT PLOT'),
	backupActPlot: vi.fn(async () => null),
	restoreActPlotBackup: vi.fn(async () => {}),
}));
vi.mock('#lib/db/act-lines.ts', () => ({
	getActLine: vi.fn(async () => state.actLine),
	getPrecedingActSummary: vi.fn(async () => ''),
	getPremisesMessages: vi.fn(async () => []),
	getMessagesForLine: vi.fn(async () => [state.cloneMessage]),
	getEndingType: vi.fn(async () => null),
}));
vi.mock('#lib/db/acts.ts', () => ({
	getAct: vi.fn(async () => ({ id: 'act-1', actNumber: 1 })),
	getActByActLineId: vi.fn(async () => null),
}));
vi.mock('#lib/features/act-card-generator/index.ts', () => ({ ensureActCard: vi.fn(async () => ({ content: '' })) }));
vi.mock('#lib/features/turn-of-events-generator/index.ts', () => ({
	generateTurnOfEvents: vi.fn(async () => 'TURN OF EVENTS'),
}));
vi.mock('#lib/db/messages.ts', () => ({ updateMessageFields: vi.fn(async () => {}) }));
vi.mock('#lib/ai/game-data-regenerator.ts', () => ({
	regenerateGameData: vi.fn(async () => ({ activePlotThreads: ['new'], decisionContext: 'new context', decisions: ['New choice'] })),
}));
vi.mock('#lib/ai/narrative-types.ts', () => ({
	emptyVariables: () => ({ sceneTitle: null, background: null, narrativeBody: null, turnOfEvents: null, cg: null, gameData: null }),
}));
vi.mock('#lib/logging/logger.ts', () => ({
	log: { info: vi.fn(async () => {}), error: vi.fn(async () => {}), warn: vi.fn(async () => {}), debug: vi.fn(async () => {}) },
}));
vi.mock('#lib/i18n/index.ts', () => ({ t: (key: string) => key }));

import {
	handleStartGameAfterInterview,
	getCreateStoryError,
	getIsCreatingStory,
} from '#lib/features/world-builder/story-creation.svelte.ts';
import { exitWorldBuilderMode } from '#lib/features/world-builder/world-builder.svelte.ts';
import { ensureActPlot } from '#lib/ai/act-plot/index.ts';
import { updateMessageFields } from '#lib/db/messages.ts';
import { regenerateGameData } from '#lib/ai/game-data-regenerator.ts';
import { loadActLineMessages, sendInitialNarration } from '#lib/ai/chat.svelte.ts';
import { generateTurnOfEvents } from '#lib/features/turn-of-events-generator/index.ts';
import { log } from '#lib/logging/logger.ts';

function lastVariablesWrite(): Record<string, unknown> {
	const calls = vi.mocked(updateMessageFields).mock.calls;
	const [messageId, fields] = calls[calls.length - 1]!;
	expect(messageId).toBe(state.cloneId);
	return JSON.parse(fields.variables as string) as Record<string, unknown>;
}

describe('fork interview GM regeneration failure', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(updateMessageFields).mockReset().mockResolvedValue(undefined);
		vi.mocked(loadActLineMessages).mockReset().mockResolvedValue(undefined);
		vi.mocked(generateTurnOfEvents).mockResolvedValue('TURN OF EVENTS');
		vi.mocked(ensureActPlot).mockResolvedValue('ACT PLOT');
		vi.mocked(regenerateGameData).mockResolvedValue({
			activePlotThreads: ['new'],
			decisionContext: 'new context',
			decisions: ['New choice'],
		});
	});

	it('continues to exit World Builder and load the fork when fork-time regeneration fails', async () => {
		vi.mocked(regenerateGameData).mockRejectedValueOnce(new Error('Game Master produced no decisions; refusing to finalize the scene.'));

		await handleStartGameAfterInterview(true);

		expect(getCreateStoryError()).toBeNull();
		expect(log.error).toHaveBeenCalledWith(
			'story-creation',
			expect.stringContaining('Failed to regenerate game data for the forked scene'),
			expect.any(Error)
		);
		expect(exitWorldBuilderMode).toHaveBeenCalledTimes(1);
		expect(loadActLineMessages).toHaveBeenCalledWith(state.lineId);
		expect(sendInitialNarration).not.toHaveBeenCalled();
		expect(vi.mocked(exitWorldBuilderMode).mock.invocationCallOrder[0]).toBeLessThan(
			vi.mocked(loadActLineMessages).mock.invocationCallOrder[0]!
		);
		expect(getIsCreatingStory()).toBe(false);

		const written = lastVariablesWrite();
		expect(written).toEqual({ ...state.cloneVariables, turnOfEvents: 'TURN OF EVENTS', gameData: null });
		expect(updateMessageFields).toHaveBeenCalledTimes(2);
		expect(vi.mocked(updateMessageFields).mock.invocationCallOrder.at(-1)!).toBeLessThan(
			vi.mocked(loadActLineMessages).mock.invocationCallOrder[0]!
		);
	});

	it('persists regenerated game data and does not invalidate it when fork-time regeneration succeeds', async () => {
		await handleStartGameAfterInterview(true);

		expect(getCreateStoryError()).toBeNull();
		expect(exitWorldBuilderMode).toHaveBeenCalledTimes(1);
		expect(loadActLineMessages).toHaveBeenCalledWith(state.lineId);
		expect(log.error).not.toHaveBeenCalled();
		expect(regenerateGameData).toHaveBeenCalledWith(
			expect.objectContaining({
				story: state.story,
				actNumber: 1,
				sceneNumber: 2,
				worldContent: 'WORLD CONTENT',
				actPlot: 'ACT PLOT',
				editorOutput: state.cloneMessage.content,
			})
		);

		const written = lastVariablesWrite();
		expect(written).toEqual({
			...state.cloneVariables,
			turnOfEvents: 'TURN OF EVENTS',
			gameData: { activePlotThreads: ['new'], decisionContext: 'new context', decisions: ['New choice'] },
		});
		expect(updateMessageFields).toHaveBeenCalledTimes(2);
	});

	it('still surfaces act plot failures as the creation error without loading the fork', async () => {
		vi.mocked(ensureActPlot).mockRejectedValueOnce(new Error('act plot failed'));

		await handleStartGameAfterInterview(true);

		expect(getCreateStoryError()).toBe('act plot failed');
		expect(exitWorldBuilderMode).not.toHaveBeenCalled();
		expect(loadActLineMessages).not.toHaveBeenCalled();
		const written = lastVariablesWrite();
		expect(written).toEqual({ ...state.cloneVariables, turnOfEvents: 'TURN OF EVENTS' });
		expect(updateMessageFields).toHaveBeenCalledTimes(1);
	});

	it('falls back to invalidation when persisting regenerated game data fails', async () => {
		const writeError = new Error('could not persist game data');
		vi.mocked(updateMessageFields).mockResolvedValueOnce(undefined).mockRejectedValueOnce(writeError);

		await handleStartGameAfterInterview(true);

		expect(getCreateStoryError()).toBeNull();
		expect(log.error).toHaveBeenCalledWith(
			'story-creation',
			expect.stringContaining('Failed to regenerate game data for the forked scene'),
			writeError
		);
		expect(exitWorldBuilderMode).toHaveBeenCalledTimes(1);
		expect(loadActLineMessages).toHaveBeenCalledWith(state.lineId);
		expect(updateMessageFields).toHaveBeenCalledTimes(3);
		expect(lastVariablesWrite()).toEqual({ ...state.cloneVariables, turnOfEvents: 'TURN OF EVENTS', gameData: null });
	});

	it('propagates an invalidation write failure as the creation error and does not continue', async () => {
		const invalidationError = new Error('invalidation write failed');
		vi.mocked(updateMessageFields).mockResolvedValueOnce(undefined).mockRejectedValueOnce(invalidationError);
		vi.mocked(regenerateGameData).mockRejectedValueOnce(new Error('Game Master produced no decisions'));

		await handleStartGameAfterInterview(true);

		expect(getCreateStoryError()).toBe('invalidation write failed');
		expect(log.error).toHaveBeenCalledTimes(1);
		expect(exitWorldBuilderMode).not.toHaveBeenCalled();
		expect(loadActLineMessages).not.toHaveBeenCalled();
	});

	it('still reports load failures after a successful regeneration', async () => {
		vi.mocked(loadActLineMessages).mockRejectedValueOnce(new Error('load failed'));

		await handleStartGameAfterInterview(true);

		expect(getCreateStoryError()).toBe('load failed');
		expect(exitWorldBuilderMode).toHaveBeenCalledTimes(1);
	});
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
	lineId: 'line-1',
	actLine: { id: 'line-1', actId: 'act-1', isMainLine: true },
	story: { id: 'story-1', name: 'Story', locale: 'en' },
	actNumber: 1,
	backup: null as { plotPath: string; backupPath: string } | null,
}));

const mocks = vi.hoisted(() => ({
	backupActPlot: vi.fn(),
	restoreActPlotBackup: vi.fn(),
	enterActPlotInterviewMode: vi.fn(),
	exitWorldBuilderMode: vi.fn(),
	ensureWorldFile: vi.fn(),
	ensureActPlot: vi.fn(),
	getActLine: vi.fn(),
	getActByActLineId: vi.fn(),
	getEndingType: vi.fn(),
	getPrecedingActSummary: vi.fn(),
}));

vi.mock('#lib/stores/stories.svelte.ts', () => ({
	getActiveActLineId: () => state.lineId,
	getActiveAct: () => ({ id: 'act-1', actNumber: state.actNumber }),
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
	enterActPlotInterviewMode: mocks.enterActPlotInterviewMode,
	removeLastInterviewAssistantMessage: vi.fn(async () => {}),
	exitWorldBuilderMode: mocks.exitWorldBuilderMode,
	getMessages: vi.fn(() => []),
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
	ensureWorldFile: mocks.ensureWorldFile,
}));
vi.mock('#lib/ai/act-plot/index.ts', () => ({
	ensureActPlot: mocks.ensureActPlot,
	backupActPlot: mocks.backupActPlot,
	restoreActPlotBackup: mocks.restoreActPlotBackup,
}));
vi.mock('#lib/db/act-lines.ts', () => ({
	getActLine: mocks.getActLine,
	getPrecedingActSummary: mocks.getPrecedingActSummary,
	getPremisesMessages: vi.fn(async () => []),
	getMessagesForLine: vi.fn(async () => []),
	getEndingType: mocks.getEndingType,
}));
vi.mock('#lib/db/acts.ts', () => ({
	getAct: vi.fn(async () => ({ id: 'act-1', actNumber: state.actNumber })),
	getActByActLineId: mocks.getActByActLineId,
}));
vi.mock('#lib/features/act-card-generator/index.ts', () => ({ ensureActCard: vi.fn(async () => ({ content: '' })) }));
vi.mock('#lib/features/turn-of-events-generator/index.ts', () => ({
	generateTurnOfEvents: vi.fn(async () => 'TURN OF EVENTS'),
}));
vi.mock('#lib/db/messages.ts', () => ({ updateMessageFields: vi.fn(async () => {}) }));
vi.mock('#lib/ai/game-data-regenerator.ts', () => ({
	regenerateGameData: vi.fn(async () => ({ activePlotThreads: [], decisionContext: '', decisions: [] })),
}));
vi.mock('#lib/ai/narrative-types.ts', () => ({
	emptyVariables: () => ({ sceneTitle: null, background: null, narrativeBody: null, turnOfEvents: null, cg: null, gameData: null }),
}));
vi.mock('#lib/logging/logger.ts', () => ({
	log: { info: vi.fn(async () => {}), error: vi.fn(async () => {}), warn: vi.fn(async () => {}), debug: vi.fn(async () => {}) },
}));
vi.mock('#lib/i18n/index.ts', () => ({ t: (key: string) => key }));

import {
	handleDiscussPlotFromEmptyChat,
	getCreateStoryError,
	getIsCreatingStory,
} from '#lib/features/world-builder/story-creation.svelte.ts';

describe('handleDiscussPlotFromEmptyChat', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		state.actNumber = 1;
		state.backup = null;
		mocks.getActLine.mockResolvedValue(state.actLine);
		mocks.ensureWorldFile.mockResolvedValue('WORLD');
		mocks.backupActPlot.mockImplementation(async () => state.backup);
		mocks.restoreActPlotBackup.mockResolvedValue(undefined);
		mocks.enterActPlotInterviewMode.mockResolvedValue(undefined);
		mocks.exitWorldBuilderMode.mockReturnValue(undefined);
		mocks.getActByActLineId.mockResolvedValue(null);
		mocks.getEndingType.mockResolvedValue(null);
		mocks.getPrecedingActSummary.mockResolvedValue('');
		mocks.ensureActPlot.mockResolvedValue('ACT PLOT');
	});

	it('enters the interview directly when no act plot exists', async () => {
		await handleDiscussPlotFromEmptyChat(state.lineId);

		expect(mocks.backupActPlot).toHaveBeenCalledWith(state.story, state.actLine, 1);
		expect(mocks.enterActPlotInterviewMode).toHaveBeenCalledWith({
			actLineId: state.lineId,
			worldContent: 'WORLD',
			story: state.story,
			newActContext: undefined,
			resumeFromPremises: true,
		});
		expect(mocks.restoreActPlotBackup).not.toHaveBeenCalled();
		expect(getCreateStoryError()).toBeNull();
		expect(getIsCreatingStory()).toBe(false);
	});

	it('backs up an existing act plot before entering the interview', async () => {
		const backup = { plotPath: '/story/act-plot.md', backupPath: '/story/act-plot-20250102030405.md' };
		state.backup = backup;

		await handleDiscussPlotFromEmptyChat(state.lineId);

		expect(mocks.backupActPlot).toHaveBeenCalledWith(state.story, state.actLine, 1);
		expect(mocks.enterActPlotInterviewMode).toHaveBeenCalledWith(
			expect.objectContaining({ resumeFromPremises: true })
		);
		expect(mocks.ensureWorldFile.mock.invocationCallOrder[0]!).toBeLessThan(
			mocks.backupActPlot.mock.invocationCallOrder[0]!
		);
		expect(mocks.backupActPlot.mock.invocationCallOrder[0]!).toBeLessThan(
			mocks.enterActPlotInterviewMode.mock.invocationCallOrder[0]!
		);
		expect(getCreateStoryError()).toBeNull();
		expect(getIsCreatingStory()).toBe(false);
	});

	it('fails without backing up when the act line is missing', async () => {
		mocks.getActLine.mockResolvedValue(null);

		await handleDiscussPlotFromEmptyChat(state.lineId);

		expect(mocks.backupActPlot).not.toHaveBeenCalled();
		expect(mocks.ensureWorldFile).not.toHaveBeenCalled();
		expect(mocks.enterActPlotInterviewMode).not.toHaveBeenCalled();
		expect(getCreateStoryError()).toBe('errors.storyCreationFailed');
		expect(getIsCreatingStory()).toBe(false);
	});

	it('backs up and enters interview for Act 2+ with reconstructed context', async () => {
		state.actNumber = 2;
		const backup = { plotPath: '/story/act-2/act-plot.md', backupPath: '/story/act-2/act-plot-20250102030405.md' };
		state.backup = backup;
		mocks.getActByActLineId.mockResolvedValue({ continuesFromActLineId: 'parent-line' });
		mocks.getEndingType.mockResolvedValue('cliffhanger');
		mocks.getPrecedingActSummary.mockResolvedValue('PREV ACT SUMMARY');

		await handleDiscussPlotFromEmptyChat(state.lineId);

		expect(mocks.backupActPlot).toHaveBeenCalledWith(state.story, state.actLine, 2);
		expect(mocks.enterActPlotInterviewMode).toHaveBeenCalledWith({
			actLineId: state.lineId,
			worldContent: 'WORLD',
			story: state.story,
			newActContext: {
				endingType: 'cliffhanger',
				actSummary: 'PREV ACT SUMMARY',
			},
			resumeFromPremises: true,
		});
		expect(getCreateStoryError()).toBeNull();
		expect(getIsCreatingStory()).toBe(false);
	});

	it('fails without backing up when next-act context reconstruction fails', async () => {
		state.actNumber = 2;
		mocks.getActByActLineId.mockResolvedValue({ continuesFromActLineId: 'parent-line' });
		mocks.getEndingType.mockResolvedValue(null);

		await handleDiscussPlotFromEmptyChat(state.lineId);

		expect(mocks.backupActPlot).not.toHaveBeenCalled();
		expect(mocks.ensureWorldFile).not.toHaveBeenCalled();
		expect(mocks.enterActPlotInterviewMode).not.toHaveBeenCalled();
		expect(getCreateStoryError()).toBe('errors.failedToResumeNextActInterview');
		expect(getIsCreatingStory()).toBe(false);
	});

	it('fails without backing up when loading the world file fails', async () => {
		mocks.ensureWorldFile.mockRejectedValue(new Error('world load failed'));

		await handleDiscussPlotFromEmptyChat(state.lineId);

		expect(mocks.backupActPlot).not.toHaveBeenCalled();
		expect(mocks.enterActPlotInterviewMode).not.toHaveBeenCalled();
		expect(getCreateStoryError()).toBe('world load failed');
		expect(getIsCreatingStory()).toBe(false);
	});

	it('does not enter the interview when backup fails and surfaces the error', async () => {
		mocks.backupActPlot.mockRejectedValue(new Error('backup failed'));

		await handleDiscussPlotFromEmptyChat(state.lineId);

		expect(mocks.enterActPlotInterviewMode).not.toHaveBeenCalled();
		expect(mocks.exitWorldBuilderMode).not.toHaveBeenCalled();
		expect(mocks.restoreActPlotBackup).not.toHaveBeenCalled();
		expect(getCreateStoryError()).toBe('backup failed');
		expect(getIsCreatingStory()).toBe(false);
	});

	it('restores the backup before exiting World Builder when entering the interview fails', async () => {
		const backup = { plotPath: '/story/act-plot.md', backupPath: '/story/act-plot-20250102030405.md' };
		state.backup = backup;
		mocks.enterActPlotInterviewMode.mockRejectedValue(new Error('interview failed'));

		await handleDiscussPlotFromEmptyChat(state.lineId);

		expect(mocks.restoreActPlotBackup).toHaveBeenCalledWith(backup);
		expect(mocks.exitWorldBuilderMode).toHaveBeenCalledTimes(1);
		expect(mocks.restoreActPlotBackup.mock.invocationCallOrder[0]!).toBeLessThan(
			mocks.exitWorldBuilderMode.mock.invocationCallOrder[0]!
		);
		expect(getCreateStoryError()).toBe('interview failed');
		expect(getIsCreatingStory()).toBe(false);
	});

	it('ignores re-entrant calls while an interview is starting', async () => {
		let resolveWorld!: (value: string) => void;
		const worldPromise = new Promise<string>((resolve) => {
			resolveWorld = resolve;
		});
		mocks.ensureWorldFile.mockReturnValue(worldPromise);

		const first = handleDiscussPlotFromEmptyChat(state.lineId);
		const second = handleDiscussPlotFromEmptyChat(state.lineId);
		resolveWorld('WORLD');
		await Promise.all([first, second]);

		expect(mocks.ensureWorldFile).toHaveBeenCalledTimes(1);
		expect(mocks.backupActPlot).toHaveBeenCalledTimes(1);
		expect(mocks.enterActPlotInterviewMode).toHaveBeenCalledTimes(1);
		expect(getIsCreatingStory()).toBe(false);
	});
});

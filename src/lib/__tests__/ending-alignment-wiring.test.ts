import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Runtime wiring for the ending-alignment signal: phase-event prompts carry the placeholder,
 * the Writer renders the pre-turn scored section, GM/Planner fold in same-turn status-transition
 * points against the effective act phase, guidance mode omits the section, and Tiers 0–2 stay
 * byte-identical across phases.
 */
vi.mock('#lib/stores/settings.svelte.ts', () => ({
	isReviewerEnabled: () => true,
	isQuickReview: () => false,
	isPlotPlannerEnabled: () => true,
	getReevaluationFrequency: () => 5,
	isMemoryAvailable: () => false,
	isInventoryAvailable: () => false,
	isPhraseHighlightingEnabled: () => false,
}));

vi.mock('#lib/logging/logger.ts', () => ({
	log: { info: vi.fn(async () => {}), error: vi.fn(async () => {}), warn: vi.fn(async () => {}), debug: vi.fn(async () => {}) },
	fileLog: vi.fn(async () => {}),
}));

vi.mock('#lib/ai/tools/tools.ts', () => ({
	guardToolsForPhase: (tools: unknown) => tools,
}));

vi.mock('#lib/ai/pipeline/phase-executor.ts', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/ai/pipeline/phase-executor.ts')>();
	return { ...actual, executeStreamingPhase: vi.fn() };
});

import { executeStreamingPhase } from '#lib/ai/pipeline/phase-executor.ts';
import { loadLocaleStrings, ls } from '#lib/localization/index.ts';
import { runGamePhases, runWriterPhase, type PipelineRunContext, type TrackPhase } from '#lib/ai/pipeline/runners.ts';
import { formatEndingAlignmentSection } from '#lib/definitions/ending-alignment-section.ts';
import { getLocalizedActPhase } from '#lib/definitions/pipeline-prompts.ts';
import { scoreEndingAlignment, type EndingAlignmentEntry } from '#lib/ai/ending-alignment-scoring.ts';
import type { ActLineContext, PipelineState } from '#lib/ai/pipeline/types.ts';
import type { PhaseEventTransition } from '#lib/ai/phase-event-status.ts';
import type { StreamResultMetadata } from '#lib/ai/streaming.ts';
import { createNarrativeOverrides, type ActPhase } from '#lib/ai/narrative-types.ts';
import type { ActPhaseBoundary } from '#lib/db/act-lines.ts';

const executeStreamingPhaseMock = vi.mocked(executeStreamingPhase);

const LOCALES = ['en', 'zh-Hant-HK'] as const;
type PlotMode = 'guidance' | 'phaseEvent';

const PROMPT_FILES = import.meta.glob('../fs/*/prompts/*/*.md', {
	eager: true,
	query: '?raw',
	import: 'default',
}) as Record<string, string>;

const PHASE_EVENT_PROMPTS = [
	['writer', 'phase-event-writer-extraction-prompt'],
	['game-master', 'phase-event-game-master-extraction-prompt'],
	['plot-planner', 'phase-event-plot-planner-prompt'],
] as const;

const NON_ALIGNMENT_PROMPTS = [
	['writer', 'guidance-writer-extraction-prompt'],
	['writer', 'epilogue-writer-extraction-prompt'],
	['game-master', 'guidance-game-master-extraction-prompt'],
	['plot-planner', 'guidance-plot-planner-prompt'],
	['reviewer', 'reviewer-prompt'],
	['reviewer', 'quick-reviewer-prompt'],
	['editor', 'editor-prompt'],
] as const;

function countOccurrences(haystack: string, needle: string): number {
	return haystack.split(needle).length - 1;
}

for (const locale of LOCALES) {
	describe(`ending alignment prompts (${locale})`, () => {
		it('places {{endingAlignment}} exactly once in every phase-event Writer, GM, and Planner prompt', () => {
			for (const [category, name] of PHASE_EVENT_PROMPTS) {
				const key = `../fs/${locale}/prompts/${category}/${name}.md`;
				const text = PROMPT_FILES[key];
				expect(text, `bundled prompt not found: ${key}`).toBeDefined();
				expect(countOccurrences(text!, '{{endingAlignment}}'), key).toBe(1);
			}
		});

		it('omits {{endingAlignment}} from guidance, epilogue, reviewer, and editor prompts', () => {
			for (const [category, name] of NON_ALIGNMENT_PROMPTS) {
				const key = `../fs/${locale}/prompts/${category}/${name}.md`;
				const text = PROMPT_FILES[key];
				expect(text, `bundled prompt not found: ${key}`).toBeDefined();
				expect(countOccurrences(text!, '{{endingAlignment}}'), key).toBe(0);
			}
		});
	});
}

const WRITER_TASK = 'PHASE EVENT WRITER\n\n{{currentActPhase}}\n{{actPhaseBoundaries}}\n{{phasePacing}}\n{{endingAlignment}}';
const GUIDANCE_WRITER_TASK = 'GUIDANCE WRITER\n\n{{currentActPhase}}\n{{phasePacing}}\n{{endingAlignment}}';
const GM_TASK = 'PHASE EVENT GM\n\n{{currentScene}}\n{{currentActPhase}}\n{{phasePacing}}\n{{actPhaseBoundaries}}\n{{endingAlignment}}';
const GUIDANCE_GM_TASK = 'GUIDANCE GM\n\n{{currentScene}}\n{{phasePacing}}\n{{endingAlignment}}';
const PLANNER_TASK = 'PHASE EVENT PLANNER\n\n{{currentActPhase}}\n{{actPhaseBoundaries}}\n{{phasePacing}}\n{{endingAlignment}}';
const GUIDANCE_PLANNER_TASK = 'GUIDANCE PLANNER\n\n{{currentScene}}\n{{phasePacing}}\n{{endingAlignment}}';

function phasePrompts() {
	return {
		generalInstructions: '',
		mainChatSystemPrompt: '',
		writerOutputTemplate: '',
		writerRole: '',
		characterNamingRules: '',
		guidanceWriterExtractionPrompt: GUIDANCE_WRITER_TASK,
		phaseEventWriterExtractionPrompt: WRITER_TASK,
		epilogueWriterExtractionPrompt: 'EPILOGUE WRITER\n\n{{endingAlignment}}',
		reliveReconciliationPrompt: '',
		reviewerExtractionPrompt: '',
		quickReviewerExtractionPrompt: '',
		editorExtractionPrompt: '',
		guidancePlotPlannerExtractionPrompt: GUIDANCE_PLANNER_TASK,
		phaseEventPlotPlannerExtractionPrompt: PLANNER_TASK,
		guidanceGameMasterExtractionPrompt: GUIDANCE_GM_TASK,
		phaseEventGameMasterExtractionPrompt: GM_TASK,
	};
}

const BOUNDARIES: ActPhaseBoundary[] = [
	{ phase: 'introduction', sceneNumber: 1 },
	{ phase: 'rising-action', sceneNumber: 6 },
];

function makeMetadata(): StreamResultMetadata {
	return { finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 }, durationMs: 10, models: new Set(['m']) };
}

function makeCtx(
	plotMode: PlotMode,
	endingAlignmentEntries: readonly EndingAlignmentEntry[] | null,
	currentActPhase: ActPhase | null
): PipelineRunContext {
	return {
		sharedParams: {
			abortSignal: new AbortController().signal,
			callbacks: {
				onPhaseStart: vi.fn(),
				onPhaseStream: vi.fn(),
				onPhaseRetry: vi.fn(),
				onPhaseComplete: vi.fn(),
				onError: vi.fn(),
				onAllComplete: vi.fn(),
			},
			retryConfig: { retryCount: 0, backoffIntervalSeconds: 0 },
		},
		providerConfigs: {
			plotPlanner: undefined,
			writer: undefined,
			reviewer: undefined,
			editor: undefined,
			gameMaster: undefined,
			summarizer: undefined,
			minorTaskAgent: undefined,
		},
		prompts: phasePrompts(),
		effectiveTargetWordCount: '400',
		currentScene: '21',
		completedScenes: 20,
		directorNotes: '',
		skipReviewerEditor: false,
		previousScenePlot: 'previous plot',
		tools: undefined,
		story: {
			storyId: 'story-1',
			storyName: 'Story',
			actLine: {
				id: 'line-1',
				actId: 'act-1',
				name: 'Main Line',
				isMainLine: true,
				createdAt: 0,
				plotMode,
				currentActPhase,
				actPhaseBoundaries: BOUNDARIES,
				lastPlotGeneration: null,
				actNumber: 1,
				phasePacing: null,
				currentScene: 21,
				endingAlignmentEntries,
			} as ActLineContext,
		},
		assistant: { messageId: 'msg-1', messageSequence: 1 },
		narrativeOverrides: createNarrativeOverrides(),
		context: {
			worldContent: '',
			actPlot: '',
			previousActSummaries: [],
			summarizationPoint: 0,
			characterProfiles: [],
			actSummaryAtSP: '',
			scenesSections: [],
			plotMode,
		},
		compression: { completedScenes: 20, newActSummary: undefined, attemptCount: 0, successCount: 0 },
	};
}

interface CapturedPhase {
	messages: string[];
	prompt: string;
}

interface CaptureOptions {
	transitions?: PhaseEventTransition[];
	advancedToPhase?: ActPhase;
	upcomingScenePlot?: string;
	characterProfiles?: string[];
	scenesSections?: string[];
}

/** Drive the real Writer, GM, and Planner wiring with the streaming phase mocked out. */
async function capturePhasePrompts(
	plotMode: PlotMode,
	endingAlignmentEntries: readonly EndingAlignmentEntry[] | null,
	currentActPhase: ActPhase | null,
	options: CaptureOptions = {}
): Promise<Record<string, CapturedPhase>> {
	const captured: Record<string, CapturedPhase> = {};
	executeStreamingPhaseMock.mockImplementation(async (params, state) => {
		const contents = (params.messages as { content: string }[]).map((m) => m.content);
		captured[params.phaseName] = {
			messages: contents,
			prompt: contents[contents.length - 1] ?? '',
		};
		const patch: Partial<PipelineState> =
			params.phaseName === 'GAME_MASTER'
				? { gameMasterOutput: 'gm output' }
				: params.phaseName === 'PLOT_PLANNER'
					? { scenePlot: 'planner output' }
					: {};
		return {
			state: { ...state, ...patch } as PipelineState,
			streamState: { content: '', reasoning: null, variables: null },
			metadata: makeMetadata(),
		};
	});
	const trackPhase: TrackPhase = (_phaseName, result) => result.state;
	const ctx = makeCtx(plotMode, endingAlignmentEntries, currentActPhase);
	if (options.upcomingScenePlot !== undefined) ctx.context.upcomingScenePlot = options.upcomingScenePlot;
	if (options.scenesSections !== undefined) ctx.context.scenesSections = options.scenesSections;
	if (options.characterProfiles !== undefined) ctx.context.characterProfiles = options.characterProfiles;
	await runWriterPhase(ctx, {}, trackPhase);
	await runGamePhases(
		ctx,
		{
			editorOutput: 'Edited scene.',
			...(options.transitions ? { phaseEventTransitions: options.transitions } : {}),
			...(options.advancedToPhase ? { advancedToPhase: options.advancedToPhase } : {}),
		},
		trackPhase
	);
	return captured;
}

function entry(
	alignment: EndingAlignmentEntry['alignment'],
	points: number,
	actPhase: EndingAlignmentEntry['actPhase'],
	transitionKind: EndingAlignmentEntry['transitionKind']
): EndingAlignmentEntry {
	return { alignment, points, actPhase, transitionKind };
}

function transition(
	title: string,
	toStatus: PhaseEventTransition['toStatus'],
	endingAlignment: NonNullable<PhaseEventTransition['endingAlignment']>,
	actPhase?: ActPhase
): PhaseEventTransition {
	return {
		title,
		normalizedTitle: title.toLowerCase(),
		fromStatus: toStatus === 'active' ? 'untriggered' : 'active',
		toStatus,
		sceneNumber: 21,
		...(actPhase ? { actPhase } : {}),
		endingAlignment,
	};
}

const GOOD_CLIMAX_ACTIVATING = entry('good', 5, 'climax', 'activating');
const GOOD_CLIMAX_RESOLVING = entry('good', 5, 'climax', 'resolving');
const GOOD_RISING_RESOLVING = entry('good', 5, 'rising-action', 'resolving');

describe('ending alignment runtime wiring', () => {
	beforeEach(() => {
		executeStreamingPhaseMock.mockReset();
	});

	it.each(LOCALES)('%s: Writer renders the pre-turn not-aligned section for empty entries with no leftover token', async (locale) => {
		await loadLocaleStrings(locale);
		const captured = await capturePhasePrompts('phaseEvent', [], 'rising-action');
		const expected = formatEndingAlignmentSection(scoreEndingAlignment([]), 'rising-action', 'writer');

		expect(expected).toContain(`### ${ls('pipeline.endingAlignment.heading')}`);
		expect(expected).toContain(ls('pipeline.endingAlignment.tiers.notAligned'));

		const writer = captured.WRITER?.prompt;
		expect(writer).toBeDefined();
		expect(writer).toContain(expected);
		expect(writer).not.toContain('{{endingAlignment}}');
	});

	it.each(LOCALES)(
		'%s: Writer renders the pre-turn aligned tier for populated entries and ignores same-turn transitions',
		async (locale) => {
			await loadLocaleStrings(locale);
			const entries = [GOOD_CLIMAX_RESOLVING, GOOD_RISING_RESOLVING];
			const preTurn = scoreEndingAlignment(entries);
			expect(preTurn.tier).toBe('aligned');
			const expected = formatEndingAlignmentSection(preTurn, 'rising-action', 'writer');

			const sameTurnBad = transition('The Vault', 'resolved', { alignment: 'bad', points: 5 }, 'rising-action');
			const captured = await capturePhasePrompts('phaseEvent', entries, 'rising-action', {
				transitions: [sameTurnBad],
			});

			const writer = captured.WRITER?.prompt;
			expect(writer).toBeDefined();
			expect(writer).toContain(expected);
			expect(writer).not.toContain('{{endingAlignment}}');
		}
	);

	it.each(LOCALES)('%s: guidance mode omits ### Ending Alignment even when the template carries the placeholder', async (locale) => {
		await loadLocaleStrings(locale);
		const captured = await capturePhasePrompts('guidance', null, 'rising-action');
		const heading = `### ${ls('pipeline.endingAlignment.heading')}`;

		for (const phase of ['WRITER', 'GAME_MASTER', 'PLOT_PLANNER'] as const) {
			const prompt = captured[phase]?.prompt;
			expect(prompt, phase).toBeDefined();
			expect(prompt, phase).not.toContain(heading);
			expect(prompt, phase).not.toContain('{{endingAlignment}}');
			expect(prompt, phase).not.toContain(ls('pipeline.endingAlignment.tiers.notAligned'));
		}
	});

	it.each(LOCALES)(
		'%s: GM and Planner fold same-turn transition alignment into the pre-turn score with transition-kind weights',
		async (locale) => {
			await loadLocaleStrings(locale);
			const preTurnEntries = [GOOD_CLIMAX_ACTIVATING];
			expect(scoreEndingAlignment(preTurnEntries).tier).toBe('not-aligned');

			const transitions = [
				transition('The Vault', 'active', { alignment: 'good', points: 5 }, 'climax'),
				transition('Blood Moon', 'resolved', { alignment: 'good', points: 5 }, 'climax'),
			];
			const combined = [...preTurnEntries, entry('good', 5, 'climax', 'activating'), entry('good', 5, 'climax', 'resolving')];
			const effective = scoreEndingAlignment(combined);
			expect(effective.tier).toBe('aligned');
			const roleByPhase = { GAME_MASTER: 'gameMaster', PLOT_PLANNER: 'plotPlanner' } as const;

			const captured = await capturePhasePrompts('phaseEvent', preTurnEntries, 'rising-action', {
				transitions,
			});

			for (const phase of ['GAME_MASTER', 'PLOT_PLANNER'] as const) {
				const expected = formatEndingAlignmentSection(effective, 'rising-action', roleByPhase[phase]);
				const prompt = captured[phase]?.prompt;
				expect(prompt, phase).toBeDefined();
				expect(prompt, phase).toContain(expected);
				expect(prompt, phase).not.toContain('{{endingAlignment}}');
			}
			expect(captured.WRITER?.prompt).toContain(
				formatEndingAlignmentSection(scoreEndingAlignment(preTurnEntries), 'rising-action', 'writer')
			);
		}
	);

	it.each(LOCALES)(
		'%s: same-turn advance-phase renders alignment against the effective phase while the transition keeps pre-advance weight',
		async (locale) => {
			await loadLocaleStrings(locale);
			const preTurnEntries = [GOOD_RISING_RESOLVING];
			const transitions = [transition('The Vault', 'resolved', { alignment: 'bad', points: 5 })];
			const expectedEntries = [...preTurnEntries, entry('bad', 5, 'rising-action', 'resolving')];
			const expectedResult = scoreEndingAlignment(expectedEntries);
			expect(expectedResult.tier).toBe('not-aligned');
			const wrongWeight = formatEndingAlignmentSection(
				scoreEndingAlignment([...preTurnEntries, entry('bad', 5, 'climax', 'resolving')]),
				'climax',
				'gameMaster'
			);

			const captured = await capturePhasePrompts('phaseEvent', preTurnEntries, 'rising-action', {
				transitions,
				advancedToPhase: 'climax',
			});

			const expectedByPhase = {
				GAME_MASTER: formatEndingAlignmentSection(expectedResult, 'climax', 'gameMaster'),
				PLOT_PLANNER: formatEndingAlignmentSection(expectedResult, 'climax', 'plotPlanner'),
			};
			for (const phase of ['GAME_MASTER', 'PLOT_PLANNER'] as const) {
				const expected = expectedByPhase[phase];
				expect(expected).toContain(ls('pipeline.endingAlignment.labels.currentPhase', { phase: getLocalizedActPhase('climax') }));
				expect(wrongWeight).not.toBe(expected);

				const prompt = captured[phase]?.prompt;
				expect(prompt, phase).toBeDefined();
				expect(prompt, phase).toContain(expected);
				expect(prompt, phase).not.toContain(wrongWeight);
				expect(prompt, phase).not.toContain('{{endingAlignment}}');
			}
			expect(captured.WRITER?.prompt).toContain(
				formatEndingAlignmentSection(scoreEndingAlignment(preTurnEntries), 'rising-action', 'writer')
			);
		}
	);

	it.each(LOCALES)(
		'%s: Writer receives Writer resolution guidance while GM and Planner receive role-scoped resolution guidance',
		async (locale) => {
			await loadLocaleStrings(locale);
			const entries = [GOOD_CLIMAX_RESOLVING, GOOD_RISING_RESOLVING];
			const result = scoreEndingAlignment(entries);
			expect(result.tier).toBe('aligned');
			const expectedByPhase = {
				WRITER: formatEndingAlignmentSection(result, 'resolution', 'writer'),
				GAME_MASTER: formatEndingAlignmentSection(result, 'resolution', 'gameMaster'),
				PLOT_PLANNER: formatEndingAlignmentSection(result, 'resolution', 'plotPlanner'),
			};

			const captured = await capturePhasePrompts('phaseEvent', entries, 'resolution');

			for (const phase of ['WRITER', 'GAME_MASTER', 'PLOT_PLANNER'] as const) {
				const prompt = captured[phase]?.prompt;
				expect(prompt, phase).toBeDefined();
				expect(prompt, phase).toContain(expectedByPhase[phase]);
				expect(prompt, phase).not.toContain('{{endingAlignment}}');
			}
			expect(captured.WRITER?.prompt, 'WRITER').toContain('end-act');
			expect(captured.GAME_MASTER?.prompt, 'GAME_MASTER').not.toContain('end-act');
			expect(captured.PLOT_PLANNER?.prompt, 'PLOT_PLANNER').not.toContain('end-act');
		}
	);

	it.each(LOCALES)(
		'%s: Tiers 0–2 shared prefix stays byte-identical across phases regardless of alignment entries or same-turn transitions',
		async (locale) => {
			await loadLocaleStrings(locale);
			const profileHeader = `## ${ls('common.headers.characterProfiles')}`;
			const sharedOptions: CaptureOptions = {
				upcomingScenePlot: [
					'# Phase Events',
					'',
					'## Standalone Events',
					'',
					'- **Event:** The Vault',
					'  - **Trigger:** Open the vault door',
					'  - **Outcome:** The vault reveals the sealed letter',
					'  - **Ending Alignment:** Toward **Bad** if *Rosa* lies',
				].join('\n'),
				scenesSections: ['## Scene 21\n\nScene body'],
				characterProfiles: [`${profileHeader}\n\nElena`],
			};
			const sharedPrefix = (phase: CapturedPhase): string[] => {
				const profileIndex = phase.messages.findIndex((m) => m.startsWith(profileHeader));
				expect(profileIndex).toBeGreaterThan(-1);
				return phase.messages.slice(0, profileIndex + 1);
			};

			const baseline = await capturePhasePrompts('phaseEvent', [], 'rising-action', sharedOptions);
			const baselinePrefix = sharedPrefix(baseline.WRITER!);
			expect(sharedPrefix(baseline.GAME_MASTER!)).toEqual(baselinePrefix);
			expect(sharedPrefix(baseline.PLOT_PLANNER!)).toEqual(baselinePrefix);

			const varied = await capturePhasePrompts('phaseEvent', [GOOD_CLIMAX_RESOLVING], 'rising-action', {
				...sharedOptions,
				transitions: [transition('The Vault', 'resolved', { alignment: 'bad', points: 5 }, 'climax')],
				advancedToPhase: 'climax',
			});
			for (const phase of ['WRITER', 'GAME_MASTER', 'PLOT_PLANNER'] as const) {
				expect(sharedPrefix(varied[phase]!), phase).toEqual(baselinePrefix);
			}
		}
	);
});

import { describe, expect, it, beforeAll } from 'vitest';
import { plotPlannerPhaseTransitionSection, gmPhaseTransitionSection, gmNewPhasePlanSection } from '#lib/definitions/pipeline-sections.ts';
import {
	getLocalizedActPhase,
	phaseEventActiveReferenceDescription,
	phaseEventFullPlanDescription,
	phaseEventGmNewPhasePlanDescription,
	phaseEventGmTransitionFallbackDescription,
	phaseEventPlotPlannerTransitionDescription,
	phaseEventResolvedDescription,
	phaseEventTurnUpdatesDescription,
	upcomingScenePlotPhaseEventSummaryDescription,
} from '#lib/definitions/pipeline-prompts.ts';
import {
	actPlotHeader,
	actSummaryHeader,
	editorOutputHeader,
	scenesHeader,
	upcomingScenePlotHeader,
} from '#lib/definitions/common-headers.ts';
import { loadLocaleStrings, ls } from '#lib/localization/index.ts';
import type { ActPhase } from '#lib/ai/narrative-types.ts';

const LOCALES = ['en', 'zh-Hant-HK'] as const;
type Locale = (typeof LOCALES)[number];

const PROMPTS = import.meta.glob('../fs/*/prompts/plot-planner/phase-event-plot-planner-prompt.md', {
	eager: true,
	query: '?raw',
	import: 'default',
}) as Record<string, string>;

function plannerPrompt(locale: Locale): string {
	const key = `../fs/${locale}/prompts/plot-planner/phase-event-plot-planner-prompt.md`;
	const text = PROMPTS[key];
	if (text === undefined) throw new Error(`bundled prompt not found: ${key}`);
	return text;
}

function sectionBody(text: string, heading: string): string {
	const start = text.indexOf(heading);
	expect(start, heading).toBeGreaterThanOrEqual(0);
	const rest = text.slice(start + heading.length);
	const nextHeading = rest.indexOf('\n## ');
	return nextHeading === -1 ? rest : rest.slice(0, nextHeading);
}

const EXPECTED: Record<
	Locale,
	{
		sceneNumber: number;
		previousPhase: ActPhase;
		nextPhase: ActPhase;
		header: string;
		newPhaseHeader: string;
		refreshHeading: string;
		redactedPlan: string;
		plannerTransitionSnippets: string[];
		gmFallbackSnippets: string[];
		gmNewPlanSnippets: string[];
		plannerExceptionSnippets: string[];
	}
> = {
	en: {
		sceneNumber: 7,
		previousPhase: 'rising-action',
		nextPhase: 'climax',
		header: 'Phase Transition (Scene 7)',
		newPhaseHeader: 'New Phase Events (Climax)',
		refreshHeading: '## Refresh Guidance',
		redactedPlan: [
			'# Phase Events',
			'',
			'## Standalone Events',
			'',
			'- **Event:** The Sealed Gate',
			'  - **Trigger:** The player approaches the gate.',
		].join('\n'),
		plannerTransitionSnippets: ['`# Upcoming Scene Plot`', 'retired', 'fresh slate', '`Open Threads`', '`# Scenes`', '`## Editor Output`'],
		gmFallbackSnippets: ['`# Upcoming Scene Plot`', 'retired', 'do not target', '`## Editor Output`', '`# Act Plot`', 'No Spoilers'],
		gmNewPlanSnippets: ['supersedes', '`# Upcoming Scene Plot`', 'ignore the retired plan', 'untriggered', 'without revealing'],
		plannerExceptionSnippets: [
			'`# {{phaseEventPhaseTransitionHeader}}`',
			"do not preserve the retired phase's events",
			'plan a fresh slate for the new phase',
			'unresolved `Open Threads`',
			'grounded in `# {{scenesHeader}}` and `## {{editorOutputHeader}}`',
		],
	},
	'zh-Hant-HK': {
		sceneNumber: 7,
		previousPhase: 'rising-action',
		nextPhase: 'climax',
		header: '階段推進 (場景 7)',
		newPhaseHeader: '新階段事件 (高潮)',
		refreshHeading: '## 更新規劃指引',
		redactedPlan: ['# 階段事件', '', '## 獨立事件', '', '- **事件:** 封印之門', '  - **觸發條件:** 玩家走近石門。'].join('\n'),
		plannerTransitionSnippets: ['`# 下一場景劇情`', '已作廢', '全新的階段事件', '未解線索', '`# 場景`', '`## 編輯輸出`'],
		gmFallbackSnippets: ['`# 下一場景劇情`', '已作廢', '請勿以其中的事件為目標', '`## 編輯輸出`', '`# 章節劇情`', '不得劇透'],
		gmNewPlanSnippets: ['取代', '`# 下一場景劇情`', '忽略上方已作廢的計劃', '未觸發', '不得揭露'],
		plannerExceptionSnippets: [
			'`# {{phaseEventPhaseTransitionHeader}}`',
			'不保留已作廢階段的事件',
			'改為新階段規劃全新事件',
			'相關未解線索',
			'`# {{scenesHeader}}` 與 `## {{editorOutputHeader}}`',
		],
	},
};

for (const locale of LOCALES) {
	const expected = EXPECTED[locale];

	describe(`phase transition sections (${locale})`, () => {
		beforeAll(async () => {
			await loadLocaleStrings(locale);
		});

		it('renders the Plot Planner phase transition section with rule framing, semantics, and no leftover placeholders', () => {
			const output = plotPlannerPhaseTransitionSection(expected.sceneNumber, expected.previousPhase, expected.nextPhase);
			const prefix = `# ${expected.header}\n\n---\n\n`;

			expect(output.startsWith(prefix)).toBe(true);
			const body = output.slice(prefix.length);
			expect(body).toContain(getLocalizedActPhase(expected.previousPhase));
			expect(body).toContain(getLocalizedActPhase(expected.nextPhase));
			expect(body).toContain(String(expected.sceneNumber));
			for (const snippet of expected.plannerTransitionSnippets) {
				expect(body, snippet).toContain(snippet);
			}
			expect(output).not.toMatch(/\{\{\w+\}\}/);
		});

		it('renders the GM phase transition fallback section with rule framing, semantics, and no leftover placeholders', () => {
			const output = gmPhaseTransitionSection(expected.sceneNumber, expected.previousPhase, expected.nextPhase);
			const prefix = `# ${expected.header}\n\n---\n\n`;

			expect(output.startsWith(prefix)).toBe(true);
			const body = output.slice(prefix.length);
			expect(body).toContain(getLocalizedActPhase(expected.previousPhase));
			expect(body).toContain(getLocalizedActPhase(expected.nextPhase));
			expect(body).toContain(String(expected.sceneNumber));
			for (const snippet of expected.gmFallbackSnippets) {
				expect(body, snippet).toContain(snippet);
			}
			expect(output).not.toMatch(/\{\{\w+\}\}/);
		});

		it('renders the GM new phase plan section with header, description before rule, trimmed redacted plan after rule, and guards empty input', () => {
			const output = gmNewPhasePlanSection(
				expected.sceneNumber,
				expected.previousPhase,
				expected.nextPhase,
				`\n\n${expected.redactedPlan}\n\n`
			);
			const [headerAndDesc, planBody, ...extra] = output.split('\n\n---\n\n');

			expect(extra).toEqual([]);
			expect(headerAndDesc.startsWith(`# ${expected.newPhaseHeader}\n\n`)).toBe(true);
			const desc = headerAndDesc.slice(`# ${expected.newPhaseHeader}\n\n`.length);
			expect(desc).toContain(getLocalizedActPhase(expected.previousPhase));
			expect(desc).toContain(getLocalizedActPhase(expected.nextPhase));
			expect(desc).toContain(String(expected.sceneNumber));
			for (const snippet of expected.gmNewPlanSnippets) {
				expect(desc, snippet).toContain(snippet);
			}
			expect(planBody).toBe(expected.redactedPlan);
			expect(output).not.toMatch(/\{\{\w+\}\}/);

			expect(gmNewPhasePlanSection(expected.sceneNumber, expected.previousPhase, expected.nextPhase, '')).toBe('');
			expect(gmNewPhasePlanSection(expected.sceneNumber, expected.previousPhase, expected.nextPhase, '   \n\t  ')).toBe('');
		});

		it('bundled Plot Planner prompt states the phase-transition fresh-slate exception in Refresh Guidance', () => {
			const guidance = sectionBody(plannerPrompt(locale), expected.refreshHeading);

			for (const snippet of expected.plannerExceptionSnippets) {
				expect(guidance, snippet).toContain(snippet);
			}
		});

		it('resolves section headers in every Phase Events description from locale strings', () => {
			for (const key of [
				'fullPreviousPlan',
				'activePlannedReference',
				'turnStatusUpdates',
				'plotPlannerPhaseTransition',
				'gmPhaseTransitionFallback',
				'gmNewPhasePlan',
				'resolvedEvents',
			]) {
				expect(ls(`pipeline.phaseEvents.descriptions.${key}`), key).toMatch(/\{\{\w+Header\}\}/);
			}

			const params = {
				sceneNumber: expected.sceneNumber,
				previousPhase: getLocalizedActPhase(expected.previousPhase),
				nextPhase: getLocalizedActPhase(expected.nextPhase),
			};
			const descriptions = [
				phaseEventFullPlanDescription(),
				phaseEventActiveReferenceDescription(),
				phaseEventTurnUpdatesDescription(expected.sceneNumber),
				phaseEventPlotPlannerTransitionDescription(params),
				phaseEventGmTransitionFallbackDescription(params),
				phaseEventGmNewPhasePlanDescription(params),
				phaseEventResolvedDescription(),
			];
			for (const description of descriptions) expect(description).not.toMatch(/\{\{\w+\}\}/);

			const combined = descriptions.join('\n');
			for (const header of [
				`# ${upcomingScenePlotHeader()}`,
				`# ${scenesHeader()}`,
				`# ${actSummaryHeader()}`,
				`## ${editorOutputHeader()}`,
				`# ${actPlotHeader()}`,
			]) {
				expect(combined, header).toContain(header);
			}

			const resolvedDescription = phaseEventResolvedDescription();
			expect(resolvedDescription).toContain(`# ${scenesHeader()}`);
			expect(resolvedDescription).toContain(`# ${actSummaryHeader()}`);
		});

		it('keeps the phase-event summary description section headers as locale placeholders', () => {
			const raw = ls('pipeline.extraction.upcomingScenePlotDescription.phaseEventSummary');
			expect(raw).toContain('{{scenesHeader}}');
			expect(raw).toContain('{{actSummaryHeader}}');

			const description = upcomingScenePlotPhaseEventSummaryDescription();
			expect(description).toContain(`# ${scenesHeader()}`);
			expect(description).toContain(`# ${actSummaryHeader()}`);
		});
	});
}

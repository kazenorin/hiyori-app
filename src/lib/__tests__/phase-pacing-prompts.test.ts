import { describe, expect, it, beforeAll } from 'vitest';
import { formatPhasePacingSection } from '#lib/definitions/phase-pacing-section.ts';
import { getLocalizedActPhase, sceneCountLabel, writerPhaseAdvancement } from '#lib/definitions/pipeline-prompts.ts';
import { actPlotHeader } from '#lib/definitions/common-headers.ts';
import { loadLocaleStrings, ls } from '#lib/localization/index.ts';
import type { PhasePacing, PhasePacingStatus } from '#lib/ai/act-phase-pacing.ts';

const LOCALES = ['en', 'zh-Hant-HK'] as const;
type Locale = (typeof LOCALES)[number];

const PROMPTS = import.meta.glob('../fs/*/prompts/*/*.md', {
	eager: true,
	query: '?raw',
	import: 'default',
}) as Record<string, string>;

type PromptCategory = 'writer' | 'game-master' | 'plot-planner' | 'act';

function prompt(locale: Locale, category: PromptCategory, name: string): string {
	const key = `../fs/${locale}/prompts/${category}/${name}.md`;
	const text = PROMPTS[key];
	if (text === undefined) throw new Error(`bundled prompt not found: ${key}`);
	return text;
}

const PHASE_EVENT_WRITER = 'phase-event-writer-extraction-prompt';
const PHASE_EVENT_GM = 'phase-event-game-master-extraction-prompt';
const PHASE_EVENT_PLANNER = 'phase-event-plot-planner-prompt';
const ACT_PLOT_GENERATION_PROMPT = 'phase-event-act-plot-generation-prompt';
const ACT_PLOT_TEMPLATE = 'phase-event-act-plot-template';
/** Locale-specific evidence that each guidance branch says what the shared policy requires. */
const POLICY_SNIPPETS: Record<Locale, Record<PhasePacingStatus | 'shared', string[]>> = {
	en: {
		shared: ['not a quota or deadline', 'Exceeding it is allowed and expected'],
		within: ["Follow the player's direction", 'No pressure to resolve or wrap up the phase'],
		over: [
			'Do not force the player back if the current path is engaging',
			'keep momentum',
			'avoid dragging out exhausted exchanges',
			'let active beats move toward concrete outcomes',
		],
		review: [
			'strictly as a repetition check, not a quota violation',
			'identify the last scene that materially changed the stakes, relationships, or situation',
			'meaningful development, new stakes, or lasting change',
			'without rushing the phase',
			'circle a decision or negotiation',
			"gently steer back toward the planned direction using your role's output",
			'do not force choices',
			'invalidate player actions',
			'reveal hidden plan details',
			'When steering back, stay in-fiction:',
			'close an exhausted exchange',
			'Keep every beat in character:',
		],
		unavailable: ['Do not invent a value or use a default', 'follow the rest of the phase instructions'],
	},
	'zh-Hant-HK': {
		shared: ['不是配額或期限', '超出分配是允許的, 也在預期之內'],
		within: ['請依循玩家的方向發展', '無需急於解決或收束階段'],
		over: ['若目前路線仍引人入勝, 請勿強行拉回玩家', '維持敘事節奏', '避免拖長已無進展的對話', '讓進行中的節拍朝具體結果推進'],
		review: [
			'嚴格視為重複停滯檢查, 而非配額違規',
			'請先找出最後一個實質改變利害關係、人物關係或局勢的場景',
			'有意義的發展、新的利害關係或持久的改變',
			'不必急於收束階段',
			'反覆圍繞同一個決定或談判',
			'請透過你所在角色的職責與輸出, 溫和地引回預定方向',
			'不要強迫選擇',
			'否定玩家行動',
			'揭露隱藏的計劃細節',
			'引回方向時請維持在故事之內:',
			'結束已無進展的對話',
			'每個節拍都須符合角色性格:',
		],
		unavailable: ['請勿自行編造數值或套用預設值', '請依循其餘階段指引'],
	},
};

const NUMERIC_CASES: PhasePacing[] = [
	{ phase: 'introduction', referenceScenes: 5, scenesInPhase: 2, overBy: 0, graceScenes: 2, status: 'within' },
	{ phase: 'rising-action', referenceScenes: 12, scenesInPhase: 13, overBy: 1, graceScenes: 3, status: 'over' },
	{ phase: 'climax', referenceScenes: 8, scenesInPhase: 12, overBy: 4, graceScenes: 2, status: 'review' },
];

const UNAVAILABLE_CASES: PhasePacing[] = [
	{ phase: null, referenceScenes: null, scenesInPhase: null, overBy: null, graceScenes: null, status: 'unavailable' },
	{ phase: 'climax', referenceScenes: 8, scenesInPhase: null, overBy: null, graceScenes: 2, status: 'unavailable' },
];

function countOccurrences(haystack: string, needle: string): number {
	return haystack.split(needle).length - 1;
}

function pacingGuidance(status: PhasePacingStatus): string {
	return ls(`pipeline.phasePacing.guidance.${status}`, { actPlotHeader: actPlotHeader() });
}

for (const locale of LOCALES) {
	describe(`phase pacing prompts (${locale})`, () => {
		beforeAll(async () => {
			await loadLocaleStrings(locale);
		});

		it('adds the shared phasePacing block to the phase-event Writer, GM, and Planner prompts', () => {
			for (const name of [PHASE_EVENT_WRITER, PHASE_EVENT_GM, PHASE_EVENT_PLANNER]) {
				const category: PromptCategory = name === PHASE_EVENT_WRITER ? 'writer' : name === PHASE_EVENT_GM ? 'game-master' : 'plot-planner';
				expect(countOccurrences(prompt(locale, category, name), '{{phasePacing}}'), name).toBe(1);
			}
		});

		it('places phasePacing, endingAlignment, actConclusion, and phaseAdvancement inside Act Phases before Grounding Check and Output Format', () => {
			const writer = prompt(locale, 'writer', PHASE_EVENT_WRITER);
			expect(countOccurrences(writer, '{{phaseAdvancement}}')).toBe(1);
			expect(countOccurrences(writer, '{{actConclusion}}')).toBe(1);
			const skipReadIndex = writer.indexOf('{{skipPreviousSceneRead}}');
			const boundariesIndex = writer.indexOf('{{actPhaseBoundaries}}');
			const pacingIndex = writer.indexOf('{{phasePacing}}');
			const endingAlignmentIndex = writer.indexOf('{{endingAlignment}}');
			const conclusionIndex = writer.indexOf('{{actConclusion}}');
			const advancementIndex = writer.indexOf('{{phaseAdvancement}}');
			const groundingHeading = locale === 'en' ? '## Grounding Check' : '## 根據檢查';
			const groundingIndex = writer.indexOf(groundingHeading);
			const outputHeading = locale === 'en' ? '## Output Format' : '## 輸出格式';
			const outputIndex = writer.indexOf(outputHeading);
			expect(skipReadIndex).toBeGreaterThan(-1);
			expect(boundariesIndex).toBeGreaterThan(skipReadIndex);
			expect(pacingIndex).toBeGreaterThan(boundariesIndex);
			expect(endingAlignmentIndex).toBeGreaterThan(pacingIndex);
			expect(conclusionIndex).toBeGreaterThan(endingAlignmentIndex);
			expect(advancementIndex).toBeGreaterThan(conclusionIndex);
			expect(groundingIndex).toBeGreaterThan(advancementIndex);
			expect(outputIndex).toBeGreaterThan(groundingIndex);
		});

		it('writer no longer carries the estimate/threshold pacing template and advances on content, not count', () => {
			const writer = prompt(locale, 'writer', PHASE_EVENT_WRITER);
			for (const placeholder of [
				'{{currentActPhaseProgress}}',
				'{{estimatedPhaseLength}}',
				'{{earlyPhaseThreshold}}',
				'{{latePhaseThreshold}}',
			]) {
				expect(writer, placeholder).not.toContain(placeholder);
			}

			const removedWording =
				locale === 'en'
					? [
							'Phase Progress & Pacing',
							'Loose target for phase length',
							'Early Phase',
							'Late Phase',
							'Pacing Guidance',
							'prioritize phase advancement',
						]
					: ['階段進度與節奏', '彈性目標', '階段前期', '階段後期', '節奏指引', '優先考慮推進階段'];
			for (const wording of removedWording) expect(writer, wording).not.toContain(wording);

			const earlyFragment = writerPhaseAdvancement(getLocalizedActPhase('rising-action'), false);
			const fallingActionFragment = writerPhaseAdvancement(getLocalizedActPhase('falling-action'), true);
			const contentLed =
				locale === 'en'
					? [
							'### Phase Advancement',
							'when **either**:',
							'natural resting point',
							"bypass or resolve the current phase's milestone",
							'Scene count and off-plan exploration alone are not triggers',
							'do not stall just to clear every secondary beat',
						]
					: [
							'### 階段推進',
							'符合以下**任一**條件',
							'自然的暫停點',
							'繞過或解決目前階段的里程碑',
							'僅憑場景數或計劃外探索本身不構成觸發條件',
							'切勿只為了走完每一個次要節拍而停滯不前',
						];
			for (const fragment of [earlyFragment, fallingActionFragment]) {
				for (const snippet of contentLed) expect(fragment, snippet).toContain(snippet);
				expect(fragment).not.toContain('When the `advance-phase` tool is available');
				expect(fragment).not.toContain('當 `advance-phase` 工具可用');
				for (const line of fragment.split('\n')) {
					expect(line, `no 4+ space code-block indent: ${JSON.stringify(line)}`).not.toMatch(/^ {4}/);
				}
			}
			const concludeClause = locale === 'en' ? 'choose to conclude the act' : '決定結束本章節';
			expect(earlyFragment).not.toContain(concludeClause);
			expect(fallingActionFragment).toContain(concludeClause);

			const endActDescription = ls('tools.endAct.description', {
				good: ls('common.descriptions.endings.good'),
				bad: ls('common.descriptions.endings.bad'),
				bittersweet: ls('common.descriptions.endings.bittersweet'),
				alternative: ls('common.descriptions.endings.alternative'),
			});
			expect(endActDescription).toContain(locale === 'en' ? 'before writing any scene text' : '在撰寫任何場景文字之前');
			expect(endActDescription).not.toContain('during reasoning');
			expect(endActDescription).not.toContain('在推理期間');
		});

		it('GM review rule distinguishes productive off-plan exploration from looping while keeping real alternatives', () => {
			const gm = prompt(locale, 'game-master', PHASE_EVENT_GM);
			const precedence =
				locale === 'en'
					? [
							'When the Phase Pacing status is `review`:',
							'if recent scenes are adding meaningful off-plan development',
							'overrides the 2-decision target-event minimum',
							'genuine off-plan alternatives stay open alongside any planned option',
							'If recent scenes are looping without changing the situation',
							'prioritize offering 2–3 concrete, appealing choices',
							'never forcing a choice',
							'Event Steering',
						]
					: [
							'當階段節奏狀態為「需檢視」時:',
							'若近期場景正在計劃外帶來有意義的發展',
							'此原則優先於上方「至少 2 個選項切入目標事件」的要求',
							'連同預定方向的選項一併保留真正可行的替代方案',
							'若近期場景正在原地打轉而未改變局勢',
							'優先提供 2–3 個立足於玩家目前能察覺或嘗試範圍的具體且具吸引力的選項',
							'絕不強迫玩家選擇',
							'事件引導',
						];
			for (const snippet of precedence) expect(gm, snippet).toContain(snippet);
			expect(gm).not.toContain('Do not force a phase transition prematurely');
			expect(gm).not.toContain('不可過早強迫轉換故事階段');
		});

		it('advance-phase description is content-led and explicitly rejects the scene count as a trigger', () => {
			const phase = (id: 'introduction' | 'rising-action' | 'climax' | 'falling-action' | 'resolution') =>
				`\`${id}\`: ${getLocalizedActPhase(id)}`;
			const description = ls('tools.advancePhase.description', {
				introduction: phase('introduction'),
				risingAction: phase('rising-action'),
				climax: phase('climax'),
				fallingAction: phase('falling-action'),
				resolution: phase('resolution'),
			});

			expect(description).not.toMatch(/\{\{\w+\}\}/);
			expect(description).not.toContain('target number of scenes');
			expect(description).not.toContain('Primary Trigger');
			expect(description).not.toContain('**AND**');
			expect(description).not.toMatch(/\bAND\b/);
			expect(description).not.toContain('目標場景數量');
			expect(description).not.toContain('主要觸發條件');
			expect(description).not.toContain('**且**');

			const contentLed =
				locale === 'en'
					? [
							'at most once per scene',
							'before writing any scene text',
							'Not concluding the act:',
							'Natural resting point:',
							'core narrative purpose of the current act phase has been established or resolved (or substantially realized across prior scenes under `review` pacing)',
							"bypass or resolve the current phase's milestone",
							'Not triggers on their own:',
							"Reaching or exceeding the phase's reference allocation.",
						]
					: [
							'最多只能使用一次',
							'在撰寫任何場景文字之前呼叫',
							'未結束本章節:',
							'自然的暫停點:',
							'核心敘事目的已確立或解決 (或在「需檢視」節奏下已於先前場景中實質達成)',
							'繞過或解決目前階段的里程碑',
							'以下本身不構成觸發條件:',
							'達到或超過階段的參考場景分配。',
						];
			for (const snippet of contentLed) expect(description, snippet).toContain(snippet);
			expect(description).not.toContain('during reasoning');
			expect(description).not.toContain('在推理期間');
			// Ensure YAML block scalar stripped outer indentation so paragraphs are not code blocks.
			for (const line of description.split('\n')) {
				expect(line, `no 4+ space code-block indent: ${JSON.stringify(line)}`).not.toMatch(/^ {4}/);
			}
		});

		it('advance-phase justification asks for a content-led trigger rather than the retired milestone conditions', () => {
			const actWithNumber = ls('common.labels.actWithNumber', { actNumber: 1 });
			const justification = ls('tools.advancePhase.parameters.justification', { actWithNumber });
			expect(justification).not.toMatch(/\{\{\w+\}\}/);
			expect(justification).not.toContain('(a)(i)');
			expect(justification).not.toContain('(b)');
			expect(justification).not.toContain('milestone condition');
			expect(justification).not.toContain('里程碑條件');

			const snippets =
				locale === 'en'
					? ['content-led trigger', 'natural resting point', 'scene count is not a trigger', 'Explain how the trigger is met']
					: ['以劇情內容為依據的觸發條件', '自然的暫停點', '場景數不是觸發條件', '說明該觸發條件如何成立'];
			for (const snippet of snippets) expect(justification, snippet).toContain(snippet);
			expect(justification, 'act label').toContain(actWithNumber);

			const divergenceScore = ls('tools.advancePhase.parameters.playerDivergenceScore');
			expect(divergenceScore).not.toContain('permanently altered');
			expect(divergenceScore).not.toContain('永久改變');
			expect(divergenceScore).toContain(locale === 'en' ? 'bypassed or resolved' : '繞過或解決');
		});

		it('Planner preserves and prunes active events, enforces deterministic schema and materiality bar, reconciles off-plan alignment, and avoids duplicated rules', () => {
			const planner = prompt(locale, 'plot-planner', PHASE_EVENT_PLANNER);
			const guidance =
				locale === 'en'
					? [
							'Continue relevant events using `Status` markers in `# {{upcomingScenePlotHeader}}`',
							'Preserve with **exact `Event` titles** so tracking stays linked',
							'Partially consumed `Active`',
							'rewrite remaining fields (`Trigger`, `Outcome`, `State Delta`, `Constraints`)',
							'Retire or replace (grounding any follow-up Chain Events',
							'Drop events superseded by recent scenes or below the materiality bar',
							'never prune the sole route serving `Current Purpose` without replacing it or updating `## Phase Focus`',
							'plan a fresh slate for the new phase',
							'carry forward only relevant unresolved `Open Threads`',
							"read preserved events' `Outcome`, `State Delta`, `Constraints`, and `Ending Alignment` from it rather than the summarized `# {{upcomingScenePlotHeader}}`",
							'support that direction in your events and state in `Ending Alignment`',
							"`shifts`, `defers`, or `pauses` the Act Plot's ending trajectories",
							'When review finds a loop',
							'plan a limited in-fiction route (events, consequences, opportunities, or choices) back toward the next relevant planned beat',
							'Do not require a phase advance',
							"Reframe `# {{actPlotHeader}}`'s `Core Conflict` around how story events, revelations, or changed stakes have shaped it so far",
							'rather than restating the static Act Plot',
							'Formulate a broad, phase-level `Current Purpose` for {{currentActPhase}}',
							'If story events have substantially diverged, establish a new purpose',
							'if a mid-phase refresh finds the original goal already met, pivot to remaining phase work',
							'Keep `Current Purpose` durable across multiple scenes rather than a scene-by-scene checklist',
							'at least one credible route whose `Outcome` and `State Delta` materially advance, test, or resolve `Current Purpose`',
							'`Ending Alignment` does not substitute',
							'though individual events may still support off-plan exploration or alternatives',
							'`## Phase Focus` adapts `Core Conflict` to live stakes',
							'states a durable, phase-level `Current Purpose` (adapted from `# {{actPlotHeader}}`, redefined after major divergence, or pivoted to remaining phase work if the original goal is already met)',
							"materially addressed by at least one event's `Outcome` and `State Delta`",
							'only for substantive off-plan arcs with real stakes, never filler',
							'omit uncovered threads rather than padding',
							'All NPC reactions, refusals, and concessions align with established character profiles and stakes',
							'Evolved central tension shaped by story events so far',
							'adapt `# {{actPlotHeader}}` to live stakes, or frame how it manifests at act start',
							'Broad, durable phase-level objective for {{currentActPhase}} (not a scene-by-scene checklist)',
							'pivot to remaining phase work if the original goal is already met',
							'Durable change to relationships, knowledge, leverage, inventory, world access, or closure',
							'no cosmetic/transient mood shifts',
							'up to 5 distinct Standalone Events',
							'typically 2–4 across distinct avenues',
							'Scale down to 1–2 focused events',
							'omit new long chains',
							'Always keep at least one consequential event overall',
							'Never pad to reach a count',
							'omit unused optional fields (and `## Chain Events` if empty)',
							'never include scene-count estimates anywhere in your output',
							'Scaling and formatting',
						]
					: [
							'目前階段為收束或結局時',
							'依據 `# {{upcomingScenePlotHeader}}` 中的 `狀態` 標記及上方任何 `# {{phaseEventTurnUpdatesHeader}}` 延續相關事件',
							'保留時維持**確切的 `事件` 標題**以便系統持續追蹤',
							'部分消耗的 `進行中`',
							'改寫剩餘欄位 (`觸發條件`、`結果`、`狀態變化`、`約束條件`)',
							'移除或替換 (若有後續連鎖事件',
							'捨棄被近期場景取代或不再符合實質性標準的事件',
							'除非已補上替代事件或更新 `## 階段焦點`，否則切勿修剪唯一服務於 `目前目的` 的路線',
							'改為新階段規劃全新事件',
							'僅延續立足於 `# {{scenesHeader}}` 與 `## {{editorOutputHeader}}` 的相關未解線索',
							'從中讀取保留事件的 `結果`、`狀態變化`、`約束條件` 與 `結局傾向`',
							'並在 `結局傾向` 中說明其如何',
							'`轉移`、`延後` 或 `暫緩` 章節劇情的結局軌跡',
							'當「需檢視」發現原地打轉時',
							'請以故事內的事件、後果、機會或選擇規劃有限路線，引回下一個相關預定節拍',
							'不要要求推進階段',
							'根據目前為止的故事發展、揭露的資訊或已改變的利害關係，重新詮釋 `# {{actPlotHeader}}` 中的 `核心衝突`',
							'而非照搬靜態的章節劇情',
							'為 {{currentActPhase}} 擬定一個宏觀、階段層面的 `目前目的`',
							'若故事發展已大幅偏離，則確立新的目的',
							'若於階段中段更新時原訂目標已達成，則轉向處理本階段其餘未完成的劇情推進',
							'確保 `目前目的` 在多個場景間持續有效，切勿寫成逐場核對清單',
							'整份計劃必須至少包含一條可信路線，以 `結果` 與 `狀態變化` 實質推進、考驗或解決 `目前目的`',
							'(`結局傾向` 不可替代)',
							'`## 階段焦點` 已因應當前利害關係調整 `核心衝突`',
							'並陳述階段層面、在多個場景間持續有效的 `目前目的`',
							'且至少有一個事件以 `結果` 與 `狀態變化` 實質推進、考驗或解決該目的',
							'`延後`/`暫緩` 僅限具實質利害關係的計劃外探索，切勿充數',
							'未觸及則省略，切勿湊數',
							'最多 5 個互不重疊的獨立事件',
							'通常為 2–4 個，涵蓋不同走向',
							'縮減為 1–2 個聚焦事件',
							'省略新長連鎖',
							'兩區段合計務必保留至少一個具實質影響的事件',
							'無連鎖事件則省略 `## 連鎖事件`',
							'輸出中任何位置都不可加入場景數量估算',
							'規模與格式規則',
						];
			for (const snippet of guidance) expect(planner, snippet).toContain(snippet);

			const deterministicAndSeparationRules =
				locale === 'en'
					? [
							'Materiality & authorial value',
							'prose could not infer from default world logic or routine interaction',
							'Every event earns its slot',
							'no cosmetic/transient mood shifts',
							'never filler',
							'omit uncovered threads rather than padding',
							'Produce your Phase Events',
							'do not use ambiguous modal hedging',
							'explicit conditional branches',
							'explicit structural shape',
							'Never leak preconditions or consequences into `Event` or `Trigger`',
							'Verifiable canon anchors',
							'Event `Status` is strictly system-managed',
							'owned exclusively by `## Open Threads`',
							'`advances`, `locks`, `shifts`, `defers`, or `pauses`',
							'# {{phaseEventFullPlanHeader}}',
							"read preserved events' `Outcome`, `State Delta`, `Constraints`, and `Ending Alignment` from it",
							'rather than the summarized `# {{upcomingScenePlotHeader}}`',
							'**unique** `Event` title',
							'titles serve as lookup keys',
							'# {{phaseEventTurnUpdatesHeader}}',
						]
					: [
							'實質性與設計價值',
							'散文無法僅憑預設世界邏輯或日常互動推導之內容',
							'每個事件皆具非顯而易見的確定性 `結果`',
							'切勿寫表面或短暫情緒波動',
							'切勿充數',
							'未觸及則省略，切勿湊數',
							'產出你的階段事件',
							'切勿使用模糊的語氣保留詞',
							'明確的條件分支',
							'明確指定輸出結構形態',
							'切勿將先決條件或後果洩漏到 `事件` 或 `觸發條件`',
							'可驗證的正史錨點',
							'事件的 `狀態` 完全由系統自動管理',
							'僅屬於 `## 未解線索`',
							'`推進`、`鎖定`、`轉移`、`延後` 或 `暫緩`',
							'# {{phaseEventFullPlanHeader}}',
							'從中讀取保留事件的 `結果`、`狀態變化`、`約束條件` 與 `結局傾向`',
							'而非摘要版的 `# {{upcomingScenePlotHeader}}`',
							'**唯一**的 `事件` 標題',
							'標題作為查閱用的鍵值',
							'# {{phaseEventTurnUpdatesHeader}}',
						];
			for (const snippet of deterministicAndSeparationRules) expect(planner, snippet).toContain(snippet);

			// Deduplication: sizing ranges and scene-count prohibition appear once (in Refresh Guidance)
			expect(countOccurrences(planner, '2–4')).toBe(1);
			expect(countOccurrences(planner, '1–2')).toBe(1);
			expect(planner).not.toContain('3–5');
			expect(countOccurrences(planner, locale === 'en' ? 'scene-count estimate' : '場景數量估算')).toBe(1);

			// Role-consistent framing: no narrator holdover or legacy Scene Plot label
			if (locale === 'en') {
				expect(planner).not.toMatch(/\bnarrator\b/i);
				expect(planner).not.toContain('Produce your Scene Plot');
			} else {
				expect(planner).not.toContain('產出你的場景劇情');
			}

			// No soft modal hedging example in conditional framing
			expect(planner).not.toContain('may occur');
			expect(planner).not.toContain('可能發生');

			expect(planner).not.toContain('little budget remains');
			expect(planner).not.toContain('near review');
			expect(planner).not.toContain('下降行動');
			expect(planner).not.toContain('所餘預算');

			const removedCounts =
				locale === 'en' ? ['3 to 6', 'between 5 and 10', '## Estimated length'] : ['3 到 6', '5 到 10', '## Estimated length'];
			for (const wording of removedCounts) expect(planner, wording).not.toContain(wording);

			const formatHeadings =
				locale === 'en'
					? [
							'# Phase Events',
							'## Phase Focus',
							'**Core Conflict:**',
							'**Current Purpose:**',
							'## Standalone Events',
							'## Chain Events',
							'## Open Threads',
							'**Event:**',
							'**Precondition:**',
							'**Trigger:**',
							'**Outcome:**',
							'**State Delta:**',
							'**Constraints:**',
							'**Ending Alignment:**',
							'**Prerequisite:**',
						]
					: [
							'# 階段事件',
							'## 階段焦點',
							'**核心衝突:**',
							'**目前目的:**',
							'## 獨立事件',
							'## 連鎖事件',
							'## 未解線索',
							'**事件:**',
							'**先決條件:**',
							'**觸發條件:**',
							'**結果:**',
							'**狀態變化:**',
							'**約束條件:**',
							'**結局傾向:**',
							'**前置條件:**',
						];
			for (const heading of formatHeadings) expect(planner, heading).toContain(heading);
			expect(planner).not.toContain('Coverage');
			expect(planner).not.toContain('覆蓋狀態');
		});

		it('Act Plot instructions use localized Markdown phase-budget placeholders as the only numeric allocation', () => {
			const generationPrompt = prompt(locale, 'act', ACT_PLOT_GENERATION_PROMPT);
			const template = prompt(locale, 'act', ACT_PLOT_TEMPLATE);

			expect(ls('pipeline.headers.phaseBudgets')).toBe(locale === 'en' ? 'Phase Budgets' : '階段預算');
			const expectedLabels =
				locale === 'en'
					? ['Introduction', 'Rising Action', 'Climax', 'Falling Action', 'Resolution']
					: ['鋪陳', '發展', '高潮', '收束', '結局'];
			const phaseKeys = ['introduction', 'risingAction', 'climax', 'fallingAction', 'resolution'];
			expect(phaseKeys.map((key) => ls(`pipeline.labels.actPhases.${key}`))).toEqual(expectedLabels);

			expect(template).toContain('### {{phaseBudgetsHeader}}');
			const budgetBullets = [
				'- **{{introductionPhaseLabel}}:** X',
				'- **{{risingActionPhaseLabel}}:** X',
				'- **{{climaxPhaseLabel}}:** X',
				'- **{{fallingActionPhaseLabel}}:** X',
				'- **{{resolutionPhaseLabel}}:** X',
			];
			for (const bullet of budgetBullets) expect(countOccurrences(template, bullet), bullet).toBe(1);
			expect(countOccurrences(template, '### {{phaseBudgetsHeader}}')).toBe(1);

			const placeholders = [...template.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]);
			expect(new Set(placeholders)).toEqual(
				new Set([
					'targetWordCountPerSceneLabel',
					'phaseBudgetsHeader',
					'introductionPhaseLabel',
					'risingActionPhaseLabel',
					'climaxPhaseLabel',
					'fallingActionPhaseLabel',
					'resolutionPhaseLabel',
				])
			);
			expect(template).not.toContain(`### ${ls('pipeline.headers.phaseBudgets')}`);

			for (const [name, text] of [
				['generation prompt', generationPrompt],
				['template', template],
			] as const) {
				expect(text, name).not.toContain('act-phase-budgets');
				expect(text, name).not.toContain('<!--');
				expect(text, name).not.toContain('-->');
				expect(text, name).not.toContain('"introduction":');
				expect(text, name).not.toMatch(/machine-readable|machine readable/i);
				expect(text, name).not.toMatch(/\bJSON\b/);
				expect(text, name).not.toContain('機器可讀');
				expect(text, name).not.toContain('[Estimated:');
				expect(text, name).not.toContain('[預計:');
			}

			const budgetAt = template.indexOf('### {{phaseBudgetsHeader}}');
			const storyHeading = template.indexOf(locale === 'en' ? '## Story Structure' : '## 故事結構');
			const purposesHeading = template.indexOf(locale === 'en' ? '### Act Phases' : '### 章節階段');
			const firstPurposeLine = template.search(/^1\. /m);
			expect(storyHeading).toBeGreaterThanOrEqual(0);
			expect(budgetAt).toBeGreaterThan(storyHeading);
			expect(budgetAt).toBeLessThan(purposesHeading);
			expect(purposesHeading).toBeLessThan(firstPurposeLine);

			for (const text of [generationPrompt, template]) {
				expect(text).toContain(locale === 'en' ? 'not quotas or deadlines' : '不是配額或期限');
				expect(text).not.toMatch(locale === 'en' ? /pacing bounds/i : /明確的故事節奏/);
			}

			const fillInstructions =
				locale === 'en'
					? ['digits only', 'positive integer', 'one per phase', 'phase purpose descriptions', 'do not add scene counts']
					: ['純數字', '正整數', '每階段一項', '階段目的描述', '不要加入場景數'];
			for (const snippet of fillInstructions) expect(generationPrompt, snippet).toContain(snippet);
			expect(generationPrompt).not.toMatch(/\blocalized\b/i);
			expect(generationPrompt).not.toContain('本地化');

			const templateDocumentProse =
				locale === 'en'
					? ['The narrative progresses through five distinct phases', 'soft pacing references, not quotas or deadlines']
					: ['故事將循序漸進經歷五個不同階段', '上方的階段預算只是軟性的節奏參考, 不是配額或期限'];
			for (const snippet of templateDocumentProse) expect(template, snippet).toContain(snippet);
			expect(template).not.toContain('Replace each X');
			expect(template).not.toContain('替換為該階段的正整數');

			const reviewer = prompt(locale, 'act', 'phase-event-act-plot-reviewer-prompt');
			const editor = prompt(locale, 'act', 'act-plot-editor-prompt');
			expect(reviewer).toContain(locale === 'en' ? 'Phase Budgets' : '階段預算');
			expect(editor).toContain(locale === 'en' ? 'Phase Budgets' : '階段預算');

			const purposePattern = /^[1-5]\. \*\*.+:\*\* \[.+\]$/;
			const purposes = template.split('\n').filter((line) => purposePattern.test(line));
			expect(purposes).toHaveLength(5);
			for (const purpose of purposes) expect(purpose).not.toMatch(/Estimated|預計|\[X| X/);
		});

		it('formats null pacing as an empty string', () => {
			expect(formatPhasePacingSection(null)).toBe('');
		});

		it('renders the shared heuristic and every fact for within/over/review', () => {
			for (const pacing of NUMERIC_CASES) {
				const output = formatPhasePacingSection(pacing);
				expect(output).toContain(`### ${ls('pipeline.phasePacing.heading')}`);
				expect(output, pacing.status).toContain(ls('pipeline.phasePacing.guidance.shared'));
				expect(output, pacing.status).toContain(
					ls('pipeline.phasePacing.labels.status', {
						status: ls(`pipeline.phasePacing.statuses.${pacing.status}`),
					})
				);
				expect(output, pacing.status).toContain(
					ls('pipeline.phasePacing.labels.currentPhase', {
						phase: getLocalizedActPhase(pacing.phase!),
					})
				);
				expect(output, pacing.status).toContain(
					ls('pipeline.phasePacing.labels.referenceAllocation', {
						scenes: sceneCountLabel(pacing.referenceScenes!),
					})
				);
				expect(output, pacing.status).toContain(
					ls('pipeline.phasePacing.labels.scenesInPhase', {
						scenes: sceneCountLabel(pacing.scenesInPhase!),
					})
				);
				expect(output, pacing.status).toContain(
					ls('pipeline.phasePacing.labels.overBy', {
						scenes: sceneCountLabel(pacing.overBy!),
					})
				);
				expect(output, pacing.status).toContain(
					ls('pipeline.phasePacing.labels.grace', {
						scenes: sceneCountLabel(pacing.graceScenes!),
					})
				);
				expect(output, pacing.status).toContain(pacingGuidance(pacing.status).trim());
				expect(output, pacing.status).not.toMatch(/\bnull\b/i);
			}
		});

		it('renders unavailable pacing without the shared heuristic or null numeric bullets while keeping known facts', () => {
			for (const pacing of UNAVAILABLE_CASES) {
				const output = formatPhasePacingSection(pacing);
				const unavailable = ls('pipeline.phasePacing.labels.unavailable');
				expect(output).not.toContain(ls('pipeline.phasePacing.guidance.shared'));
				expect(output).toContain(ls('pipeline.phasePacing.guidance.unavailable').trim());
				expect(output).toContain(ls('pipeline.phasePacing.statuses.unavailable'));
				expect(output).not.toMatch(/\bnull\b/i);

				if (pacing.phase === null) {
					expect(output).toContain(ls('pipeline.phasePacing.labels.currentPhase', { phase: unavailable }));
				} else {
					expect(output).toContain(
						ls('pipeline.phasePacing.labels.currentPhase', {
							phase: getLocalizedActPhase(pacing.phase),
						})
					);
				}
				if (pacing.referenceScenes === null) {
					expect(output).not.toContain(ls('pipeline.phasePacing.labels.referenceAllocation', { scenes: unavailable }));
				} else {
					expect(output).toContain(
						ls('pipeline.phasePacing.labels.referenceAllocation', {
							scenes: sceneCountLabel(pacing.referenceScenes),
						})
					);
				}
				if (pacing.scenesInPhase === null) {
					expect(output).not.toContain(ls('pipeline.phasePacing.labels.scenesInPhase', { scenes: unavailable }));
				} else {
					expect(output).toContain(
						ls('pipeline.phasePacing.labels.scenesInPhase', {
							scenes: sceneCountLabel(pacing.scenesInPhase),
						})
					);
				}
				if (pacing.overBy === null) {
					expect(output).not.toContain(ls('pipeline.phasePacing.labels.overBy', { scenes: unavailable }));
				}
				if (pacing.graceScenes === null) {
					expect(output).not.toContain(ls('pipeline.phasePacing.labels.grace', { scenes: unavailable }));
				} else {
					expect(output).toContain(
						ls('pipeline.phasePacing.labels.grace', {
							scenes: sceneCountLabel(pacing.graceScenes),
						})
					);
				}
			}
		});

		it('each status guidance states its policy in this locale', () => {
			for (const status of ['within', 'over', 'review', 'unavailable'] as const) {
				const guidance = ls(`pipeline.phasePacing.guidance.${status}`);
				expect(guidance, status).not.toBe(`pipeline.phasePacing.guidance.${status}`);
				expect(guidance.length, status).toBeGreaterThan(0);
				for (const snippet of POLICY_SNIPPETS[locale][status]) {
					expect(guidance, `${status}: ${snippet}`).toContain(snippet);
				}
			}
			for (const snippet of POLICY_SNIPPETS[locale].shared) {
				expect(ls('pipeline.phasePacing.guidance.shared')).toContain(snippet);
			}
		});

		it('keeps the review-guidance Act Plot reference as a locale placeholder', () => {
			expect(ls('pipeline.phasePacing.guidance.review')).toContain('{{actPlotHeader}}');
			expect(pacingGuidance('review')).toContain(`# ${actPlotHeader()}`);
		});

		it('the formatted review block carries the full shared review policy', () => {
			const review = NUMERIC_CASES.find((pacing) => pacing.status === 'review')!;
			const output = formatPhasePacingSection(review);
			for (const snippet of [...POLICY_SNIPPETS[locale].shared, ...POLICY_SNIPPETS[locale].review]) {
				expect(output, snippet).toContain(snippet);
			}
		});

		it('labels the status guidance with a level-four heading directly after the facts', () => {
			for (const pacing of [...NUMERIC_CASES, ...UNAVAILABLE_CASES]) {
				const output = formatPhasePacingSection(pacing);
				const heading = `#### ${ls('pipeline.phasePacing.guidanceHeading')}`;
				const guidance = pacingGuidance(pacing.status).trim();
				expect(countOccurrences(output, heading), pacing.status).toBe(1);
				expect(output, pacing.status).toContain(`\n\n${heading}\n\n${guidance}`);
			}
		});
	});
}

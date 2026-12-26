import { describe, expect, it, vi } from 'vitest';

vi.mock('#lib/logging/logger.ts', () => ({
	log: {
		info: vi.fn(async () => {}),
		error: vi.fn(async () => {}),
		warn: vi.fn(async () => {}),
		debug: vi.fn(async () => {}),
	},
	fileLog: vi.fn(async () => {}),
}));

import { loadLocaleStrings, ls } from '#lib/localization/index.ts';
import { actSummaryTemplate, getLocalizedActPhase, phaseBudgetsHeader } from '#lib/definitions/pipeline-prompts.ts';
import { ACT_PHASE_ORDER, type ActPhase } from '#lib/ai/narrative-types.ts';
import { parseActPlotPhaseBudgets } from '#lib/ai/act-phase-pacing.ts';

const LOCALES = ['en', 'zh-Hant-HK'] as const;
type Locale = (typeof LOCALES)[number];

const PROMPTS = import.meta.glob('../fs/*/prompts/*/*.md', {
	eager: true,
	query: '?raw',
	import: 'default',
}) as Record<string, string>;

type PromptCategory = 'act' | 'writer' | 'plot-planner' | 'game-master' | 'reviewer' | 'summarizer';

function readPrompt(locale: Locale, category: PromptCategory, name: string): string {
	const key = `../fs/${locale}/prompts/${category}/${name}.md`;
	const text = PROMPTS[key];
	if (text === undefined) throw new Error(`bundled prompt not found: ${key}`);
	return text;
}

async function withLocale<T>(locale: Locale, fn: () => T | Promise<T>): Promise<T> {
	await loadLocaleStrings(locale);
	try {
		return await fn();
	} finally {
		await loadLocaleStrings('en');
	}
}

const ACT_PHASE_BUDGETS: Record<ActPhase, number> = {
	introduction: 3,
	'rising-action': 5,
	climax: 3,
	'falling-action': 2,
	resolution: 2,
};

const PHASE_PLACEHOLDERS: Record<ActPhase, string> = {
	introduction: '{{introductionPhaseLabel}}',
	'rising-action': '{{risingActionPhaseLabel}}',
	climax: '{{climaxPhaseLabel}}',
	'falling-action': '{{fallingActionPhaseLabel}}',
	resolution: '{{resolutionPhaseLabel}}',
};

function fillPhaseEventTemplate(template: string): string {
	let filled = template
		.replaceAll('{{targetWordCountPerSceneLabel}}', 'Target Word Count per Scene')
		.replaceAll('{{phaseBudgetsHeader}}', phaseBudgetsHeader());

	for (const phase of ACT_PHASE_ORDER) {
		filled = filled.replaceAll(PHASE_PLACEHOLDERS[phase], getLocalizedActPhase(phase));
	}

	return filled
		.split('\n')
		.map((line) => {
			const value = ACT_PHASE_ORDER.find((phase) => line.includes(`**${getLocalizedActPhase(phase)}`));
			if (value !== undefined && line.trimEnd().endsWith('X')) {
				return line.replace(/X\s*$/, String(ACT_PHASE_BUDGETS[value]));
			}
			return line;
		})
		.join('\n');
}

describe('time-aware narration prompt contracts', () => {
	it.each(LOCALES)('%s: Act Plot templates declare Time Horizon above Phase Budgets and parse cleanly when filled', async (locale) => {
		const horizonLabel = locale === 'en' ? '**Time Horizon:**' : '**時間跨度:**';

		await withLocale(locale, () => {
			const guidance = readPrompt(locale, 'act', 'guidance-act-plot-template');
			const phaseEvent = readPrompt(locale, 'act', 'phase-event-act-plot-template');

			expect(guidance, 'guidance template time horizon').toContain(horizonLabel);
			const guidancePremiseAt = guidance.indexOf(locale === 'en' ? '## Premise' : '## 故事前置');
			expect(guidance.indexOf(horizonLabel)).toBeGreaterThan(-1);
			expect(guidancePremiseAt).toBeGreaterThan(guidance.indexOf(horizonLabel));

			expect(phaseEvent, 'phase-event template time horizon').toContain(horizonLabel);
			expect(phaseEvent.indexOf(horizonLabel)).toBeGreaterThan(-1);
			expect(phaseEvent.indexOf('### {{phaseBudgetsHeader}}')).toBeGreaterThan(phaseEvent.indexOf(horizonLabel));

			const filled = fillPhaseEventTemplate(phaseEvent);
			expect(filled).not.toMatch(/\{\{[^}]+\}\}/);
			expect(parseActPlotPhaseBudgets(filled)).toEqual(ACT_PHASE_BUDGETS);

			const guidanceGen = readPrompt(locale, 'act', 'guidance-act-plot-generation-prompt');
			const phaseEventGen = readPrompt(locale, 'act', 'phase-event-act-plot-generation-prompt');
			const interviewSystem = readPrompt(locale, 'act', 'act-plot-interview-system-prompt');
			const interviewSummary = readPrompt(locale, 'act', 'interview-summary-prompt');

			const horizonToken = locale === 'en' ? '**Time Horizon**' : '**時間跨度**';
			expect(guidanceGen, 'guidance generation time horizon').toContain(horizonToken);
			expect(phaseEventGen, 'phase-event generation time horizon').toContain(horizonToken);
			expect(interviewSystem, 'interview system timescale cue').toContain(
				locale === 'en' ? "The story's natural timescale" : '故事的自然時間跨度'
			);
			expect(interviewSummary, 'interview summary timescale cue').toContain(
				locale === 'en' ? 'in-world timescale' : '世界觀內時間跨度'
			);
			expect(ls('pipeline.extraction.actPlotTailoredExperiencePhaseEvent')).toContain(
				locale === 'en' ? 'Time Horizon' : '時間跨度'
			);
		});
	});

	it.each(LOCALES)('%s: writer role anchors time in Background and carries the time/transition contract', (locale) => {
		const role = readPrompt(locale, 'writer', 'writer-role');
		const required =
			locale === 'en'
				? [
						'- **Background**: Brief, vivid visual description of location, time of day or established elapsed time, lighting, and atmosphere.',
						'- **Time & Scene Transitions:**',
						"Scale in-world time to `# {{actPlotHeader}}`'s `Time Horizon`, when present, rather than compressing every scene into one continuous real-time session",
						'Never unilaterally skip past live tension, unanswered in-room questions, or an unresolved decision',
						'never decide meaningful off-screen actions, conversations, or commitments for the protagonist during elapsed time',
						'Reserve multi-hour, overnight, or multi-day jumps for transitions requested in `### {{playerResponseHeader}}` or `## {{directorNotesHeader}}`, or for an explicitly foreshadowed in-world appointment once the current beat has settled.',
					]
				: [
						'- **背景**: 簡短、生動的地點、時段或既定的時間推移、光線與氛圍視覺描述。',
						'- **時間流動與場景過渡:**',
						'當 `# {{actPlotHeader}}` 訂有 `時間跨度` 時，依其尺度讓世界觀內的時間自然推進，而非將所有場景硬塞進單一不間斷的即時歷程',
						'絕不單方面跳過進行中的張力、當場未答的問題或未決的抉擇',
						'絕不在時間推移期間代主角決定具實質意義的場外行動、對話或承諾',
						'跨數小時、過夜或跨日的時間跳躍，僅保留給透過 `### {{playerResponseHeader}}` 或 `## {{directorNotesHeader}}` 提出的過渡，或當前節拍落定後已明確鋪墊的世界觀內約定',
					];

		for (const snippet of required) {
			expect(role, snippet).toContain(snippet);
		}
	});

	it.each(LOCALES)('%s: both plot planner prompts carry temporal pacing guidance', (locale) => {
		const guidance = readPrompt(locale, 'plot-planner', 'guidance-plot-planner-prompt');
		const phaseEvent = readPrompt(locale, 'plot-planner', 'phase-event-plot-planner-prompt');

		const requiredGuidance =
			locale === 'en'
				? [
						"Evaluate the current scene's time, location, mood, and the protagonist's physical and mental state.",
						"When `# {{actPlotHeader}}` specifies a `Time Horizon`, align temporal pacing with it",
						'- Current time & location:',
						'- Suggested Setting: [immediate continuation, or conditional time transition if the player rests/waits/leaves + location]',
						'- Suggested Setting: [continuation or natural time transition when fitting + potential future location]',
						'- Suggested Setting: [continuation or natural time transition when fitting + where the story needs to go eventually]',
						"Suggested time progression fits `# {{actPlotHeader}}`'s timescale and never skips past unresolved immediate tension.",
					]
				: [
						'評估當前場景的時間、地點、氛圍，以及主角的身體和心理狀態。',
						'當 `# {{actPlotHeader}}` 訂有 `時間跨度` 時，使時間節奏與其一致',
						'- 目前時間與地點:',
						'- 建議設定: [緊接延續，或若玩家選擇休息／等待／離開時的自然時間過渡 + 地點]',
						'- 建議設定: [延續或合適時的自然時間過渡 + 潛在的未來地點]',
						'- 建議設定: [延續或合適時的自然時間過渡 + 故事最終需要前往的地方]',
						'建議的時間推進切合 `# {{actPlotHeader}}` 的時間尺度，且絕不跳過眼前尚未解決的即時張力。',
					];

		for (const snippet of requiredGuidance) {
			expect(guidance, snippet).toContain(snippet);
		}

		// Guidance prompt must reference the localized header placeholder, never literal forbidden wording.
		expect(guidance).not.toMatch(/\bnarrator\b/i);
		expect(guidance).not.toContain('Medium-Term');
		if (locale === 'en') {
			expect(guidance).not.toContain('Act Plot');
		} else {
			expect(guidance).not.toContain('章節劇情');
			expect(guidance).not.toContain('敘述者');
		}

		const requiredPhaseEvent =
			locale === 'en'
				? [
						'Keep inventory, location, temporal/lull readiness, or prior-state requirements in `Precondition`',
						'- **Temporal pacing & beat boundaries:**',
						'When `# {{actPlotHeader}}` specifies a `Time Horizon`, match event cadence to it',
						'Use settled lulls after `Resolved` events, phase-transition boundaries when `# {{phaseEventPhaseTransitionHeader}}` appears above',
						'post-climax decompression in `Falling Action` and `Resolution`',
						'**Precondition:** [Optional; omit if none. Required inventory, location, timing/lull, or prior state. Single sentence.]',
						"Temporal pacing fits `# {{actPlotHeader}}`'s timescale—allowing natural breaks after settled beats without gating all routes behind forced skips over live tension.",
					]
				: [
						'將物品、地點、時間／休整就緒條件或先前狀態需求放在 `先決條件`',
						'- **時間節奏與節拍邊界:**',
						'當 `# {{actPlotHeader}}` 訂有 `時間跨度` 時，使事件推進節奏切合其尺度',
						'善用事件 `已解決` 後的自然空檔、上方出現 `# {{phaseEventPhaseTransitionHeader}}` 時的階段推進邊界',
						'`收束階段` 與 `結局階段` 的高潮後沉澱',
						'**先決條件:** [選填；無則省略。必須成立的物品、地點、時間／休整條件或先前狀態需求。限 1 句。]',
						'時間節奏切合 `# {{actPlotHeader}}` 的時間尺度——容許在節拍落定後自然過渡，同時不將所有路線都鎖在強行跳過眼前張力的時間跳躍之後。',
					];

		for (const snippet of requiredPhaseEvent) {
			expect(phaseEvent, snippet).toContain(snippet);
		}
	});

	it.each(LOCALES)('%s: both GM prompts carry lull-gated transition choices with a live-tension lock', (locale) => {
		const guidance = readPrompt(locale, 'game-master', 'guidance-game-master-extraction-prompt');
		const phaseEvent = readPrompt(locale, 'game-master', 'phase-event-game-master-extraction-prompt');

		const requiredGuidance =
			locale === 'en'
				? [
						'- **Time Progression & Transition Choices:**',
						'Only when the current beat, conversation, or immediate threat in `## {{editorOutputHeader}}` has genuinely settled into a natural lull',
						"When `# {{actPlotHeader}}` specifies a `Time Horizon`, scale the jump to match it",
						'Never offer a time-skip choice while urgent danger, active confrontation, or an unanswered in-room question is live.',
					]
				: [
						'- **時間推進與過渡選項:**',
						'僅當 `## {{editorOutputHeader}}` 中當前的節拍、對話或眼前威脅已真正平息並進入自然空檔',
						'當 `# {{actPlotHeader}}` 訂有 `時間跨度` 時，使跨度與之切合',
						'當緊急危險、正面對峙或當場未答的問題仍在進行時，絕不提供時間跳躍選項。',
					];

		for (const snippet of requiredGuidance) {
			expect(guidance, snippet).toContain(snippet);
		}
		const succinctChoices = locale === 'en' ? '**Succinct Choices:**' : '**簡潔的選項:**';
		expect(guidance.indexOf(succinctChoices)).toBeGreaterThan(
			guidance.indexOf(locale === 'en' ? '**Time Progression & Transition Choices:**' : '**時間推進與過渡選項:**')
		);

		const requiredPhaseEvent =
			locale === 'en'
					? [
						'- **Time Progression & Transition Choices:**',
						'Only when no `Active` event demands immediate in-scene action and the current beat in `## {{editorOutputHeader}}` has genuinely settled',
						'`# {{phaseEventTurnUpdatesHeader}}` when present',
						'# {{phaseEventNewPhasePlanHeader}}',
						'# {{phaseEventPhaseTransitionHeader}}',
						"When `# {{actPlotHeader}}` specifies a `Time Horizon`, scale the jump to match it",
						'Never offer a time-skip choice mid-confrontation, during urgent danger, or while an `Active` event is unfolding',
						'keep its 2 Event Steering slots intact',
						'offer at most one grounded transition choice without spoiling any time-gated event',
					]
				: [
						'- **時間推進與過渡選項:**',
						'僅當沒有 `進行中` 事件要求立即於當場行動，且 `## {{editorOutputHeader}}` 中的當前節拍已真正落定',
						'`# {{phaseEventTurnUpdatesHeader}}` 且某事件剛轉為 `已解決`',
						'# {{phaseEventNewPhasePlanHeader}}',
						'# {{phaseEventPhaseTransitionHeader}}',
						'當 `# {{actPlotHeader}}` 訂有 `時間跨度` 時，使跨度與之切合',
						'在正面對峙、緊急危險或 `進行中` 事件尚未落幕期間，絕不提供時間跳躍選項',
						'維持其 2 個事件引導名額不變',
						'在不劇透時間門檻事件的前提下，最多提供 1 個合乎情境的過渡選項',
					];

		for (const snippet of requiredPhaseEvent) {
			expect(phaseEvent, snippet).toContain(snippet);
		}
		expect(phaseEvent).not.toContain(locale === 'en' ? 'counts toward steering' : '可計入引導');
		const succinctConstraints = locale === 'en' ? '**Succinct Constraints:**' : '**簡潔約束:**';
		expect(phaseEvent.indexOf(succinctConstraints)).toBeGreaterThan(
			phaseEvent.indexOf(locale === 'en' ? '**Time Progression & Transition Choices:**' : '**時間推進與過渡選項:**')
		);
	});

	it.each(LOCALES)('%s: both reviewer prompts carry temporal continuity and two-way agency guardrails', (locale) => {
		const full = readPrompt(locale, 'reviewer', 'reviewer-prompt');
		const quick = readPrompt(locale, 'reviewer', 'quick-reviewer-prompt');

		const requiredFull =
			locale === 'en'
				? [
						'temporal contradictions (e.g., impossible or contradicting time-of-day/day shifts)',
						'Making a time skip not requested by `### {{playerResponseHeader}}` or `## {{directorNotesHeader}}` that bypasses live tension, active dialogue, or an unresolved decision',
						'Cleanly advancing time or cutting to the next beat without bypassing live tension or player choices—when the player chose to rest, wait, travel, or meet later, when transitioning into an explicitly foreshadowed appointment after the prior beat has settled, or when directed by `## {{directorNotesHeader}}`.',
					]
				: [
						'時間連貫性矛盾 (例如不合理或互相矛盾的時段／日數跳變)',
						'未經 `### {{playerResponseHeader}}` 請求且非 `## {{directorNotesHeader}}` 指示便單方面進行時間跳躍，略過進行中的張力、對話或未決抉擇',
						'在不跳過進行中張力與玩家抉擇的前提下俐落推進時間或切換場景——包括玩家選擇休息、等待、趕路或稍後／改日赴約、先前節拍落定後切入已明確鋪墊的約定，或依 `## {{directorNotesHeader}}` 指示推進時。',
					];
		for (const snippet of requiredFull) {
			expect(full, snippet).toContain(snippet);
		}

		const requiredQuick =
			locale === 'en'
				? [
						'3. Continuity: Flag contradictions or breaks in established events, timeline, facts, or character history.',
						'or makes a glaring unprompted time skip past active tension or unresolved decisions',
						'not when a risky attempt fails due to luck/resistance, or when time cleanly advances after a player-chosen rest, wait, or travel',
					]
				: [
						'3. 連貫性: 標記與已建立事件、時間線、事實或角色歷史矛盾或斷裂的內容。',
						'或進行明顯未經請求、跳過進行中張力與未決抉擇的時間跳躍時標記',
						'或在玩家選擇休息、等待或趕路後俐落推進時間，則不予標記',
					];
		for (const snippet of requiredQuick) {
			expect(quick, snippet).toContain(snippet);
		}

		expect(quick).not.toContain('character-details');
		expect(quick).not.toContain(locale === 'en' ? 'flat/out-of-character dialogue' : '扁平');
	});

	it.each(LOCALES)('%s: summarizer prompts and act summary template capture time without inventing timestamps', async (locale) => {
		await withLocale(locale, () => {
			const full = readPrompt(locale, 'summarizer', 'summarizer-prompt');
			const incremental = readPrompt(locale, 'summarizer', 'summarizer-incremental-prompt');

			const requiredFull =
				locale === 'en'
					? ['Keep time and location descriptions brief.', '{{actSummaryTemplate}}']
					: ['時間與地點描述保持簡短。', '{{actSummaryTemplate}}'];
			for (const snippet of requiredFull) {
				expect(full, snippet).toContain(snippet);
			}

			const requiredIncremental =
				locale === 'en'
					? [
							'When the scene establishes a time of day, day, or elapsed shift, record it concisely; otherwise omit it rather than inventing a timestamp',
							'Keep time and location descriptions brief.',
							'{{actSummaryTemplate}}',
						]
					: [
							'若場景有確立時段、天數或時間推移，請簡短記錄；若未提及則直接省略，切勿自行編造時間戳記',
							'時間與地點描述保持簡短。',
							'{{actSummaryTemplate}}',
						];
			for (const snippet of requiredIncremental) {
				expect(incremental, snippet).toContain(snippet);
			}

			const template = actSummaryTemplate();
			expect(template).toContain('{{timeLabel}}');
			expect(template).toContain(locale === 'en' ? 'omit if unspecified' : '未提及則省略');

			const fullAnalyzeInputs = ls('pipeline.layoutSlots.fullAnalyzeInputs.compact');
			const incrementalAnalyzeInputs = ls('pipeline.layoutSlots.incrementalAnalyzeInputs.compact');
			expect(fullAnalyzeInputs).toContain(locale === 'en' ? 'Background' : '背景');
			expect(incrementalAnalyzeInputs).toContain(locale === 'en' ? 'Background' : '背景');

			for (const mode of ['rich', 'compact'] as const) {
				expect(ls(`pipeline.layoutSlots.fullSceneSummaries.${mode}`)).toContain(
					locale === 'en'
						? 'Include a concise time when the scene establishes one, and omit it rather than inventing a timestamp'
						: '若場景有確立時段、天數或時間推移，請簡短記錄時間；未提及則省略，切勿自行編造時間戳記'
				);
			}
		});
	});
});

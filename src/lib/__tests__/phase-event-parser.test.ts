import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/logging/logger.ts', () => ({
	log: { info: vi.fn(async () => {}), error: vi.fn(async () => {}), warn: vi.fn(async () => {}), debug: vi.fn(async () => {}) },
	fileLog: vi.fn(async () => {}),
}));

import { findPhaseEvent, parsePhaseEvents, type PhaseEventEntry } from '#lib/ai/phase-event-parser.ts';
import {
	phaseEventChainHeader,
	phaseEventEndingAlignmentLabel,
	phaseEventEventLabel,
	phaseEventOutcomeLabel,
	phaseEventPrerequisiteLabel,
	phaseEventStandaloneHeader,
	phaseEventTriggerLabel,
} from '#lib/definitions/pipeline-prompts.ts';
import { loadLocaleStrings } from '#lib/localization/index.ts';

const LOCALES = ['en', 'zh-Hant-HK'] as const;
type Locale = (typeof LOCALES)[number];

function canonicalPlan(locale: Locale): string {
	if (locale === 'en') {
		return [
			'# Phase Events',
			'',
			'## Standalone Events',
			'',
			'- **Event:** The Vault',
			'  - **Trigger:** Open the vault door',
			'  - **Outcome:** The vault reveals the sealed letter',
			'  - **Ending Alignment:** Toward **Bad** if *Rosa* lies',
			'',
			'- **Event:** Blood Moon',
			'  - **Prerequisite:** Have the brass key',
			'  - **Trigger:** Enter the shrine',
			'  - **Outcome:** The moon turns red',
			'  - **Ending Alignment:** Toward bittersweet',
			'',
			'## Chain Events',
			'',
			'- **Event:** The Unbroken Oath',
			'  - **Prerequisite:** The Vault completed',
			'  - **Trigger:** Break the seal',
			'  - **Outcome:** The oath binds the bearer',
			'  - **Ending Alignment:** Ending 1 (The Unbroken Oath)',
			'',
			'## Open Threads',
			'',
			'- **Thread:** The missing ledger',
			'  - **Status:** developing',
			'  - **Relevant events:** The Vault',
		].join('\n');
	}

	return [
		'# 階段事件',
		'',
		'## 獨立事件',
		'',
		'- **事件:** 密室',
		'  - **觸發條件:** 打開密室大門',
		'  - **結果：** 密室揭示密封信件',
		'  - **結局傾向:** 若 *羅莎* 說謊則走向 **壞結局**',
		'',
		'- **事件：** 血月',
		'  - **前置條件:** 持有黃銅鑰匙',
		'  - **觸發條件：** 進入神社',
		'  - **結果**：血月升起',
		'  - **結局傾向**：走向苦甜結局',
		'',
		'## 連鎖事件',
		'',
		'- **事件:** 不滅誓約',
		'  - **前置條件:** 密室已完成',
		'  - **觸發條件:** 打破封印',
		'  - **結果:** 誓約束縛持有者',
		'  - **結局傾向:** 結局 1（不滅誓約）',
		'',
		'## 未解線索',
		'',
		'- **線索:** 失蹤的帳簿',
		'  - **狀態:** 發展中',
		'  - **相關事件:** 密室',
	].join('\n');
}

function makeEntry(title: string, overrides: Partial<PhaseEventEntry> = {}): PhaseEventEntry {
	return {
		title,
		normalizedTitle: title.toLowerCase(),
		section: 'standalone',
		hasHiddenFields: false,
		...overrides,
	};
}

describe.each(LOCALES)('parsePhaseEvents (%s locale)', (locale) => {
	beforeEach(async () => {
		await loadLocaleStrings(locale);
	});

	it('parses canonical events, redacts hidden fields, and rebuilds valid nested Markdown', () => {
		const plan = canonicalPlan(locale);
		const parsed = parsePhaseEvents(plan);

		expect(parsed.redactedFieldCount).toBe(6);
		expect(parsed.events).toHaveLength(3);

		const [first, second, third] = parsed.events;
		if (locale === 'en') {
			expect(first).toEqual({
				title: 'The Vault',
				normalizedTitle: 'the vault',
				section: 'standalone',
				trigger: 'Open the vault door',
				outcome: 'The vault reveals the sealed letter',
				endingAlignment: 'Toward **Bad** if *Rosa* lies',
				hasHiddenFields: true,
			});
			expect(second).toEqual({
				title: 'Blood Moon',
				normalizedTitle: 'blood moon',
				section: 'standalone',
				prerequisite: 'Have the brass key',
				trigger: 'Enter the shrine',
				outcome: 'The moon turns red',
				endingAlignment: 'Toward bittersweet',
				hasHiddenFields: true,
			});
			expect(third).toEqual({
				title: 'The Unbroken Oath',
				normalizedTitle: 'the unbroken oath',
				section: 'chain',
				prerequisite: 'The Vault completed',
				trigger: 'Break the seal',
				outcome: 'The oath binds the bearer',
				endingAlignment: 'Ending 1 (The Unbroken Oath)',
				hasHiddenFields: true,
			});
		} else {
			expect(first).toMatchObject({
				title: '密室',
				normalizedTitle: '密室',
				section: 'standalone',
				trigger: '打開密室大門',
				outcome: '密室揭示密封信件',
				endingAlignment: '若 *羅莎* 說謊則走向 **壞結局**',
				hasHiddenFields: true,
			});
			expect(second).toMatchObject({
				title: '血月',
				normalizedTitle: '血月',
				section: 'standalone',
				prerequisite: '持有黃銅鑰匙',
				trigger: '進入神社',
				outcome: '血月升起',
				endingAlignment: '走向苦甜結局',
				hasHiddenFields: true,
			});
			expect(third).toMatchObject({
				title: '不滅誓約',
				normalizedTitle: '不滅誓約',
				section: 'chain',
				prerequisite: '密室已完成',
				trigger: '打破封印',
				outcome: '誓約束縛持有者',
				endingAlignment: '結局 1（不滅誓約）',
				hasHiddenFields: true,
			});
		}

		expect(parsed.summaryMarkdown).not.toContain(locale === 'en' ? 'Outcome' : '**結果');
		expect(parsed.summaryMarkdown).not.toContain(locale === 'en' ? 'Ending Alignment' : '**結局傾向');
		expect(parsed.summaryMarkdown).not.toContain(locale === 'en' ? 'sealed letter' : '密封信件');
		expect(parsed.summaryMarkdown).not.toContain(locale === 'en' ? 'Ending 1' : '結局 1');
		expect(parsed.summaryMarkdown).toContain(phaseEventEventLabel());
		expect(parsed.summaryMarkdown).toContain(phaseEventPrerequisiteLabel());
		expect(parsed.summaryMarkdown).toContain(phaseEventTriggerLabel());
		expect(parsed.summaryMarkdown).toContain(locale === 'en' ? '## Open Threads' : '## 未解線索');
		expect(parsed.summaryMarkdown).toContain(locale === 'en' ? '**Status:** developing' : '**狀態:** 發展中');

		const reparsed = parsePhaseEvents(parsed.summaryMarkdown);
		expect(reparsed.redactedFieldCount).toBe(0);
		expect(reparsed.summaryMarkdown).toBe(parsed.summaryMarkdown);
		expect(reparsed.events).toHaveLength(3);
		expect(reparsed.events.map((event) => [event.title, event.section])).toEqual(
			parsed.events.map((event) => [event.title, event.section])
		);
		expect(reparsed.events[0]!.prerequisite).toBeUndefined();
		expect(reparsed.events[0]!.trigger).toBe(parsed.events[0]!.trigger);
		expect(reparsed.events[0]!.outcome).toBeUndefined();
		expect(reparsed.events[0]!.endingAlignment).toBeUndefined();
		expect(reparsed.events[1]!.prerequisite).toBe(parsed.events[1]!.prerequisite);
		expect(reparsed.events[2]!.prerequisite).toBe(parsed.events[2]!.prerequisite);
	});

	it('unwraps an outer markdown code fence and redacts it', () => {
		const plan = canonicalPlan(locale);
		const fenced = `\`\`\`markdown\n${plan}\n\`\`\`\n`;
		const parsed = parsePhaseEvents(fenced);

		expect(parsed.events).toHaveLength(3);
		expect(parsed.redactedFieldCount).toBe(6);
		expect(parsed.summaryMarkdown).not.toContain('```markdown');
		expect(parsed.summaryMarkdown).not.toContain('```');
		expect(parsePhaseEvents(parsed.summaryMarkdown).events).toHaveLength(3);
	});

	it('tags events under custom headings as unknown and redacts them without chain or open-threads sections', () => {
		const plan =
			locale === 'en'
				? [
						'# Phase Events',
						'',
						'## Standalone Events',
						'',
						'- **Event:** Standalone One',
						'  - **Outcome:** Hidden standalone outcome',
						'',
						'## Mysterious Future Plans',
						'',
						'- **Event:** Custom Event',
						'  - **Ending Alignment:** Hidden custom alignment',
					].join('\n')
				: [
						'# 階段事件',
						'',
						'## 獨立事件',
						'',
						'- **事件:** 獨立一',
						'  - **結果:** 隱藏獨立結果',
						'',
						'## 神秘未來計劃',
						'',
						'- **事件:** 自訂事件',
						'  - **結局傾向:** 隱藏自訂傾向',
					].join('\n');

		const parsed = parsePhaseEvents(plan);

		expect(parsed.redactedFieldCount).toBe(2);
		expect(parsed.events.map((event) => [event.title, event.section])).toEqual(
			locale === 'en'
				? [
						['Standalone One', 'standalone'],
						['Custom Event', 'unknown'],
					]
				: [
						['獨立一', 'standalone'],
						['自訂事件', 'unknown'],
					]
		);
		expect(parsed.summaryMarkdown).not.toContain(locale === 'en' ? 'Hidden standalone outcome' : '隱藏獨立結果');
		expect(parsed.summaryMarkdown).not.toContain(locale === 'en' ? 'Hidden custom alignment' : '隱藏自訂傾向');
		expect(parsePhaseEvents(parsed.summaryMarkdown).events.map((event) => event.section)).toEqual(['standalone', 'unknown']);
	});

	it('preserves leading prose, legacy body estimates, and custom sub-bullets while stripping hidden fields', () => {
		const plan =
			locale === 'en'
				? [
						'Here is the plan you requested.',
						'',
						'**Estimated scenes for this phase:** 5',
						'',
						'# Phase Events',
						'',
						'## Standalone Events',
						'',
						'- **Event:** The Vault',
						'  - **Trigger:** Open the door',
						'  - **Outcome:** The vault opens',
						'    with a second line',
						'    - nested detail',
						'  - **Ending Alignment:** Toward **Bad** if *Rosa* lies',
						'    and another line',
						'  - **Note:** keep me',
					].join('\n')
				: [
						'這是您要求的計劃。',
						'',
						'**本階段預計場景數：** 5',
						'',
						'# 階段事件',
						'',
						'## 獨立事件',
						'',
						'- **事件:** 密室',
						'  - **觸發條件:** 打開大門',
						'  - **結果:** 密室開啟',
						'    第二行',
						'    - 嵌套細節',
						'  - **結局傾向:** 走向 **壞結局**，若 *羅莎* 說謊',
						'    另一行',
						'  - **備註:** 保留我',
					].join('\n');

		const parsed = parsePhaseEvents(plan);
		const event = parsed.events[0]!;

		expect(parsed.redactedFieldCount).toBe(2);
		expect(event.hasHiddenFields).toBe(true);
		if (locale === 'en') {
			expect(event.outcome).toContain('The vault opens');
			expect(event.outcome).toContain('with a second line');
			expect(event.outcome).toContain('nested detail');
			expect(event.endingAlignment).toBe('Toward **Bad** if *Rosa* lies\n  and another line');
			expect(parsed.summaryMarkdown).toContain('Here is the plan');
			expect(parsed.summaryMarkdown).toContain('**Estimated scenes for this phase:** 5');
			expect(parsed.summaryMarkdown).toContain('**Note:** keep me');
			expect(parsed.summaryMarkdown).not.toContain('The vault opens');
			expect(parsed.summaryMarkdown).not.toContain('with a second line');
			expect(parsed.summaryMarkdown).not.toContain('nested detail');
			expect(parsed.summaryMarkdown).not.toContain('Rosa');
			expect(parsed.summaryMarkdown).not.toContain('another line');
		} else {
			expect(event.outcome).toContain('密室開啟');
			expect(event.outcome).toContain('第二行');
			expect(event.outcome).toContain('嵌套細節');
			expect(event.endingAlignment).toContain('走向 **壞結局**，若 *羅莎* 說謊');
			expect(event.endingAlignment).toContain('另一行');
			expect(parsed.summaryMarkdown).toContain('這是您要求的計劃。');
			expect(parsed.summaryMarkdown).toContain('**本階段預計場景數：** 5');
			expect(parsed.summaryMarkdown).toContain('**備註:** 保留我');
			expect(parsed.summaryMarkdown).not.toContain('密室開啟');
			expect(parsed.summaryMarkdown).not.toContain('第二行');
			expect(parsed.summaryMarkdown).not.toContain('嵌套細節');
			expect(parsed.summaryMarkdown).not.toContain('羅莎');
			expect(parsed.summaryMarkdown).not.toContain('另一行');
		}

		const reparsed = parsePhaseEvents(parsed.summaryMarkdown);
		expect(reparsed.redactedFieldCount).toBe(0);
		expect(reparsed.events).toHaveLength(1);
		expect(reparsed.events[0]!.trigger).toBe(event.trigger);
		expect(reparsed.events[0]!.prerequisite).toBeUndefined();
		expect(parsed.summaryMarkdown).toContain(locale === 'en' ? '**Note:** keep me' : '**備註:** 保留我');
	});

	it('leaves empty Outcome and Ending Alignment bullets unredacted (fail-open)', () => {
		const plan =
			locale === 'en'
				? [
						'# Phase Events',
						'',
						'## Standalone Events',
						'',
						'- **Event:** Empty Hidden Fields',
						'  - **Prerequisite:** Keep prerequisite',
						'  - **Outcome:**',
						'  - **Ending Alignment:**',
						'  - **Trigger:** Keep trigger',
					].join('\n')
				: [
						'# 階段事件',
						'',
						'## 獨立事件',
						'',
						'- **事件:** 空隱藏欄位',
						'  - **前置條件:** 保留前置',
						'  - **結果:**',
						'  - **結局傾向:**',
						'  - **觸發條件:** 保留觸發',
					].join('\n');

		const parsed = parsePhaseEvents(plan);

		expect(parsed.redactedFieldCount).toBe(0);
		expect(parsed.summaryMarkdown).toBe(plan);
		expect(parsed.events[0]).toMatchObject({ hasHiddenFields: false });
		expect(parsed.events[0]!.outcome).toBeUndefined();
		expect(parsed.events[0]!.endingAlignment).toBeUndefined();
	});

	it('preserves Open Threads content even when it contains Outcome-like fields', () => {
		const plan =
			locale === 'en'
				? [
						'# Phase Events',
						'',
						'## Standalone Events',
						'',
						'- **Event:** The Vault',
						'  - **Outcome:** Hidden event outcome',
						'  - **Ending Alignment:** Hidden event alignment',
						'',
						'## Open Threads',
						'',
						'- **Thread:** The Outcome of the trial',
						'  - **Outcome:** Not an event field',
						'  - **Status:** developing',
					].join('\n')
				: [
						'# 階段事件',
						'',
						'## 獨立事件',
						'',
						'- **事件:** 密室',
						'  - **結果:** 隱藏事件結果',
						'  - **結局傾向:** 隱藏事件傾向',
						'',
						'## 未解線索',
						'',
						'- **線索:** 審判的結果',
						'  - **結果:** 不是事件欄位',
						'  - **狀態:** 發展中',
					].join('\n');

		const parsed = parsePhaseEvents(plan);

		expect(parsed.redactedFieldCount).toBe(2);
		expect(parsed.summaryMarkdown).not.toContain(locale === 'en' ? 'Hidden event outcome' : '隱藏事件結果');
		expect(parsed.summaryMarkdown).not.toContain(locale === 'en' ? 'Hidden event alignment' : '隱藏事件傾向');
		expect(parsed.summaryMarkdown).toContain(
			locale === 'en'
				? '- **Thread:** The Outcome of the trial\n  - **Outcome:** Not an event field'
				: '- **線索:** 審判的結果\n  - **結果:** 不是事件欄位'
		);
	});

	it('handles partial hidden fields and counts only stripped values', () => {
		const plan =
			locale === 'en'
				? [
						'# Phase Events',
						'',
						'## Standalone Events',
						'',
						'- **Event:** Only Outcome',
						'  - **Trigger:** Trigger A',
						'  - **Outcome:** Hidden outcome only',
						'',
						'- **Event:** Only Alignment',
						'  - **Prerequisite:** Prerequisite B',
						'  - **Ending Alignment:** Hidden alignment only',
					].join('\n')
				: [
						'# 階段事件',
						'',
						'## 獨立事件',
						'',
						'- **事件:** 只有結果',
						'  - **觸發條件:** 觸發甲',
						'  - **結果:** 只有隱藏結果',
						'',
						'- **事件:** 只有傾向',
						'  - **前置條件:** 前置乙',
						'  - **結局傾向:** 只有隱藏傾向',
					].join('\n');

		const parsed = parsePhaseEvents(plan);

		expect(parsed.redactedFieldCount).toBe(2);
		expect(parsed.events).toHaveLength(2);
		expect(parsed.events[0]).toMatchObject({ hasHiddenFields: true });
		expect(parsed.events[0]!.outcome).toBe(locale === 'en' ? 'Hidden outcome only' : '只有隱藏結果');
		expect(parsed.events[0]!.endingAlignment).toBeUndefined();
		expect(parsed.events[1]).toMatchObject({ hasHiddenFields: true });
		expect(parsed.events[1]!.outcome).toBeUndefined();
		expect(parsed.events[1]!.endingAlignment).toBe(locale === 'en' ? 'Hidden alignment only' : '只有隱藏傾向');

		const reparsed = parsePhaseEvents(parsed.summaryMarkdown);
		expect(reparsed.redactedFieldCount).toBe(0);
		expect(parsed.summaryMarkdown).not.toContain(locale === 'en' ? 'Hidden outcome only' : '只有隱藏結果');
		expect(parsed.summaryMarkdown).not.toContain(locale === 'en' ? 'Hidden alignment only' : '只有隱藏傾向');
	});

	it('handles CRLF input cleanly and preserves exact CRLF when unredacted', () => {
		const plan = canonicalPlan(locale).replace(/\n/g, '\r\n');
		const parsed = parsePhaseEvents(plan);

		expect(parsed.events).toHaveLength(3);
		expect(parsed.summaryMarkdown).not.toContain('\r');
		expect(parsed.events[0]!.outcome).not.toContain('\r');
		expect(parsed.events[0]!.endingAlignment).not.toContain('\r');

		const unredacted = `\`\`\`markdown\r\n# ${locale === 'en' ? 'Guidance' : '指引'}\r\n\r\n- **Note:** no phase events here\r\n\`\`\``;
		const unredactedResult = parsePhaseEvents(unredacted);
		expect(unredactedResult.redactedFieldCount).toBe(0);
		expect(unredactedResult.summaryMarkdown).toBe(unredacted);
	});

	it('fails open for empty input, guidance prose, wrong-locale labels, and already-stripped plans', async () => {
		expect(parsePhaseEvents('')).toEqual({ events: [], summaryMarkdown: '', redactedFieldCount: 0, reconciledStates: new Map() });

		const guidance = [
			'# Upcoming Scene Plot',
			'',
			'Guidance prose without any phase event list.',
			'',
			'- **Note:** outcome is intentionally described in prose.',
		].join('\n');
		expect(parsePhaseEvents(guidance)).toEqual({
			events: [],
			summaryMarkdown: guidance,
			redactedFieldCount: 0,
			reconciledStates: new Map(),
		});

		const otherLocale: Locale = locale === 'en' ? 'zh-Hant-HK' : 'en';
		await loadLocaleStrings(otherLocale);
		const otherLocalePlan = canonicalPlan(otherLocale);
		await loadLocaleStrings(locale);
		const mismatched = parsePhaseEvents(otherLocalePlan);
		expect(mismatched.redactedFieldCount).toBe(0);
		expect(mismatched.summaryMarkdown).toBe(otherLocalePlan);

		const strippedPlan =
			locale === 'en'
				? '# Phase Events\n\n## Standalone Events\n\n- **Event:** The Vault\n  - **Trigger:** Open the door'
				: '# 階段事件\n\n## 獨立事件\n\n- **事件:** 密室\n  - **觸發條件:** 打開大門';
		const stripped = parsePhaseEvents(strippedPlan);
		expect(stripped.events).toHaveLength(1);
		expect(stripped.redactedFieldCount).toBe(0);
		expect(stripped.summaryMarkdown).toBe(strippedPlan);
	});
});

describe('parsePhaseEvents real-world quirks (en)', () => {
	beforeEach(async () => {
		await loadLocaleStrings('en');
	});

	it('handles colon placement, italic, and unbolded labels without leaving dangling markers', () => {
		const plan = [
			'# Phase Events',
			'',
			'## Standalone Events',
			'',
			'- **Event:** Colon Outside',
			'  - **Outcome**: **Bold** outcome with *italic*',
			'  - **Ending Alignment**: **Bad** / *Italic*',
			'',
			'- **Event:** Italic Label',
			'  - *Outcome:* Italic outcome',
			'  - *Ending Alignment:* Italic alignment',
			'',
			'- **Event:** Unbolded Label',
			'  - Outcome: Plain outcome',
			'  - Ending Alignment: Ending 1 (The Unbroken Oath)',
		].join('\n');

		const parsed = parsePhaseEvents(plan);

		expect(parsed.events.map((event) => event.outcome)).toEqual(['**Bold** outcome with *italic*', 'Italic outcome', 'Plain outcome']);
		expect(parsed.events.map((event) => event.endingAlignment)).toEqual([
			'**Bad** / *Italic*',
			'Italic alignment',
			'Ending 1 (The Unbroken Oath)',
		]);
		expect(parsed.redactedFieldCount).toBe(6);
		expect(parsed.summaryMarkdown).not.toContain('Outcome');
		expect(parsed.summaryMarkdown).not.toContain('Ending Alignment');
		expect(parsed.summaryMarkdown).not.toContain('**Bold**');
		expect(parsePhaseEvents(parsed.summaryMarkdown).events).toHaveLength(3);
	});

	it('preserves inline emphasis in outcome and ending alignment verbatim', () => {
		const plan = [
			'# Phase Events',
			'',
			'## Standalone Events',
			'',
			'- **Event:** Emphasis',
			'  - **Outcome:** **Bold** outcome with *italic*',
			'  - **Ending Alignment:** Toward **Bad** if *Rosa* lies',
		].join('\n');

		const parsed = parsePhaseEvents(plan);

		expect(parsed.events[0]!.outcome).toBe('**Bold** outcome with *italic*');
		expect(parsed.events[0]!.endingAlignment).toBe('Toward **Bad** if *Rosa* lies');
		expect(parsed.summaryMarkdown).not.toContain('Rosa');
		expect(parsed.summaryMarkdown).not.toContain('Bold');
	});

	it('handles loose lists, continuation lines, and nested sub-bullets inside hidden fields', () => {
		const plan = [
			'# Phase Events',
			'',
			'## Chain Events',
			'',
			'- **Event:** Loose Event',
			'',
			'  - **Prerequisite:** Keep prerequisite',
			'',
			'  - **Outcome:** First outcome line',
			'    second outcome line',
			'    - hidden nested detail',
			'    - another hidden detail',
			'',
			'  - **Ending Alignment:** First alignment line',
			'    second alignment line',
			'    - hidden alignment detail',
			'',
			'  - **Trigger:** Keep trigger',
		].join('\n');

		const parsed = parsePhaseEvents(plan);
		const event = parsed.events[0]!;

		expect(parsed.redactedFieldCount).toBe(2);
		expect(event.section).toBe('chain');
		expect(event.prerequisite).toBe('Keep prerequisite');
		expect(event.trigger).toBe('Keep trigger');
		expect(event.outcome).toContain('First outcome line');
		expect(event.outcome).toContain('second outcome line');
		expect(event.outcome).toContain('hidden nested detail');
		expect(event.outcome).toContain('another hidden detail');
		expect(event.endingAlignment).toContain('First alignment line');
		expect(event.endingAlignment).toContain('second alignment line');
		expect(event.endingAlignment).toContain('hidden alignment detail');
		expect(parsed.summaryMarkdown).not.toContain('First outcome line');
		expect(parsed.summaryMarkdown).not.toContain('second outcome line');
		expect(parsed.summaryMarkdown).not.toContain('hidden nested detail');
		expect(parsed.summaryMarkdown).not.toContain('another hidden detail');
		expect(parsed.summaryMarkdown).not.toContain('First alignment line');
		expect(parsed.summaryMarkdown).not.toContain('second alignment line');
		expect(parsed.summaryMarkdown).not.toContain('hidden alignment detail');
		expect(parsed.summaryMarkdown).toContain('Keep prerequisite');
		expect(parsed.summaryMarkdown).toContain('Keep trigger');

		const reparsed = parsePhaseEvents(parsed.summaryMarkdown);
		expect(reparsed.redactedFieldCount).toBe(0);
		expect(reparsed.events).toHaveLength(1);
		expect(reparsed.events[0]!.prerequisite).toBe('Keep prerequisite');
		expect(reparsed.events[0]!.trigger).toBe('Keep trigger');
	});

	it('extracts multi-line hidden fields whose first line starts empty', () => {
		const plan = [
			'# Phase Events',
			'',
			'## Standalone Events',
			'',
			'- **Event:** Empty Label Line',
			'  - **Outcome:**',
			'    Hidden prose line',
			'    - hidden sub-bullet',
			'  - **Trigger:** Keep trigger',
		].join('\n');

		const parsed = parsePhaseEvents(plan);

		expect(parsed.redactedFieldCount).toBe(1);
		expect(parsed.events[0]!.outcome).toContain('Hidden prose line');
		expect(parsed.events[0]!.outcome).toContain('hidden sub-bullet');
		expect(parsed.summaryMarkdown).not.toContain('Hidden prose line');
		expect(parsed.summaryMarkdown).not.toContain('hidden sub-bullet');
		expect(parsed.summaryMarkdown).toContain('Keep trigger');
	});

	it.each([
		['ordered', '1.', '   ', '1.', '2.', '3.', '4.'],
		['star', '*', '  ', '*', '*', '*', '*'],
		['plus', '+', '  ', '+', '+', '+', '+'],
	] as const)(
		'handles %s list markers',
		(_name, eventMarker, indent, prerequisiteMarker, triggerMarker, outcomeMarker, alignmentMarker) => {
			const plan = [
				'# Phase Events',
				'',
				'## Standalone Events',
				'',
				`${eventMarker} **Event:** Marker Event`,
				`${indent}${prerequisiteMarker} **Prerequisite:** Keep prerequisite`,
				`${indent}${triggerMarker} **Trigger:** Keep trigger`,
				`${indent}${outcomeMarker} **Outcome:** Hidden outcome`,
				`${indent}${alignmentMarker} **Ending Alignment:** Hidden alignment`,
			].join('\n');

			const parsed = parsePhaseEvents(plan);

			expect(parsed.events).toHaveLength(1);
			expect(parsed.events[0]!.title).toBe('Marker Event');
			expect(parsed.events[0]!.prerequisite).toBe('Keep prerequisite');
			expect(parsed.events[0]!.trigger).toBe('Keep trigger');
			expect(parsed.events[0]!.outcome).toBe('Hidden outcome');
			expect(parsed.events[0]!.endingAlignment).toBe('Hidden alignment');
			expect(parsed.redactedFieldCount).toBe(2);
			expect(parsed.summaryMarkdown).not.toContain('Hidden outcome');
			expect(parsed.summaryMarkdown).not.toContain('Hidden alignment');
			expect(parsed.summaryMarkdown).toContain('Keep prerequisite');
			expect(parsed.summaryMarkdown).toContain('Keep trigger');

			const reparsed = parsePhaseEvents(parsed.summaryMarkdown);
			expect(reparsed.redactedFieldCount).toBe(0);
			expect(reparsed.events).toHaveLength(1);
			expect(reparsed.events[0]!.trigger).toBe('Keep trigger');
		}
	);
});

describe('findPhaseEvent', () => {
	beforeEach(async () => {
		await loadLocaleStrings('en');
	});

	const vault = makeEntry('The Vault');
	const moon = makeEntry('Blood Moon');

	it('normalizes exact queries for case, whitespace, NFKC, wrapping markers, quotes, and list markers', () => {
		const events = [vault, moon];

		for (const query of [
			'The Vault',
			'  the   vault  ',
			'ＴＨＥ　ＶＡＵＬＴ',
			'**The Vault**',
			'"The Vault"',
			"'The Vault'",
			'“The Vault”',
			'‘The Vault’',
			'「The Vault」',
			'『The Vault』',
			'- The Vault',
			'* **The Vault**',
			'1. "The Vault"',
			'**Event:** The Vault',
			'**Event**: The Vault',
			'Event: The Vault',
			'Event：The Vault',
		]) {
			expect(findPhaseEvent(events, query)).toEqual({ status: 'found', event: vault });
		}
	});

	it('strips localized Event label prefixes in zh-Hant-HK', async () => {
		await loadLocaleStrings('zh-Hant-HK');
		const secretRoom = makeEntry('密室', { normalizedTitle: '密室' });
		const events = [secretRoom];

		for (const query of ['密室', '**密室**', '事件: 密室', '事件：密室', '**事件:** 密室', '**事件**：密室']) {
			expect(findPhaseEvent(events, query)).toEqual({ status: 'found', event: secretRoom });
		}

		await loadLocaleStrings('en');
	});

	it('falls back to punctuation-trimmed matches', () => {
		const colonEntry = makeEntry('The Vault:', { normalizedTitle: 'the vault:' });
		const bangEntry = makeEntry('Blood Moon!', { normalizedTitle: 'blood moon!' });

		expect(findPhaseEvent([colonEntry], 'The Vault')).toEqual({ status: 'found', event: colonEntry });
		expect(findPhaseEvent([colonEntry], 'The Vault.')).toEqual({ status: 'found', event: colonEntry });
		expect(findPhaseEvent([colonEntry], 'The Vault！')).toEqual({ status: 'found', event: colonEntry });
		expect(findPhaseEvent([bangEntry], 'Blood Moon')).toEqual({ status: 'found', event: bangEntry });
		expect(findPhaseEvent([bangEntry], 'Blood Moon:')).toEqual({ status: 'found', event: bangEntry });
	});

	it('returns duplicate for punctuation matches that share the same normalized title', () => {
		const first = makeEntry('Alpha!', { normalizedTitle: 'alpha!' });
		const second = makeEntry('Alpha!', { normalizedTitle: 'alpha!' });

		expect(findPhaseEvent([first, second], 'Alpha')).toEqual({ status: 'duplicate', events: [first, second] });
	});

	it('returns ambiguous for punctuation matches with different normalized titles', () => {
		const period = makeEntry('Alpha.', { normalizedTitle: 'alpha.' });
		const bang = makeEntry('Alpha!', { normalizedTitle: 'alpha!' });

		expect(findPhaseEvent([period, bang], 'Alpha')).toEqual({
			status: 'ambiguous',
			candidates: ['Alpha.', 'Alpha!'],
		});
	});

	it('supports unique substring matches in both directions for Latin and CJK', () => {
		const latinEvents = [vault, moon];
		expect(findPhaseEvent(latinEvents, 'Vault')).toEqual({ status: 'found', event: vault });
		expect(findPhaseEvent(latinEvents, 'The Vault Of Doom')).toEqual({ status: 'found', event: vault });

		const cjkEvents = [makeEntry('古老密室', { normalizedTitle: '古老密室' }), makeEntry('血月', { normalizedTitle: '血月' })];
		expect(findPhaseEvent(cjkEvents, '密室')).toEqual({ status: 'found', event: cjkEvents[0] });
		expect(findPhaseEvent(cjkEvents, '古老密室入口')).toEqual({ status: 'found', event: cjkEvents[0] });
	});

	it('enforces the short-query guard for Latin and CJK', () => {
		const events = [vault, makeEntry('密室', { normalizedTitle: '密室' })];

		for (const query of ['a', 'th', '密']) {
			expect(findPhaseEvent(events, query)).toEqual({
				status: 'not-found',
				available: ['The Vault', '密室'],
			});
		}
		expect(findPhaseEvent(events, 'the')).toEqual({ status: 'found', event: vault });
		expect(findPhaseEvent(events, '密室')).toEqual({ status: 'found', event: events[1] });
	});

	it('returns ambiguous for multiple substring matches with candidate titles only', () => {
		const events = [vault, makeEntry('The Vaulted Hall', { normalizedTitle: 'the vaulted hall' })];

		expect(findPhaseEvent(events, 'Vault')).toEqual({
			status: 'ambiguous',
			candidates: ['The Vault', 'The Vaulted Hall'],
		});
		expect(findPhaseEvent(events, 'The')).toEqual({
			status: 'ambiguous',
			candidates: ['The Vault', 'The Vaulted Hall'],
		});
	});

	it('returns duplicate events for exact duplicate titles', () => {
		const first = makeEntry('The Vault', { section: 'standalone' });
		const second = makeEntry('The Vault', { section: 'chain' });
		const other = makeEntry('Blood Moon');

		expect(findPhaseEvent([first, second, other], 'The Vault')).toEqual({
			status: 'duplicate',
			events: [first, second],
		});
	});

	it('returns not-found with available titles for empty, whitespace, punctuation-only, and missing queries', () => {
		const events = [vault, moon];
		const available = ['The Vault', 'Blood Moon'];

		for (const query of ['', '   ', '...', ':', '。！？']) {
			expect(findPhaseEvent(events, query)).toEqual({ status: 'not-found', available });
		}
		expect(findPhaseEvent(events, 'Missing Event')).toEqual({ status: 'not-found', available });
	});

	it('does not leak via punctuation-only or short-punctuation queries against punctuated titles', () => {
		const punctuated = parsePhaseEvents(['- **Event:** Wait... who is there?', '  - **Outcome:** SECRET_PUNCT'].join('\n')).events;
		expect(findPhaseEvent(punctuated, '...')).toEqual({ status: 'not-found', available: ['Wait... who is there?'] });
		expect(findPhaseEvent(punctuated, '???')).toEqual({ status: 'not-found', available: ['Wait... who is there?'] });
		expect(findPhaseEvent(punctuated, 'it...')).toEqual({ status: 'not-found', available: ['Wait... who is there?'] });
	});

	it('applies minimum-length guard to reverse-substring matches on short event titles', () => {
		const short = parsePhaseEvents(['- **Event:** No', '  - **Outcome:** SECRET_SHORT'].join('\n')).events;
		expect(findPhaseEvent(short, 'Not Found Anywhere')).toEqual({ status: 'not-found', available: ['No'] });
		expect(findPhaseEvent(short, 'No')).toEqual({ status: 'found', event: short[0] });

		const shortCjk = parsePhaseEvents(['- **Event:** 門', '  - **Outcome:** SECRET_CJK'].join('\n')).events;
		expect(findPhaseEvent(shortCjk, '城門之外')).toEqual({ status: 'not-found', available: ['門'] });
	});

	it('does not double-normalize entry titles containing leading list-marker characters', () => {
		const parsed = parsePhaseEvents(
			['- **Event:** "- Foo"', '  - **Outcome:** SECRET_ONE', '- **Event:** Foo', '  - **Outcome:** SECRET_TWO'].join('\n')
		);
		expect(findPhaseEvent(parsed.events, '"- Foo"')).toEqual({ status: 'found', event: parsed.events[0] });
	});

	it('resolves curly-quoted queries as exact match even when another title is a substring', () => {
		const parsed = parsePhaseEvents(
			['- **Event:** Vault', '  - **Outcome:** SECRET_A', '- **Event:** The Vault', '  - **Outcome:** SECRET_B'].join('\n')
		);
		expect(findPhaseEvent(parsed.events, '“The Vault”')).toEqual({ status: 'found', event: parsed.events[1] });
	});

	it('handles whole-line bold, bold-italic labels, and whitespace before colons', async () => {
		const plan = [
			'- **Event: The Midnight Audit**',
			'  - **Trigger** : Player inspects the ledger',
			'  - **Outcome: The wall falls.**',
			'  - **Ending Alignment** : Toward **Bad**',
			'- ***Event:*** Bold Italic Case',
			'  - ***Outcome:*** SECRET_BI',
		].join('\n');
		const parsed = parsePhaseEvents(plan);
		expect(parsed.redactedFieldCount).toBe(3);
		expect(parsed.events[0]!.title).toBe('The Midnight Audit');
		expect(parsed.events[0]!.trigger).toBe('Player inspects the ledger');
		expect(parsed.events[0]!.outcome).toBe('The wall falls.');
		expect(parsed.events[0]!.endingAlignment).toBe('Toward **Bad**');
		expect(parsed.events[1]!.title).toBe('Bold Italic Case');
		expect(parsed.events[1]!.outcome).toBe('SECRET_BI');
		expect(parsed.summaryMarkdown).not.toContain('The wall falls');
		expect(parsed.summaryMarkdown).not.toContain('Toward **Bad**');
		expect(parsed.summaryMarkdown).not.toContain('SECRET_BI');
		expect(findPhaseEvent(parsed.events, 'The Midnight Audit')).toEqual({ status: 'found', event: parsed.events[0] });

		await loadLocaleStrings('zh-Hant-HK');
		const zhPlan = ['- **事件** ：密室', '  - **結果** ：秘密內容'].join('\n');
		const zhParsed = parsePhaseEvents(zhPlan);
		expect(zhParsed.redactedFieldCount).toBe(1);
		expect(zhParsed.events[0]!.title).toBe('密室');
		expect(zhParsed.events[0]!.outcome).toBe('秘密內容');
		expect(zhParsed.summaryMarkdown).not.toContain('秘密內容');
	});

	it('preserves indentation of multi-line event descriptions and trailing paragraphs when redacting', () => {
		const plan = [
			'- **Event:** Multi Line',
			'  Second line of event description',
			'  - **Trigger:** Something happens',
			'  - **Outcome:** SECRET_ML',
			'',
			'  Trailing note on event',
		].join('\n');
		const parsed = parsePhaseEvents(plan);
		expect(parsed.redactedFieldCount).toBe(1);
		expect(parsed.summaryMarkdown).not.toContain('SECRET_ML');
		expect(parsed.summaryMarkdown).toBe(
			[
				'- **Event:** Multi Line',
				'  Second line of event description',
				'  - **Trigger:** Something happens',
				'',
				'  Trailing note on event',
			].join('\n')
		);
	});

	it.each(LOCALES)(
		'%s: keeps Precondition visible in summary while redacting State Delta and Constraints alongside Outcome and Ending Alignment',
		async (locale) => {
			await loadLocaleStrings(locale);
			const plan =
				locale === 'en'
					? [
							'# Phase Events',
							'',
							'## Standalone Events',
							'',
							'- **Event:** Sealed Briefing',
							'  - **Precondition:** Protagonist holds the wax seal in the archive.',
							'  - **Trigger:** Present the seal to the archivist.',
							'  - **Outcome:** Archivist delivers a two-point verdict and opens the inner ledger.',
							'  - **State Delta:** Archivist posture shifts to guarded ally; inner ledger code unlocked.',
							'  - **Constraints:** Do not name the patron; keep the verdict to two concrete clauses.',
							'  - **Ending Alignment:** Advances Ending 2 by exposing the ledger trail.',
						].join('\n')
					: [
							'# 階段事件',
							'',
							'## 獨立事件',
							'',
							'- **事件:** 密封簡報',
							'  - **先決條件:** 主角在檔案室持有蠟印。',
							'  - **觸發條件:** 向檔案管理員出示蠟印。',
							'  - **結果:** 檔案管理員給出兩點裁決並開啟內層帳簿。',
							'  - **狀態變化:** 檔案管理員態度轉為審慎盟友；解鎖內層帳簿密碼。',
							'  - **約束條件:** 不得說出資助者姓名；裁決限兩項具體條款。',
							'  - **結局傾向:** 推進結局 2，揭露帳簿線索。',
						].join('\n');

			const parsed = parsePhaseEvents(plan);
			expect(parsed.events).toHaveLength(1);
			expect(parsed.redactedFieldCount).toBe(4);

			const entry = parsed.events[0]!;
			expect(entry.hasHiddenFields).toBe(true);
			expect(entry.precondition).toBeTruthy();
			expect(entry.trigger).toBeTruthy();
			expect(entry.outcome).toBeTruthy();
			expect(entry.stateDelta).toBeTruthy();
			expect(entry.constraints).toBeTruthy();
			expect(entry.endingAlignment).toBeTruthy();

			expect(parsed.summaryMarkdown).toContain(entry.precondition!);
			expect(parsed.summaryMarkdown).toContain(entry.trigger!);
			expect(parsed.summaryMarkdown).not.toContain(entry.outcome!);
			expect(parsed.summaryMarkdown).not.toContain(entry.stateDelta!);
			expect(parsed.summaryMarkdown).not.toContain(entry.constraints!);
			expect(parsed.summaryMarkdown).not.toContain(entry.endingAlignment!);
		}
	);

	it('uses locale-resolved headers and labels rather than module-scope caches', async () => {
		const planZh = canonicalPlan('zh-Hant-HK');
		await loadLocaleStrings('zh-Hant-HK');
		expect(phaseEventStandaloneHeader()).toBe('獨立事件');
		expect(phaseEventChainHeader()).toBe('連鎖事件');
		expect(phaseEventEventLabel()).toBe('事件');
		expect(phaseEventPrerequisiteLabel()).toBe('前置條件');
		expect(phaseEventTriggerLabel()).toBe('觸發條件');
		expect(phaseEventOutcomeLabel()).toBe('結果');
		expect(phaseEventEndingAlignmentLabel()).toBe('結局傾向');

		const zhParsed = parsePhaseEvents(planZh);
		expect(zhParsed.events).toHaveLength(3);
		expect(zhParsed.redactedFieldCount).toBe(6);

		await loadLocaleStrings('en');
		const enParsed = parsePhaseEvents(canonicalPlan('en'));
		expect(enParsed.events).toHaveLength(3);
		expect(enParsed.redactedFieldCount).toBe(6);
	});

	it.each(LOCALES)('%s: retains a Phase Focus section verbatim in the summary without parsing its bullets as events', async (locale) => {
		await loadLocaleStrings(locale);
		const phaseFocusSection =
			locale === 'en'
				? [
						'## Phase Focus',
						'',
						'- **Core Conflict:** Expose the smuggling ring.',
						'- **Current Purpose:** Force the dockside confrontation.',
						'- **Coverage:** addressed — Pier Confrontation.',
					].join('\n')
				: [
						'## 階段焦點',
						'',
						'- **核心衝突:** 揭露走私集團。',
						'- **目前目的:** 促成碼頭對峙。',
						'- **覆蓋狀態:** 已涵蓋 — 碼頭對峙。',
					].join('\n');
		const eventTitle = locale === 'en' ? 'Pier Confrontation' : '碼頭對峙';
		const trigger = locale === 'en' ? 'Meet the magistrate at the pier.' : '在碼頭與裁判官會面。';
		const outcome = locale === 'en' ? 'The magistrate reveals the forged seal.' : '裁判官揭露偽造印章。';
		const eventLines =
			locale === 'en'
				? ['## Standalone Events', '', '- **Event:** Pier Confrontation', `  - **Trigger:** ${trigger}`]
				: ['## 獨立事件', '', '- **事件:** 碼頭對峙', `  - **觸發條件:** ${trigger}`];

		for (const includeHidden of [false, true]) {
			const plan = [
				'# Phase Events',
				'',
				phaseFocusSection,
				'',
				...eventLines,
				...(includeHidden ? [locale === 'en' ? `  - **Outcome:** ${outcome}` : `  - **結果:** ${outcome}`] : []),
			].join('\n');
			const parsed = parsePhaseEvents(plan);

			expect(parsed.events).toHaveLength(1);
			expect(parsed.events[0]!.title).toBe(eventTitle);
			expect(parsed.events[0]!.trigger).toBe(trigger);
			expect(parsed.summaryMarkdown).toContain(phaseFocusSection);
			if (includeHidden) {
				expect(parsed.redactedFieldCount).toBe(1);
				expect(parsed.summaryMarkdown).not.toContain(outcome);
			} else {
				expect(parsed.summaryMarkdown).toBe(plan);
			}
		}
	});
});

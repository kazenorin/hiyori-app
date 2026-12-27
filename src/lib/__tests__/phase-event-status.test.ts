import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/logging/logger.ts', () => ({
	log: { info: vi.fn(async () => {}), error: vi.fn(async () => {}), warn: vi.fn(async () => {}), debug: vi.fn(async () => {}) },
	fileLog: vi.fn(async () => {}),
}));

import {
	createPhaseEventRunTracker,
	getUnmatchedResolvedPhaseEventStates,
	reconcilePhaseEventStates,
	reducePhaseEventTransitions,
	validatePhaseEventTransition,
	type PhaseEventTransition,
	type ResolvedPhaseEventState,
} from '#lib/ai/phase-event-status.ts';
import { parsePhaseEvents, segmentPhaseEventsForDisplay } from '#lib/ai/phase-event-parser.ts';
import { loadLocaleStrings } from '#lib/localization/index.ts';

const LOCALES = ['en', 'zh-Hant-HK'] as const;
type Locale = (typeof LOCALES)[number];

function samplePlan(locale: Locale): string {
	if (locale === 'en') {
		return [
			'# Phase Events',
			'',
			'## Standalone Events',
			'',
			'- **Event:** The Vault',
			'  - **Trigger:** Open the vault door',
			'  - **Outcome:** The vault reveals **the sealed letter**',
			'  - **Ending Alignment:** Toward **Bad** if *Rosa* lies',
			'',
			'- **Event:** Blood Moon',
			'  - **Trigger:** Enter the shrine',
			'  - **Outcome:** The moon turns red',
			'  - **Ending Alignment:** Toward bittersweet',
			'',
			'- **Event:** Untouched Gate',
			'  - **Trigger:** Walk through the gate',
			'  - **Outcome:** Hidden gate outcome',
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
		'  - **結果:** 密室揭示 **密封信件**',
		'  - **結局傾向:** 若 *羅莎* 說謊則走向 **壞結局**',
		'',
		'- **事件:** 血月',
		'  - **觸發條件:** 進入神社',
		'  - **結果:** 血月升起',
		'  - **結局傾向:** 走向苦甜結局',
		'',
		'- **事件:** 未觸之門',
		'  - **觸發條件:** 走過大門',
		'  - **結果:** 隱藏門後結果',
		'',
		'## 未解線索',
		'',
		'- **線索:** 失蹤的帳簿',
		'  - **狀態:** 發展中',
		'  - **相關事件:** 密室',
	].join('\n');
}

describe('phase-event-status pure logic', () => {
	it('reduces chronological transitions and supports rewind by truncating later rows', () => {
		const t1: PhaseEventTransition = {
			title: 'The Vault',
			normalizedTitle: 'the vault',
			fromStatus: 'untriggered',
			toStatus: 'active',
			sceneNumber: 3,
		};
		const t2: PhaseEventTransition = {
			title: 'Blood Moon',
			normalizedTitle: 'blood moon',
			fromStatus: 'untriggered',
			toStatus: 'resolved',
			sceneNumber: 4,
		};
		const t3: PhaseEventTransition = {
			title: 'The Vault',
			normalizedTitle: 'the vault',
			fromStatus: 'active',
			toStatus: 'resolved',
			sceneNumber: 5,
		};

		const full = reducePhaseEventTransitions([t1, t2, t3]);
		expect(full).toEqual([
			{
				title: 'The Vault',
				normalizedTitle: 'the vault',
				status: 'resolved',
				activatedScene: 3,
				resolvedScene: 5,
				updatedScene: 5,
			},
			{
				title: 'Blood Moon',
				normalizedTitle: 'blood moon',
				status: 'resolved',
				activatedScene: undefined,
				resolvedScene: 4,
				updatedScene: 4,
			},
		]);

		// Rewinding Scene 5 restores The Vault as active since Scene 3.
		const rewound = reducePhaseEventTransitions([t1, t2]);
		expect(rewound[0]).toEqual({
			title: 'The Vault',
			normalizedTitle: 'the vault',
			status: 'active',
			activatedScene: 3,
			resolvedScene: undefined,
			updatedScene: 3,
		});
	});

	it('validates allowed forward transitions and rejects mismatches or reversals', () => {
		expect(validatePhaseEventTransition('untriggered', 'untriggered', 'active')).toEqual({ ok: true });
		expect(validatePhaseEventTransition('untriggered', 'untriggered', 'resolved')).toEqual({ ok: true });
		expect(validatePhaseEventTransition('active', 'active', 'resolved')).toEqual({ ok: true });

		expect(validatePhaseEventTransition('active', 'untriggered', 'active')).toEqual({
			ok: false,
			reason: 'status-mismatch',
			actual: 'active',
			provided: 'untriggered',
		});
		expect(validatePhaseEventTransition('untriggered', 'active', 'resolved')).toEqual({
			ok: false,
			reason: 'status-mismatch',
			actual: 'untriggered',
			provided: 'active',
		});
		expect(validatePhaseEventTransition('active', 'active', 'active')).toEqual({
			ok: false,
			reason: 'same-status',
			status: 'active',
		});
		expect(validatePhaseEventTransition('resolved', 'resolved', 'active')).toEqual({
			ok: false,
			reason: 'already-resolved',
		});
		expect(validatePhaseEventTransition('active', 'active', 'untriggered')).toEqual({
			ok: false,
			reason: 'invalid-transition',
			actual: 'active',
			target: 'untriggered',
			allowed: ['resolved'],
		});
	});

	it('reconciles preserved events across refreshes/minor edits and drops retired events', async () => {
		await loadLocaleStrings('en');
		const refreshedPlan = [
			'# Phase Events',
			'',
			'## Standalone Events',
			'',
			'- **Event:** The Vault.',
			'  - **Trigger:** Open the vault door',
			'  - **Outcome:** Still hidden',
			'',
			'- **Event:** Fresh Event',
			'  - **Trigger:** Something new',
			'  - **Outcome:** New outcome',
		].join('\n');
		const parsed = parsePhaseEvents(refreshedPlan);
		const states: ResolvedPhaseEventState[] = [
			{ title: 'The Vault', normalizedTitle: 'the vault', status: 'active', activatedScene: 3, updatedScene: 3 },
			{ title: 'Retired Event', normalizedTitle: 'retired event', status: 'resolved', resolvedScene: 4, updatedScene: 4 },
		];

		const reconciled = reconcilePhaseEventStates(parsed.events, states);
		expect(reconciled.size).toBe(1);
		expect(reconciled.get('the vault.')).toEqual({
			title: 'The Vault.',
			normalizedTitle: 'the vault.',
			status: 'active',
			activatedScene: 3,
			updatedScene: 3,
		});
		expect(reconciled.has('retired event')).toBe(false);
	});

	it('prefers the higher updatedScene when multiple recorded titles fuzzy-match the same event', async () => {
		await loadLocaleStrings('en');
		const parsed = parsePhaseEvents(samplePlan('en'));
		const resolvedFirst: ResolvedPhaseEventState[] = [
			{ title: 'The Vault', normalizedTitle: 'the vault', status: 'resolved', activatedScene: 2, resolvedScene: 5, updatedScene: 5 },
			{ title: 'The Vault:', normalizedTitle: 'the vault:', status: 'active', activatedScene: 2, updatedScene: 2 },
		];
		const activeFirst: ResolvedPhaseEventState[] = [...resolvedFirst].reverse();

		for (const states of [resolvedFirst, activeFirst]) {
			const reconciled = reconcilePhaseEventStates(parsed.events, states);
			expect(reconciled.get('the vault')).toEqual({
				title: 'The Vault',
				normalizedTitle: 'the vault',
				status: 'resolved',
				activatedScene: 2,
				resolvedScene: 5,
				updatedScene: 5,
			});
		}
	});

	it('collects only unmatched resolved states in chronological resolution order', async () => {
		await loadLocaleStrings('en');
		const gatePlan = [
			'# Phase Events',
			'',
			'## Standalone Events',
			'',
			'- **Event:** North Gate',
			'  - **Trigger:** Approach from north',
			'',
			'- **Event:** South Gate',
			'  - **Trigger:** Approach from south',
		].join('\n');
		const events = [...parsePhaseEvents(samplePlan('en')).events, ...parsePhaseEvents(gatePlan).events];
		const states: ResolvedPhaseEventState[] = [
			{ title: 'The Vault', normalizedTitle: 'the vault', status: 'resolved', resolvedScene: 5, updatedScene: 5 },
			{ title: 'Blood Moon:', normalizedTitle: 'blood moon:', status: 'resolved', resolvedScene: 6, updatedScene: 6 },
			{ title: 'Unknown Active', normalizedTitle: 'unknown active', status: 'active', activatedScene: 2, updatedScene: 2 },
			{ title: 'Late Retired', normalizedTitle: 'late retired', status: 'resolved', resolvedScene: 9, updatedScene: 9 },
			{ title: 'No Scene Resolved', normalizedTitle: 'no scene resolved', status: 'resolved', updatedScene: 4 },
			{ title: 'Gate', normalizedTitle: 'gate', status: 'resolved', resolvedScene: 8, updatedScene: 8 },
		];

		expect(getUnmatchedResolvedPhaseEventStates(events, states).map((state) => state.title)).toEqual([
			'No Scene Resolved',
			'Gate',
			'Late Retired',
		]);
		expect(getUnmatchedResolvedPhaseEventStates([], states).map((state) => state.title)).toEqual([
			'No Scene Resolved',
			'The Vault',
			'Blood Moon:',
			'Gate',
			'Late Retired',
		]);
		expect(getUnmatchedResolvedPhaseEventStates(events, [])).toEqual([]);
		expect(getUnmatchedResolvedPhaseEventStates(events, undefined)).toEqual([]);
	});

	it('tracks intra-turn transitions and cleanly resets on retry', async () => {
		await loadLocaleStrings('en');
		const plan = samplePlan('en');
		const tracker = createPhaseEventRunTracker(
			reconcilePhaseEventStates(parsePhaseEvents(plan).events, [
				{ title: 'The Vault', normalizedTitle: 'the vault', status: 'active', activatedScene: 2, updatedScene: 2 },
			])
		);

		expect(tracker.getCurrentStatus('the vault')).toBe('active');
		expect(tracker.getCurrentStatus('blood moon')).toBe('untriggered');

		tracker.recordTransition({
			title: 'Blood Moon',
			normalizedTitle: 'blood moon',
			fromStatus: 'untriggered',
			toStatus: 'active',
			sceneNumber: 5,
		});
		tracker.recordTransition({
			title: 'Blood Moon',
			normalizedTitle: 'blood moon',
			fromStatus: 'active',
			toStatus: 'resolved',
			sceneNumber: 5,
		});
		expect(tracker.getCurrentStatus('blood moon')).toBe('resolved');
		expect(tracker.getTransitions()).toHaveLength(2);

		// Retry attempt resets turn transitions and restores initial pre-turn state.
		tracker.resetTurn();
		expect(tracker.getTransitions()).toEqual([]);
		expect(tracker.getCurrentStatus('blood moon')).toBe('untriggered');
		expect(tracker.getCurrentStatus('the vault')).toBe('active');

		const emptyTracker = createPhaseEventRunTracker();
		expect(emptyTracker.getCurrentStatus('anything')).toBe('untriggered');
	});
});

describe.each(LOCALES)('phase-event status projection & display segmentation (%s locale)', (locale) => {
	beforeEach(async () => {
		await loadLocaleStrings(locale);
	});

	it('annotates active and resolved events without exposing hidden fields or altering Open Threads', () => {
		const plan = samplePlan(locale);
		const firstTitle = locale === 'en' ? 'The Vault' : '密室';
		const secondTitle = locale === 'en' ? 'Blood Moon' : '血月';
		const states = new Map<string, ResolvedPhaseEventState>([
			[
				firstTitle.toLowerCase(),
				{ title: firstTitle, normalizedTitle: firstTitle.toLowerCase(), status: 'active', activatedScene: 3, updatedScene: 3 },
			],
			[
				secondTitle.toLowerCase(),
				{ title: secondTitle, normalizedTitle: secondTitle.toLowerCase(), status: 'resolved', resolvedScene: 5, updatedScene: 5 },
			],
		]);

		const projected = parsePhaseEvents(plan, { states });
		expect(projected.redactedFieldCount).toBeGreaterThan(0);
		if (locale === 'en') {
			expect(projected.summaryMarkdown).toContain('- **Status:** Active (since Scene 3)');
			expect(projected.summaryMarkdown).toContain('- **Status:** Resolved (Scene 5)');
			expect(projected.summaryMarkdown).not.toContain('sealed letter');
			expect(projected.summaryMarkdown).not.toContain('moon turns red');
			expect(projected.summaryMarkdown).toContain('- **Status:** developing');
		} else {
			expect(projected.summaryMarkdown).toContain('- **狀態:** 進行中 (自場景 3 起)');
			expect(projected.summaryMarkdown).toContain('- **狀態:** 已解決 (場景 5)');
			expect(projected.summaryMarkdown).not.toContain('密封信件');
			expect(projected.summaryMarkdown).not.toContain('血月升起');
			expect(projected.summaryMarkdown).toContain('- **狀態:** 發展中');
		}

		// Re-projecting already-annotated text replaces stale Status rather than duplicating it.
		const reprojected = parsePhaseEvents(projected.summaryMarkdown, {
			states: new Map([
				[
					firstTitle.toLowerCase(),
					{ title: firstTitle, normalizedTitle: firstTitle.toLowerCase(), status: 'resolved', resolvedScene: 6, updatedScene: 6 },
				],
			]),
		});
		expect(reprojected.redactedFieldCount).toBe(0);
		expect(reprojected.summaryMarkdown.split(locale === 'en' ? 'Scene 6' : '場景 6').length - 1).toBe(1);
		expect(reprojected.summaryMarkdown).not.toContain(locale === 'en' ? 'since Scene 3' : '自場景 3 起');
		// Second event is absent from states (untriggered), so its stale Status bullet must be stripped too.
		expect(reprojected.summaryMarkdown).not.toContain(locale === 'en' ? 'Resolved (Scene 5)' : '已解決 (場景 5)');
		expect(reprojected.summaryMarkdown).toContain(locale === 'en' ? '- **Status:** developing' : '- **狀態:** 發展中');
	});

	it('strips stale model-copied Status bullets on untriggered events while preserving Open Threads', () => {
		const stalePlan =
			locale === 'en'
				? [
						'# Phase Events',
						'',
						'## Standalone Events',
						'',
						'- **Event:** The Vault',
						'  - **Trigger:** Open the vault door',
						'  - **Status:** Active (since Scene 2)',
						'',
						'## Open Threads',
						'',
						'- **Thread:** The missing ledger',
						'  - **Status:** developing',
					].join('\n')
				: [
						'# 階段事件',
						'',
						'## 獨立事件',
						'',
						'- **事件:** 密室',
						'  - **觸發條件:** 打開密室大門',
						'  - **狀態:** 進行中 (自場景 2 起)',
						'',
						'## 未解線索',
						'',
						'- **線索:** 失蹤的帳簿',
						'  - **狀態:** 發展中',
					].join('\n');

		const parsed = parsePhaseEvents(stalePlan);
		expect(parsed.redactedFieldCount).toBe(0);
		expect(parsed.summaryMarkdown).not.toContain(locale === 'en' ? 'Active (since Scene 2)' : '進行中 (自場景 2 起)');
		expect(parsed.summaryMarkdown).toContain(locale === 'en' ? '- **Status:** developing' : '- **狀態:** 發展中');
	});

	it('strips model-copied Resolved Events sections without counting hidden fields or parsing their events', () => {
		const resolvedHeading = locale === 'en' ? 'Resolved Events' : '已解決事件';
		const standaloneHeading = locale === 'en' ? 'Standalone Events' : '獨立事件';
		const openThreadsHeading = locale === 'en' ? 'Open Threads' : '未解線索';
		const eventLabel = locale === 'en' ? 'Event' : '事件';
		const triggerLabel = locale === 'en' ? 'Trigger' : '觸發條件';
		const outcomeLabel = locale === 'en' ? 'Outcome' : '結果';
		const title = locale === 'en' ? 'The Vault' : '密室';
		const retiredTitle = locale === 'en' ? 'Retired Omen' : '舊預兆';
		const threadTitle = locale === 'en' ? 'The ledger' : '帳簿';

		const planHead = [
			locale === 'en' ? '# Phase Events' : '# 階段事件',
			'',
			`## ${standaloneHeading}`,
			'',
			`- **${eventLabel}:** ${title}`,
			`  - **${triggerLabel}:** Open the door`,
		].join('\n');
		const resolvedSection = [
			`## ${resolvedHeading}`,
			'',
			`- **${eventLabel}:** ${retiredTitle}`,
			`  - **${outcomeLabel}:** leaked retired outcome`,
			'',
			'### Nested Note',
			'',
			'Should also be stripped with the section.',
		].join('\n');
		const threadsSection = [
			`## ${openThreadsHeading}`,
			'',
			`- **Thread:** ${threadTitle}`,
			'  - **Status:** developing',
		].join('\n');

		const trailingParsed = parsePhaseEvents(`${planHead}\n\n${threadsSection}\n\n${resolvedSection}`);
		expect(trailingParsed.events.map((event) => event.title)).toEqual([title]);
		expect(trailingParsed.redactedFieldCount).toBe(0);
		expect(trailingParsed.summaryMarkdown).not.toContain(resolvedHeading);
		expect(trailingParsed.summaryMarkdown).not.toContain(retiredTitle);
		expect(trailingParsed.summaryMarkdown).not.toContain('leaked retired outcome');
		expect(trailingParsed.summaryMarkdown).not.toContain('Nested Note');
		expect(trailingParsed.summaryMarkdown).toContain(threadTitle);
		expect(trailingParsed.summaryMarkdown).not.toMatch(/(?:\r?\n){3,}/);
		expect(trailingParsed.summaryMarkdown.endsWith('\n')).toBe(false);

		const middleParsed = parsePhaseEvents(`${planHead}\n\n${resolvedSection}\n\n${threadsSection}\n`);
		expect(middleParsed.events.map((event) => event.title)).toEqual([title]);
		expect(middleParsed.redactedFieldCount).toBe(0);
		expect(middleParsed.summaryMarkdown).not.toContain(resolvedHeading);
		expect(middleParsed.summaryMarkdown).not.toContain(retiredTitle);
		expect(middleParsed.summaryMarkdown).not.toContain('leaked retired outcome');
		expect(middleParsed.summaryMarkdown).not.toContain('Nested Note');
		expect(middleParsed.summaryMarkdown).toContain(threadTitle);
		expect(middleParsed.summaryMarkdown).not.toMatch(/(?:\r?\n){3,}/);
		expect(middleParsed.summaryMarkdown.endsWith('\n')).toBe(true);
		expect(middleParsed.summaryMarkdown.endsWith('\n\n')).toBe(false);

		const segmented = segmentPhaseEventsForDisplay(`${planHead}\n\n${resolvedSection}\n\n${threadsSection}`);
		expect(segmented.events.map((event) => event.title)).toEqual([title]);

		expect(parsePhaseEvents(resolvedSection, { states: [] }).summaryMarkdown).toBe('');
	});

	it('fails open for non-phase-event text containing a Resolved Events heading', () => {
		const resolvedHeading = locale === 'en' ? 'Resolved Events' : '已解決事件';
		const markdown = ['# Notes', '', `## ${resolvedHeading}`, '', 'Just prose notes.'].join('\n');

		const parsed = parsePhaseEvents(markdown);
		expect(parsed.events).toEqual([]);
		expect(parsed.summaryMarkdown).toBe(markdown);
	});

	it('segments Phase Events Markdown losslessly for ScenePlotPanel display', () => {
		const plan = samplePlan(locale);
		const { blocks, events } = segmentPhaseEventsForDisplay(plan);

		expect(events).toHaveLength(3);
		const eventListBlock = blocks.find((b) => b.type === 'event-list');
		expect(eventListBlock).toBeDefined();
		if (eventListBlock?.type === 'event-list') {
			expect(eventListBlock.items).toHaveLength(3);
			const first = eventListBlock.items[0]!;
			expect(first.kind).toBe('event');
			if (first.kind === 'event') {
				expect(first.entry.title).toBe(locale === 'en' ? 'The Vault' : '密室');
				expect(first.rawBodyMarkdown).toContain(locale === 'en' ? '**the sealed letter**' : '**密封信件**');
				expect(first.rawBodyMarkdown).toContain(locale === 'en' ? '**Trigger:**' : '**觸發條件:**');
			}
		}

		// Open Threads stays a regular markdown block (not misclassified as an event list).
		const markdownBlocks = blocks
			.filter((b) => b.type === 'markdown')
			.map((b) => b.content)
			.join('\n');
		expect(markdownBlocks).toContain(locale === 'en' ? '## Open Threads' : '## 未解線索');
		expect(markdownBlocks).toContain(locale === 'en' ? 'The missing ledger' : '失蹤的帳簿');
	});
});

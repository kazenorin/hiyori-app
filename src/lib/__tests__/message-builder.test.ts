import { describe, it, expect, vi } from 'vitest';
import {
	applyNarrativeOverrides,
	buildMainContextMessages,
	buildPhaseMessages,
	buildSummariesMessage,
	formatExistingProfilesForCompressor,
	hasUpcomingScenePlot,
	mergeVariables,
} from '#lib/ai/pipeline/message-builder.ts';
import { createNarrativeOverrides, type NarrativeVariables } from '#lib/ai/narrative-types.ts';
import type { PipelineContext } from '#lib/ai/pipeline/types.ts';
import type { CharacterProfileEntity } from '#lib/db/character-profiles.ts';
import { loadLocaleStrings } from '#lib/localization/index.ts';

// Override only the headers these builders assert on; importOriginal keeps every other real
// export so message-builder's transitive graph (narrative-types, pipeline-sections) still links.
// sectionFormat mirrors the real impl; ls() would otherwise return raw keys (locale strings are
// not loaded in the test env), so the stubs give deterministic header text.
vi.mock('#lib/definitions/common-headers.ts', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/definitions/common-headers.ts')>();
	return {
		...actual,
		sectionFormat: (text: string, headerLevel = 2) => `${'#'.repeat(headerLevel)} ${text}\n\n`,
		actSummaryHeader: () => 'Act Summary',
		scenesHeader: () => 'Scenes',
		worldContentHeader: () => 'World Content',
		actPlotHeader: () => 'Act Plot',
		storySoFarHeader: () => 'Story So Far',
		upcomingScenePlotHeader: () => 'Upcoming Scene Plot',
		currentCharacterProfilesHeader: () => 'Current Character Profiles',
	};
});

// The Act Plot and Upcoming Scene Plot section headers embed localized descriptions
// (pipeline.extraction.*). Stub them so the getters produce deterministic text (real ls() returns
// the raw key in tests).
vi.mock('#lib/definitions/pipeline-prompts.ts', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/definitions/pipeline-prompts.ts')>();
	return {
		...actual,
		actPlotDescription: () => 'Act Plot guide line.',
		upcomingScenePlotGuidanceDescription: () => 'Scene Plot guide.',
		upcomingScenePlotPhaseEventDescription: () => 'Phase Events guide.',
		upcomingScenePlotPhaseEventSummaryDescription: () => 'Phase Events summary guide.',
		phaseEventFullPlanHeader: () => 'Previous Phase Events (Full Plan)',
		phaseEventFullPlanDescription: () => 'Full plan guide.',
	};
});

const vars = (over: Partial<NarrativeVariables>): NarrativeVariables => ({
	sceneTitle: null,
	background: null,
	narrativeBody: null,
	turnOfEvents: null,
	cg: null,
	gameData: null,
	...over,
});

describe('applyNarrativeOverrides', () => {
	it('returns variables unchanged when no override is set', () => {
		const v = vars({ sceneTitle: 'Parsed', narrativeBody: 'Body' });
		const overrides = createNarrativeOverrides();

		expect(applyNarrativeOverrides(v, overrides)).toBe(v);
	});

	it('fills sceneTitle when parsed variables lack it', () => {
		const v = vars({ narrativeBody: 'Body' });
		const overrides = createNarrativeOverrides();
		overrides.sceneTitle = 'Tool Title';

		const result = applyNarrativeOverrides(v, overrides);

		expect(result?.sceneTitle).toBe('Tool Title');
		expect(result?.narrativeBody).toBe('Body');
	});

	it('keeps a parsed sceneTitle instead of the override (fill-when-missing)', () => {
		const v = vars({ sceneTitle: 'Parsed Title' });
		const overrides = createNarrativeOverrides();
		overrides.sceneTitle = 'Tool Title';

		const result = applyNarrativeOverrides(v, overrides);

		expect(result?.sceneTitle).toBe('Parsed Title');
	});

	it('fills from overrides when variables is null', () => {
		const overrides = createNarrativeOverrides();
		overrides.sceneTitle = 'Tool Title';

		const result = applyNarrativeOverrides(null, overrides);

		expect(result?.sceneTitle).toBe('Tool Title');
		expect(result?.gameData).toBeNull();
	});

	it('merges multiple override fields fill-when-missing', () => {
		const v = vars({ sceneTitle: 'Parsed Title', background: 'Parsed BG' });
		const overrides = createNarrativeOverrides();
		overrides.sceneTitle = 'Ignored Title';
		overrides.background = 'Tool BG';
		overrides.cg = 'Tool CG';

		const result = applyNarrativeOverrides(v, overrides);

		expect(result?.sceneTitle).toBe('Parsed Title');
		expect(result?.background).toBe('Parsed BG');
		expect(result?.cg).toBe('Tool CG');
	});

	it('behaves consistently with mergeVariables (overrides as fitter)', () => {
		const v = vars({ sceneTitle: 'Parsed' });
		const overrides = createNarrativeOverrides();
		overrides.sceneTitle = 'Tool';

		const direct = mergeVariables(v, { ...overrides, gameData: null });
		const viaApply = applyNarrativeOverrides(v, overrides);

		expect(viaApply).toEqual(direct);
	});
});

describe('buildSummariesMessage', () => {
	it('returns undefined when there is no summarization point', () => {
		expect(buildSummariesMessage({ summarizationPoint: 0, actSummaryAtSP: 'S' })).toBeUndefined();
	});

	it('returns undefined when an SP exists but the act summary is empty', () => {
		// Why: Character Profiles no longer live here, so an empty Act Summary@SP drops the whole
		// Summaries message (the latest profiles are emitted separately, after Scenes).
		expect(buildSummariesMessage({ summarizationPoint: 8, actSummaryAtSP: '' })).toBeUndefined();
	});

	it('leads with the serialized Act Summary H1 (no # Summaries wrapper) when the snapshot has content', () => {
		const msg = buildSummariesMessage({ summarizationPoint: 8, actSummaryAtSP: '## Scene Summaries' });
		expect(msg).toContain('# Act Summary');
		expect(msg).not.toContain('# Summaries');
	});
});

describe('buildMainContextMessages', () => {
	it('emits World Content, Story so Far, and Act Plot as separate messages in order', () => {
		const msgs = buildMainContextMessages({
			worldContent: 'WORLD',
			actPlot: 'PLOT',
			previousActSummaries: [{ actNumber: 1, summary: 'Act1' }],
		});
		expect(msgs).toHaveLength(3);
		expect(msgs[0]).toContain('World Content');
		expect(msgs[1]).toContain('Story So Far');
		expect(msgs[1]).toContain('Act1');
		expect(msgs[2]).toContain('Act Plot');
	});

	it("leads each message with an H1 and horizontal rule, preserving the content's own headers", () => {
		// Why: the whole point of the restructure — the section wrapper is H1 + `---`, so the content's
		// native H1 (e.g. `# World Setting`) no longer collides with the wrapper's heading level.
		const msgs = buildMainContextMessages({ worldContent: '# World Setting\n\nlore', actPlot: 'PLOT', previousActSummaries: [] });
		expect(msgs[0]).toBe('# World Content\n\n---\n\n# World Setting\n\nlore');
		// Why: the Act Plot header carries the localized description between its H1 and the rule.
		expect(msgs[1]).toBe('# Act Plot\n\nAct Plot guide line.\n\n---\n\nPLOT');
	});

	it('omits the Story so Far message when there are no prior-act summaries', () => {
		// Why: the Story-so-Far section is driven purely by whether prior-act summaries exist;
		// the first act has none (run-manager only collects them for actNumber > 1).
		const msgs = buildMainContextMessages({ worldContent: 'W', actPlot: 'P', previousActSummaries: [] });
		expect(msgs).toHaveLength(2);
		expect(msgs.join('\n')).not.toContain('Story So Far');
	});

	it('omits a section whose content is blank', () => {
		// Why: a header-only wrapper for empty content would sit in every phase's shared prefix
		// carrying no information, so blank sections are dropped.
		const msgs = buildMainContextMessages({ worldContent: '   ', actPlot: 'P', previousActSummaries: [] });
		expect(msgs).toEqual(['# Act Plot\n\nAct Plot guide line.\n\n---\n\nP']);
	});
});

describe('buildPhaseMessages', () => {
	const ctx: PipelineContext = {
		worldContent: 'W',
		actPlot: 'P',
		previousActSummaries: [],
		summarizationPoint: 8,
		characterProfiles: ['## Character Profiles\n\nElena'],
		actSummaryAtSP: 'SUM',
		scenesSections: ['## Scene 9\n\n### Narrative Body\n\nnine'],
		plotMode: 'guidance',
	};
	it('orders World Content → Summaries → Scenes → Character Profiles → prior outputs → extraction prompt → Director Notes', () => {
		// Why: the tier order is the cache-stability contract — Tiers 0–2 (the sectional main-context
		// messages, Summaries, Scenes, Character Profiles) must precede the per-phase tail so the shared
		// prefix is byte-identical. Profiles trail Scenes because they change every turn (see buildPhaseMessages).
		const msgs = buildPhaseMessages(ctx, ['## Writer Output\n\nDRAFT'], 'DO THE TASK', 'be concise');
		const joined = msgs.map((m) => m.content).join('\n');
		const idx = (s: string) => joined.indexOf(s);
		expect(idx('# World Content')).toBeLessThan(idx('# Act Summary'));
		expect(idx('# Act Summary')).toBeLessThan(idx('# Scenes'));
		expect(idx('# Scenes')).toBeLessThan(idx('## Character Profiles'));
		expect(idx('## Character Profiles')).toBeLessThan(idx('DRAFT'));
		expect(idx('DRAFT')).toBeLessThan(idx('DO THE TASK'));
		expect(idx('DO THE TASK')).toBeLessThan(idx('be concise'));
	});
	it('does not place Character Profiles inside the Summaries message', () => {
		// Why: a profile snapshot pinned inside Summaries (before Scenes) confused readers and
		// shortened the cache-stable prefix; profiles are now their own section after Scenes.
		const msgs = buildPhaseMessages(ctx, [], 'TASK', '');
		const summaries = msgs.find((m) => m.content.includes('# Act Summary'))?.content ?? '';
		expect(summaries).not.toContain('Elena');
	});
	it('omits the Character Profiles message when there are no profiles', () => {
		const msgs = buildPhaseMessages({ ...ctx, characterProfiles: [] }, [], 'TASK', '');
		expect(msgs.map((m) => m.content).join('\n')).not.toContain('## Character Profiles');
	});
	it('omits the Summaries message when there is no SP', () => {
		const msgs = buildPhaseMessages({ ...ctx, summarizationPoint: 0 }, [], 'TASK', '');
		expect(msgs.map((m) => m.content).join('\n')).not.toContain('# Act Summary');
	});
	it('omits the Scenes message when there are no scene sections', () => {
		// Why: a header-only "# Scenes" message would sit in the shared prefix of every phase
		// carrying no information (e.g. the first scene of an act), so it must be dropped.
		const msgs = buildPhaseMessages({ ...ctx, scenesSections: [] }, [], 'TASK', '');
		expect(msgs.map((m) => m.content).join('\n')).not.toContain('# Scenes');
	});
	it('emits the Upcoming Scene Plot with the guidance guide description between Scenes and Character Profiles', () => {
		// Why: the plot changes every turn, so keeping it out of the append-only Scenes message
		// lets the Scenes block stay byte-stable across turns while the plot sits in its own message.
		const msgs = buildPhaseMessages({ ...ctx, upcomingScenePlot: 'PLAN THE SCENE' }, [], 'TASK', '');
		const joined = msgs.map((m) => m.content).join('\n');
		expect(joined).toContain('# Upcoming Scene Plot\n\nScene Plot guide.\n\n---\n\nPLAN THE SCENE');
		const idx = (s: string) => joined.indexOf(s);
		expect(idx('# Scenes')).toBeLessThan(idx('# Upcoming Scene Plot'));
		expect(idx('# Upcoming Scene Plot')).toBeLessThan(idx('## Character Profiles'));
	});
	it('uses the phase-event guide description when plotMode is phaseEvent', () => {
		const msgs = buildPhaseMessages({ ...ctx, upcomingScenePlot: 'PLAN', plotMode: 'phaseEvent' }, [], 'TASK', '');
		const joined = msgs.map((m) => m.content).join('\n');
		expect(joined).toContain('# Upcoming Scene Plot\n\nPhase Events guide.\n\n---\n\nPLAN');
	});
	it('projects a real phase-event plan to hide Outcome and Ending Alignment in the shared prefix slot', async () => {
		await loadLocaleStrings('en');
		const plan = [
			'# Phase Events',
			'',
			'## Standalone Events',
			'',
			'- **Event:** The Vault',
			'  - **Prerequisite:** Have the brass key',
			'  - **Trigger:** Open the vault door',
			'  - **Outcome:** The vault reveals the sealed letter',
			'  - **Ending Alignment:** Toward **Bad** if *Rosa* lies',
			'',
			'## Open Threads',
			'',
			'- **Thread:** The missing ledger',
			'  - **Status:** developing',
		].join('\n');
		const msgs = buildPhaseMessages({ ...ctx, upcomingScenePlot: plan, plotMode: 'phaseEvent' }, [], 'TASK', '');
		const joined = msgs.map((m) => m.content).join('\n');

		expect(joined).toContain(
			'# Upcoming Scene Plot\n\nPhase Events summary guide.\n\n---\n\n# Phase Events\n\n## Standalone Events\n\n- **Event:** The Vault'
		);
		expect(joined).toContain('**Prerequisite:** Have the brass key');
		expect(joined).toContain('**Trigger:** Open the vault door');
		expect(joined).toContain('The missing ledger');
		expect(joined).not.toContain('Outcome');
		expect(joined).not.toContain('Ending Alignment');
		expect(joined).not.toContain('sealed letter');
		expect(joined).not.toContain('Rosa');
		expect(joined).not.toContain('Phase Events guide.');

		const idx = (s: string) => joined.indexOf(s);
		expect(idx('# Scenes')).toBeLessThan(idx('# Upcoming Scene Plot'));
		expect(idx('# Upcoming Scene Plot')).toBeLessThan(idx('## Character Profiles'));
	});
	it('appends the full prior Phase Events plan to the Tier-3 tail only when includeFullPhaseEvents is set and redacted', async () => {
		await loadLocaleStrings('en');
		const plan = [
			'# Phase Events',
			'',
			'## Standalone Events',
			'',
			'- **Event:** The Vault',
			'  - **Trigger:** Open the vault door',
			'  - **Outcome:** The vault reveals the sealed letter',
			'',
			'## Estimated length',
			'',
			'5',
		].join('\n');
		const redactedCtx = { ...ctx, upcomingScenePlot: plan, plotMode: 'phaseEvent' as const };
		const baseMsgs = buildPhaseMessages(redactedCtx, ['## Editor Output\n\nEDITED'], 'TASK', 'be concise');
		const fullMsgs = buildPhaseMessages(redactedCtx, ['## Editor Output\n\nEDITED'], 'TASK', 'be concise', {
			includeFullPhaseEvents: true,
		});

		expect(fullMsgs.length).toBe(baseMsgs.length + 1);
		const editorIdx = baseMsgs.findIndex((m) => m.content.includes('## Editor Output'));
		expect(fullMsgs.slice(0, editorIdx + 1)).toEqual(baseMsgs.slice(0, editorIdx + 1));
		expect(fullMsgs[editorIdx + 1]!.content).toContain('# Previous Phase Events (Full Plan)\n\nFull plan guide.');
		expect(fullMsgs[editorIdx + 1]!.content).toContain('sealed letter');
		expect(fullMsgs[editorIdx + 1]!.content).not.toContain('Estimated length');
		expect(fullMsgs[editorIdx + 2]!.content).toBe('TASK');

		const unredacted = buildPhaseMessages(
			{ ...ctx, upcomingScenePlot: '# Phase Events\n\n- **Event:** Plain\n  - **Trigger:** Open', plotMode: 'phaseEvent' },
			['## Editor Output\n\nEDITED'],
			'TASK',
			'',
			{ includeFullPhaseEvents: true }
		);
		expect(unredacted.some((m) => m.content.includes('Previous Phase Events (Full Plan)'))).toBe(false);

		const guidance = buildPhaseMessages(
			{ ...ctx, upcomingScenePlot: plan, plotMode: 'guidance' },
			['## Editor Output\n\nEDITED'],
			'TASK',
			'',
			{ includeFullPhaseEvents: true }
		);
		expect(guidance.some((m) => m.content.includes('Previous Phase Events (Full Plan)'))).toBe(false);
	});
	it('fails open for unparseable or already-stripped phase-event text with the original description', async () => {
		await loadLocaleStrings('en');
		const plain = 'PLAIN PLAN\n\n**Outcome:** This is prose, not a phase-event list.';
		const plainMsgs = buildPhaseMessages({ ...ctx, upcomingScenePlot: plain, plotMode: 'phaseEvent' }, [], 'TASK', '');
		const plainJoined = plainMsgs.map((m) => m.content).join('\n');
		expect(plainJoined).toContain(`# Upcoming Scene Plot\n\nPhase Events guide.\n\n---\n\n${plain}`);
		expect(plainJoined).not.toContain('Phase Events summary guide.');

		const stripped = '# Phase Events\n\n## Standalone Events\n\n- **Event:** The Vault\n  - **Trigger:** Open the vault door';
		const strippedMsgs = buildPhaseMessages({ ...ctx, upcomingScenePlot: stripped, plotMode: 'phaseEvent' }, [], 'TASK', '');
		const strippedJoined = strippedMsgs.map((m) => m.content).join('\n');
		expect(strippedJoined).toContain(`# Upcoming Scene Plot\n\nPhase Events guide.\n\n---\n\n${stripped}`);
		expect(strippedJoined).not.toContain('Phase Events summary guide.');
	});
	it('leaves guidance mode untouched even when the plot contains phase-event hidden labels', () => {
		const plot = '# Upcoming Scene Plot\n\n- **Event:** The Vault\n  - **Outcome:** Hidden\n  - **Ending Alignment:** Bad';
		const msgs = buildPhaseMessages({ ...ctx, upcomingScenePlot: plot, plotMode: 'guidance' }, [], 'TASK', '');
		const joined = msgs.map((m) => m.content).join('\n');
		expect(joined).toContain(`# Upcoming Scene Plot\n\nScene Plot guide.\n\n---\n\n${plot}`);
		expect(joined).not.toContain('Phase Events');
	});
	it('omits the Upcoming Scene Plot message when there is no plot', () => {
		const msgs = buildPhaseMessages(ctx, [], 'TASK', '');
		expect(msgs.map((m) => m.content).join('\n')).not.toContain('Upcoming Scene Plot');
	});
	it('hasUpcomingScenePlot matches whether buildPhaseMessages emits the Upcoming Scene Plot message', () => {
		const cases: Partial<PipelineContext>[] = [
			{ upcomingScenePlot: undefined, plotMode: 'guidance' },
			{ upcomingScenePlot: '   ', plotMode: 'guidance' },
			{ upcomingScenePlot: '## Arbitrary heading\n\n7', plotMode: 'guidance' },
			{ upcomingScenePlot: 'PLAN', plotMode: 'guidance' },
			{ upcomingScenePlot: 'PLAN', plotMode: 'phaseEvent' },
		];
		for (const override of cases) {
			const probe = { ...ctx, ...override };
			const emitted = buildPhaseMessages(probe, [], 'TASK', '').some((m) => m.content.includes('# Upcoming Scene Plot'));
			expect(hasUpcomingScenePlot(probe), JSON.stringify(override)).toBe(emitted);
		}
	});
	it('strips legacy estimate footers from the Upcoming Scene Plot sent to every phase', () => {
		const body = '## Standalone Events\n\n- **Event:** Hold the bridge for 3 scenes.\n- **Outcome:** The road stays closed for 12 scenes.';
		for (const heading of ['## Arbitrary heading', '## 任意標題']) {
			const footer = `${heading}\n\n7`;
			const msgs = buildPhaseMessages({ ...ctx, upcomingScenePlot: `${body}\n\n${footer}`, plotMode: 'phaseEvent' }, [], 'TASK', '');
			const joined = msgs.map((m) => m.content).join('\n');

			expect(joined).toContain(body);
			expect(joined).not.toContain(heading);
		}
	});
	it('strips legacy estimate footers before projecting phase-event hidden fields', async () => {
		await loadLocaleStrings('en');
		const plan = [
			'# Phase Events',
			'',
			'## Standalone Events',
			'',
			'- **Event:** The Vault',
			'  - **Trigger:** Open the vault door',
			'  - **Outcome:** The vault reveals the sealed letter',
			'  - **Ending Alignment:** Toward **Bad** if *Rosa* lies',
			'',
			'## Estimated length',
			'',
			'7',
		].join('\n');
		const msgs = buildPhaseMessages({ ...ctx, upcomingScenePlot: plan, plotMode: 'phaseEvent' }, [], 'TASK', '');
		const joined = msgs.map((m) => m.content).join('\n');
		expect(joined).toContain('The Vault');
		expect(joined).toContain('**Trigger:** Open the vault door');
		expect(joined).not.toContain('Outcome');
		expect(joined).not.toContain('Ending Alignment');
		expect(joined).not.toContain('sealed letter');
		expect(joined).not.toContain('Estimated length');
	});
	it('does not add an estimate footer or default number when the Scene Plot has none', () => {
		const body = '## Standalone Events\n\n- **Event:** Hold the bridge for 3 scenes.';
		const msgs = buildPhaseMessages({ ...ctx, upcomingScenePlot: body, plotMode: 'phaseEvent' }, [], 'TASK', '');
		const joined = msgs.map((m) => m.content).join('\n');

		expect(joined).toContain(body);
		expect(joined).not.toContain('Estimated length');
		expect(joined).not.toContain('預計長度');
	});
});

function makeProfileEntity(overrides: Partial<CharacterProfileEntity> = {}): CharacterProfileEntity {
	return {
		id: 'p1',
		actLineId: 'line-1',
		sceneNumber: 5,
		canonicalName: 'elena',
		preferredName: 'Elena',
		aliases: [],
		logline: 'A determined hero.',
		state: 'Determined.',
		goal: null,
		relationships: null,
		voice: null,
		traits: [],
		sceneDetails: '',
		importance: 2,
		removed: false,
		createdAt: 1000,
		updatedAt: 1000,
		...overrides,
	};
}

describe('formatExistingProfilesForCompressor', () => {
	it('returns empty array when there are no profiles', () => {
		expect(formatExistingProfilesForCompressor([])).toEqual([]);
	});

	it('renders a baseline section with profile names and traits', () => {
		const result = formatExistingProfilesForCompressor([makeProfileEntity({ traits: ['bold', 'cunning'] })]);

		expect(result).toHaveLength(1);
		expect(result[0]).toContain('## Current Character Profiles');
		expect(result[0]).toContain('### Elena');
		expect(result[0]).toContain('bold, cunning');
	});

	it('omits scene details from the baseline section', () => {
		const result = formatExistingProfilesForCompressor([makeProfileEntity({ sceneDetails: 'Scene 3: Elena fights.' })]);

		expect(result[0]).not.toContain('Elena fights');
	});
});

import { describe, it, expect, vi } from 'vitest';

vi.mock('#lib/localization/index.ts', () => ({
	ls: (key: string, opts?: Record<string, unknown>) => {
		if (key === 'pipeline.labels.lastSeen' && opts) return `last seen: scene ${opts.sceneNumber}`;
		if (key === 'pipeline.labels.noDescription') return 'No description available.';
		if (key === 'pipeline.labels.sceneDetails') return 'Scene Details';
		if (key === 'pipeline.labels.importanceValue' && opts) return `Importance: ${opts.importance}`;
		if (key === 'pipeline.labels.aliasesValue' && opts) return `Aliases: ${opts.aliases}`;
		if (key === 'pipeline.labels.lastUpdated' && opts) return `Last updated: Scene ${opts.sceneNumber}`;
		const map: Record<string, string> = {
			'common.descriptions.characterProfiles': 'Profiles of characters.',
			'common.descriptions.characterProfilesInline': 'Inline profiles:',
			'common.descriptions.characterProfilesOther': 'Other Characters',
			'pipeline.headers.characterProfiles': 'Character Profiles',
			'pipeline.labels.importanceLevels.1': 'Protagonist',
			'pipeline.labels.importanceLevels.2': 'Main',
			'pipeline.labels.importanceLevels.3': 'Supporting',
			'pipeline.labels.importanceLevels.4': 'Minor',
			'pipeline.labels.logline': 'Logline',
			'pipeline.labels.state': 'State',
			'pipeline.labels.goal': 'Goal',
			'pipeline.labels.relationships': 'Relationships',
			'pipeline.labels.voice': 'Voice',
			'pipeline.labels.traits': 'Traits',
		};
		return map[key] ?? key;
	},
}));

vi.mock('#lib/definitions/common-headers.ts', () => {
	const stub = () => 'header';
	return {
		sectionFormat: (text: string, level: number = 2) => '#'.repeat(level) + ' ' + text + '\n\n',
		worldContentHeader: stub,
		actPlotHeader: stub,
		actSummaryHeader: stub,
		turnOfEventsHeader: stub,
		summaryHeader: stub,
		playerResponseHeader: stub,
		writerOutputTemplateHeader: stub,
		writerOutputHeader: stub,
		gameDataHeader: stub,
		storySoFarHeader: stub,
		characterProfilesHeader: () => 'Character Profiles',
		actPhasesHeader: stub,
		sceneTitleHeader: stub,
		backgroundHeader: stub,
		narrativeBodyHeader: stub,
		cgHeader: stub,
		currentSceneHeader: stub,
		interviewTranscriptHeader: stub,
		actSummaryForScenesHeader: stub,
		otherDirectorNotesHeader: stub,
		targetWordCountPerSceneHeader: stub,
		actDescriptionHeader: stub,
		characterHeader: stub,
	};
});

vi.mock('#lib/definitions/common-labels.ts', () => ({
	actWithNumberLabel: (n: number) => `Act ${n}`,
	aliasesLabel: () => 'Aliases',
	sceneWithNumberLabel: (n: number | string) => `Scene ${n}`,
	locationLabel: () => 'Location',
	timeLabel: () => 'Time',
	lastUpdateLabel: () => 'Last update',
}));

vi.mock('#lib/definitions/character-profile-labels.ts', () => ({
	stateLabel: () => 'State',
	loglineLabel: () => 'Logline',
	goalLabel: () => 'Goal',
	relationshipsLabel: () => 'Relationships',
	voiceLabel: () => 'Voice',
	importanceLabel: () => 'Importance',
}));

import {
	formatCharacterProfilesSection,
	formatCharacterProfileAsMessage,
	parseSceneDetails,
	serializeSceneDetailEntries,
} from '#lib/definitions/pipeline-sections.ts';
import type { CharacterProfileEntity } from '#lib/db/character-profiles.ts';

function makeProfile(overrides: Partial<CharacterProfileEntity> = {}): CharacterProfileEntity {
	return {
		id: 'p1',
		actLineId: 'line-1',
		sceneNumber: 5,
		canonicalName: 'elena',
		preferredName: 'Elena',
		aliases: [],
		logline: 'A determined hero.',
		state: 'Determined hero.',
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

describe('formatCharacterProfilesSection', () => {
	it('returns empty array when no profiles', () => {
		const result = formatCharacterProfilesSection([], 2, 5);
		expect(result).toEqual([]);
	});

	it('inlines profiles with importance <= threshold', () => {
		const profiles = [
			makeProfile({ id: 'p1', preferredName: 'Elena', importance: 2 }),
			makeProfile({ id: 'p2', preferredName: 'Voss', importance: 4 }),
		];

		const result = formatCharacterProfilesSection(profiles, 2, 5);
		expect(result).toHaveLength(1);
		expect(result[0]).toContain('### Elena');
		expect(result[0]).not.toContain('### Voss');
		expect(result[0]).toContain('Voss');
	});

	it('respects maxIncluded cap', () => {
		const profiles = [
			makeProfile({ id: 'p1', preferredName: 'A', importance: 1 }),
			makeProfile({ id: 'p2', preferredName: 'B', importance: 1 }),
			makeProfile({ id: 'p3', preferredName: 'C', importance: 1 }),
		];

		const result = formatCharacterProfilesSection(profiles, 2, 2);
		expect(result[0]).toContain('### A');
		expect(result[0]).toContain('### B');
		expect(result[0]).not.toContain('### C');
		expect(result[0]).toContain('C');
	});

	it('includes aliases when present', () => {
		const profile = makeProfile({ aliases: ['Shadow', 'E'] });
		const result = formatCharacterProfilesSection([profile], 2, 5);
		expect(result[0]).toContain('- Aliases: [Shadow, E]');
	});

	it('includes sceneDetails when present', () => {
		const profile = makeProfile({ sceneDetails: 'Scene 3: Elena fights.' });
		const result = formatCharacterProfilesSection([profile], 2, 5);
		expect(result[0]).toContain('**Scene Details**:');
		expect(result[0]).toContain('Scene 3: Elena fights.');
	});

	it('does not include sceneDetails section when empty', () => {
		const profile = makeProfile({ sceneDetails: '' });
		const result = formatCharacterProfilesSection([profile], 2, 5);
		expect(result[0]).not.toContain('Scene Details');
	});

	it('renders referenced profiles as one-line entries with scene info', () => {
		const profiles = [
			makeProfile({ id: 'p1', preferredName: 'Elena', importance: 1, sceneNumber: 5 }),
			makeProfile({ id: 'p2', preferredName: 'Voss', importance: 4, sceneNumber: 10, logline: '', state: 'A gruff captain.' }),
		];

		const result = formatCharacterProfilesSection(profiles, 2, 5);
		expect(result[0]).toContain('- Voss [Minor] (last seen: scene 10): A gruff captain.');
	});

	it('renders referenced profiles without scene info when sceneNumber is null', () => {
		const profiles = [
			makeProfile({ id: 'p1', preferredName: 'Elena', importance: 1 }),
			makeProfile({ id: 'p2', preferredName: 'Voss', importance: 4, sceneNumber: null, logline: '', state: 'A captain.' }),
		];

		const result = formatCharacterProfilesSection(profiles, 2, 5);
		expect(result[0]).toContain('- Voss [Minor]: A captain.');
		expect(result[0]).not.toContain('last seen');
	});

	it('sorts inline by importance ascending then scene descending', () => {
		const profiles = [
			makeProfile({ id: 'p1', preferredName: 'LateMain', importance: 2, sceneNumber: 10 }),
			makeProfile({ id: 'p2', preferredName: 'EarlyMain', importance: 2, sceneNumber: 3 }),
			makeProfile({ id: 'p3', preferredName: 'Protag', importance: 1, sceneNumber: 5 }),
		];

		const result = formatCharacterProfilesSection(profiles, 2, 5);
		const protagIdx = result[0].indexOf('### Protag');
		const lateMainIdx = result[0].indexOf('### LateMain');
		const earlyMainIdx = result[0].indexOf('### EarlyMain');
		expect(protagIdx).toBeLessThan(lateMainIdx);
		expect(lateMainIdx).toBeLessThan(earlyMainIdx);
	});

	it('uses first non-empty profile line as one-line description', () => {
		const profile = makeProfile({
			id: 'p2',
			preferredName: 'Voss',
			importance: 4,
			logline: '',
			state: '- A gruff captain\n\nMore detail.',
		});
		const result = formatCharacterProfilesSection([profile], 0, 0);
		expect(result[0]).toContain('A gruff captain');
	});

	it('uses fallback message when profile is empty', () => {
		const profile = makeProfile({
			id: 'p2',
			preferredName: 'Voss',
			importance: 4,
			logline: '',
			state: '',
		});
		const result = formatCharacterProfilesSection([profile], 0, 0);
		expect(result[0]).toContain('No description available.');
	});

	it('keeps every scene detail when no scene filter is given (v1)', () => {
		const profile = makeProfile({ sceneDetails: '- 1: early\n- 9: late' });
		const result = formatCharacterProfilesSection([profile], 2, 5);
		expect(result[0]).toContain('- 1: early');
		expect(result[0]).toContain('- 9: late');
	});

	it('drops scene details at or before the filter scene (v2 SP)', () => {
		// Why: details for scenes <= SP are already folded into the Act Summary's Character
		// Summaries, so v2 must not repeat them next to the latest profile snapshot.
		const profile = makeProfile({ sceneDetails: '- 1: early\n- 8: at sp\n- 9: late' });
		const result = formatCharacterProfilesSection([profile], 2, 5, 8);
		expect(result[0]).not.toContain('- 1: early');
		expect(result[0]).not.toContain('- 8: at sp');
		expect(result[0]).toContain('- 9: late');
	});

	it('omits the Scene Details block when every entry is filtered out', () => {
		const profile = makeProfile({ sceneDetails: '- 1: early\n- 2: also early' });
		const result = formatCharacterProfilesSection([profile], 2, 5, 8);
		expect(result[0]).not.toContain('Scene Details');
	});
});

describe('parseSceneDetails', () => {
	it('parses "- N: text" lines into structured entries', () => {
		// Why: v2 filters per-scene details by scene number, which requires the serialized
		// "- <n>: <summary>" form (see serializeCharacterSceneDetails) to be parsed back into entries.
		expect(parseSceneDetails('- 1: Elena arrives\n- 2: Elena fights\n- 5: Elena wins')).toEqual([
			{ sceneNumber: 1, details: 'Elena arrives' },
			{ sceneNumber: 2, details: 'Elena fights' },
			{ sceneNumber: 5, details: 'Elena wins' },
		]);
	});

	it('returns an empty array for blank or non-conforming input', () => {
		expect(parseSceneDetails('')).toEqual([]);
		expect(parseSceneDetails('Scene 3: freeform')).toEqual([]);
	});

	it('appends continuation lines to the previous entry', () => {
		expect(parseSceneDetails('- 1: line one\nline two\n- 2: other')).toEqual([
			{ sceneNumber: 1, details: 'line one\nline two' },
			{ sceneNumber: 2, details: 'other' },
		]);
	});
});

describe('serializeSceneDetailEntries', () => {
	it('sorts by ascending scene number and collapses multiline details to one line', () => {
		// Why: one line per scene is the storage contract; a detail must never add lines that the
		// parser would read as new items or continuation lines.
		expect(
			serializeSceneDetailEntries([
				{ sceneNumber: 2, details: 'first\nsecond' },
				{ sceneNumber: 10, details: 'tenth' },
			])
		).toBe('- 2: first second\n- 10: tenth');
	});

	it('trims and collapses repeated whitespace in details', () => {
		expect(serializeSceneDetailEntries([{ sceneNumber: 1, details: '  spaced \t\t out \r\n here  ' }])).toBe('- 1: spaced out here');
	});

	it('never emits a multi-line item', () => {
		const serialized = serializeSceneDetailEntries([
			{ sceneNumber: 3, details: 'a\n\nb' },
			{ sceneNumber: 1, details: 'c\r\nd' },
		]);
		expect(serialized.split('\n')).toEqual(['- 1: c d', '- 3: a b']);
	});

	it('returns an empty string for an empty list', () => {
		expect(serializeSceneDetailEntries([])).toBe('');
	});

	it('rejects duplicate scene numbers instead of overwriting them', () => {
		expect(() =>
			serializeSceneDetailEntries([
				{ sceneNumber: 2, details: 'a' },
				{ sceneNumber: 2, details: 'b' },
			])
		).toThrow(/duplicate scene number 2/i);
	});

	it('rejects non-integer or non-finite scene numbers', () => {
		expect(() => serializeSceneDetailEntries([{ sceneNumber: 1.5, details: 'a' }])).toThrow(/invalid scene number/i);
		expect(() => serializeSceneDetailEntries([{ sceneNumber: Number.NaN, details: 'a' }])).toThrow(/invalid scene number/i);
		expect(() => serializeSceneDetailEntries([{ sceneNumber: Number.POSITIVE_INFINITY, details: 'a' }])).toThrow(/invalid scene number/i);
	});

	it('round-trips through parseSceneDetails with details normalized to one line', () => {
		const entries = [
			{ sceneNumber: 3, details: 'line one\nline two' },
			{ sceneNumber: 1, details: 'single' },
		];
		expect(parseSceneDetails(serializeSceneDetailEntries(entries))).toEqual([
			{ sceneNumber: 1, details: 'single' },
			{ sceneNumber: 3, details: 'line one line two' },
		]);
	});
});

describe('formatCharacterProfileAsMessage', () => {
	it('renders preferred name header and importance', () => {
		const profile = makeProfile({ preferredName: 'Elena', importance: 1 });
		const result = formatCharacterProfileAsMessage(profile);
		expect(result).toContain('### Elena');
		expect(result).toContain('- Importance: Protagonist');
	});

	it('includes aliases when present', () => {
		const profile = makeProfile({ aliases: ['Shadow', 'E'] });
		const result = formatCharacterProfileAsMessage(profile);
		expect(result).toContain('- Aliases: Shadow, E');
	});

	it('includes last updated scene number when sceneNumber is set', () => {
		const profile = makeProfile({ sceneNumber: 7 });
		const result = formatCharacterProfileAsMessage(profile);
		expect(result).toContain('- Last updated: Scene 7');
	});

	it('omits last updated line when sceneNumber is null', () => {
		const profile = makeProfile({ sceneNumber: null });
		const result = formatCharacterProfileAsMessage(profile);
		expect(result).not.toContain('Last updated');
	});

	it('includes scene details when non-empty and includeSceneDetails is true', () => {
		const profile = makeProfile({ sceneDetails: 'Scene 3: Elena fights.' });
		const result = formatCharacterProfileAsMessage(profile);
		expect(result).toContain('**Scene Details**:');
		expect(result).toContain('Scene 3: Elena fights.');
	});

	it('omits scene details when includeSceneDetails is false', () => {
		const profile = makeProfile({ sceneDetails: 'Scene 3: Elena fights.' });
		const result = formatCharacterProfileAsMessage(profile, false);
		expect(result).not.toContain('Scene Details');
	});

	it('always includes the structured body (state, logline, etc.)', () => {
		const profile = makeProfile({ logline: 'A hero.', state: 'Determined.' });
		const result = formatCharacterProfileAsMessage(profile);
		expect(result).toContain('**Logline:** A hero.');
		expect(result).toContain('**State:** Determined.');
	});

	it('renders traits as a comma-separated line when present', () => {
		const profile = makeProfile({ traits: ['bold', 'cunning'] });
		const result = formatCharacterProfileAsMessage(profile);
		expect(result).toContain('**Traits:** bold, cunning');
	});

	it('omits the traits line when traits are empty', () => {
		const profile = makeProfile({ traits: [] });
		const result = formatCharacterProfileAsMessage(profile);
		expect(result).not.toContain('Traits:');
	});
});

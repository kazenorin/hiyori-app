import { describe, it, expect, vi } from 'vitest';

const mockActSummaryHeader = vi.fn(() => 'Act Summary');
const mockTurnOfEventsHeader = vi.fn(() => 'Turn Of Events');
const mockSummaryHeader = vi.fn(() => 'Summary');
const mockLocationLabel = vi.fn(() => 'Location');
const mockTimeLabel = vi.fn(() => 'Time');
const mockAliasesLabel = vi.fn(() => 'Aliases');
const mockSceneWithNumberLabel = vi.fn((n: number | string) => `Scene ${n}`);
const mockSceneSummariesHeader = vi.fn(() => 'Scene Summaries');
const mockCharacterSummariesHeader = vi.fn(() => 'Character Summaries');
const mockCharacterProfilesHeader = vi.fn(() => 'Character Profiles');
const mockCharacterSummariesSinceSceneLabel = vi.fn(
	(sceneNumber: number) => `Summaries of each character for recent Scenes since Scene ${sceneNumber}.`
);
const mockLastUpdateLabel = vi.fn(() => 'Last update');
const mockStateLabel = vi.fn(() => 'State');
const mockLoglineLabel = vi.fn(() => 'Logline');
const mockGoalLabel = vi.fn(() => 'Goal');
const mockRelationshipsLabel = vi.fn(() => 'Relationships');
const mockVoiceLabel = vi.fn(() => 'Voice');
const mockTraitsLabel = vi.fn(() => 'Traits');
const mockImportanceLabel = vi.fn(() => 'Importance');
vi.mock('#lib/definitions/common-headers.ts', () => ({
	actSummaryHeader: () => mockActSummaryHeader(),
	turnOfEventsHeader: () => mockTurnOfEventsHeader(),
	summaryHeader: () => mockSummaryHeader(),
	sectionFormat: (text: string, headerLevel: number = 2) => '#'.repeat(headerLevel) + ' ' + text + '\n\n',
}));

vi.mock('#lib/definitions/common-labels.ts', () => ({
	sceneWithNumberLabel: (n: number | string) => mockSceneWithNumberLabel(n),
	locationLabel: () => mockLocationLabel(),
	timeLabel: () => mockTimeLabel(),
	aliasesLabel: () => mockAliasesLabel(),
	lastUpdateLabel: () => mockLastUpdateLabel(),
}));

vi.mock('#lib/definitions/character-profile-labels.ts', () => ({
	stateLabel: () => mockStateLabel(),
	loglineLabel: () => mockLoglineLabel(),
	goalLabel: () => mockGoalLabel(),
	relationshipsLabel: () => mockRelationshipsLabel(),
	voiceLabel: () => mockVoiceLabel(),
	traitsLabel: () => mockTraitsLabel(),
	importanceLabel: () => mockImportanceLabel(),
}));

vi.mock('#lib/definitions/pipeline-prompts.ts', () => ({
	sceneSummariesHeader: () => mockSceneSummariesHeader(),
	characterSummariesHeader: () => mockCharacterSummariesHeader(),
	characterProfilesHeader: () => mockCharacterProfilesHeader(),
	characterSummariesSinceSceneLabel: (sceneNumber: number) => mockCharacterSummariesSinceSceneLabel(sceneNumber),
}));

vi.mock('#lib/logging/logger.ts', () => ({
	log: {
		info: vi.fn(async () => {}),
		error: vi.fn(async () => {}),
		warn: vi.fn(async () => {}),
		debug: vi.fn(async () => {}),
	},
	fileLog: vi.fn(async () => {}),
}));

import {
	parseActSummary,
	parseIncrementalOutput,
	parseProfilesBody,
	pruneCharacterScenes,
	mergeActSummary,
	serializeActSummary,
	serializeCharacterSceneDetails,
	type ActSummary,
	type IncrementalUpdate,
} from '#lib/ai/act-summary-parser.ts';

const SAMPLE_ACT_SUMMARY = `## Scene Summaries
### Scene 1: The Arrival
Location: A coastal village
Summary: The hero arrives at a coastal village seeking answers about their past.

### Scene 2: The Tavern
Location: The Salty Dog tavern
Summary: The hero meets a mysterious stranger who offers a map.

## Character Summaries
### Elena Shadowcrest
- Aliases: [Elena, The Shadow]
- Scene 1: Elena watches the hero from the shadows.
- Scene 2: Elena reveals she knows about the hero's past.

### Captain Voss
- Aliases: [Voss]
- Scene 2: Voss offers the hero passage on his ship.`;

describe('parseActSummary', () => {
	it('parses a complete act summary with all sections', () => {
		const result = parseActSummary(SAMPLE_ACT_SUMMARY);

		expect(result.completedScenes).toBe(0);
		expect(result.scenes).toHaveLength(2);

		expect(result.scenes[0]).toEqual({
			sceneNumber: 1,
			title: 'The Arrival',
			location: 'A coastal village',
			summary: 'The hero arrives at a coastal village seeking answers about their past.',
		});

		expect(result.scenes[1]).toEqual({
			sceneNumber: 2,
			title: 'The Tavern',
			location: 'The Salty Dog tavern',
			summary: 'The hero meets a mysterious stranger who offers a map.',
		});

		expect(result.characters).toHaveLength(2);
		expect(result.characters[0]).toEqual({
			characterName: 'Elena Shadowcrest',
			aliases: ['Elena', 'The Shadow'],
			sceneEntries: [
				{ sceneNumber: 1, summary: 'Elena watches the hero from the shadows.' },
				{ sceneNumber: 2, summary: "Elena reveals she knows about the hero's past." },
			],
		});
		expect(result.characters[1]).toEqual({
			characterName: 'Captain Voss',
			aliases: ['Voss'],
			sceneEntries: [{ sceneNumber: 2, summary: 'Voss offers the hero passage on his ship.' }],
		});
	});

	it('overwrites an earlier scene entry when the summarizer repeats a scene number', () => {
		// WHY: a repeated scene number must not yield two sceneDetails lines in the
		// profile; the later summary of the same scene replaces the earlier one.
		const result = parseActSummary(`## Character Summaries
### Elena
- Scene 5: Elena watches the gate.
- Scene 5: Elena holds the gate against the raiders.`);
		expect(result.characters[0].sceneEntries).toEqual([{ sceneNumber: 5, summary: 'Elena holds the gate against the raiders.' }]);
	});

	it('parses empty markdown', () => {
		const result = parseActSummary('');
		expect(result.completedScenes).toBe(0);
		expect(result.scenes).toHaveLength(0);
		expect(result.characters).toHaveLength(0);
	});

	it('parses act summary with missing scene summaries section', () => {
		const markdown = `## Character Summaries
### Alice
- Aliases: [Ali]
- Scene 1: Alice appeared.`;

		const result = parseActSummary(markdown);
		expect(result.completedScenes).toBe(0);
		expect(result.scenes).toHaveLength(0);
		expect(result.characters).toHaveLength(1);
	});

	it('parses act summary with missing character summaries section', () => {
		const markdown = `## Scene Summaries
### Scene 1: Beginning
Location: Start
Summary: The start.`;

		const result = parseActSummary(markdown);
		expect(result.completedScenes).toBe(0);
		expect(result.scenes).toHaveLength(1);
		expect(result.characters).toHaveLength(0);
	});

	it('handles scene with Location and Summary as paragraphs', () => {
		const markdown = `## Scene Summaries
### Scene 1: Test
Location: A place
Summary: A thing happened.

## Character Summaries
### Bob
- Scene 1: Bob was there.`;

		const result = parseActSummary(markdown);
		expect(result.scenes[0].location).toBe('A place');
		expect(result.scenes[0].summary).toBe('A thing happened.');
	});

	it('parses Time, Location, and Summary labels in any order with or without bullets', () => {
		const markdown = `## Scene Summaries
### Scene 1: Dawn at the Docks
- Time: Early morning
- Location: The harbor
- Summary: The hero inspects the ships.

### Scene 2: The Long Road
Summary: The hero travels inland.
Time: Two days later
Location: The inland road`;

		const result = parseActSummary(markdown);
		expect(result.scenes[0]).toEqual({
			sceneNumber: 1,
			title: 'Dawn at the Docks',
			time: 'Early morning',
			location: 'The harbor',
			summary: 'The hero inspects the ships.',
		});
		expect(result.scenes[1]).toEqual({
			sceneNumber: 2,
			title: 'The Long Road',
			time: 'Two days later',
			location: 'The inland road',
			summary: 'The hero travels inland.',
		});
	});

	it('leaves time undefined on legacy summaries without a Time line', () => {
		const result = parseActSummary(SAMPLE_ACT_SUMMARY);
		for (const scene of result.scenes) {
			expect(scene).not.toHaveProperty('time');
		}
	});

	it('never leaks a Time line into summary or location fallback slots', () => {
		const markdown = `## Scene Summaries
### Scene 1: Midnight Watch
Time: Midnight
An unlabeled summary line.`;

		const result = parseActSummary(markdown);
		expect(result.scenes[0].time).toBe('Midnight');
		expect(result.scenes[0].location).toBe('');
		expect(result.scenes[0].summary).toBe('An unlabeled summary line.');
	});

	it('ignores empty or whitespace-only Time lines before and after Summary and Location', () => {
		const markdown = `## Scene Summaries
### Scene 1: Empty Leading Time
Time:
- Time:
Time:   
Summary: The hero waits.
Location: Harbor

### Scene 2: Empty Time Between Summary and Location
Summary: The hero leaves.
Time:
- Time:
Time:   
Location: Road

### Scene 3: Empty Trailing Time
Summary: The hero arrives.
Location: Gate
Time:
- Time:
Time:   `;

		const result = parseActSummary(markdown);
		expect(result.scenes).toHaveLength(3);
		for (const scene of result.scenes) {
			expect(scene).not.toHaveProperty('time');
		}
		expect(result.scenes[0]).toMatchObject({
			summary: 'The hero waits.',
			location: 'Harbor',
		});
		expect(result.scenes[1]).toMatchObject({
			summary: 'The hero leaves.',
			location: 'Road',
		});
		expect(result.scenes[2]).toMatchObject({
			summary: 'The hero arrives.',
			location: 'Gate',
		});
	});

	it('parses full-width Chinese colon labels and ignores empty full-width labels', () => {
		mockTimeLabel.mockReturnValue('時間');
		mockLocationLabel.mockReturnValue('地點');
		mockSummaryHeader.mockReturnValue('摘要');
		try {
			const markdown = `## Scene Summaries
### Scene 1: 清晨
- 時間：翌日清晨
- 地點：港口
- 摘要：主角在渡口等待。

### Scene 2: 空白
時間：
- 時間：
地點：
摘要：`;

			const result = parseActSummary(markdown);
			expect(result.scenes[0]).toEqual({
				sceneNumber: 1,
				title: '清晨',
				time: '翌日清晨',
				location: '港口',
				summary: '主角在渡口等待。',
			});
			expect(result.scenes[1]).not.toHaveProperty('time');
			expect(result.scenes[1].location).toBe('');
			expect(result.scenes[1].summary).toBe('');
		} finally {
			mockTimeLabel.mockReturnValue('Time');
			mockLocationLabel.mockReturnValue('Location');
			mockSummaryHeader.mockReturnValue('Summary');
		}
	});

	it('handles character aliases without brackets', () => {
		const markdown = `## Character Summaries
### Bob
- Aliases: Bobby, Robert
- Scene 1: Bob did something.`;

		const result = parseActSummary(markdown);
		expect(result.characters[0].aliases).toEqual(['Bobby', 'Robert']);
	});

	// Name-form drift between summary and profiles silently empties sceneDetails:
	// the template's [bracket] placeholders get copied into names by the model.
	it('strips template placeholder brackets from character names', () => {
		const markdown = `## Character Summaries
### [主角]
- Scene 1: 主角 appeared.`;

		const result = parseActSummary(markdown);
		expect(result.characters[0].characterName).toBe('主角');
	});

	it('leaves clean names, parenthesized suffixes, and inner brackets untouched', () => {
		const markdown = `## Character Summaries
### 主角
- Scene 1: 主角 appeared.

### 白影 (推測)
- Scene 1: 白影 appeared.

### [白影 [推測]]
- Scene 1: 白影 appeared.`;

		const result = parseActSummary(markdown);
		expect(result.characters.map((c) => c.characterName)).toEqual(['主角', '白影 (推測)', '白影 [推測]']);
	});
});

describe('serializeActSummary', () => {
	it('serializes a complete act summary to markdown', () => {
		const data: ActSummary = {
			completedScenes: 2,
			scenes: [
				{ sceneNumber: 1, title: 'The Arrival', location: 'A coastal village', summary: 'The hero arrives.' },
				{ sceneNumber: 2, title: 'The Tavern', location: 'The Salty Dog', summary: 'The hero meets a stranger.' },
			],
			characters: [
				{
					characterName: 'Elena',
					aliases: ['Elena', 'The Shadow'],
					sceneEntries: [
						{ sceneNumber: 1, summary: 'Elena watches.' },
						{ sceneNumber: 2, summary: 'Elena reveals information.' },
					],
				},
			],
			turnOfEvents: null,
			turnOfEventsSceneNumber: null,
			turnOfEventsSceneTitle: null,
			characterProfiles: [],
			characterProfileLastScene: null,
		};

		const result = serializeActSummary(data);

		expect(result).toContain('# Act Summary');
		expect(result).toContain('## Scene Summaries');
		expect(result).toContain('### Scene 1: The Arrival');
		expect(result).toContain('Location: A coastal village');
		expect(result).toContain('Summary: The hero arrives.');
		expect(result).toContain('### Scene 2: The Tavern');
		expect(result).toContain('## Character Summaries');
		expect(result).toContain('### Elena');
		expect(result).toContain('- Aliases: [Elena, The Shadow]');
		expect(result).toContain('- Scene 1: Elena watches.');
		expect(result).toContain('- Scene 2: Elena reveals information.');
	});

	it('serializes an empty act summary', () => {
		const data: ActSummary = {
			completedScenes: 0,
			scenes: [],
			characters: [],
			turnOfEvents: null,
			turnOfEventsSceneNumber: null,
			turnOfEventsSceneTitle: null,
			characterProfiles: [],
			characterProfileLastScene: null,
		};

		const result = serializeActSummary(data);
		expect(result).toContain('# Act Summary');
		expect(result).toContain('## Scene Summaries');
		expect(result).toContain('## Character Summaries');
	});

	it('roundtrips: parse → serialize → parse produces identical scenes', () => {
		const original = parseActSummary(SAMPLE_ACT_SUMMARY);
		const serialized = serializeActSummary(original);
		const reparsed = parseActSummary(serialized);

		expect(reparsed.completedScenes).toBe(0);
		expect(reparsed.scenes).toHaveLength(original.scenes.length);

		for (let i = 0; i < original.scenes.length; i++) {
			expect(reparsed.scenes[i].sceneNumber).toBe(original.scenes[i].sceneNumber);
			expect(reparsed.scenes[i].title).toBe(original.scenes[i].title);
			expect(reparsed.scenes[i].location).toBe(original.scenes[i].location);
			expect(reparsed.scenes[i].summary).toBe(original.scenes[i].summary);
		}

		// Character Summaries section is serialized and re-parsed
		expect(reparsed.characters).toHaveLength(original.characters.length);
		expect(reparsed.characters[0].characterName).toBe(original.characters[0].characterName);
	});

	it('serializes Time immediately before Location only when present', () => {
		const data: ActSummary = {
			completedScenes: 2,
			scenes: [
				{ sceneNumber: 1, title: 'With Time', time: 'Dusk', location: 'Harbor', summary: 'S1.' },
				{ sceneNumber: 2, title: 'Without Time', location: 'Town', summary: 'S2.' },
			],
			characters: [],
			turnOfEvents: null,
			turnOfEventsSceneNumber: null,
			turnOfEventsSceneTitle: null,
			characterProfiles: [],
			characterProfileLastScene: null,
		};

		const result = serializeActSummary(data);
		expect(result).toContain('### Scene 1: With Time\nTime: Dusk\nLocation: Harbor\nSummary: S1.');
		expect(result).toContain('### Scene 2: Without Time\nLocation: Town\nSummary: S2.');
		expect(result.match(/Time:/g)).toHaveLength(1);
	});

	it('omits whitespace-only time', () => {
		const data: ActSummary = {
			completedScenes: 1,
			scenes: [{ sceneNumber: 1, title: 'Blank Time', time: '   ', location: 'Harbor', summary: 'S1.' }],
			characters: [],
			turnOfEvents: null,
			turnOfEventsSceneNumber: null,
			turnOfEventsSceneTitle: null,
			characterProfiles: [],
			characterProfileLastScene: null,
		};

		const result = serializeActSummary(data);
		expect(result).not.toContain('Time:');
		expect(result).toContain('### Scene 1: Blank Time\nLocation: Harbor\nSummary: S1.');
	});

	it('roundtrips time through parse → serialize → parse and omits it when absent', () => {
		const markdown = `## Scene Summaries
### Scene 1: Timed
Time: Dawn
Location: Harbor
Summary: A timed scene.

### Scene 2: Untimed
Location: Road
Summary: An untimed legacy scene.

## Character Summaries`;

		const parsed = parseActSummary(markdown);
		const serialized = serializeActSummary(parsed);
		const reparsed = parseActSummary(serialized);

		expect(reparsed.scenes[0].time).toBe('Dawn');
		expect(reparsed.scenes[1]).not.toHaveProperty('time');
		expect(reparsed.scenes).toEqual(parsed.scenes);
	});

	it('serializes traits for character profiles when present', () => {
		const data: ActSummary = {
			completedScenes: 5,
			scenes: [],
			characters: [],
			turnOfEvents: null,
			turnOfEventsSceneNumber: null,
			turnOfEventsSceneTitle: null,
			characterProfiles: [
				{
					characterName: 'Elena',
					logline: 'A determined hero.',
					state: 'Wounded',
					goal: 'Escape',
					relationships: 'Allied with hero',
					voice: 'Quiet',
					traits: ['bold', 'cunning'],
					importance: 1,
				},
				{
					characterName: 'Voss',
					logline: 'A gruff captain.',
					state: 'Alert',
					goal: 'Pursue',
					relationships: 'Hostile',
					voice: 'Gruff',
					traits: [],
					importance: 3,
				},
			],
			characterProfileLastScene: 5,
		};

		const result = serializeActSummary(data);
		expect(result).toContain('- Traits: bold, cunning');
		const vossSection = result.split('### Voss')[1];
		expect(vossSection).not.toContain('Traits:');
	});

	it('serializes turnOfEvents section when present', () => {
		const data: ActSummary = {
			completedScenes: 2,
			scenes: [],
			characters: [],
			turnOfEvents: null,
			turnOfEventsSceneNumber: null,
			turnOfEventsSceneTitle: null,
			characterProfiles: [],
			characterProfileLastScene: null,
		};
		expect(serializeActSummary(data)).not.toContain('## Turn Of Events');

		const withTurnOfEvents: ActSummary = {
			completedScenes: 3,
			scenes: [],
			characters: [],
			turnOfEvents: 'Shift the story toward uncovering the conspiracy.',
			turnOfEventsSceneNumber: 3,
			turnOfEventsSceneTitle: 'The Revelation',
			characterProfiles: [],
			characterProfileLastScene: null,
		};
		const result = serializeActSummary(withTurnOfEvents);
		expect(result).toContain('## Turn Of Events');
		expect(result).toContain('### Scene 3: The Revelation');
		expect(result).toContain('Shift the story toward uncovering the conspiracy.');
		// Character Summaries section is always emitted
		expect(result).toContain('## Character Summaries');
	});
});

describe('serializeCharacterSceneDetails', () => {
	// WHY: the summarizer refers to characters by short/role names ('Amiri')
	// while the profile stores the full preferred name; derivation must match
	// the identity's full name set or sceneDetails silently empties.
	const summary = parseActSummary(`## Character Summaries
### Amiri
- Aliases: [little rose, gifted girl]
- Scene 5: Amiri recovers in the lead wagon.

### Tristan Carver
- Scene 5: Tristan repairs the wheel.`);

	it('matches when the name set contains the summary character name (preferred form)', () => {
		expect(serializeCharacterSceneDetails(summary, ['Amiri', 'amiri-verspera'])).toBe('- 5: Amiri recovers in the lead wagon.');
	});

	it('matches when the summary uses the canonical form present in the name set', () => {
		const canonicalSummary = parseActSummary(`## Character Summaries
### amiri-verspera
- Scene 5: Amiri recovers in the lead wagon.`);
		expect(serializeCharacterSceneDetails(canonicalSummary, ['Amiri Verspera', 'amiri-verspera'])).toBe(
			'- 5: Amiri recovers in the lead wagon.'
		);
	});

	it('matches via alias intersection when no name equals the summary character name (Amiri shape)', () => {
		expect(serializeCharacterSceneDetails(summary, ['Amiri Verspera', 'amiri-verspera', 'little rose'])).toBe(
			'- 5: Amiri recovers in the lead wagon.'
		);
	});

	it('prefers a name match over an earlier alias-only match', () => {
		const twoCharacters = parseActSummary(`## Character Summaries
### Rose Guardian
- Aliases: [little rose]
- Scene 5: A different character sharing the alias.

### Amiri
- Scene 6: Amiri recovers in the lead wagon.`);
		expect(serializeCharacterSceneDetails(twoCharacters, ['Amiri', 'little rose'])).toBe('- 6: Amiri recovers in the lead wagon.');
	});

	it('returns empty when no name or alias intersects (structurally unlinkable)', () => {
		expect(serializeCharacterSceneDetails(summary, ['Isadora Verspera', 'Matriarch Verspera'])).toBe('');
	});

	it('returns empty when the matched character has no scene entries', () => {
		const emptyEntries = parseActSummary(`## Character Summaries
### Amiri
- Aliases: [little rose]`);
		expect(serializeCharacterSceneDetails(emptyEntries, ['little rose'])).toBe('');
	});

	it('matches name variants that differ only in case or punctuation', () => {
		expect(serializeCharacterSceneDetails(summary, ['AMIRI', 'amiri-verspera'])).toBe('- 5: Amiri recovers in the lead wagon.');
	});

	it('matches alias variants that differ only in case, punctuation or brackets', () => {
		expect(serializeCharacterSceneDetails(summary, ['Amiri Verspera', '[Little Rose]'])).toBe('- 5: Amiri recovers in the lead wagon.');
	});

	it('a scene re-emitted by an incremental update yields one sceneDetails line (later wins)', () => {
		// WHY: the profile sceneDetails are rebuilt from the merged act summary; a
		// duplicated scene number there must collapse to the newest summary.
		const existing = parseActSummary(`## Character Summaries
### Amiri
- Scene 5: Amiri recovers in the lead wagon.`);
		const incremental = parseIncrementalOutput(`## Character Summaries
### Amiri
- Scene 5: Amiri relapses and is carried to the healer.`);
		const merged = mergeActSummary(existing, incremental);
		expect(serializeCharacterSceneDetails(merged, ['Amiri'])).toBe('- 5: Amiri relapses and is carried to the healer.');
	});
});

describe('code fence stripping', () => {
	it('parses act summary wrapped in bare code fence', () => {
		const wrapped = '```\n' + SAMPLE_ACT_SUMMARY + '\n```';
		const result = parseActSummary(wrapped);
		expect(result.completedScenes).toBe(0);
		expect(result.scenes).toHaveLength(2);
		expect(result.characters).toHaveLength(2);
	});

	it('parses act summary wrapped in code fence with language tag', () => {
		const wrapped = '```markdown\n' + SAMPLE_ACT_SUMMARY + '\n```';
		const result = parseActSummary(wrapped);
		expect(result.completedScenes).toBe(0);
		expect(result.scenes).toHaveLength(2);
	});

	it('parses incremental output wrapped in code fence', () => {
		const incremental = `\`\`\`markdown
## Scene Summaries
### Scene 3: The Forest
Location: An ancient forest
Summary: The hero discovers a hidden path.

## Character Summaries
### Elena Shadowcrest
- Aliases: [Elena, The Shadow, Shadow]
- Scene 3: Elena guides the hero through the forest.
\`\`\``;

		const result = parseIncrementalOutput(incremental);
		expect(result.completedScenes).toBeUndefined();
		expect(result.newScene?.title).toBe('The Forest');
		expect(result.characterUpdates).toHaveLength(1);
	});

	it('leaves plain markdown unchanged', () => {
		const result = parseActSummary(SAMPLE_ACT_SUMMARY);
		expect(result.completedScenes).toBe(0);
		expect(result.scenes).toHaveLength(2);
	});
});

describe('parseIncrementalOutput', () => {
	it('parses an incremental update with a new scene and character updates', () => {
		const markdown = `## Scene Summaries
### Scene 3: The Forest
Location: An ancient forest
Summary: The hero discovers a hidden path through the woods.

## Character Summaries
### Elena Shadowcrest
- Aliases: [Elena, The Shadow, Shadow]
- Scene 3: Elena guides the hero through the forest.

### Forest Guide
- Aliases: [Guide]
- Scene 3: The guide offers directions at a crossroads.`;

		const result = parseIncrementalOutput(markdown);

		expect(result.completedScenes).toBeUndefined();
		expect(result.newScene).toEqual({
			sceneNumber: 3,
			title: 'The Forest',
			location: 'An ancient forest',
			summary: 'The hero discovers a hidden path through the woods.',
		});
		expect(result.characterUpdates).toHaveLength(2);
		expect(result.characterUpdates[0].characterName).toBe('Elena Shadowcrest');
		expect(result.characterUpdates[0].aliases).toEqual(['Elena', 'The Shadow', 'Shadow']);
		expect(result.characterUpdates[0].sceneEntries).toEqual([{ sceneNumber: 3, summary: 'Elena guides the hero through the forest.' }]);
		expect(result.characterUpdates[1].characterName).toBe('Forest Guide');
	});

	it('parses an incremental update with only character updates', () => {
		const markdown = `## Character Summaries
### Elena Shadowcrest
- Aliases: [Elena, The Shadow]
- Scene 2: Elena reveals information.`;

		const result = parseIncrementalOutput(markdown);
		expect(result.completedScenes).toBeUndefined();
		expect(result.newScene).toBeUndefined();
		expect(result.characterUpdates).toHaveLength(1);
	});
});

describe('mergeActSummary', () => {
	it('merges a new scene into existing summary', () => {
		const existing: ActSummary = {
			turnOfEvents: null,
			turnOfEventsSceneNumber: null,
			turnOfEventsSceneTitle: null,
			completedScenes: 2,
			scenes: [
				{ sceneNumber: 1, title: 'The Arrival', location: 'A village', summary: 'Hero arrives.' },
				{ sceneNumber: 2, title: 'The Tavern', location: 'A tavern', summary: 'Hero meets stranger.' },
			],
			characters: [
				{
					characterName: 'Elena',
					aliases: ['Elena', 'The Shadow'],
					sceneEntries: [{ sceneNumber: 1, summary: 'Elena watches.' }],
				},
			],
			characterProfiles: [],
			characterProfileLastScene: null,
		};

		const incremental: IncrementalUpdate = {
			completedScenes: 3,
			newScene: { sceneNumber: 3, title: 'The Forest', location: 'A forest', summary: 'Hero finds a path.' },
			characterUpdates: [
				{
					characterName: 'Elena',
					aliases: ['Elena', 'The Shadow', 'Shadow'],
					sceneEntries: [{ sceneNumber: 3, summary: 'Elena guides the hero.' }],
				},
			],
		};

		const merged = mergeActSummary(existing, incremental);

		expect(merged.completedScenes).toBe(3);
		expect(merged.scenes).toHaveLength(3);
		expect(merged.scenes[2].title).toBe('The Forest');
		expect(merged.characters).toHaveLength(1);
		expect(merged.characters[0].aliases).toEqual(['Elena', 'The Shadow', 'Shadow']);
		expect(merged.characters[0].sceneEntries).toHaveLength(2);
	});

	it('a re-emitted scene number overwrites the earlier entry instead of duplicating it', () => {
		// WHY: an incremental update may summarize a scene already recorded; appending
		// would leave two entries for one scene and duplicate the profile sceneDetails.
		const existing: ActSummary = {
			turnOfEvents: null,
			turnOfEventsSceneNumber: null,
			turnOfEventsSceneTitle: null,
			completedScenes: 2,
			scenes: [
				{ sceneNumber: 1, title: 'Start', location: 'Town', summary: 'Beginning.' },
				{ sceneNumber: 2, title: 'Gate', location: 'Gate', summary: 'A fight.' },
			],
			characters: [
				{
					characterName: 'Elena',
					aliases: ['Elena'],
					sceneEntries: [
						{ sceneNumber: 1, summary: 'Elena watches.' },
						{ sceneNumber: 2, summary: 'Elena leaves.' },
					],
				},
			],
			characterProfiles: [],
			characterProfileLastScene: null,
		};
		const incremental: IncrementalUpdate = {
			completedScenes: 2,
			newScene: undefined,
			characterUpdates: [{ characterName: 'Elena', aliases: [], sceneEntries: [{ sceneNumber: 2, summary: 'Elena stays and fights.' }] }],
		};

		const merged = mergeActSummary(existing, incremental);

		expect(merged.characters[0].sceneEntries).toEqual([
			{ sceneNumber: 1, summary: 'Elena watches.' },
			{ sceneNumber: 2, summary: 'Elena stays and fights.' },
		]);
	});

	it('adds a new character to existing summary', () => {
		const existing: ActSummary = {
			turnOfEvents: null,
			turnOfEventsSceneNumber: null,
			turnOfEventsSceneTitle: null,
			completedScenes: 1,
			scenes: [{ sceneNumber: 1, title: 'Start', location: 'Town', summary: 'Beginning.' }],
			characters: [
				{
					characterName: 'Elena',
					aliases: ['Elena'],
					sceneEntries: [{ sceneNumber: 1, summary: 'Elena appears.' }],
				},
			],
			characterProfiles: [],
			characterProfileLastScene: null,
		};

		const incremental: IncrementalUpdate = {
			completedScenes: 2,
			newScene: { sceneNumber: 2, title: 'Road', location: 'Road', summary: 'Journey begins.' },
			characterUpdates: [
				{
					characterName: 'Marcus',
					aliases: ['Marcus', 'Marc'],
					sceneEntries: [{ sceneNumber: 2, summary: 'Marcus joins the party.' }],
				},
			],
		};

		const merged = mergeActSummary(existing, incremental);

		expect(merged.characters).toHaveLength(2);
		expect(merged.characters[1].characterName).toBe('Marcus');
		expect(merged.characters[1].aliases).toEqual(['Marcus', 'Marc']);
	});

	it('does not mutate existing arrays', () => {
		const existing: ActSummary = {
			turnOfEvents: null,
			turnOfEventsSceneNumber: null,
			turnOfEventsSceneTitle: null,
			completedScenes: 1,
			scenes: [{ sceneNumber: 1, title: 'Start', location: 'Town', summary: 'Beginning.' }],
			characters: [
				{
					characterName: 'Elena',
					aliases: ['Elena'],
					sceneEntries: [{ sceneNumber: 1, summary: 'Elena appears.' }],
				},
			],
			characterProfiles: [],
			characterProfileLastScene: null,
		};

		const incremental: IncrementalUpdate = {
			completedScenes: 2,
			newScene: { sceneNumber: 2, title: 'Next', location: 'Forest', summary: 'Adventure.' },
			characterUpdates: [],
		};

		const merged = mergeActSummary(existing, incremental);

		// Original should not be mutated
		expect(existing.scenes).toHaveLength(1);
		expect(existing.characters[0].sceneEntries).toHaveLength(1);
		// Merged should have 2 scenes
		expect(merged.scenes).toHaveLength(2);
	});

	it('integrates: parse + parse incremental + merge + serialize', () => {
		const existing = parseActSummary(SAMPLE_ACT_SUMMARY);

		const incrementalMarkdown = `## Scene Summaries
### Scene 3: The Forest
Location: An ancient forest
Summary: The hero discovers a hidden path.

## Character Summaries
### Elena Shadowcrest
- Aliases: [Elena, The Shadow, Shadow]
- Scene 3: Elena guides the hero through the forest.

### Forest Guide
- Aliases: [Guide]
- Scene 3: The guide offers directions.`;

		const incremental = parseIncrementalOutput(incrementalMarkdown);
		const merged = mergeActSummary(existing, incremental);
		const serialized = serializeActSummary(merged);

		expect(merged.completedScenes).toBe(0);
		expect(merged.scenes).toHaveLength(3);
		expect(merged.scenes[2].title).toBe('The Forest');
		expect(merged.characters).toHaveLength(3);

		// Elena should have merged aliases and new scene entry
		const elena = merged.characters.find((c) => c.characterName === 'Elena Shadowcrest');
		expect(elena).toBeDefined();
		expect(elena!.aliases).toContain('Shadow');
		expect(elena!.sceneEntries).toHaveLength(3);

		// Verify the serialized output can be re-parsed
		const reparsed = parseActSummary(serialized);
		expect(reparsed.completedScenes).toBe(0);
		expect(reparsed.scenes).toHaveLength(3);
		// Character Summaries section is serialized and re-parsed
		expect(reparsed.characters).toHaveLength(3);
	});

	it('preserves time on existing and newly appended scenes through parseIncrementalOutput + mergeActSummary', () => {
		const existing = parseActSummary(`## Scene Summaries
### Scene 1: Start
Time: Morning
Location: Town
Summary: Begin.

### Scene 2: Middle
Time: Noon
Location: Market
Summary: Midday.`);
		const incremental = parseIncrementalOutput(`## Scene Summaries
### Scene 3: End
Time: Nightfall
Location: Gate
Summary: End.`);

		expect(incremental.newScene?.time).toBe('Nightfall');
		const merged = mergeActSummary(existing, incremental);
		expect(merged.scenes[0].time).toBe('Morning');
		expect(merged.scenes[1].time).toBe('Noon');
		expect(merged.scenes[2].time).toBe('Nightfall');
	});

	it('preserves existing turnOfEvents during merge', () => {
		const existing: ActSummary = {
			completedScenes: 2,
			scenes: [],
			characters: [],
			turnOfEvents: 'A sudden betrayal changes everything.',
			turnOfEventsSceneNumber: 2,
			turnOfEventsSceneTitle: 'Betrayal',
			characterProfiles: [],
			characterProfileLastScene: null,
		};
		const incremental: IncrementalUpdate = {
			completedScenes: 3,
			newScene: { sceneNumber: 3, title: 'Aftermath', location: 'Castle', summary: 'Fallout from the betrayal.' },
			characterUpdates: [],
		};
		const merged = mergeActSummary(existing, incremental);
		expect(merged.turnOfEvents).toBe('A sudden betrayal changes everything.');
		expect(merged.turnOfEventsSceneNumber).toBe(2);
		expect(merged.turnOfEventsSceneTitle).toBe('Betrayal');
	});

	it('preserves existing characterProfiles and characterProfileLastScene during merge', () => {
		const existing: ActSummary = {
			completedScenes: 5,
			scenes: [],
			characters: [],
			characterProfiles: [
				{
					characterName: 'Elena',
					logline: 'A determined hero.',
					state: 'Wounded',
					goal: 'Escape',
					relationships: 'Distrusts Voss',
					voice: 'Quiet',
					traits: [],
					importance: null,
				},
			],
			characterProfileLastScene: 5,
			turnOfEvents: null,
			turnOfEventsSceneNumber: null,
			turnOfEventsSceneTitle: null,
		};
		const incremental: IncrementalUpdate = {
			completedScenes: 6,
			newScene: { sceneNumber: 6, title: 'Escape', location: 'Dungeon', summary: 'Elena escapes.' },
			characterUpdates: [],
		};
		const merged = mergeActSummary(existing, incremental);
		expect(merged.characterProfiles).toHaveLength(1);
		expect(merged.characterProfileLastScene).toBe(5);
	});
});

describe('parseProfilesBody', () => {
	it('parses character profiles with all fields', () => {
		const body = `Last update: Scene 5
### Elena
- Logline: A determined hero with a tragic past.
- State: Wounded but determined
- Goal: Escape the castle
- Relationships: Distrusts Captain Voss, allied with the hero
- Voice: Quiet and measured

### Captain Voss
- Logline: A suspicious commander driven by duty.
- State: Suspicious
- Goal: Prevent the escape
- Relationships: Hostile toward Elena
- Voice: Gruff and commanding`;

		const result = parseProfilesBody(body);
		expect(result.lastScene).toBe(5);
		expect(result.profiles).toHaveLength(2);
		expect(result.profiles[0]).toEqual({
			characterName: 'Elena',
			logline: 'A determined hero with a tragic past.',
			state: 'Wounded but determined',
			goal: 'Escape the castle',
			relationships: 'Distrusts Captain Voss, allied with the hero',
			voice: 'Quiet and measured',
			traits: [],
			importance: null,
		});
		expect(result.profiles[1]).toEqual({
			characterName: 'Captain Voss',
			logline: 'A suspicious commander driven by duty.',
			state: 'Suspicious',
			goal: 'Prevent the escape',
			relationships: 'Hostile toward Elena',
			voice: 'Gruff and commanding',
			traits: [],
			importance: null,
		});
	});

	it('parses traits into a normalized array', () => {
		const body = `### Elena
- Logline: A determined hero.
- Traits: bold, cunning, bold,  loyal`;

		const result = parseProfilesBody(body);
		expect(result.profiles[0].traits).toEqual(['bold', 'cunning', 'loyal']);
	});

	it('defaults traits to an empty array when the label is absent', () => {
		const body = `### Elena
- Logline: A determined hero.`;

		const result = parseProfilesBody(body);
		expect(result.profiles[0].traits).toEqual([]);
	});

	it('parses importance when present', () => {
		const body = `### Elena
- Logline: A determined hero.
- State: Determined
- Goal: Escape
- Relationships: Allied with hero
- Voice: Quiet
- Importance: 2

### Voss
- Logline: A desperate survivor.
- State: Desperate
- Goal: Survive
- Relationships: Hostile
- Voice: Gruff
- Importance: 4`;

		const result = parseProfilesBody(body);
		expect(result.profiles).toHaveLength(2);
		expect(result.profiles[0].importance).toBe(2);
		expect(result.profiles[1].importance).toBe(4);
	});

	it('parses profiles without Last update metadata', () => {
		const body = `### Elena
- State: Calm
- Goal: Investigate
- Relationships: Neutral
- Voice: Steady`;

		const result = parseProfilesBody(body);
		expect(result.lastScene).toBeNull();
		expect(result.profiles).toHaveLength(1);
		expect(result.profiles[0].characterName).toBe('Elena');
	});

	it('parses empty body', () => {
		const result = parseProfilesBody('');
		expect(result.profiles).toHaveLength(0);
		expect(result.lastScene).toBeNull();
	});
});

describe('pruneCharacterScenes', () => {
	it('prunes scene entries at or before characterProfileLastScene', () => {
		const data: ActSummary = {
			completedScenes: 8,
			scenes: [
				{ sceneNumber: 1, title: 'A', location: 'X', summary: 'S1' },
				{ sceneNumber: 5, title: 'B', location: 'Y', summary: 'S5' },
				{ sceneNumber: 8, title: 'C', location: 'Z', summary: 'S8' },
			],
			characters: [
				{
					characterName: 'Elena',
					aliases: ['Elena'],
					sceneEntries: [
						{ sceneNumber: 1, summary: 'Scene 1 entry' },
						{ sceneNumber: 3, summary: 'Scene 3 entry' },
						{ sceneNumber: 5, summary: 'Scene 5 entry' },
						{ sceneNumber: 6, summary: 'Scene 6 entry' },
						{ sceneNumber: 8, summary: 'Scene 8 entry' },
					],
				},
			],
			characterProfiles: [
				{ characterName: 'Elena', logline: 'A hero.', state: 'S', goal: 'G', relationships: 'R', voice: 'V', traits: [], importance: null },
			],
			characterProfileLastScene: 5,
			turnOfEvents: null,
			turnOfEventsSceneNumber: null,
			turnOfEventsSceneTitle: null,
		};

		const pruned = pruneCharacterScenes(data);

		expect(pruned.scenes).toHaveLength(3);
		expect(pruned.characterProfiles).toHaveLength(1);
		const elena = pruned.characters[0];
		expect(elena.sceneEntries).toHaveLength(2);
		expect(elena.sceneEntries[0].sceneNumber).toBe(6);
		expect(elena.sceneEntries[1].sceneNumber).toBe(8);
	});

	it('returns unchanged data when characterProfileLastScene is null', () => {
		const data: ActSummary = {
			completedScenes: 3,
			scenes: [],
			characters: [
				{
					characterName: 'Elena',
					aliases: ['Elena'],
					sceneEntries: [{ sceneNumber: 1, summary: 'Entry' }],
				},
			],
			characterProfiles: [],
			characterProfileLastScene: null,
			turnOfEvents: null,
			turnOfEventsSceneNumber: null,
			turnOfEventsSceneTitle: null,
		};

		const result = pruneCharacterScenes(data);
		expect(result).toBe(data);
	});

	it('does not mutate original data', () => {
		const data: ActSummary = {
			completedScenes: 6,
			scenes: [],
			characters: [
				{
					characterName: 'Elena',
					aliases: ['Elena'],
					sceneEntries: [
						{ sceneNumber: 1, summary: 'Old' },
						{ sceneNumber: 6, summary: 'New' },
					],
				},
			],
			characterProfiles: [],
			characterProfileLastScene: 3,
			turnOfEvents: null,
			turnOfEventsSceneNumber: null,
			turnOfEventsSceneTitle: null,
		};

		const pruned = pruneCharacterScenes(data);
		expect(data.characters[0].sceneEntries).toHaveLength(2);
		expect(pruned.characters[0].sceneEntries).toHaveLength(1);
	});
});

describe('compressed act summary (caller-side assembly)', () => {
	const dataWithProfiles: ActSummary = {
		completedScenes: 8,
		scenes: [
			{ sceneNumber: 1, title: 'The Arrival', location: 'Village', summary: 'Hero arrives.' },
			{ sceneNumber: 5, title: 'The Forest', location: 'Forest', summary: 'Hero finds a path.' },
			{ sceneNumber: 8, title: 'The Castle', location: 'Castle', summary: 'Hero reaches the castle.' },
		],
		characters: [
			{
				characterName: 'Elena',
				aliases: ['Elena', 'The Shadow'],
				sceneEntries: [
					{ sceneNumber: 1, summary: 'Elena watches.' },
					{ sceneNumber: 3, summary: 'Elena investigates.' },
					{ sceneNumber: 5, summary: 'Elena guides the hero.' },
					{ sceneNumber: 6, summary: 'Elena fights.' },
					{ sceneNumber: 8, summary: 'Elena escapes.' },
				],
			},
			{
				characterName: 'Voss',
				aliases: ['Voss'],
				sceneEntries: [
					{ sceneNumber: 5, summary: 'Voss attacks.' },
					{ sceneNumber: 7, summary: 'Voss retreats.' },
					{ sceneNumber: 8, summary: 'Voss surrenders.' },
				],
			},
		],
		characterProfiles: [
			{
				characterName: 'Elena',
				logline: 'A determined hero.',
				state: 'Determined',
				goal: 'Escape',
				relationships: 'Allied with hero',
				voice: 'Quiet',
				traits: [],
				importance: null,
			},
			{
				characterName: 'Voss',
				logline: 'A desperate survivor.',
				state: 'Desperate',
				goal: 'Survive',
				relationships: 'Hostile',
				voice: 'Gruff',
				traits: [],
				importance: null,
			},
		],
		characterProfileLastScene: 5,
		turnOfEvents: null,
		turnOfEventsSceneNumber: null,
		turnOfEventsSceneTitle: null,
	};

	it('prunes character scene entries at or before characterProfileLastScene', () => {
		const pruned = pruneCharacterScenes(dataWithProfiles);

		// Elena: entries at 1, 3, 5 are pruned; 6 and 8 remain
		const elena = pruned.characters[0];
		expect(elena.sceneEntries).toHaveLength(2);
		expect(elena.sceneEntries[0].sceneNumber).toBe(6);
		expect(elena.sceneEntries[1].sceneNumber).toBe(8);

		// Voss: entry at 5 is pruned; 7 and 8 remain
		const voss = pruned.characters[1];
		expect(voss.sceneEntries).toHaveLength(2);
		expect(voss.sceneEntries[0].sceneNumber).toBe(7);
		expect(voss.sceneEntries[1].sceneNumber).toBe(8);
	});

	it('keeps all scene summaries unpruned', () => {
		const pruned = pruneCharacterScenes(dataWithProfiles);
		const result = serializeActSummary(pruned);

		expect(result).toContain('### Scene 1: The Arrival');
		expect(result).toContain('### Scene 5: The Forest');
		expect(result).toContain('### Scene 8: The Castle');
	});

	it('includes Character Profiles section and compress-specific sub-headers', () => {
		const pruned = pruneCharacterScenes(dataWithProfiles);
		const result = serializeActSummary(pruned);

		expect(result).toContain('## Character Profiles');
		expect(result).toContain('Last update: Scene 8');
		expect(result).toContain('Last update: Scene 5');
		expect(result).toContain('Summaries of each character for recent Scenes since Scene 5.');
	});

	it('serializes without profiles when caller clears them', () => {
		const withoutProfiles = { ...dataWithProfiles, characterProfiles: [], characterProfileLastScene: null };
		const result = serializeActSummary(withoutProfiles);

		expect(result).not.toContain('Character Profiles');
		expect(result).toContain('## Character Summaries');
		expect(result).toContain('### Scene 1: The Arrival');
	});

	it('roundtrips pruned output through parseActSummary', () => {
		const pruned = pruneCharacterScenes(dataWithProfiles);
		const serialized = serializeActSummary(pruned);
		const reparsed = parseActSummary(serialized);

		expect(reparsed.scenes).toHaveLength(3);
		// Characters are serialized and re-parsed
		expect(reparsed.characters).toHaveLength(2);
		// Pruned entries are verified in-memory
		const elena = pruned.characters.find((c) => c.characterName === 'Elena');
		expect(elena).toBeDefined();
		expect(elena!.sceneEntries).toHaveLength(2);
	});

	it('roundtrips with empty profiles but characterProfileLastScene set (compressor output)', () => {
		const data: ActSummary = {
			...dataWithProfiles,
			characterProfiles: [],
			characterProfileLastScene: 5,
		};
		const serialized = serializeActSummary(data);

		expect(serialized).not.toContain('## Character Profiles');
		expect(serialized).toContain('Summaries of each character for recent Scenes since Scene 5.');
		expect(serialized).toContain('## Character Summaries');

		const reparsed = parseActSummary(serialized);
		expect(reparsed.characterProfileLastScene).toBe(5);
		expect(reparsed.characterProfiles).toHaveLength(0);
	});

	it('parses characterProfileLastScene from character summaries when profiles section is absent', () => {
		const markdown = `## Scene Summaries
### Scene 1: Start
Location: Town
Summary: Beginning.

## Character Summaries
Summaries of each character for recent Scenes since Scene 3.
### Elena
- Aliases: [Elena]
- Scene 4: Elena does something.`;

		const result = parseActSummary(markdown);
		expect(result.characterProfileLastScene).toBe(3);
		expect(result.characterProfiles).toHaveLength(0);
		expect(result.characters).toHaveLength(1);
	});

	it('does not set characterProfileLastScene when neither profiles nor since-label is present', () => {
		const markdown = `## Scene Summaries
### Scene 1: Start
Location: Town
Summary: Beginning.

## Character Summaries
### Elena
- Scene 1: Elena appears.`;

		const result = parseActSummary(markdown);
		expect(result.characterProfileLastScene).toBeNull();
	});
});

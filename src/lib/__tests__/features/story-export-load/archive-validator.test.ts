import { describe, it, expect } from 'vitest';
import { validateStoryData } from '#lib/features/story-export-load/archive-validator.ts';
import {
	CURRENT_ARCHIVE_VERSION,
	type ArchivePhaseEventStatusEntry,
	type StoryExportData,
} from '#lib/features/story-export-load/archive-schema.ts';

function makeValidData(): StoryExportData {
	return {
		version: 1,
		story: { id: 'story-1', name: 'Test Story', locale: 'en', createdAt: 1000, updatedAt: 2000 },
		storyFolder: { storyId: 'story-1', folderName: 'test-story', createdAt: 1000 },
		acts: [
			{ id: 'act-1', storyId: 'story-1', name: 'Act 1', actNumber: 1, continuesFromActLineId: null, createdAt: 1000, updatedAt: 2000 },
		],
		actLineMeta: [{ id: 'line-1', actId: 'act-1', name: 'Main Line', isMainLine: true, createdAt: 1000, plotMode: 'guidance' }],
		actLineEvents: [
			{ id: 'evt-1', actLineId: 'line-1', messageId: 'msg-1', messageSequence: 1, event: 'plot-generated', value: '1', createdAt: 1000 },
		],
		actLineEntries: [{ actLineId: 'line-1', messageId: 'msg-1', sequence: 1 }],
		actLinePremises: [{ actLineId: 'line-1', messageId: 'msg-0', sequence: 1 }],
		directorNotes: [
			{
				id: 'note-1',
				actLineId: 'line-1',
				text: 'A note',
				isActive: true,
				effectiveFromScene: null,
				effectiveToScene: null,
				createdAt: 1000,
			},
		],
		messages: [
			{
				id: 'msg-1',
				role: 'user',
				content: 'Hello',
				reasoning: null,
				metadata: null,
				variables: null,
				actSummary: null,
				scenePlot: null,
				importantPhrases: null,
				sceneNumber: 1,
				createdAt: 1000,
			},
		],
	};
}

function asRaw<T extends object>(value: T): Record<string, unknown> {
	return value as unknown as Record<string, unknown>;
}

describe('validateStoryData', () => {
	it('returns valid for correct data', () => {
		const result = validateStoryData(makeValidData());
		expect(result.isValid).toBe(true);
		expect(result.errors).toHaveLength(0);
	});

	it('rejects null input', () => {
		const result = validateStoryData(null);
		expect(result.isValid).toBe(false);
		expect(result.errors).toContain('story-data.json is not a valid JSON object');
	});

	it('rejects non-object input', () => {
		const result = validateStoryData('string');
		expect(result.isValid).toBe(false);
		expect(result.errors).toContain('story-data.json is not a valid JSON object');
	});

	it('rejects wrong version', () => {
		const data = makeValidData();
		asRaw(data).version = CURRENT_ARCHIVE_VERSION + 1;
		const result = validateStoryData(data);
		expect(result.isValid).toBe(false);
		expect(result.errors[0]).toContain('Unsupported archive version');
	});

	it('rejects missing version', () => {
		const data = makeValidData();
		delete asRaw(data).version;
		const result = validateStoryData(data);
		expect(result.isValid).toBe(false);
		expect(result.errors[0]).toContain('Unsupported archive version');
	});

	it('reports missing story field', () => {
		const data = makeValidData();
		delete asRaw(data).story;
		const result = validateStoryData(data);
		expect(result.isValid).toBe(false);
		expect(result.errors).toContain('Missing or invalid "story" field');
	});

	it('reports missing storyFolder field', () => {
		const data = makeValidData();
		delete asRaw(data).storyFolder;
		const result = validateStoryData(data);
		expect(result.isValid).toBe(false);
		expect(result.errors).toContain('Missing or invalid "storyFolder" field');
	});

	it('reports missing acts array', () => {
		const data = makeValidData();
		asRaw(data).acts = 'not-array';
		const result = validateStoryData(data);
		expect(result.isValid).toBe(false);
		expect(result.errors).toContain('Missing or invalid "acts" field (expected array)');
	});

	it('reports missing actLineMeta array', () => {
		const data = makeValidData();
		asRaw(data).actLineMeta = null;
		const result = validateStoryData(data);
		expect(result.isValid).toBe(false);
		expect(result.errors).toContain('Missing or invalid "actLineMeta" field (expected array)');
	});

	it('reports missing messages array', () => {
		const data = makeValidData();
		asRaw(data).messages = 42;
		const result = validateStoryData(data);
		expect(result.isValid).toBe(false);
		expect(result.errors).toContain('Missing or invalid "messages" field (expected array)');
	});

	it('reports missing story.id', () => {
		const data = makeValidData();
		data.story.id = '';
		const result = validateStoryData(data);
		expect(result.isValid).toBe(false);
		expect(result.errors).toContain('story.id is missing or not a string');
	});

	it('reports missing story.name', () => {
		const data = makeValidData();
		asRaw(data.story).name = 123;
		const result = validateStoryData(data);
		expect(result.isValid).toBe(false);
		expect(result.errors).toContain('story.name is missing or not a string');
	});

	it('reports missing storyFolder.folderName', () => {
		const data = makeValidData();
		data.storyFolder.folderName = '';
		const result = validateStoryData(data);
		expect(result.isValid).toBe(false);
		expect(result.errors).toContain('storyFolder.folderName is missing or not a string');
	});

	it('warns for empty act lines', () => {
		const data = makeValidData();
		data.actLineMeta = [];
		const result = validateStoryData(data);
		expect(result.isValid).toBe(true);
		expect(result.warnings).toContain('Archive contains no act lines');
	});

	it('accepts data with empty optional arrays', () => {
		const data = makeValidData();
		data.actLineEvents = [];
		data.actLineEntries = [];
		data.actLinePremises = [];
		data.directorNotes = [];
		data.messages = [];
		const result = validateStoryData(data);
		expect(result.isValid).toBe(true);
	});

	it('accumulates multiple errors', () => {
		const result = validateStoryData({ version: 1 });
		expect(result.isValid).toBe(false);
		expect(result.errors.length).toBeGreaterThanOrEqual(3);
	});

	describe('messagePhases (archive v3)', () => {
		// WHY (handoff §4): v1/v2 archives must not warn or fail — the field is
		// purely additive.
		it('accepts data without messagePhases with no errors or warnings', () => {
			const result = validateStoryData(makeValidData());
			expect(result.isValid).toBe(true);
			expect(result.warnings.filter((w) => /phase/i.test(w))).toHaveLength(0);
		});

		it('accepts well-formed messagePhases', () => {
			const data = makeValidData();
			data.messagePhases = [
				{ messageId: 'msg-1', phaseName: 'WRITER', reasoning: 'why', content: 'draft', sequence: 0 },
				{ messageId: 'msg-1', phaseName: 'EDITOR', reasoning: null, content: 'final', sequence: 1 },
			];
			const result = validateStoryData(data);
			expect(result.isValid).toBe(true);
			expect(result.errors).toHaveLength(0);
		});

		it('accepts an empty messagePhases array', () => {
			const data = makeValidData();
			data.messagePhases = [];
			expect(validateStoryData(data).isValid).toBe(true);
		});

		it('rejects messagePhases that is not an array', () => {
			const data = makeValidData();
			asRaw(data).messagePhases = { messageId: 'msg-1' };
			const result = validateStoryData(data);
			expect(result.isValid).toBe(false);
			expect(result.errors[0]).toContain('messagePhases');
		});

		it('rejects malformed elements', () => {
			const data = makeValidData();
			// missing `content`
			asRaw(data).messagePhases = [{ messageId: 'msg-1', phaseName: 'WRITER', reasoning: null, sequence: 0 }];
			const result = validateStoryData(data);
			expect(result.isValid).toBe(false);
			expect(result.errors[0]).toContain('messagePhases');
		});

		it('accepts processedContent as string, null or absent (archive v7)', () => {
			const data = makeValidData();
			data.messagePhases = [
				{
					messageId: 'msg-1',
					phaseName: 'CHARACTER_PROFILE_COMPRESSOR',
					reasoning: null,
					content: 'body',
					processedContent: 'log',
					sequence: 0,
				},
				{ messageId: 'msg-1', phaseName: 'EDITOR', reasoning: null, content: 'final', processedContent: null, sequence: 1 },
				{ messageId: 'msg-1', phaseName: 'WRITER', reasoning: null, content: 'draft', sequence: 2 },
			];
			expect(validateStoryData(data).isValid).toBe(true);
		});

		it('rejects a non-string processedContent', () => {
			const data = makeValidData();
			asRaw(data).messagePhases = [
				{
					messageId: 'msg-1',
					phaseName: 'CHARACTER_PROFILE_COMPRESSOR',
					reasoning: null,
					content: 'body',
					processedContent: 42,
					sequence: 0,
				},
			];
			const result = validateStoryData(data);
			expect(result.isValid).toBe(false);
			expect(result.errors[0]).toContain('messagePhases');
		});
	});

	describe('characterProfiles (archive v5)', () => {
		const profile = {
			id: 'cp-1',
			actLineId: 'line-1',
			sceneNumber: 1,
			canonicalName: 'alice',
			preferredName: 'Alice',
			aliases: ['Alice'],
			logline: 'A determined hero.',
			state: null,
			goal: null,
			relationships: null,
			voice: null,
			sceneDetails: '',
			importance: 2,
			createdAt: 1000,
			updatedAt: 1000,
		};

		// WHY (v1–v4 compatibility): the collection predates `removed`; absence of
		// the field means active and must stay valid.
		it('accepts entries without removed and no collection at all', () => {
			const data = makeValidData();
			expect(validateStoryData(data).isValid).toBe(true);

			data.characterProfiles = [{ ...profile }];
			expect(validateStoryData(data).isValid).toBe(true);
		});

		it('accepts boolean removed values and optional traits', () => {
			const data = makeValidData();
			data.characterProfiles = [
				{ ...profile, removed: false, traits: ['bold'] },
				{ ...profile, id: 'cp-2', removed: true },
			];
			const result = validateStoryData(data);
			expect(result.isValid).toBe(true);
			expect(result.errors).toHaveLength(0);
		});

		it('accepts an explicit empty collection', () => {
			const data = makeValidData();
			data.characterProfiles = [];
			expect(validateStoryData(data).isValid).toBe(true);
		});

		it('rejects a non-array collection', () => {
			const data = makeValidData();
			asRaw(data).characterProfiles = { id: 'cp-1' };
			const result = validateStoryData(data);
			expect(result.isValid).toBe(false);
			expect(result.errors[0]).toContain('characterProfiles');
		});

		// WHY: `removed: "true"` and `removed: 1` would be silently coerced by
		// truthiness downstream, inverting or inventing a tombstone.
		it('rejects non-boolean removed values without coercing', () => {
			for (const removed of ['true', 1, 0, null]) {
				const data = makeValidData();
				asRaw(data).characterProfiles = [{ ...profile, removed }];
				const result = validateStoryData(data);
				expect(result.isValid, `removed=${JSON.stringify(removed)}`).toBe(false);
				expect(result.errors[0]).toContain('characterProfiles');
			}
		});

		it('rejects entries missing required fields', () => {
			const data = makeValidData();
			const { sceneDetails: _sceneDetails, ...withoutSceneDetails } = profile;
			asRaw(data).characterProfiles = [withoutSceneDetails];
			expect(validateStoryData(data).isValid).toBe(false);

			const data2 = makeValidData();
			asRaw(data2).characterProfiles = [{ ...profile, aliases: 'Alice' }];
			expect(validateStoryData(data2).isValid).toBe(false);
		});

		// WHY: a fractional scene is uneditable and un-erasable downstream, and an
		// out-of-range importance renders without a label; both must fail at the boundary.
		it('rejects non-integer scene numbers and out-of-range importance', () => {
			const badScene = makeValidData();
			asRaw(badScene).characterProfiles = [{ ...profile, sceneNumber: 1.5 }];
			expect(validateStoryData(badScene).isValid).toBe(false);

			for (const importance of [0, 5, 99, 1.5]) {
				const data = makeValidData();
				asRaw(data).characterProfiles = [{ ...profile, importance }];
				expect(validateStoryData(data).isValid, `importance=${importance}`).toBe(false);
			}

			const baseline = makeValidData();
			asRaw(baseline).characterProfiles = [{ ...profile, sceneNumber: null }];
			expect(validateStoryData(baseline).isValid).toBe(true);
		});
	});

	describe('inventory (archive v6)', () => {
		const entry = {
			id: 'inv-1',
			storyId: 'story-1',
			actLineId: 'line-1',
			messageId: 'msg-1',
			sceneNumber: 1,
			characterCanonicalName: 'alice',
			itemName: 'Sword',
			eventType: 'acquired',
			category: 'equipment',
			equipStatus: 'carried',
			description: null,
			createdAt: '2026-01-01 00:00:00',
		};

		// WHY (v1–v5 compatibility): the collection is purely additive; absence
		// must stay valid and an explicit empty snapshot must pass.
		it('accepts archives without inventory and with an empty collection', () => {
			expect(validateStoryData(makeValidData()).isValid).toBe(true);

			const data = makeValidData();
			data.inventory = [];
			expect(validateStoryData(data).isValid).toBe(true);
		});

		it('accepts well-formed entries', () => {
			const data = makeValidData();
			data.inventory = [
				{ ...entry },
				{ ...entry, id: 'inv-2', sceneNumber: null, category: null, description: 'a blade', createdAt: null },
			];
			const result = validateStoryData(data);
			expect(result.isValid).toBe(true);
			expect(result.errors).toHaveLength(0);
		});

		it('rejects a non-array collection', () => {
			const data = makeValidData();
			asRaw(data).inventory = { id: 'inv-1' };
			const result = validateStoryData(data);
			expect(result.isValid).toBe(false);
			expect(result.errors[0]).toContain('inventory');
		});

		it('rejects entries missing required fields', () => {
			const { itemName: _itemName, ...withoutItemName } = entry;
			const data = makeValidData();
			asRaw(data).inventory = [withoutItemName];
			expect(validateStoryData(data).isValid).toBe(false);

			const data2 = makeValidData();
			asRaw(data2).inventory = [{ ...entry, sceneNumber: 1.5 }];
			expect(validateStoryData(data2).isValid).toBe(false);
		});

		// WHY: the DB layer stores these values unchecked, so an unknown enum
		// member from a tampered or cross-version archive would render as a
		// label-less row and corrupt the item's resolved state.
		it('rejects unknown enum members without coercing', () => {
			for (const [field, value] of [
				['eventType', 'dropped'],
				['equipStatus', 'broken'],
				['category', 'weapon'],
			] as const) {
				const data = makeValidData();
				asRaw(data).inventory = [{ ...entry, [field]: value }];
				expect(validateStoryData(data).isValid, `${field}=${value}`).toBe(false);
			}
		});
	});

	describe('phaseEventStatuses (archive v8)', () => {
		const status: ArchivePhaseEventStatusEntry = {
			id: 'pes-1',
			actLineId: 'line-1',
			messageId: 'msg-1',
			messageSequence: 1,
			eventTitle: 'The Vault',
			fromStatus: 'untriggered',
			toStatus: 'active',
			sceneNumber: 1,
			createdAt: 1000,
		};

		it('accepts legacy archives without the field and explicit empty arrays', () => {
			expect(validateStoryData(makeValidData()).isValid).toBe(true);

			const legacy = makeValidData();
			legacy.version = 7;
			expect(validateStoryData(legacy).isValid).toBe(true);

			const data = makeValidData();
			data.phaseEventStatuses = [];
			expect(validateStoryData(data).isValid).toBe(true);
		});

		it('accepts well-formed entries', () => {
			const data = makeValidData();
			data.phaseEventStatuses = [status, { ...status, id: 'pes-2', fromStatus: 'active', toStatus: 'resolved', sceneNumber: 2 }];
			const result = validateStoryData(data);
			expect(result.isValid).toBe(true);
			expect(result.errors).toHaveLength(0);
		});

		it('rejects a non-array collection', () => {
			const data = makeValidData();
			asRaw(data).phaseEventStatuses = { id: 'pes-1' };
			const result = validateStoryData(data);
			expect(result.isValid).toBe(false);
			expect(result.errors[0]).toContain('phaseEventStatuses');
		});

		it('rejects malformed entries, invalid enum members, and non-positive or fractional numbers', () => {
			const malformed: Record<string, unknown>[] = [
				{ ...status, id: 1 },
				{ ...status, actLineId: 1 },
				{ ...status, messageId: 1 },
				{ ...status, eventTitle: 1 },
				{ ...status, fromStatus: 'bogus' },
				{ ...status, toStatus: 'bogus' },
				{ ...status, sceneNumber: 0 },
				{ ...status, sceneNumber: 1.5 },
				{ ...status, messageSequence: 0 },
				{ ...status, messageSequence: 1.5 },
				{ ...status, createdAt: Number.NaN },
			];
			for (const entry of malformed) {
				const data = makeValidData();
				asRaw(data).phaseEventStatuses = [entry];
				const result = validateStoryData(data);
				expect(result.isValid, JSON.stringify(entry)).toBe(false);
				expect(result.errors[0]).toContain('phaseEventStatuses');
			}
		});

		it('accepts v8 entries without alignment fields and v9 entries with valid actPhase/endingAlignment pairs', () => {
			const data = makeValidData();
			data.version = 8;
			data.phaseEventStatuses = [status];
			expect(validateStoryData(data).isValid).toBe(true);

			const withNulls = makeValidData();
			withNulls.phaseEventStatuses = [
				{ ...status, actPhase: null, endingAlignment: null, alignmentPoints: null },
				{ ...status, id: 'pes-2', actPhase: 'rising-action' },
			];
			expect(validateStoryData(withNulls).isValid).toBe(true);

			for (const ending of ['good', 'bad', 'bittersweet', 'alternative'] as const) {
				for (const points of [1, 3, 5]) {
					const aligned = makeValidData();
					aligned.phaseEventStatuses = [
						{ ...status, actPhase: 'climax', endingAlignment: ending, alignmentPoints: points },
					];
					expect(validateStoryData(aligned).isValid, `${ending}:${points}`).toBe(true);
				}
			}
		});

		it('rejects invalid actPhase and malformed or out-of-range endingAlignment pairs', () => {
			const malformed: Record<string, unknown>[] = [
				{ ...status, actPhase: 'not-a-phase' },
				{ ...status, actPhase: 1 },
				{ ...status, endingAlignment: 'good' },
				{ ...status, alignmentPoints: 3 },
				{ ...status, endingAlignment: null, alignmentPoints: 3 },
				{ ...status, endingAlignment: 'good', alignmentPoints: null },
				{ ...status, endingAlignment: 'neutral', alignmentPoints: 3 },
				{ ...status, endingAlignment: 'good', alignmentPoints: 0 },
				{ ...status, endingAlignment: 'good', alignmentPoints: 6 },
				{ ...status, endingAlignment: 'good', alignmentPoints: 2.5 },
				{ ...status, endingAlignment: 1, alignmentPoints: 3 },
				{ ...status, endingAlignment: 'good', alignmentPoints: '3' },
			];
			for (const entry of malformed) {
				const data = makeValidData();
				asRaw(data).phaseEventStatuses = [entry];
				const result = validateStoryData(data);
				expect(result.isValid, JSON.stringify(entry)).toBe(false);
				expect(result.errors[0]).toContain('phaseEventStatuses');
			}
		});
	});
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { InMemoryFileSystem } from '#lib/fs/file-system-in-memory.ts';
import { setFileSystem } from '#lib/fs/file-system.ts';
import { createTestDatabase } from './helpers/test-database';
import { runMigrations } from '#lib/db/migrations.ts';

let testDb: ReturnType<typeof createTestDatabase>;

vi.mock('#lib/db/database.ts', () => ({
	initDatabase: vi.fn(async () => testDb),
	getDatabase: vi.fn(() => testDb),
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

vi.mock('#lib/definitions/common-labels.ts', () => ({
	mainLineNameLabel: () => 'Main Line',
	actWithNumberLabel: (n: number | string) => `Act ${n}`,
	timeLabel: () => 'Time',
}));

vi.mock('#lib/localization/index.ts', () => ({
	loadLocaleStrings: vi.fn(async () => {}),
}));

vi.mock('#lib/fs/prompt-loader.ts', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/fs/prompt-loader.ts')>();
	return {
		...actual,
		setActiveLocale: vi.fn(),
	};
});

vi.mock('#lib/stores/settings.svelte.ts', () => ({
	settings: { locale: 'en' },
	getDefaultPlotMode: () => 'guidance',
	getMemoryProviderConfig: () => undefined,
	isMemoryAvailable: () => false,
}));

vi.mock('#lib/ai/world-generator/index.ts', () => ({
	ensureWorldFile: vi.fn(async () => ''),
}));

vi.mock('#lib/ai/world-generator/template-resolution.ts', () => ({
	writeWorldTemplateId: vi.fn(async () => {}),
}));

vi.mock('#lib/fs/story-folders.ts', () => ({
	resolveStoryFolder: vi.fn(async () => 'Story'),
	renameStoryFolder: vi.fn(async () => 'Story'),
	deriveStoryName: vi.fn((name: string) => name),
}));

vi.mock('#lib/features/world-builder/world-builder.svelte.ts', () => ({
	moveWorldBuilderLog: vi.fn(async () => {}),
	getLogFilePath: vi.fn(async () => ''),
	enterActPlotInterviewMode: vi.fn(async () => {}),
}));

vi.mock('#lib/logging/chat-logger.ts', () => ({
	moveWorldBuilderLog: vi.fn(async () => {}),
}));

vi.mock('#lib/features/memory/index.ts', () => ({
	Memory: class {
		constructor() {}
	},
}));

import * as dbStories from '#lib/db/stories.ts';
import * as dbActs from '#lib/db/acts.ts';
import * as dbActLines from '#lib/db/act-lines.ts';
import {
	appendInventoryEvents,
	cloneInventory,
	deleteInventoryByMessages,
	getInventoryRowsForActLines,
	getLatestPerItem,
	type InventoryRow,
} from '#lib/db/inventory.ts';
import { loadInventoryContext, type InventoryCharacter } from '#lib/features/inventory-context.ts';
import { createActLine, forkActLine, forkActLineForInterview } from '#lib/stores/stories.svelte.ts';

const STORY = 'story-1';
const CHARACTER: InventoryCharacter = { canonicalName: 'elena', aliases: [] };

async function seedInventoryRow(row: Partial<InventoryRow> & { id: string; act_line_id: string; message_id: string }): Promise<void> {
	const full: InventoryRow = {
		story_id: STORY,
		scene_number: null,
		character_canonical_name: 'elena',
		item_name: 'Iron Sword',
		event_type: 'acquired',
		category: 'equipment',
		equip_status: 'carried',
		description: null,
		created_at: '2024-01-01 00:00:00',
		...row,
	};
	await testDb.execute(
		`INSERT INTO inventory (id, story_id, act_line_id, message_id, scene_number, character_canonical_name, item_name, event_type, category, equip_status, description, created_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
		[
			full.id,
			full.story_id,
			full.act_line_id,
			full.message_id,
			full.scene_number,
			full.character_canonical_name,
			full.item_name,
			full.event_type,
			full.category,
			full.equip_status,
			full.description,
			full.created_at,
		]
	);
}

describe('cloneInventory — SQLite behavior', () => {
	beforeEach(async () => {
		testDb = createTestDatabase();
		await runMigrations();
	});

	afterEach(() => {
		testDb.close();
	});

	it('copies baseline and scenes up to the cutoff with fresh ids and preserved payload', async () => {
		await seedInventoryRow({
			id: 'base',
			act_line_id: 'src',
			message_id: 'm-base',
			scene_number: null,
			item_name: 'Map',
			category: 'item',
			description: 'Old map',
			created_at: '2024-01-01 00:00:00',
		});
		await seedInventoryRow({
			id: 's1',
			act_line_id: 'src',
			message_id: 'm1',
			scene_number: 1,
			item_name: 'Sword',
			description: 'A blade',
			created_at: '2024-01-02 00:00:00',
		});
		await seedInventoryRow({
			id: 's10',
			act_line_id: 'src',
			message_id: 'm10',
			scene_number: 10,
			item_name: 'Crown',
			category: 'item',
			equip_status: 'owned',
			created_at: '2024-01-10 00:00:00',
		});

		await cloneInventory('src', 'dest', 1, new Map([['m1', 'm1-cloned']]));

		const destRows = await testDb.select<InventoryRow[]>('SELECT * FROM inventory WHERE act_line_id = $1 ORDER BY rowid ASC', ['dest']);
		expect(destRows.map((r) => r.item_name)).toEqual(['Map', 'Sword']);
		expect(destRows.map((r) => r.scene_number)).toEqual([null, 1]);
		expect(destRows.map((r) => r.id)).not.toContain('base');
		expect(destRows.map((r) => r.id)).not.toContain('s1');
		expect(new Set(destRows.map((r) => r.id)).size).toBe(2);
		expect(destRows[0]).toMatchObject({
			story_id: STORY,
			act_line_id: 'dest',
			message_id: 'm-base',
			scene_number: null,
			character_canonical_name: 'elena',
			item_name: 'Map',
			event_type: 'acquired',
			category: 'item',
			equip_status: 'carried',
			description: 'Old map',
			created_at: '2024-01-01 00:00:00',
		});
		expect(destRows[1]).toMatchObject({
			story_id: STORY,
			act_line_id: 'dest',
			message_id: 'm1-cloned',
			scene_number: 1,
			character_canonical_name: 'elena',
			item_name: 'Sword',
			event_type: 'acquired',
			category: 'equipment',
			equip_status: 'carried',
			description: 'A blade',
			created_at: '2024-01-02 00:00:00',
		});

		const srcRows = await testDb.select<InventoryRow[]>('SELECT * FROM inventory WHERE act_line_id = $1 ORDER BY rowid ASC', ['src']);
		expect(srcRows.map((r) => [r.id, r.message_id, r.scene_number])).toEqual([
			['base', 'm-base', null],
			['s1', 'm1', 1],
			['s10', 'm10', 10],
		]);
		expect(srcRows[1].description).toBe('A blade');
	});

	it('copies only baseline rows when maxSceneNumber is null', async () => {
		await seedInventoryRow({ id: 'base', act_line_id: 'src', message_id: 'm-base', scene_number: null, item_name: 'Map' });
		await seedInventoryRow({ id: 's1', act_line_id: 'src', message_id: 'm1', scene_number: 1, item_name: 'Sword' });
		await seedInventoryRow({ id: 's10', act_line_id: 'src', message_id: 'm10', scene_number: 10, item_name: 'Crown' });

		await cloneInventory('src', 'dest', null);

		const destRows = await testDb.select<InventoryRow[]>('SELECT * FROM inventory WHERE act_line_id = $1 ORDER BY rowid ASC', ['dest']);
		expect(destRows.map((r) => r.item_name)).toEqual(['Map']);
		expect(destRows[0].scene_number).toBeNull();
		expect(destRows[0].message_id).toBe('m-base');
	});

	it('preserves intra-scene rowid order so derived state matches', async () => {
		await seedInventoryRow({
			id: 's1-a',
			act_line_id: 'src',
			message_id: 'm-c',
			scene_number: 1,
			item_name: 'Sword',
			event_type: 'acquired',
			equip_status: 'carried',
		});
		await seedInventoryRow({
			id: 's1-b',
			act_line_id: 'src',
			message_id: 'm-b',
			scene_number: 1,
			item_name: 'Sword',
			event_type: 'equipped',
			equip_status: 'equipped',
		});
		await seedInventoryRow({
			id: 's1-c',
			act_line_id: 'src',
			message_id: 'm-a',
			scene_number: 1,
			item_name: 'Sword',
			event_type: 'unequipped',
			equip_status: 'unequipped',
		});

		await cloneInventory('src', 'dest', 1);

		const [latestSrc] = await getLatestPerItem('src', ['elena']);
		const [latestDest] = await getLatestPerItem('dest', ['elena']);
		expect(latestDest.equipStatus).toBe('unequipped');
		expect(latestDest.eventType).toBe('unequipped');
		expect(latestDest.equipStatus).toBe(latestSrc.equipStatus);

		const srcContext = await loadInventoryContext('src', CHARACTER, 1);
		const destContext = await loadInventoryContext('dest', CHARACTER, 1);
		expect(destContext.items[0].equipStatus).toBe('unequipped');
		expect(destContext.items[0].entries.map((entry) => entry.eventType)).toEqual(['acquired', 'equipped', 'unequipped']);
		expect(destContext.items[0].entries.map((entry) => entry.eventType)).toEqual(
			srcContext.items[0].entries.map((entry) => entry.eventType)
		);
	});

	it('remaps fork-point inventory to the cloned message and deletes cleanly on the fork', async () => {
		await dbStories.createStory(STORY, 'Test', 'en');
		const act = await dbActs.createAct(crypto.randomUUID(), STORY, 'Act 1', 1, null);
		const sourceLine = await dbActLines.createActLine('src', act.id, 'Main', true, 'guidance');

		for (const [index, id] of ['m1', 'm2', 'm3'].entries()) {
			await testDb.execute('INSERT INTO messages (id, role, content, scene_number, created_at) VALUES ($1, $2, $3, $4, $5)', [
				id,
				'assistant',
				`content ${id}`,
				index + 1,
				1000 + index,
			]);
			await testDb.execute('INSERT INTO act_lines (act_line_id, message_id, sequence) VALUES ($1, $2, $3)', [sourceLine.id, id, index + 1]);
		}

		await seedInventoryRow({
			id: 'shared',
			act_line_id: sourceLine.id,
			message_id: 'm1',
			scene_number: 1,
			item_name: 'Shared',
		});
		await seedInventoryRow({
			id: 'fork-point',
			act_line_id: sourceLine.id,
			message_id: 'm2',
			scene_number: 2,
			item_name: 'Fork Point',
		});
		await seedInventoryRow({
			id: 'beyond',
			act_line_id: sourceLine.id,
			message_id: 'm3',
			scene_number: 3,
			item_name: 'Beyond',
		});

		const { lineMeta: fork, remappedMessageIds } = await dbActLines.branchFromLine(crypto.randomUUID(), sourceLine.id, 2, act.id, 'Fork');
		const clonedForkPointId = remappedMessageIds.get('m2');
		expect(clonedForkPointId).toBeTruthy();
		expect(clonedForkPointId).not.toBe('m2');

		await cloneInventory(sourceLine.id, fork.id, 2, remappedMessageIds);

		const forkRows = await testDb.select<InventoryRow[]>('SELECT * FROM inventory WHERE act_line_id = $1 ORDER BY rowid ASC', [fork.id]);
		expect(forkRows.map((r) => r.item_name)).toEqual(['Shared', 'Fork Point']);
		const sharedRow = forkRows.find((r) => r.item_name === 'Shared')!;
		const forkPointRow = forkRows.find((r) => r.item_name === 'Fork Point')!;
		expect(sharedRow.message_id).toBe('m1');
		expect(forkPointRow.message_id).toBe(clonedForkPointId);
		const forkMessages = await dbActLines.getMessagesForLine(fork.id);
		expect(forkMessages.map((m) => m.id)).toContain(clonedForkPointId);

		await deleteInventoryByMessages(fork.id, [clonedForkPointId!]);

		const forkRowsAfterDelete = await testDb.select<InventoryRow[]>('SELECT * FROM inventory WHERE act_line_id = $1', [fork.id]);
		expect(forkRowsAfterDelete.map((r) => r.item_name)).toEqual(['Shared']);
		const sourceRows = await testDb.select<InventoryRow[]>('SELECT * FROM inventory WHERE act_line_id = $1 ORDER BY rowid ASC', [
			sourceLine.id,
		]);
		expect(sourceRows.map((r) => r.item_name)).toEqual(['Shared', 'Fork Point', 'Beyond']);
	});
});

describe('fork paths — inventory cutoff and message remapping', () => {
	beforeEach(async () => {
		testDb = createTestDatabase();
		await runMigrations();
		setFileSystem(new InMemoryFileSystem());
	});

	afterEach(() => {
		testDb.close();
	});

	async function seedStoryAndAct(): Promise<{ story: dbStories.Story; act: dbActs.Act }> {
		const story = await dbStories.createStory(STORY, 'Story', 'en');
		const act = await dbActs.createAct(crypto.randomUUID(), story.id, 'Act 1', 1, null);
		return { story, act };
	}

	async function seedMultiSceneLine(actId: string): Promise<dbActLines.ActLineMeta> {
		const line = await createActLine(actId, 'Main Line', 'guidance', true);
		for (let scene = 1; scene <= 10; scene++) {
			const messageId = `m${scene}`;
			await testDb.execute('INSERT INTO messages (id, role, content, scene_number, created_at) VALUES ($1, $2, $3, $4, $5)', [
				messageId,
				'assistant',
				`content ${messageId}`,
				scene,
				1000 + scene,
			]);
			await testDb.execute('INSERT INTO act_lines (act_line_id, message_id, sequence) VALUES ($1, $2, $3)', [line.id, messageId, scene]);
		}
		await seedInventoryRow({
			id: 'inv-a',
			act_line_id: line.id,
			message_id: 'm1',
			scene_number: 1,
			item_name: 'Item A',
			category: 'item',
		});
		await seedInventoryRow({
			id: 'inv-b',
			act_line_id: line.id,
			message_id: 'm10',
			scene_number: 10,
			item_name: 'Item B',
			category: 'item',
		});
		return line;
	}

	it('forkActLine cuts inventory at the fork scene and remaps fork-point rows', async () => {
		const { story, act } = await seedStoryAndAct();
		const fromLine = await seedMultiSceneLine(act.id);

		const fork = await forkActLine(fromLine.id, 1, act.id, 'Fork at scene 1');

		const forkMessages = await dbActLines.getMessagesForLine(fork.id);
		expect(forkMessages.map((m) => m.content)).toEqual(['content m1']);
		const forkPointId = forkMessages[0].id;
		expect(forkPointId).not.toBe('m1');

		const context = await loadInventoryContext(fork.id, CHARACTER, 10);
		expect(context.items.map((item) => item.itemName)).toEqual(['Item A']);
		expect(context.items[0].entries).toHaveLength(1);
		expect(context.items[0].entries[0].messageId).toBe(forkPointId);
		expect(context.inactiveItems).toEqual([]);

		const forkRows = await getInventoryRowsForActLines([fork.id]);
		expect(forkRows.map((row) => row.item_name)).toEqual(['Item A']);
		expect(forkRows[0].message_id).toBe(forkPointId);

		const originalRows = await getInventoryRowsForActLines([fromLine.id]);
		expect(originalRows.map((row) => row.item_name)).toEqual(['Item A', 'Item B']);
		expect(originalRows.map((row) => row.message_id)).toEqual(['m1', 'm10']);

		await appendInventoryEvents(story.id, fork.id, forkPointId, 1, [
			{ characterName: 'Elena', itemName: 'Torch', eventType: 'acquired', category: 'item' },
		]);
		const forkRowsAfter = await getInventoryRowsForActLines([fork.id]);
		expect(forkRowsAfter.map((row) => row.item_name)).toEqual(['Item A', 'Torch']);
		const originalRowsAfter = await getInventoryRowsForActLines([fromLine.id]);
		expect(originalRowsAfter.map((row) => row.item_name)).toEqual(['Item A', 'Item B']);
	});

	it('forkActLineForInterview cuts inventory at the fork scene and remaps fork-point rows', async () => {
		const { act } = await seedStoryAndAct();
		const fromLine = await seedMultiSceneLine(act.id);

		const fork = await forkActLineForInterview(fromLine.id, 1, act.id, 'Interview Fork');

		const forkMessages = await dbActLines.getMessagesForLine(fork.id);
		expect(forkMessages.map((m) => m.content)).toEqual(['content m1']);
		const forkPointId = forkMessages[0].id;
		expect(forkPointId).not.toBe('m1');

		const forkRows = await getInventoryRowsForActLines([fork.id]);
		expect(forkRows.map((row) => row.item_name)).toEqual(['Item A']);
		expect(forkRows[0].message_id).toBe(forkPointId);

		const context = await loadInventoryContext(fork.id, CHARACTER, 10);
		expect(context.items.map((item) => item.itemName)).toEqual(['Item A']);
		expect(context.items[0].entries[0].messageId).toBe(forkPointId);

		const originalRows = await getInventoryRowsForActLines([fromLine.id]);
		expect(originalRows.map((row) => row.item_name)).toEqual(['Item A', 'Item B']);
		expect(originalRows.map((row) => row.message_id)).toEqual(['m1', 'm10']);
	});

	it('preserves baseline-only inventory when forking before any numbered scene', async () => {
		const { act } = await seedStoryAndAct();
		const fromLine = await createActLine(act.id, 'Main Line', 'guidance', true);
		await testDb.execute('INSERT INTO messages (id, role, content, scene_number, created_at) VALUES ($1, $2, $3, $4, $5)', [
			'm0',
			'user',
			'prologue prompt',
			null,
			1000,
		]);
		await testDb.execute('INSERT INTO act_lines (act_line_id, message_id, sequence) VALUES ($1, $2, $3)', [fromLine.id, 'm0', 1]);
		await testDb.execute('INSERT INTO messages (id, role, content, scene_number, created_at) VALUES ($1, $2, $3, $4, $5)', [
			'm1',
			'assistant',
			'scene 1 content',
			1,
			1001,
		]);
		await testDb.execute('INSERT INTO act_lines (act_line_id, message_id, sequence) VALUES ($1, $2, $3)', [fromLine.id, 'm1', 2]);

		await seedInventoryRow({
			id: 'inv-base',
			act_line_id: fromLine.id,
			message_id: 'm-base',
			scene_number: null,
			item_name: 'Heirloom',
			category: 'item',
		});
		await seedInventoryRow({
			id: 'inv-s1',
			act_line_id: fromLine.id,
			message_id: 'm1',
			scene_number: 1,
			item_name: 'Scene 1 Key',
			category: 'item',
		});

		const directFork = await forkActLine(fromLine.id, 1, act.id, 'Direct Pre-Scene Fork');
		const interviewFork = await forkActLineForInterview(fromLine.id, 1, act.id, 'Interview Pre-Scene Fork');

		for (const fork of [directFork, interviewFork]) {
			const forkRows = await getInventoryRowsForActLines([fork.id]);
			expect(forkRows.map((row) => row.item_name)).toEqual(['Heirloom']);
			expect(forkRows[0].scene_number).toBeNull();
		}
	});
});

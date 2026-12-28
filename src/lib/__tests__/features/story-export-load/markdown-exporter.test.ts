import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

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
	setLogLevel: vi.fn(),
}));

vi.mock('#lib/db/data-portability.ts', () => ({ downloadExport: vi.fn() }));

import { createTestDatabase } from '../../helpers/test-database';
import { InMemoryFileSystem } from '#lib/fs/file-system-in-memory.ts';
import { fs, setFileSystem } from '#lib/fs/file-system.ts';
import { runMigrations } from '#lib/db/migrations.ts';
import { createStory } from '#lib/db/stories.ts';
import { createAct } from '#lib/db/acts.ts';
import { insertActLineEntries, insertActLineMeta } from '#lib/db/act-lines.ts';
import { insertMessage, type Message } from '#lib/db/messages.ts';
import { downloadExport } from '#lib/db/data-portability.ts';
import { loadLocaleStrings, ls } from '#lib/localization/index.ts';
import type { NarrativeVariables } from '#lib/ai/narrative-types.ts';
import {
	buildActLineMarkdown,
	buildLineageMarkdown,
	exportActLineAsMarkdown,
	exportLineageAsMarkdown,
	formatMessageAsMarkdown,
} from '#lib/features/story-export-load/markdown-exporter.ts';

const mockedDownloadExport = vi.mocked(downloadExport);

function narrative(partial: Partial<NarrativeVariables> = {}): NarrativeVariables {
	return {
		sceneTitle: null,
		background: null,
		narrativeBody: null,
		turnOfEvents: null,
		cg: null,
		gameData: null,
		...partial,
	};
}

async function addMessage(
	id: string,
	role: Message['role'],
	content: string,
	options: { variables?: NarrativeVariables; sceneNumber?: number } = {}
): Promise<void> {
	await insertMessage({
		id,
		role,
		content,
		variables: options.variables,
		sceneNumber: options.sceneNumber,
		createdAt: 1,
	});
}

async function addLine(id: string, actId: string, name: string, options: { isMainLine?: boolean; createdAt?: number } = {}): Promise<void> {
	await insertActLineMeta({
		id,
		actId,
		name,
		isMainLine: options.isMainLine ?? false,
		createdAt: options.createdAt ?? 1,
		plotMode: 'guidance',
	});
}

async function addLineMessages(actLineId: string, messageIds: string[]): Promise<void> {
	await insertActLineEntries(messageIds.map((messageId, index) => ({ actLineId, messageId, sequence: index + 1 })));
}

describe('markdown exporter', () => {
	beforeEach(async () => {
		testDb = createTestDatabase();
		await runMigrations();
		const memfs = new InMemoryFileSystem();
		memfs.clear();
		setFileSystem(memfs);
		mockedDownloadExport.mockReset();
	});

	afterEach(() => {
		testDb.close();
	});

	it('builds a linear single-line act markdown without branch clutter or hidden fields', async () => {
		await createStory('story-1', 'Starfall', 'en');
		await createAct('act-1', 'story-1', 'Opening', 1);
		await addLine('line-1', 'act-1', 'Only Line', { isMainLine: true });

		await addMessage('m1', 'assistant', '<div class="leak">legacy html</div>', {
			sceneNumber: 1,
			variables: narrative({
				sceneTitle: 'Arrival',
				background: 'A quiet harbor\nUnder gray skies',
				narrativeBody: 'The ship docks.\n\nWaves lap.',
				turnOfEvents: 'Hidden turn',
				cg: 'Harbor at dusk',
				gameData: {
					activePlotThreads: ['Secret thread'],
					decisionContext: 'Hidden context',
					decisions: ['Secret choice'],
				},
			}),
		});
		await addMessage('m2', 'user', '  Look around  ');
		await addMessage('m3', 'user', '  First line\n\nThird line  ');
		await addMessage('m4', 'assistant', '  Legacy prose only.  ');
		await addMessage('m5', 'user', '   ');
		await addMessage('m6', 'assistant', '   ');
		await addMessage('m7', 'assistant', 'ignored content', {
			sceneNumber: 2,
			variables: narrative({ sceneTitle: 'Ending', background: '  ', narrativeBody: '  ', cg: '' }),
		});
		await addLineMessages('line-1', ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7']);

		const result = await buildActLineMarkdown('line-1');

		expect(result.filename).toBe('Starfall - Act 1 Opening.md');
		expect(result.content).toBe(
			[
				'# Starfall',
				'',
				'## Act 1: Opening',
				'',
				'### Scene 1: Arrival',
				'',
				'> **Background:**',
				'> A quiet harbor',
				'> Under gray skies',
				'',
				'The ship docks.',
				'',
				'Waves lap.',
				'',
				'**[CG:** Harbor at dusk **]**',
				'',
				'> **Player:** Look around',
				'',
				'> **Player:**',
				'> First line',
				'>',
				'> Third line',
				'',
				'Legacy prose only.',
				'',
				'### Scene 2: Ending',
				'',
			].join('\n')
		);
		expect(result.content).not.toContain('Only Line');
		expect(result.content).not.toContain('####');
		expect(result.content).not.toContain('Hidden turn');
		expect(result.content).not.toContain('Secret thread');
		expect(result.content).not.toContain('Hidden context');
		expect(result.content).not.toContain('Secret choice');
		expect(result.content).not.toContain('legacy html');
		expect(result.content).not.toContain('ignored content');
	});

	it('builds act-line markdown for multi-line acts with level-3 scenes and no line subheading', async () => {
		await createStory('story-1', 'Multi', 'en');
		await createAct('act-1', 'story-1', 'Split', 1);
		await addLine('line-main', 'act-1', 'Main Path', { isMainLine: true, createdAt: 1 });
		await addLine('line-branch', 'act-1', 'Side Path', { isMainLine: false, createdAt: 2 });
		await addMessage('m-main', 'user', 'main msg');
		await addMessage('m-branch', 'user', 'branch msg');
		await addMessage('m-branch-scene', 'assistant', '', {
			sceneNumber: 1,
			variables: narrative({ sceneTitle: 'Branch Scene', narrativeBody: 'Branch body' }),
		});
		await addLineMessages('line-main', ['m-main']);
		await addLineMessages('line-branch', ['m-branch', 'm-branch-scene']);

		const result = await buildActLineMarkdown('line-branch');

		expect(result.filename).toBe('Multi - Act 1 Split - Side Path.md');
		expect(result.content).toBe(
			['# Multi', '', '## Act 1: Split', '', '> **Player:** branch msg', '', '### Scene 1: Branch Scene', '', 'Branch body', ''].join('\n')
		);
		expect(result.content).not.toContain('Side Path');
		expect(result.content).not.toContain('Main Path');
		expect(result.content).not.toContain('main msg');
		expect(result.content).not.toContain('####');
	});

	it('builds a chronological linear lineage with a plain story filename', async () => {
		await createStory('story-1', 'Chronicle', 'en');
		await createAct('act-1', 'story-1', 'Dawn', 1);
		await createAct('act-2', 'story-1', 'Dusk', 2, 'line-main');
		await createAct('act-3', 'story-1', 'Night', 3, 'line-mid');
		await addLine('line-main', 'act-1', 'Main Path', { isMainLine: true });
		await addLine('line-mid', 'act-2', 'Middle', { isMainLine: true });
		await addLine('line-leaf', 'act-3', 'Leaf Line', { isMainLine: true });

		await addMessage('m-main', 'user', 'Start main');
		await addMessage('m-main-scene', 'assistant', '', {
			sceneNumber: 1,
			variables: narrative({ sceneTitle: 'Opening', narrativeBody: 'Main body' }),
		});
		await addMessage('m-mid', 'user', 'Continue');
		await addMessage('m-mid-scene', 'assistant', '', {
			sceneNumber: 2,
			variables: narrative({ sceneTitle: 'Middle Scene', narrativeBody: 'Middle body' }),
		});
		await addMessage('m-leaf', 'user', 'Finish');
		await addMessage('m-leaf-scene', 'assistant', '', {
			sceneNumber: 3,
			variables: narrative({ sceneTitle: 'Climax', narrativeBody: 'Final body' }),
		});
		await addLineMessages('line-main', ['m-main', 'm-main-scene']);
		await addLineMessages('line-mid', ['m-mid', 'm-mid-scene']);
		await addLineMessages('line-leaf', ['m-leaf', 'm-leaf-scene']);

		const result = await buildLineageMarkdown('story-1', 'line-leaf');

		expect(result.filename).toBe('Chronicle.md');
		expect(result.content).toBe(
			[
				'# Chronicle',
				'',
				'## Act 1: Dawn',
				'',
				'> **Player:** Start main',
				'',
				'### Scene 1: Opening',
				'',
				'Main body',
				'',
				'---',
				'',
				'## Act 2: Dusk',
				'',
				'> **Player:** Continue',
				'',
				'### Scene 2: Middle Scene',
				'',
				'Middle body',
				'',
				'---',
				'',
				'## Act 3: Night',
				'',
				'> **Player:** Finish',
				'',
				'### Scene 3: Climax',
				'',
				'Final body',
				'',
			].join('\n')
		);
		expect(result.content.indexOf('## Act 1: Dawn')).toBeLessThan(result.content.indexOf('## Act 2: Dusk'));
		expect(result.content.indexOf('## Act 2: Dusk')).toBeLessThan(result.content.indexOf('## Act 3: Night'));
	});

	it('builds a branched lineage with a leaf filename and consistent headings across acts', async () => {
		await createStory('story-1', 'Branched', 'en');
		await createAct('act-1', 'story-1', 'Dawn', 1);
		await createAct('act-2', 'story-1', 'Dusk', 2, 'line-main');
		await createAct('act-3', 'story-1', 'Night', 3, 'line-mid');
		await addLine('line-main', 'act-1', 'Main Path', { isMainLine: true, createdAt: 1 });
		await addLine('line-side', 'act-1', 'Side Path', { isMainLine: false, createdAt: 2 });
		await addLine('line-mid', 'act-2', 'Middle', { isMainLine: true });
		await addLine('line-leaf', 'act-3', 'Leaf Line', { isMainLine: true });

		await addMessage('m-main', 'user', 'Start main');
		await addMessage('m-main-scene', 'assistant', '', {
			sceneNumber: 1,
			variables: narrative({ sceneTitle: 'Opening', narrativeBody: 'Main body' }),
		});
		await addMessage('m-side', 'user', 'Side start');
		await addMessage('m-side-scene', 'assistant', 'Side outcome');
		await addMessage('m-mid', 'user', 'Continue');
		await addMessage('m-mid-scene', 'assistant', '', {
			sceneNumber: 2,
			variables: narrative({ sceneTitle: 'Middle Scene', narrativeBody: 'Middle body' }),
		});
		await addMessage('m-leaf', 'user', 'Finish');
		await addMessage('m-leaf-scene', 'assistant', '', {
			sceneNumber: 3,
			variables: narrative({ sceneTitle: 'Climax', narrativeBody: 'Final body' }),
		});
		await addLineMessages('line-main', ['m-main', 'm-main-scene']);
		await addLineMessages('line-side', ['m-side', 'm-side-scene']);
		await addLineMessages('line-mid', ['m-mid', 'm-mid-scene']);
		await addLineMessages('line-leaf', ['m-leaf', 'm-leaf-scene']);

		const result = await buildLineageMarkdown('story-1', 'line-leaf');

		expect(result.filename).toBe('Branched - Leaf Line.md');
		expect(result.content).toBe(
			[
				'# Branched',
				'',
				'## Act 1: Dawn',
				'',
				'> **Player:** Start main',
				'',
				'### Scene 1: Opening',
				'',
				'Main body',
				'',
				'---',
				'',
				'## Act 2: Dusk',
				'',
				'> **Player:** Continue',
				'',
				'### Scene 2: Middle Scene',
				'',
				'Middle body',
				'',
				'---',
				'',
				'## Act 3: Night',
				'',
				'> **Player:** Finish',
				'',
				'### Scene 3: Climax',
				'',
				'Final body',
				'',
			].join('\n')
		);
		expect(result.content).not.toContain('Side Path');
		expect(result.content).not.toContain('Side start');
		expect(result.content).not.toContain('Side outcome');
		expect(result.content).not.toContain('Main Path');
		expect(result.content).not.toContain('Leaf Line');
		expect(result.content).not.toContain('####');
	});

	it('formats a zh-Hant-HK story without mutating global locale strings', async () => {
		await loadLocaleStrings('en');
		expect(ls('common.labels.player')).toBe('Player');

		await createStory('story-zh', '星之故事', 'zh-Hant-HK');
		await createAct('act-1', 'story-zh', '序幕', 1);
		await addLine('line-1', 'act-1', '主線', { isMainLine: true });
		await addMessage('m1', 'user', '開始行動');
		await addMessage('m2', 'assistant', '', {
			sceneNumber: 1,
			variables: narrative({
				sceneTitle: '港口',
				background: '海邊\n夜晚',
				narrativeBody: '正文內容。',
				cg: '港口黃昏',
			}),
		});
		await addLineMessages('line-1', ['m1', 'm2']);

		const result = await buildActLineMarkdown('line-1');

		expect(result.filename).toBe('星之故事 - 第 1 章 序幕.md');
		expect(result.content).toContain('# 星之故事');
		expect(result.content).toContain('## 第 1 章: 序幕');
		expect(result.content).toContain('### 場景 1: 港口');
		expect(result.content).toContain('> **玩家:** 開始行動');
		expect(result.content).toContain('> **背景:**\n> 海邊\n> 夜晚');
		expect(result.content).toContain('正文內容。');
		expect(result.content).toContain('**[CG:** 港口黃昏 **]**');

		expect(ls('common.labels.player')).toBe('Player');
		expect(ls('common.labels.actWithNumber', { actNumber: 1 })).toBe('Act 1');
		expect(ls('common.labels.sceneWithNumber', { sceneNumber: 1 })).toBe('Scene 1');
		expect(ls('common.headers.background')).toBe('Background');
		expect(ls('common.headers.cg')).toBe('CG');
	});

	it('handles empty act lines and sanitized filename fallbacks', async () => {
		await createStory('empty-act', 'Empty Act', 'en');
		await createAct('act-empty', 'empty-act', 'Void/Act:1?', 1);
		await addLine('line-empty', 'act-empty', 'Only Line', { isMainLine: true });

		const emptyActLine = await buildActLineMarkdown('line-empty');
		expect(emptyActLine.content).toBe('# Empty Act\n\n## Act 1: Void/Act:1?\n');
		expect(emptyActLine.filename).toBe('Empty Act - Act 1 VoidAct1.md');

		const emptyLineage = await buildLineageMarkdown('empty-act', 'line-empty');
		expect(emptyLineage.content).toBe('# Empty Act\n\n## Act 1: Void/Act:1?\n');
		expect(emptyLineage.filename).toBe('Empty Act.md');

		await createStory('abcdef12-3456-7890', '***', 'en');
		await createAct('act-fallback', 'abcdef12-3456-7890', '', 1);
		await addLine('line-fallback', 'act-fallback', '', { isMainLine: true });
		await fs.writeTextFileEnsuringDir('story-abcdef12/locale-strings.yaml', 'common:\n  labels:\n    actWithNumber: "???"\n');

		const fallback = await buildActLineMarkdown('line-fallback');
		expect(fallback.content).toBe('# ***\n\n## ???\n');
		expect(fallback.filename).toBe('story-abcdef12 - act-1.md');

		const fallbackLineage = await buildLineageMarkdown('abcdef12-3456-7890', 'line-fallback');
		expect(fallbackLineage.filename).toBe('story-abcdef12.md');

		await createStory('story-noleaf', 'NoLeaf', 'en');
		await createAct('act-1', 'story-noleaf', 'First', 1);
		await createAct('act-2', 'story-noleaf', 'Second', 2, 'line-a');
		await addLine('line-a', 'story-noleaf', 'Main', { isMainLine: true });
		await addLine('line-b', 'story-noleaf', 'Branch', { isMainLine: false });
		await addLine('line-leaf', 'act-2', '???', { isMainLine: true });

		const emptyLeafNameLeaf = await buildLineageMarkdown('story-noleaf', 'line-leaf');
		expect(emptyLeafNameLeaf.filename).toBe('NoLeaf.md');
	});

	it('exports act-line and lineage markdown with UTF-8 bytes, options, and boolean forwarding', async () => {
		await createStory('export-story', 'Export 測試', 'en');
		await createAct('export-act', 'export-story', 'Export Act', 1);
		await addLine('line-main', 'export-act', 'Main', { isMainLine: true });
		await addMessage('m1', 'user', 'Hello');
		await addLineMessages('line-main', ['m1']);

		const expectedLine = await buildActLineMarkdown('line-main');
		const expectedLineage = await buildLineageMarkdown('export-story', 'line-main');
		const markdownOptions = { filterName: 'Markdown', extensions: ['md'], mimeType: 'text/markdown;charset=utf-8' };

		mockedDownloadExport.mockResolvedValueOnce(false);
		expect(await exportActLineAsMarkdown('line-main')).toBe(false);
		expect(new TextDecoder().decode(mockedDownloadExport.mock.calls[0][0])).toBe(expectedLine.content);
		expect(mockedDownloadExport).toHaveBeenLastCalledWith(
			new TextEncoder().encode(expectedLine.content),
			expectedLine.filename,
			markdownOptions
		);

		mockedDownloadExport.mockResolvedValueOnce(true);
		expect(await exportLineageAsMarkdown('export-story', 'line-main')).toBe(true);
		expect(new TextDecoder().decode(mockedDownloadExport.mock.calls[1][0])).toBe(expectedLineage.content);
		expect(mockedDownloadExport).toHaveBeenLastCalledWith(
			new TextEncoder().encode(expectedLineage.content),
			expectedLineage.filename,
			markdownOptions
		);
	});
});

describe('formatMessageAsMarkdown', () => {
	const lookup = (key: string, params?: Record<string, string | number>): string => {
		const strings: Record<string, string> = {
			'common.labels.player': 'Player',
			'common.headers.background': 'Background',
			'common.headers.cg': 'CG',
			'common.labels.sceneWithNumber': `Scene ${params?.sceneNumber}`,
		};
		return strings[key] ?? key;
	};

	it('returns null for empty user and legacy assistant messages', () => {
		const base = { id: 'm1', content: '   ', createdAt: 1 };
		expect(formatMessageAsMarkdown({ ...base, role: 'user' }, lookup)).toBeNull();
		expect(formatMessageAsMarkdown({ ...base, role: 'assistant' }, lookup)).toBeNull();
	});

	it('formats a templated assistant message without a scene number', () => {
		const message: Message = {
			id: 'm1',
			role: 'assistant',
			content: '',
			createdAt: 1,
			variables: narrative({ sceneTitle: '  Quiet Dawn  ', narrativeBody: '  Prose  ', cg: '  Sun  ' }),
		};

		expect(formatMessageAsMarkdown(message, lookup, 4)).toBe('#### Quiet Dawn\n\nProse\n\n**[CG:** Sun **]**');
	});
});

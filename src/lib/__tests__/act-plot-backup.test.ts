import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryFileSystem } from '#lib/fs/file-system-in-memory.ts';
import { setFileSystem, fs } from '#lib/fs/file-system.ts';

const { mockResolveStoryFolder, mockGetLineDir, mockGetActNumber, mockLog } = vi.hoisted(() => ({
	mockResolveStoryFolder: vi.fn(),
	mockGetLineDir: vi.fn(),
	mockGetActNumber: vi.fn(),
	mockLog: { info: vi.fn(async () => {}), error: vi.fn(async () => {}), warn: vi.fn(async () => {}), debug: vi.fn(async () => {}) },
}));

vi.mock('#lib/logging/logger.ts', () => ({
	log: mockLog,
	fileLog: vi.fn(async () => {}),
}));
vi.mock('#lib/ai/act-plot/act-plot-generator.ts', () => ({ generateActPlot: vi.fn() }));
vi.mock('#lib/ai/world-generator/index.ts', () => ({ ensureWorldFile: vi.fn() }));
vi.mock('#lib/fs/story-folders.ts', () => ({ resolveStoryFolder: mockResolveStoryFolder }));
vi.mock('#lib/ai/card-output-path.ts', () => ({ getLineDir: mockGetLineDir }));
vi.mock('#lib/db/acts.ts', () => ({ getActNumber: mockGetActNumber }));

import { actPlotExists, backupActPlot, restoreActPlotBackup } from '#lib/ai/act-plot/index.ts';

const LINE_DIR = '/story/act-1/main-line';
const PLOT_PATH = `${LINE_DIR}/act-plot.md`;
const story = { id: 's1', name: 'Story', locale: 'en', createdAt: 0, updatedAt: 0 };
const actLine = { id: 'line-1', actId: 'act-1', isMainLine: true } as never;
const TIMESTAMP = '20250102030405';

describe('act plot backup', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2025-01-02T03:04:05.000Z'));
		setFileSystem(new InMemoryFileSystem());
		mockResolveStoryFolder.mockResolvedValue('/story');
		mockGetLineDir.mockResolvedValue(LINE_DIR);
		mockGetActNumber.mockResolvedValue(1);
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('returns null without modifying disk when act-plot.md does not exist', async () => {
		const result = await backupActPlot(story, actLine, 1);

		expect(result).toBeNull();
		expect(await fs.exists(PLOT_PATH)).toBe(false);
		expect(mockLog.info).not.toHaveBeenCalled();
	});

	it('renames act-plot.md to a timestamped backup preserving its contents', async () => {
		await fs.writeTextFileEnsuringDir(PLOT_PATH, 'ORIGINAL PLOT');

		const result = await backupActPlot(story, actLine, 1);

		const expectedBackupPath = `${LINE_DIR}/act-plot-${TIMESTAMP}.md`;
		expect(result).toEqual({ plotPath: PLOT_PATH, backupPath: expectedBackupPath });
		expect(await fs.exists(PLOT_PATH)).toBe(false);
		expect(await fs.readTextFile(expectedBackupPath)).toBe('ORIGINAL PLOT');
		expect(await actPlotExists(story, actLine, 1)).toBe(false);
	});

	it('appends a numeric suffix without overwriting an existing backup from the same second', async () => {
		const firstBackupPath = `${LINE_DIR}/act-plot-${TIMESTAMP}.md`;
		await fs.writeTextFileEnsuringDir(firstBackupPath, 'FIRST BACKUP');
		await fs.writeTextFileEnsuringDir(PLOT_PATH, 'NEW PLOT');

		const result = await backupActPlot(story, actLine, 1);

		const secondBackupPath = `${LINE_DIR}/act-plot-${TIMESTAMP}-2.md`;
		expect(result).toEqual({ plotPath: PLOT_PATH, backupPath: secondBackupPath });
		expect(await fs.readTextFile(firstBackupPath)).toBe('FIRST BACKUP');
		expect(await fs.readTextFile(secondBackupPath)).toBe('NEW PLOT');
		expect(await fs.exists(PLOT_PATH)).toBe(false);
	});

	it('logs and rethrows when fs.rename fails', async () => {
		const failingFs = new InMemoryFileSystem();
		await failingFs.writeTextFileEnsuringDir(PLOT_PATH, 'ORIGINAL PLOT');
		const renameError = new Error('rename failed');
		vi.spyOn(failingFs, 'rename').mockRejectedValue(renameError);
		setFileSystem(failingFs);

		await expect(backupActPlot(story, actLine, 1)).rejects.toThrow('rename failed');

		expect(mockLog.error).toHaveBeenCalledWith('act-plot', expect.stringContaining('Failed to back up'), renameError);
		expect(await fs.exists(PLOT_PATH)).toBe(true);
		expect(await fs.exists(`${LINE_DIR}/act-plot-${TIMESTAMP}.md`)).toBe(false);
	});
});

describe('act plot backup restoration', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		setFileSystem(new InMemoryFileSystem());
	});

	it('moves the backup back to act-plot.md', async () => {
		const backupPath = `${LINE_DIR}/act-plot-${TIMESTAMP}.md`;
		await fs.writeTextFileEnsuringDir(backupPath, 'ORIGINAL PLOT');

		await restoreActPlotBackup({ plotPath: PLOT_PATH, backupPath });

		expect(await fs.exists(PLOT_PATH)).toBe(true);
		expect(await fs.readTextFile(PLOT_PATH)).toBe('ORIGINAL PLOT');
		expect(await fs.exists(backupPath)).toBe(false);
	});

	it('does not overwrite an existing act-plot.md', async () => {
		const backupPath = `${LINE_DIR}/act-plot-${TIMESTAMP}.md`;
		await fs.writeTextFileEnsuringDir(backupPath, 'BACKUP PLOT');
		await fs.writeTextFileEnsuringDir(PLOT_PATH, 'CURRENT PLOT');

		await restoreActPlotBackup({ plotPath: PLOT_PATH, backupPath });

		expect(await fs.readTextFile(PLOT_PATH)).toBe('CURRENT PLOT');
		expect(await fs.readTextFile(backupPath)).toBe('BACKUP PLOT');
	});

	it('logs and swallows errors when restore fails', async () => {
		const failingFs = new InMemoryFileSystem();
		const backupPath = `${LINE_DIR}/act-plot-${TIMESTAMP}.md`;
		await failingFs.writeTextFileEnsuringDir(backupPath, 'BACKUP PLOT');
		const renameError = new Error('restore failed');
		vi.spyOn(failingFs, 'rename').mockRejectedValue(renameError);
		setFileSystem(failingFs);

		await expect(restoreActPlotBackup({ plotPath: PLOT_PATH, backupPath })).resolves.toBeUndefined();

		expect(mockLog.error).toHaveBeenCalledWith('act-plot', expect.stringContaining('Failed to restore'), renameError);
		expect(await fs.exists(backupPath)).toBe(true);
	});
});

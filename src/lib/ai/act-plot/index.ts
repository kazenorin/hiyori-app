import { type ActPlotPhase, generateActPlot } from '#lib/ai/act-plot/act-plot-generator.ts';
import { getLineDir } from '#lib/ai/card-output-path.ts';
import { ensureWorldFile } from '#lib/ai/world-generator/index.ts';
import { resolveStoryFolder } from '#lib/fs/story-folders.ts';
import { fs } from '#lib/fs/file-system.ts';
import { readRequirementsBlock, deleteRequirements } from '#lib/fs/requirements-files.ts';
import type { EnsureActPlotParams } from '#lib/ai/act-plot/types.ts';
import { log } from '#lib/logging/logger.ts';
import * as dbActs from '#lib/db/acts.ts';
import { runRequirementsOperation } from '#lib/features/world-builder/requirements-operation-barrier.svelte.ts';

export type { ActPlotPhase };

export interface ActPlotBackupResult {
	plotPath: string;
	backupPath: string;
}

const ACT_PLOT_FILENAME = 'act-plot.md';
const LOG_TAG = 'act-plot';

async function resolveActPlotLocation(
	story: { id: string; name: string },
	actLine: { actId: string; isMainLine: boolean; id: string },
	actNumber?: number
): Promise<{ lineDir: string; plotPath: string }> {
	const resolvedActNumber = actNumber ?? (await getActNumber(actLine.actId));
	const storyFolder = await resolveStoryFolder(story.id, story.name);
	const lineDir = await getLineDir(storyFolder, resolvedActNumber, actLine.isMainLine, actLine.id);
	return { lineDir, plotPath: `${lineDir}/${ACT_PLOT_FILENAME}` };
}

/**
 * Ensure the act plot file exists (generating it if needed) and load its content.
 */
export async function ensureActPlot(params: EnsureActPlotParams): Promise<string> {
	const story = params.story;
	const actLine = params.actLine;
	const actNumber = params.actNumber ?? (await getActNumber(actLine.actId));
	const worldContent = params.worldContent ?? (await ensureWorldFile(story.id, story.name, params.abortSignal));

	// Load act plot file
	const { lineDir, plotPath } = await resolveActPlotLocation(story, actLine, actNumber);
	const plotExists = await fs.exists(plotPath);
	if (plotExists) {
		return await fs.readTextFile(plotPath);
	} else {
		// Generate act plot if it doesn't exist yet. Hold the Requirements barrier from
		// the sidecar read through deletion so a later save cannot be erased by this run.
		return await runRequirementsOperation(async () => {
			params.onStartGenerate?.();

			const requirements = await readRequirementsBlock(lineDir);

			const result = await generateActPlot({
				storyId: story.id,
				storyName: story.name,
				worldContent,
				requirements,
				actLine,
				actNumber,
				isResumeGame: params.isResumeGame,
				useDetailedContext: params.useDetailedContext,
				onPhaseChange: params.onPhaseChange,
				abortSignal: params.abortSignal,
			});

			params.onGenerationComplete?.();

			// Write output file

			await fs.writeTextFileEnsuringDir(plotPath, result);

			// Requirements are now folded into act-plot.md; drop the transient sidecar.
			if (requirements) {
				await deleteRequirements(lineDir);
			}

			await log.info(LOG_TAG, `Act-plot pipeline complete for actLine: ${actLine.id.slice(-8)} of story: ${story.id}`);

			return result;
		}, true);
	}
}

async function getActNumber(actId: string): Promise<number> {
	return (await dbActs.getActNumber(actId)) ?? 1;
}

/**
 * Check whether the act plot file already exists for the given act line (read-only).
 * No generation. Returns true if `act-plot.md` is present on disk.
 */
export async function actPlotExists(
	story: { id: string; name: string },
	actLine: { actId: string; isMainLine: boolean; id: string },
	actNumber?: number
): Promise<boolean> {
	const { plotPath } = await resolveActPlotLocation(story, actLine, actNumber);
	return await fs.exists(plotPath);
}

/**
 * Read the act plot file for the given act line without generating it (read-only).
 * Returns the file content, or an empty string when `act-plot.md` is absent.
 */
export async function readActPlotIfExists(
	story: { id: string; name: string },
	actLine: { actId: string; isMainLine: boolean; id: string },
	actNumber?: number
): Promise<string> {
	const { plotPath } = await resolveActPlotLocation(story, actLine, actNumber);
	return (await fs.readTextFileIfExists(plotPath)) ?? '';
}

/**
 * Back up an existing act plot by renaming it to a timestamped sibling file.
 * Returns `null` when there is no act plot to back up.
 */
export async function backupActPlot(
	story: { id: string; name: string },
	actLine: { actId: string; isMainLine: boolean; id: string },
	actNumber?: number
): Promise<ActPlotBackupResult | null> {
	const { lineDir, plotPath } = await resolveActPlotLocation(story, actLine, actNumber);
	if (!(await fs.exists(plotPath))) {
		return null;
	}

	const timestamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
	let backupPath = `${lineDir}/act-plot-${timestamp}.md`;
	let suffix = 2;
	while (await fs.exists(backupPath)) {
		backupPath = `${lineDir}/act-plot-${timestamp}-${suffix}.md`;
		suffix++;
	}

	try {
		await fs.rename(plotPath, backupPath);
		await log.info(LOG_TAG, `Backed up ${ACT_PLOT_FILENAME} to ${backupPath}`);
		return { plotPath, backupPath };
	} catch (err) {
		await log.error(LOG_TAG, `Failed to back up ${ACT_PLOT_FILENAME} to ${backupPath}`, err);
		throw err;
	}
}

/**
 * Restore an act plot backup created by `backupActPlot`. Never overwrites an
 * existing act plot and swallows restore errors after logging them.
 */
export async function restoreActPlotBackup(backup: ActPlotBackupResult): Promise<void> {
	try {
		if ((await fs.exists(backup.backupPath)) && !(await fs.exists(backup.plotPath))) {
			await fs.rename(backup.backupPath, backup.plotPath);
		}
	} catch (err) {
		await log.error(LOG_TAG, `Failed to restore ${ACT_PLOT_FILENAME} from ${backup.backupPath}`, err);
	}
}

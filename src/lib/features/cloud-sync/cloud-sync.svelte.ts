import { getSettings, updateSettings } from '#lib/stores/settings.svelte.ts';
import type { Settings } from '#lib/stores/settings.svelte.ts';
import { getAllStories } from '#lib/db/stories.ts';
import { loadStories, orderStories } from '#lib/stores/stories.svelte.ts';
import { createBackendFromSettings } from './backend-factory';
import { syncNow, removeStoryFromCloud, type SyncReport, type SyncProgress } from './sync-engine';
import { AuthError, isAuthError } from './sync-backend';
import { log } from '#lib/logging/logger.ts';

export type CloudSyncStatus = 'unconfigured' | 'idle' | 'syncing' | 'testing' | 'auth-disabled';

let activeOp = $state<'idle' | 'syncing' | 'testing'>('idle');
let authDisabledFingerprint = $state<string | null>(null);
let errorForAuthLock = $state(false);
let lastReport = $state<SyncReport | null>(null);
let lastSyncedAt = $state<number | null>(null);
let errorMessage = $state<string | null>(null);
let syncProgress = $state<SyncProgress | null>(null);

export function getCloudSyncCredentialFingerprint(sync: Settings['cloudSync']): string | null {
	if (!sync?.enabled) return null;
	if (sync.backend === 's3') {
		const c = sync.s3;
		if (!c?.endpoint || !c?.bucket || !c?.accessKeyId || !c?.secretAccessKey) return null;
		return JSON.stringify(['s3', c.endpoint, c.region ?? '', c.bucket, c.prefix ?? '', c.accessKeyId, c.secretAccessKey]);
	}
	const c = sync.webdav;
	if (!c?.url || !c?.username || !c?.password) return null;
	return JSON.stringify(['webdav', c.url, c.username, c.password]);
}

export function isCloudSyncAuthDisabled(): boolean {
	const fp = getCloudSyncCredentialFingerprint(getSettings().cloudSync);
	return fp !== null && authDisabledFingerprint === fp;
}

export function getCloudSyncStatus(): CloudSyncStatus {
	if (activeOp !== 'idle') return activeOp;
	const fp = getCloudSyncCredentialFingerprint(getSettings().cloudSync);
	if (!fp) return 'unconfigured';
	return authDisabledFingerprint === fp ? 'auth-disabled' : 'idle';
}
export function getLastSyncReport(): SyncReport | null {
	return lastReport;
}
export function getLastSyncedAt(): number | null {
	return lastSyncedAt;
}
export function getCloudSyncError(): string | null {
	if (errorForAuthLock && !isCloudSyncAuthDisabled()) return null;
	return errorMessage;
}
export function getSyncProgress(): SyncProgress | null {
	return syncProgress;
}

export function resetCloudSyncState(): void {
	activeOp = 'idle';
	authDisabledFingerprint = null;
	errorForAuthLock = false;
	lastReport = null;
	lastSyncedAt = null;
	errorMessage = null;
	syncProgress = null;
}

async function preservePreSyncStoryOrder(preSyncOrder: string[]): Promise<void> {
	try {
		const postSyncStories = await getAllStories();
		if (!postSyncStories.some((s) => !preSyncOrder.includes(s.id))) return;
		const currentOrder = getSettings().storySortOrder ?? [];
		const alreadyIdentical = currentOrder.length === preSyncOrder.length && currentOrder.every((id, i) => id === preSyncOrder[i]);
		if (!alreadyIdentical) {
			await updateSettings({ storySortOrder: preSyncOrder });
		}
		await loadStories();
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		await log.warn('cloud-sync', `Failed to preserve pre-sync story order: ${message}`);
	}
}

export async function testCloudSyncConnection(): Promise<boolean> {
	const currentSettings = getSettings();
	const requestFp = getCloudSyncCredentialFingerprint(currentSettings.cloudSync);
	const backend = createBackendFromSettings(currentSettings);
	if (activeOp !== 'idle' || isCloudSyncAuthDisabled() || !backend || !requestFp) return false;
	authDisabledFingerprint = null;
	errorMessage = null;
	errorForAuthLock = false;
	activeOp = 'testing';
	try {
		await backend.testConnection();
		return true;
	} catch (err) {
		errorMessage = String(err instanceof Error ? err.message : err);
		if (isAuthError(err)) {
			authDisabledFingerprint = requestFp;
			errorForAuthLock = true;
		}
		await log.warn('cloud-sync', `Connection test failed: ${errorMessage}`);
		return false;
	} finally {
		activeOp = 'idle';
	}
}

export async function runCloudSync(): Promise<void> {
	const currentSettings = getSettings();
	const requestFp = getCloudSyncCredentialFingerprint(currentSettings.cloudSync);
	const backend = createBackendFromSettings(currentSettings);
	if (activeOp !== 'idle' || isCloudSyncAuthDisabled() || !backend || !requestFp) return;
	authDisabledFingerprint = null;
	errorMessage = null;
	errorForAuthLock = false;
	activeOp = 'syncing';
	syncProgress = { total: 0, done: 0, current: '' };
	let preSyncOrder: string[] = [];
	try {
		preSyncOrder = orderStories(await getAllStories(), currentSettings.storySortOrder ?? []).map((s) => s.id);
		const report = await syncNow(backend, {
			excludedStoryIds: currentSettings.cloudSync?.excludedStories?.map((s) => s.id),
			onProgress: (progress) => (syncProgress = progress),
		});
		if (preSyncOrder.length > 0) {
			await preservePreSyncStoryOrder(preSyncOrder);
		}
		lastReport = report;
		lastSyncedAt = Date.now();
		if (lastReport.errors.length > 0) {
			errorMessage = lastReport.errors.join('\n');
			await log.warn('cloud-sync', `Sync completed with errors: ${errorMessage}`);
		}
	} catch (err) {
		errorMessage = String(err instanceof Error ? err.message : err);
		if (isAuthError(err)) {
			authDisabledFingerprint = requestFp;
			errorForAuthLock = true;
		}
		if (preSyncOrder.length > 0) {
			await preservePreSyncStoryOrder(preSyncOrder);
		}
		await log.error('cloud-sync', `Sync failed: ${errorMessage}`);
	} finally {
		syncProgress = null;
		activeOp = 'idle';
	}
}

export async function removeStoryFromCloudById(storyId: string): Promise<void> {
	if (isCloudSyncAuthDisabled()) {
		throw new AuthError(errorMessage ?? 'Cloud sync is disabled until credentials are updated.');
	}
	const currentSettings = getSettings();
	const requestFp = getCloudSyncCredentialFingerprint(currentSettings.cloudSync);
	const backend = createBackendFromSettings(currentSettings);
	if (!backend) return;
	try {
		await removeStoryFromCloud(backend, storyId);
	} catch (err) {
		if (isAuthError(err)) {
			const msg = String(err instanceof Error ? err.message : err);
			if (requestFp && getCloudSyncCredentialFingerprint(getSettings().cloudSync) === requestFp) {
				authDisabledFingerprint = requestFp;
				errorForAuthLock = true;
				errorMessage = msg;
			}
			await log.warn('cloud-sync', `Cloud removal failed: ${msg}`);
		}
		throw err;
	}
}

/**
 * Persistently exclude a story from future syncs (e.g. after deleting it with
 * "also remove from cloud") so another device pushing it won't resurrect it here.
 */
export async function excludeStoryFromSync(storyId: string, storyName: string): Promise<void> {
	const sync = getSettings().cloudSync;
	if (!sync || sync.excludedStories?.some((s) => s.id === storyId)) return;
	await updateSettings({
		cloudSync: {
			...sync,
			excludedStories: [...(sync.excludedStories ?? []), { id: storyId, name: storyName }],
		},
	});
}

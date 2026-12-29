import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Settings } from '#lib/stores/settings.svelte.ts';
import type { Story } from '#lib/db/stories.ts';

const hoisted = vi.hoisted(() => ({
	settings: { cloudSync: undefined } as Settings,
	stories: [] as Story[],
	loadStories: vi.fn(async () => {}),
	backend: {
		testConnection: vi.fn(),
		list: vi.fn(),
		upload: vi.fn(),
		download: vi.fn(),
		delete: vi.fn(),
	},
	engine: {
		syncNow: vi.fn(),
		removeStoryFromCloud: vi.fn(),
	},
}));

vi.mock('#lib/stores/settings.svelte.ts', () => ({
	getSettings: () => hoisted.settings,
	updateSettings: vi.fn(async (partial: Record<string, unknown>) => {
		hoisted.settings = { ...hoisted.settings, ...partial };
	}),
}));

vi.mock('#lib/db/stories.ts', () => ({
	getAllStories: vi.fn(async () => [...hoisted.stories]),
}));

vi.mock('#lib/stores/stories.svelte.ts', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/stores/stories.svelte.ts')>();
	return {
		...actual,
		loadStories: hoisted.loadStories,
	};
});

vi.mock('#lib/logging/logger.ts', () => ({
	log: {
		info: vi.fn(async () => {}),
		warn: vi.fn(async () => {}),
		error: vi.fn(async () => {}),
		debug: vi.fn(async () => {}),
	},
}));

vi.mock('#lib/features/cloud-sync/s3-backend.ts', () => ({
	S3Backend: class {
		testConnection = hoisted.backend.testConnection;
		list = hoisted.backend.list;
		upload = hoisted.backend.upload;
		download = hoisted.backend.download;
		delete = hoisted.backend.delete;
	},
}));

vi.mock('#lib/features/cloud-sync/webdav-backend.ts', () => ({
	WebDavBackend: class {
		testConnection = hoisted.backend.testConnection;
		list = hoisted.backend.list;
		upload = hoisted.backend.upload;
		download = hoisted.backend.download;
		delete = hoisted.backend.delete;
	},
}));

vi.mock('#lib/features/cloud-sync/sync-engine.ts', () => ({
	syncNow: hoisted.engine.syncNow,
	removeStoryFromCloud: hoisted.engine.removeStoryFromCloud,
}));

import { updateSettings } from '#lib/stores/settings.svelte.ts';
import { AuthError } from '#lib/features/cloud-sync/sync-backend.ts';
import {
	getCloudSyncCredentialFingerprint,
	getCloudSyncError,
	getCloudSyncStatus,
	getLastSyncedAt,
	isCloudSyncAuthDisabled,
	removeStoryFromCloudById,
	resetCloudSyncState,
	runCloudSync,
	testCloudSyncConnection,
} from '#lib/features/cloud-sync/cloud-sync.svelte.ts';

const S3 = {
	endpoint: 'https://s3.example.com',
	region: 'auto',
	bucket: 'hiyori',
	prefix: 'sync',
	accessKeyId: 'AKID',
	secretAccessKey: 'SECRET',
};
const WEBDAV = { url: 'https://dav.example.com/hiyori', username: 'user', password: 'app-password' };

function cloudSync(overrides: Partial<NonNullable<Settings['cloudSync']>> = {}): NonNullable<Settings['cloudSync']> {
	return {
		enabled: true,
		backend: 's3',
		s3: { ...S3 },
		webdav: { ...WEBDAV },
		...overrides,
	};
}

function makeStory(id: string, updatedAt: number): Story {
	return { id, name: id, locale: 'en', createdAt: 0, updatedAt };
}

function settingsWithOrder(storySortOrder: string[]): Settings {
	return { cloudSync: cloudSync(), storySortOrder } as Settings;
}

async function setCloudSync(overrides: Partial<NonNullable<Settings['cloudSync']>>): Promise<void> {
	await updateSettings({
		cloudSync: { ...(hoisted.settings.cloudSync ?? cloudSync()), ...overrides },
	});
}

async function lockS3(): Promise<void> {
	hoisted.backend.testConnection.mockRejectedValueOnce(new AuthError('invalid access key', { status: 403 }));
	expect(await testCloudSyncConnection()).toBe(false);
	expect(isCloudSyncAuthDisabled()).toBe(true);
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

describe('cloud sync credential fingerprint', () => {
	it('returns null when disabled or required fields are missing', () => {
		expect(getCloudSyncCredentialFingerprint(undefined)).toBeNull();
		expect(getCloudSyncCredentialFingerprint(cloudSync({ enabled: false }))).toBeNull();
		for (const field of ['endpoint', 'bucket', 'accessKeyId', 'secretAccessKey'] as const) {
			expect(getCloudSyncCredentialFingerprint(cloudSync({ s3: { ...S3, [field]: '' } }))).toBeNull();
		}
		expect(getCloudSyncCredentialFingerprint(cloudSync({ backend: 'webdav', webdav: { ...WEBDAV, url: '' } }))).toBeNull();
		expect(getCloudSyncCredentialFingerprint(cloudSync({ backend: 'webdav', webdav: { ...WEBDAV, username: '' } }))).toBeNull();
		expect(getCloudSyncCredentialFingerprint(cloudSync({ backend: 'webdav', webdav: { ...WEBDAV, password: '' } }))).toBeNull();
	});

	it('ignores non-credential fields', () => {
		const base = getCloudSyncCredentialFingerprint(cloudSync());
		expect(
			getCloudSyncCredentialFingerprint(
				cloudSync({ excludedStories: [{ id: 's1', name: 'One' }], corsBypassEnabled: true, wispProxyUrl: 'ws://x' })
			)
		).toBe(base);
	});
});

describe('cloud sync auth lockout state', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		resetCloudSyncState();
		hoisted.settings = { cloudSync: cloudSync() } as Settings;
		hoisted.stories = [];
		hoisted.backend.testConnection.mockResolvedValue(undefined);
		hoisted.engine.syncNow.mockResolvedValue({ entries: [], errors: [] });
		hoisted.engine.removeStoryFromCloud.mockResolvedValue(undefined);
	});

	it('reports idle when configured and unconfigured when missing credentials', () => {
		expect(getCloudSyncStatus()).toBe('idle');
		hoisted.settings = { cloudSync: cloudSync({ enabled: false }) } as Settings;
		expect(getCloudSyncStatus()).toBe('unconfigured');
	});

	it('test connection auth failure disables sync and blocks all subsequent actions', async () => {
		hoisted.backend.testConnection.mockRejectedValueOnce(new AuthError('invalid access key', { status: 403 }));

		expect(await testCloudSyncConnection()).toBe(false);
		expect(isCloudSyncAuthDisabled()).toBe(true);
		expect(getCloudSyncStatus()).toBe('auth-disabled');
		expect(getCloudSyncError()).toContain('invalid access key');

		expect(await testCloudSyncConnection()).toBe(false);
		expect(hoisted.backend.testConnection).toHaveBeenCalledTimes(1);

		await runCloudSync();
		expect(hoisted.engine.syncNow).not.toHaveBeenCalled();

		await expect(removeStoryFromCloudById('s1')).rejects.toBeInstanceOf(AuthError);
		expect(hoisted.engine.removeStoryFromCloud).not.toHaveBeenCalled();
	});

	it('successful test connection returns true and clears previous errors', async () => {
		hoisted.backend.testConnection.mockRejectedValueOnce(new Error('HTTP 500'));
		expect(await testCloudSyncConnection()).toBe(false);
		expect(getCloudSyncError()).toContain('HTTP 500');

		expect(await testCloudSyncConnection()).toBe(true);
		expect(getCloudSyncError()).toBeNull();
		expect(getCloudSyncStatus()).toBe('idle');
	});

	it('sync auth failure disables sync, keeps lastSyncedAt, and blocks future runs', async () => {
		hoisted.engine.syncNow.mockResolvedValueOnce({ entries: [], errors: [] });
		await runCloudSync();
		const syncedAt = getLastSyncedAt();
		expect(syncedAt).not.toBeNull();

		hoisted.engine.syncNow.mockRejectedValueOnce(new AuthError('push denied', { status: 403 }));
		await runCloudSync();

		expect(isCloudSyncAuthDisabled()).toBe(true);
		expect(getCloudSyncStatus()).toBe('auth-disabled');
		expect(getCloudSyncError()).toContain('push denied');
		expect(getLastSyncedAt()).toBe(syncedAt);

		await runCloudSync();
		expect(hoisted.engine.syncNow).toHaveBeenCalledTimes(2);
	});

	it('non-auth failures do not disable sync and allow immediate retry', async () => {
		hoisted.backend.testConnection.mockRejectedValueOnce(new Error('HTTP 500'));
		expect(await testCloudSyncConnection()).toBe(false);
		expect(isCloudSyncAuthDisabled()).toBe(false);
		expect(getCloudSyncStatus()).toBe('idle');

		expect(await testCloudSyncConnection()).toBe(true);
		expect(hoisted.backend.testConnection).toHaveBeenCalledTimes(2);

		hoisted.engine.syncNow.mockRejectedValueOnce(new Error('network down'));
		await runCloudSync();
		expect(isCloudSyncAuthDisabled()).toBe(false);
		expect(getCloudSyncStatus()).toBe('idle');
		expect(getCloudSyncError()).toContain('network down');

		await runCloudSync();
		expect(hoisted.engine.syncNow).toHaveBeenCalledTimes(2);
		expect(getCloudSyncError()).toBeNull();
	});

	it('test connection auth failure during one op blocks concurrent sync', async () => {
		const pending = deferred<void>();
		hoisted.backend.testConnection.mockReturnValueOnce(pending.promise);
		const testPromise = testCloudSyncConnection();
		expect(getCloudSyncStatus()).toBe('testing');

		await runCloudSync();
		expect(hoisted.engine.syncNow).not.toHaveBeenCalled();

		pending.reject(new AuthError('denied', { status: 401 }));
		expect(await testPromise).toBe(false);
		expect(getCloudSyncStatus()).toBe('auth-disabled');
	});

	it.each([
		{ field: 'endpoint', patch: { endpoint: 'https://other.example.com' } },
		{ field: 'region', patch: { region: 'us-east-1' } },
		{ field: 'bucket', patch: { bucket: 'other-bucket' } },
		{ field: 'prefix', patch: { prefix: 'other' } },
		{ field: 'accessKeyId', patch: { accessKeyId: 'NEW-AKID' } },
		{ field: 'secretAccessKey', patch: { secretAccessKey: 'NEW-SECRET' } },
	])('editing S3 $field clears the lockout and re-enables actions', async ({ patch }) => {
		await lockS3();
		const before = hoisted.backend.testConnection.mock.calls.length;

		await updateSettings({ cloudSync: { ...cloudSync(), s3: { ...S3, ...patch } } });

		expect(isCloudSyncAuthDisabled()).toBe(false);
		expect(getCloudSyncStatus()).toBe('idle');
		expect(getCloudSyncError()).toBeNull();
		expect(await testCloudSyncConnection()).toBe(true);
		expect(hoisted.backend.testConnection).toHaveBeenCalledTimes(before + 1);
	});

	it.each([
		{ field: 'url', patch: { url: 'https://other.example.com/dav' } },
		{ field: 'username', patch: { username: 'other-user' } },
		{ field: 'password', patch: { password: 'other-password' } },
	])('editing WebDAV $field clears the lockout and re-enables actions', async ({ patch }) => {
		hoisted.settings = { cloudSync: cloudSync({ backend: 'webdav' }) } as Settings;
		hoisted.backend.testConnection.mockRejectedValueOnce(new AuthError('unauthorized', { status: 401 }));
		expect(await testCloudSyncConnection()).toBe(false);
		expect(isCloudSyncAuthDisabled()).toBe(true);

		await setCloudSync({ webdav: { ...WEBDAV, ...patch } });

		expect(isCloudSyncAuthDisabled()).toBe(false);
		expect(getCloudSyncStatus()).toBe('idle');
		expect(getCloudSyncError()).toBeNull();
		expect(await testCloudSyncConnection()).toBe(true);
		expect(hoisted.backend.testConnection).toHaveBeenCalledTimes(2);
	});

	it('switching backend clears the lockout', async () => {
		await lockS3();
		await setCloudSync({ backend: 'webdav' });
		expect(isCloudSyncAuthDisabled()).toBe(false);
		expect(getCloudSyncStatus()).toBe('idle');
		expect(getCloudSyncError()).toBeNull();
	});

	it('non-credential changes and enabled off/on keep the lockout', async () => {
		await lockS3();

		await setCloudSync({ excludedStories: [{ id: 's1', name: 'One' }] });
		expect(isCloudSyncAuthDisabled()).toBe(true);
		await setCloudSync({ corsBypassEnabled: true });
		expect(isCloudSyncAuthDisabled()).toBe(true);
		await setCloudSync({ wispProxyUrl: 'ws://localhost:6001' });
		expect(isCloudSyncAuthDisabled()).toBe(true);
		expect(getCloudSyncStatus()).toBe('auth-disabled');

		await setCloudSync({ enabled: false });
		expect(getCloudSyncStatus()).toBe('unconfigured');
		await setCloudSync({ enabled: true });
		expect(isCloudSyncAuthDisabled()).toBe(true);
		expect(getCloudSyncStatus()).toBe('auth-disabled');
	});

	it('credential change during an in-flight test failure does not lock out the new credentials', async () => {
		const pending = deferred<void>();
		hoisted.backend.testConnection.mockReturnValueOnce(pending.promise);
		const testPromise = testCloudSyncConnection();

		await updateSettings({ cloudSync: { ...cloudSync(), s3: { ...S3, accessKeyId: 'NEW-AKID' } } });
		pending.reject(new AuthError('old creds denied', { status: 403 }));

		expect(await testPromise).toBe(false);
		expect(isCloudSyncAuthDisabled()).toBe(false);
		expect(getCloudSyncStatus()).toBe('idle');
		expect(getCloudSyncError()).toBeNull();
		expect(await testCloudSyncConnection()).toBe(true);
		expect(hoisted.backend.testConnection).toHaveBeenCalledTimes(2);
	});

	it('credential change during an in-flight sync failure does not lock out the new credentials', async () => {
		const pending = deferred<never>();
		hoisted.engine.syncNow.mockReturnValueOnce(pending.promise);
		const syncPromise = runCloudSync();

		await updateSettings({ cloudSync: { ...cloudSync(), s3: { ...S3, secretAccessKey: 'NEW-SECRET' } } });
		pending.reject(new AuthError('old creds denied', { status: 403 }));
		await syncPromise;

		expect(isCloudSyncAuthDisabled()).toBe(false);
		expect(getCloudSyncStatus()).toBe('idle');
		expect(getCloudSyncError()).toBeNull();
		hoisted.engine.syncNow.mockResolvedValueOnce({ entries: [], errors: [] });
		await runCloudSync();
		expect(hoisted.engine.syncNow).toHaveBeenCalledTimes(2);
	});

	it('removeStoryFromCloudById trips lockout on live AuthError and blocks repeats', async () => {
		hoisted.engine.removeStoryFromCloud.mockRejectedValueOnce(new AuthError('delete denied', { status: 403 }));

		await expect(removeStoryFromCloudById('s1')).rejects.toBeInstanceOf(AuthError);
		expect(isCloudSyncAuthDisabled()).toBe(true);
		expect(getCloudSyncStatus()).toBe('auth-disabled');
		expect(getCloudSyncError()).toContain('delete denied');

		await expect(removeStoryFromCloudById('s1')).rejects.toBeInstanceOf(AuthError);
		expect(hoisted.engine.removeStoryFromCloud).toHaveBeenCalledTimes(1);
	});

	it('removeStoryFromCloudById non-auth failure does not lock sync', async () => {
		hoisted.engine.removeStoryFromCloud.mockRejectedValueOnce(new Error('network down'));
		await expect(removeStoryFromCloudById('s1')).rejects.toThrow('network down');
		expect(isCloudSyncAuthDisabled()).toBe(false);
		expect(getCloudSyncStatus()).toBe('idle');
	});

	it('stale in-flight removeStoryFromCloudById AuthError does not clobber newer error after credential change', async () => {
		const pendingRemove = deferred<void>();
		hoisted.engine.removeStoryFromCloud.mockReturnValueOnce(pendingRemove.promise);
		const removePromise = removeStoryFromCloudById('s1');

		await updateSettings({ cloudSync: { ...cloudSync(), s3: { ...S3, accessKeyId: 'NEW-AKID' } } });
		hoisted.backend.testConnection.mockRejectedValueOnce(new Error('network timeout'));
		expect(await testCloudSyncConnection()).toBe(false);
		expect(getCloudSyncError()).toBe('network timeout');

		pendingRemove.reject(new AuthError('stale creds denied', { status: 403 }));
		await expect(removePromise).rejects.toBeInstanceOf(AuthError);

		expect(isCloudSyncAuthDisabled()).toBe(false);
		expect(getCloudSyncStatus()).toBe('idle');
		expect(getCloudSyncError()).toBe('network timeout');
	});
});

describe('cloud sync story order preservation', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		resetCloudSyncState();
		hoisted.settings = { cloudSync: cloudSync() } as Settings;
		hoisted.stories = [];
		hoisted.backend.testConnection.mockResolvedValue(undefined);
		hoisted.engine.syncNow.mockResolvedValue({ entries: [], errors: [] });
		hoisted.engine.removeStoryFromCloud.mockResolvedValue(undefined);
	});

	it('leaves storySortOrder untouched when sync adds no new stories', async () => {
		hoisted.settings = settingsWithOrder(['a']);
		hoisted.stories = [makeStory('b', 200), makeStory('a', 100)];
		hoisted.engine.syncNow.mockImplementationOnce(async () => {
			hoisted.stories = [makeStory('b', 250), makeStory('a', 200)];
			return { entries: [{ storyId: 'b', storyName: 'b', action: 'merged' }], errors: [] };
		});

		await runCloudSync();

		expect(updateSettings).not.toHaveBeenCalled();
		expect(hoisted.loadStories).not.toHaveBeenCalled();
		expect(hoisted.settings.storySortOrder).toEqual(['a']);
	});

	it('leaves storySortOrder untouched on a fresh device pulling multiple new stories', async () => {
		hoisted.settings = settingsWithOrder([]);
		hoisted.engine.syncNow.mockImplementationOnce(async () => {
			hoisted.stories = [makeStory('new-b', 300), makeStory('new-a', 200)];
			return {
				entries: [
					{ storyId: 'new-b', storyName: 'new-b', action: 'pulled-new' },
					{ storyId: 'new-a', storyName: 'new-a', action: 'pulled-new' },
				],
				errors: [],
			};
		});

		await runCloudSync();

		expect(updateSettings).not.toHaveBeenCalled();
		expect(hoisted.loadStories).not.toHaveBeenCalled();
		expect(hoisted.settings.storySortOrder).toEqual([]);
	});

	it('sets storySortOrder to pre-sync updated_at DESC order when a new story is pulled', async () => {
		hoisted.settings = settingsWithOrder([]);
		hoisted.stories = [makeStory('b', 200), makeStory('a', 100)];
		hoisted.engine.syncNow.mockImplementationOnce(async () => {
			hoisted.stories = [makeStory('new', 300), makeStory('b', 200), makeStory('a', 100)];
			return { entries: [{ storyId: 'new', storyName: 'new', action: 'pulled-new' }], errors: [] };
		});

		await runCloudSync();

		expect(updateSettings).toHaveBeenCalledTimes(1);
		expect(updateSettings).toHaveBeenCalledWith({ storySortOrder: ['b', 'a'] });
		expect(hoisted.settings.storySortOrder).toEqual(['b', 'a']);
		expect(hoisted.loadStories).toHaveBeenCalledTimes(1);
	});

	it('sets full pre-sync visible order when storySortOrder is partial and a new story is pulled', async () => {
		hoisted.settings = settingsWithOrder(['b', 'a']);
		hoisted.stories = [makeStory('unlisted', 300), makeStory('a', 100), makeStory('b', 200)];
		hoisted.engine.syncNow.mockImplementationOnce(async () => {
			hoisted.stories = [makeStory('new', 400), ...hoisted.stories];
			return { entries: [{ storyId: 'new', storyName: 'new', action: 'pulled-new' }], errors: [] };
		});

		await runCloudSync();

		expect(updateSettings).toHaveBeenCalledWith({ storySortOrder: ['unlisted', 'b', 'a'] });
		expect(hoisted.settings.storySortOrder).toEqual(['unlisted', 'b', 'a']);
		expect(hoisted.loadStories).toHaveBeenCalledTimes(1);
	});

	it('skips redundant updateSettings when storySortOrder already matches preSyncOrder', async () => {
		hoisted.settings = settingsWithOrder(['b', 'a']);
		hoisted.stories = [makeStory('b', 200), makeStory('a', 100)];
		hoisted.engine.syncNow.mockImplementationOnce(async () => {
			hoisted.stories = [makeStory('new', 300), ...hoisted.stories];
			return { entries: [{ storyId: 'new', storyName: 'new', action: 'pulled-new' }], errors: [] };
		});

		await runCloudSync();

		expect(updateSettings).not.toHaveBeenCalled();
		expect(hoisted.loadStories).toHaveBeenCalledTimes(1);
	});

	it('leaves storySortOrder untouched when all new story pulls fail', async () => {
		hoisted.settings = settingsWithOrder(['b', 'a']);
		hoisted.stories = [makeStory('b', 200), makeStory('a', 100)];
		hoisted.engine.syncNow.mockResolvedValueOnce({
			entries: [],
			errors: ['Pull failed for "New": network error'],
		});

		await runCloudSync();

		expect(updateSettings).not.toHaveBeenCalled();
		expect(hoisted.loadStories).not.toHaveBeenCalled();
		expect(hoisted.settings.storySortOrder).toEqual(['b', 'a']);
		expect(getCloudSyncError()).toContain('Pull failed for "New"');
	});

	it('preserves pre-sync order when a partial pull ends with report errors', async () => {
		hoisted.settings = settingsWithOrder([]);
		hoisted.stories = [makeStory('b', 200), makeStory('a', 100)];
		hoisted.engine.syncNow.mockImplementationOnce(async () => {
			hoisted.stories = [makeStory('pulled', 300), ...hoisted.stories];
			return {
				entries: [{ storyId: 'pulled', storyName: 'pulled', action: 'pulled-new' }],
				errors: ['Pull failed for "Other": network error'],
			};
		});

		await runCloudSync();

		expect(updateSettings).toHaveBeenCalledWith({ storySortOrder: ['b', 'a'] });
		expect(hoisted.settings.storySortOrder).toEqual(['b', 'a']);
		expect(hoisted.loadStories).toHaveBeenCalledTimes(1);
		expect(getCloudSyncError()).toContain('Pull failed for "Other"');
		expect(isCloudSyncAuthDisabled()).toBe(false);
	});

	it('preserves pre-sync order when a partial pull throws AuthError', async () => {
		hoisted.settings = settingsWithOrder([]);
		hoisted.stories = [makeStory('b', 200), makeStory('a', 100)];
		hoisted.engine.syncNow.mockImplementationOnce(async () => {
			hoisted.stories = [makeStory('pulled', 300), ...hoisted.stories];
			throw new AuthError('pull denied', { status: 403 });
		});

		await runCloudSync();

		expect(updateSettings).toHaveBeenCalledWith({ storySortOrder: ['b', 'a'] });
		expect(hoisted.settings.storySortOrder).toEqual(['b', 'a']);
		expect(hoisted.loadStories).toHaveBeenCalledTimes(1);
		expect(isCloudSyncAuthDisabled()).toBe(true);
		expect(getCloudSyncStatus()).toBe('auth-disabled');
		expect(getCloudSyncError()).toContain('pull denied');
		expect(getLastSyncedAt()).toBeNull();
	});

	it('does not mask sync errors when story order preservation fails', async () => {
		hoisted.settings = settingsWithOrder([]);
		hoisted.stories = [makeStory('b', 200), makeStory('a', 100)];
		hoisted.loadStories.mockRejectedValueOnce(new Error('load failed'));
		hoisted.engine.syncNow.mockImplementationOnce(async () => {
			hoisted.stories = [makeStory('pulled', 300), ...hoisted.stories];
			return { entries: [], errors: ['Pull failed for "Other": network error'] };
		});

		await runCloudSync();

		expect(getCloudSyncError()).toContain('Pull failed for "Other"');
		expect(getCloudSyncStatus()).toBe('idle');
	});
});

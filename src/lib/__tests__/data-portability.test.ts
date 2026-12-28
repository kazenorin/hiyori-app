import { describe, it, expect, vi, beforeEach } from 'vitest';
import JSZip from 'jszip';
import { InMemoryFileSystem } from '#lib/fs/file-system-in-memory.ts';
import { setFileSystem } from '#lib/fs/file-system.ts';

vi.mock('@tauri-apps/api/core', () => ({
	invoke: vi.fn(async () => {}),
}));

vi.mock('#lib/logging/logger.ts', () => ({
	log: {
		info: vi.fn(async () => {}),
		error: vi.fn(async () => {}),
		warn: vi.fn(async () => {}),
		debug: vi.fn(async () => {}),
	},
	fileLog: vi.fn(async () => {}),
	setLogLevel: vi.fn(),
}));

let uuidCounter = 0;
vi.mock('uuid', () => ({
	v4: () => `test-uuid-${++uuidCounter}`,
}));

import { exportConfigData, importConfigData } from '#lib/db/data-portability.ts';
import * as settingsMod from '#lib/stores/settings.svelte.ts';

const STORAGE_KEY = 'hiyori-settings';

describe('data portability — configuration', () => {
	let memfs: InMemoryFileSystem;

	beforeEach(async () => {
		vi.clearAllMocks();
		uuidCounter = 0;
		memfs = new InMemoryFileSystem();
		memfs.clear();
		setFileSystem(memfs);
		localStorage.clear();
		await settingsMod.resetConfiguration();
	});

	it('round-trips providers, catalog models, role settings, and role profiles', async () => {
		settingsMod.addCatalogProvider({
			catalogId: 'openrouter',
			displayName: 'OpenRouter',
			apiKey: 'sk-catalog',
			baseURL: 'https://openrouter.ai/api/v1',
			corsBypassEnabled: true,
			wispProxyUrl: 'wss://proxy.example/ws',
			enabledModels: [
				{
					id: 'cat-model-1',
					modelId: 'anthropic/claude-3.5',
					providerType: 'openrouter',
					apiType: 'chat-completions',
					baseURL: 'https://openrouter.ai/api/v1/custom',
					snapshot: {
						name: 'Claude 3.5',
						reasoning: true,
						tool_call: true,
						attachment: true,
						context: 200000,
						status: 'beta',
					},
					callSettings: { temperature: 0.35, topP: 0.9 },
					reasoningToggle: 'on',
					reasoningBudget: 2048,
				},
			],
		});
		const custom = settingsMod.addProviderConfig({
			name: 'Custom Local',
			provider: 'openai-compatible',
			apiType: 'chat-completions',
			baseURL: 'http://localhost:1234/v1',
			model: 'local-llm',
			apiKey: 'sk-custom',
			corsBypassEnabled: true,
			wispProxyUrl: 'ws://localhost:7777',
			callSettings: { temperature: 0.6, reasoning: 'high' },
		});
		settingsMod.assignRole('main', 'cat-model-1');
		settingsMod.assignRole('fast', custom.id);
		settingsMod.setRoleCallSettings('main', { temperature: 0.9, reasoning: 'high' });
		settingsMod.setRoleCallSettings('writer', {
			temperature: 0.2,
			topP: 0.8,
			reasoning: 'low',
		});
		await settingsMod.updateSettings({
			minorTaskAgentProviderRole: custom.id,
			plotPlannerEnabled: false,
			plotPlannerProviderRole: 'fast',
			defaultPlotMode: 'guidance',
			reevaluationFrequency: 13,
			reviewerEnabled: false,
			reviewerProviderRole: 'main',
			reviewerMode: 'quick',
			writerProviderRole: 'fast',
			editorProviderRole: custom.id,
			gameMasterProviderRole: 'main',
			summarizerProviderRole: custom.id,
			memoryProviderRole: 'fast',
			embeddingProviderRole: 'main',
		});
		const profile = settingsMod.createRoleProfile('Round Trip Profile');

		const before = {
			catalogProviders: JSON.parse(JSON.stringify(settingsMod.settings.catalogProviders)),
			providers: JSON.parse(JSON.stringify(settingsMod.settings.providers)),
			roleAssignments: { ...settingsMod.settings.roleAssignments },
			roleCallSettings: JSON.parse(JSON.stringify(settingsMod.settings.roleCallSettings)),
			roleProfiles: JSON.parse(JSON.stringify(settingsMod.settings.roleProfiles)),
			activeRoleProfileId: settingsMod.settings.activeRoleProfileId,
		};

		const zipData = await exportConfigData();
		await settingsMod.resetConfiguration();
		expect(settingsMod.settings.catalogProviders).toEqual([]);
		expect(settingsMod.settings.providers).toEqual([]);
		expect(settingsMod.settings.roleProfiles).toEqual([]);
		expect(settingsMod.settings.activeRoleProfileId).toBeNull();
		expect(settingsMod.settings.roleAssignments).toEqual({});
		expect(settingsMod.settings.roleCallSettings).toEqual({});

		const zip = await JSZip.loadAsync(zipData);
		const settingsFile = zip.file('user-data/config/settings.json');
		expect(settingsFile).toBeTruthy();
		const exported = JSON.parse(await settingsFile!.async('string'));
		expect(exported.catalogProviders[0].apiKey).toBe('sk-catalog');

		await importConfigData(zipData);

		expect(JSON.parse(JSON.stringify(settingsMod.settings.catalogProviders))).toEqual(before.catalogProviders);
		expect(JSON.parse(JSON.stringify(settingsMod.settings.providers))).toEqual(before.providers);
		expect(settingsMod.settings.roleAssignments).toEqual(before.roleAssignments);
		expect(JSON.parse(JSON.stringify(settingsMod.settings.roleCallSettings))).toEqual(before.roleCallSettings);
		expect(JSON.parse(JSON.stringify(settingsMod.settings.roleProfiles))).toEqual(before.roleProfiles);
		expect(settingsMod.settings.activeRoleProfileId).toBe(profile.id);
		expect(settingsMod.settings.activeRoleProfileId).toBe(before.activeRoleProfileId);

		const restoredCatalog = settingsMod.settings.catalogProviders[0];
		expect(restoredCatalog.apiKey).toBe('sk-catalog');
		expect(restoredCatalog.baseURL).toBe('https://openrouter.ai/api/v1');
		expect(restoredCatalog.corsBypassEnabled).toBe(true);
		expect(restoredCatalog.wispProxyUrl).toBe('wss://proxy.example/ws');
		const restoredModel = restoredCatalog.enabledModels[0];
		expect(restoredModel.snapshot).toEqual({
			name: 'Claude 3.5',
			reasoning: true,
			tool_call: true,
			attachment: true,
			context: 200000,
			status: 'beta',
		});
		expect(restoredModel.callSettings).toEqual({ temperature: 0.35, topP: 0.9 });
		expect(restoredModel.reasoningToggle).toBe('on');
		expect(restoredModel.reasoningBudget).toBe(2048);

		const restoredProvider = settingsMod.settings.providers[0];
		expect(restoredProvider.apiKey).toBe('sk-custom');
		expect(restoredProvider.apiType).toBe('chat-completions');
		expect(restoredProvider.callSettings).toEqual({ temperature: 0.6, reasoning: 'high' });
		expect(restoredProvider.corsBypassEnabled).toBe(true);
		expect(restoredProvider.wispProxyUrl).toBe('ws://localhost:7777');

		expect(settingsMod.settings.minorTaskAgentProviderRole).toBe(custom.id);
		expect(settingsMod.settings.plotPlannerEnabled).toBe(false);
		expect(settingsMod.settings.plotPlannerProviderRole).toBe('fast');
		expect(settingsMod.settings.defaultPlotMode).toBe('guidance');
		expect(settingsMod.settings.reevaluationFrequency).toBe(13);
		expect(settingsMod.settings.reviewerEnabled).toBe(false);
		expect(settingsMod.settings.reviewerProviderRole).toBe('main');
		expect(settingsMod.settings.reviewerMode).toBe('quick');
		expect(settingsMod.settings.writerProviderRole).toBe('fast');
		expect(settingsMod.settings.editorProviderRole).toBe(custom.id);
		expect(settingsMod.settings.gameMasterProviderRole).toBe('main');
		expect(settingsMod.settings.summarizerProviderRole).toBe(custom.id);
		expect(settingsMod.settings.memoryProviderRole).toBe('fast');
		expect(settingsMod.settings.embeddingProviderRole).toBe('main');
	});

	it('exports a valid settings.json even when localStorage is empty', async () => {
		const custom = settingsMod.addProviderConfig({
			name: 'Memory Only',
			provider: 'openai',
			apiType: 'responses',
			baseURL: 'https://api.openai.com/v1',
			model: 'gpt-4o',
			apiKey: 'sk-memory',
			corsBypassEnabled: false,
			wispProxyUrl: 'ws://localhost:6001',
		});
		localStorage.removeItem(STORAGE_KEY);
		expect(localStorage.getItem(STORAGE_KEY)).toBeNull();

		const zipData = await exportConfigData();
		const zip = await JSZip.loadAsync(zipData);
		const file = zip.file('user-data/config/settings.json');
		expect(file).toBeTruthy();
		const parsed = JSON.parse(await file!.async('string'));
		expect(parsed.providers).toHaveLength(1);
		expect(parsed.providers[0].id).toBe(custom.id);
		expect(parsed.providers[0].name).toBe('Memory Only');
	});

	it('normalizes legacy backups missing newer fields', async () => {
		const zip = new JSZip();
		zip.file(
			'user-data/config/settings.json',
			JSON.stringify({
				providers: [
					{
						id: 'legacy-p',
						name: 'Legacy',
						provider: 'openai',
						apiType: 'responses',
						baseURL: 'https://api.openai.com/v1',
						model: 'gpt-4o',
						apiKey: 'sk-legacy',
					},
				],
				roleAssignments: { main: 'legacy-p' },
				logLevel: 'debug',
			})
		);
		zip.file('user-data/config/en/custom.md', 'legacy custom prompt');
		const data = await zip.generateAsync({ type: 'uint8array' });

		await importConfigData(data);

		const s = settingsMod.settings;
		expect(s.catalogProviders).toEqual([]);
		expect(s.roleProfiles).toEqual([]);
		expect(s.activeRoleProfileId).toBeNull();
		expect(s.roleCallSettings).toEqual({});
		expect(s.providers).toHaveLength(1);
		expect(s.providers[0]).toMatchObject({
			id: 'legacy-p',
			apiKey: 'sk-legacy',
			corsBypassEnabled: false,
			wispProxyUrl: 'ws://localhost:6001',
		});
		expect(s.roleAssignments).toEqual({ main: 'legacy-p' });
		expect(s.logLevel).toBe('debug');
		const stored = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
		expect(stored.catalogProviders).toEqual([]);
		expect(stored.roleProfiles).toEqual([]);
		expect(stored.activeRoleProfileId).toBeNull();
		expect(await memfs.readTextFile('config/en/custom.md')).toBe('legacy custom prompt');
	});

	it('rejects backups without configuration files', async () => {
		const storedBefore = localStorage.getItem(STORAGE_KEY);
		const gameZip = new JSZip();
		gameZip.file('database/main-db/hiyori.db', new Uint8Array([1, 2, 3]));
		gameZip.file('user-data/stories/story-a/notes.md', 'story data');
		const gameData = await gameZip.generateAsync({ type: 'uint8array' });

		await expect(importConfigData(gameData)).rejects.toThrow('Invalid configuration backup: no configuration files found');
		expect(localStorage.getItem(STORAGE_KEY)).toBe(storedBefore);

		const folderOnlyZip = new JSZip();
		folderOnlyZip.folder('user-data/config');
		const folderOnlyData = await folderOnlyZip.generateAsync({ type: 'uint8array' });

		await expect(importConfigData(folderOnlyData)).rejects.toThrow('Invalid configuration backup: no configuration files found');
		expect(localStorage.getItem(STORAGE_KEY)).toBe(storedBefore);
	});

	it('imports customized config files without settings.json and leaves settings untouched', async () => {
		await settingsMod.updateSettings({ logLevel: 'debug', fontSize: 1.4 });
		const storedBefore = localStorage.getItem(STORAGE_KEY);
		const zip = new JSZip();
		zip.file('user-data/config/en/custom-prompt.md', 'custom prompt');
		const data = await zip.generateAsync({ type: 'uint8array' });

		await importConfigData(data);

		expect(localStorage.getItem(STORAGE_KEY)).toBe(storedBefore);
		expect(settingsMod.settings.logLevel).toBe('debug');
		expect(settingsMod.settings.fontSize).toBe(1.4);
		expect(await memfs.readTextFile('config/en/custom-prompt.md')).toBe('custom prompt');
	});

	it('rejects a zip containing only a directory entry at user-data/config/settings.json/', async () => {
		const storedBefore = localStorage.getItem(STORAGE_KEY);
		const zip = new JSZip();
		zip.folder('user-data/config/settings.json');
		const data = await zip.generateAsync({ type: 'uint8array' });

		await expect(importConfigData(data)).rejects.toThrow('Invalid configuration backup: no configuration files found');
		expect(localStorage.getItem(STORAGE_KEY)).toBe(storedBefore);
	});

	it.each(['{broken', 'null', '42', '"str"', '[]'])(
		'rejects invalid settings.json (%s) without overwriting localStorage or config files',
		async (invalidJson) => {
			await settingsMod.updateSettings({ logLevel: 'debug', fontSize: 1.3 });
			const storedBefore = localStorage.getItem(STORAGE_KEY);
			const zip = new JSZip();
			zip.file('user-data/config/settings.json', invalidJson);
			zip.file('user-data/config/en/should-not-import.md', 'nope');
			const data = await zip.generateAsync({ type: 'uint8array' });

			await expect(importConfigData(data)).rejects.toThrow('Invalid settings.json: expected a JSON object');

			expect(localStorage.getItem(STORAGE_KEY)).toBe(storedBefore);
			expect(settingsMod.settings.logLevel).toBe('debug');
			expect(settingsMod.settings.fontSize).toBe(1.3);
			expect(await memfs.exists('config/en/should-not-import.md')).toBe(false);
		}
	);

	it('exports user-edited config files, skips unmodified tracked files, and restores them on import', async () => {
		await import('#lib/fs/prompts.ts');
		await import('#lib/fs/view-templates.ts');
		const { getBundledContent, loadManifest } = await import('#lib/fs/config-manifest.ts');
		const unmodifiedPath = 'en/prompt-templates/act/act-card-template.md';
		const unmodifiedContent = getBundledContent(unmodifiedPath);
		expect(unmodifiedContent).toBeTruthy();
		await memfs.writeTextFile(`config/${unmodifiedPath}`, unmodifiedContent!);

		const manifest = loadManifest();
		const editedEntry = [...manifest.entries()].find(
			([path, entry]) => path !== unmodifiedPath && entry.hash !== null && getBundledContent(path) !== undefined
		);
		expect(editedEntry).toBeTruthy();
		const editedPath = editedEntry![0];
		await memfs.writeTextFile(`config/${editedPath}`, 'user edited prompt content');
		await memfs.writeTextFile('config/custom/user-notes.md', 'custom user notes');

		const data = await exportConfigData();
		const zip = await JSZip.loadAsync(data);
		expect(zip.file(`user-data/config/${unmodifiedPath}`)).toBeNull();
		expect(await zip.file(`user-data/config/${editedPath}`)!.async('string')).toBe('user edited prompt content');
		expect(await zip.file('user-data/config/custom/user-notes.md')!.async('string')).toBe('custom user notes');
		expect(zip.file('user-data/config/settings.json')).toBeTruthy();

		memfs.clear();
		await importConfigData(data);

		expect(await memfs.readTextFile(`config/${editedPath}`)).toBe('user edited prompt content');
		expect(await memfs.readTextFile('config/custom/user-notes.md')).toBe('custom user notes');
		expect(await memfs.exists(`config/${unmodifiedPath}`)).toBe(false);
	});
});

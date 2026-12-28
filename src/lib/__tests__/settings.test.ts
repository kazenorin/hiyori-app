import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock Tauri invoke
vi.mock('@tauri-apps/api/core', () => ({
	invoke: vi.fn(async () => {}),
}));

// Mock logger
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

// Mock uuid to return predictable values
let uuidCounter = 0;
vi.mock('uuid', () => ({
	v4: () => `test-uuid-${++uuidCounter}`,
}));

const STORAGE_KEY = 'hiyori-settings';

// Re-import for each test to reset module state
describe('settings', () => {
	beforeEach(() => {
		localStorage.removeItem(STORAGE_KEY);
		uuidCounter = 0;
	});

	it('returns defaults when localStorage is empty', async () => {
		vi.resetModules();
		const { getSettings } = await import('#lib/stores/settings.svelte.ts');
		const settings = getSettings();

		expect(settings.providers).toEqual([]);
		expect(settings.roleAssignments).toEqual({});
		expect(settings.logLevel).toBe('info');
		expect(settings.fontSize).toBe(1.0);
	});

	it('defaults summarizationPointInterval to 8', async () => {
		vi.resetModules();
		const { settings } = await import('#lib/stores/settings.svelte.ts');
		expect(settings.summarizationPointInterval).toBe(8);
	});

	it('persists summarizationPointInterval via updateSettings', async () => {
		vi.resetModules();
		const { settings, updateSettings } = await import('#lib/stores/settings.svelte.ts');
		await updateSettings({ summarizationPointInterval: 12 });
		expect(settings.summarizationPointInterval).toBe(12);
	});

	it('defaults parallelRun to auto', async () => {
		vi.resetModules();
		const { settings } = await import('#lib/stores/settings.svelte.ts');
		expect(settings.parallelRun).toBe('auto');
	});

	it('persists parallelRun via updateSettings', async () => {
		vi.resetModules();
		const { settings, updateSettings } = await import('#lib/stores/settings.svelte.ts');
		await updateSettings({ parallelRun: 'singleThreaded' });
		expect(settings.parallelRun).toBe('singleThreaded');
	});

	it('addProviderConfig creates a config with UUID', async () => {
		vi.resetModules();
		const { addProviderConfig, getSettings } = await import('#lib/stores/settings.svelte.ts');
		const config = addProviderConfig({
			name: 'Test Provider',
			provider: 'openai',
			apiType: 'responses',
			baseURL: 'https://api.openai.com/v1',
			model: 'gpt-4o',
			apiKey: 'sk-test',
			corsBypassEnabled: false,
			wispProxyUrl: 'ws://localhost:6001',
		});

		expect(config.id).toBe('test-uuid-1');
		expect(config.name).toBe('Test Provider');
		expect(getSettings().providers).toHaveLength(1);
	});

	it('updateProviderConfig updates the correct config', async () => {
		vi.resetModules();
		const { addProviderConfig, updateProviderConfig, getProviderConfig } = await import('#lib/stores/settings.svelte.ts');
		const c1 = addProviderConfig({
			name: 'First',
			provider: 'openai',
			apiType: 'responses',
			baseURL: '',
			model: 'gpt-4o',
			apiKey: 'sk-1',
			corsBypassEnabled: false,
			wispProxyUrl: 'ws://localhost:6001',
		});
		const c2 = addProviderConfig({
			name: 'Second',
			provider: 'openai-compatible',
			apiType: 'chat-completions',
			baseURL: 'http://localhost:11434/v1',
			model: 'llama3',
			apiKey: '',
			corsBypassEnabled: false,
			wispProxyUrl: 'ws://localhost:6001',
		});

		updateProviderConfig(c1.id, { apiKey: 'sk-updated' });

		expect(getProviderConfig(c1.id)?.apiKey).toBe('sk-updated');
		expect(getProviderConfig(c2.id)?.apiKey).toBe(''); // unchanged
	});

	it('deleteProviderConfig removes config and cleans up role assignments', async () => {
		vi.resetModules();
		const { addProviderConfig, assignRole, deleteProviderConfig, getSettings } = await import('#lib/stores/settings.svelte.ts');
		const c1 = addProviderConfig({
			name: 'Main',
			provider: 'openai',
			apiType: 'responses',
			baseURL: '',
			model: 'gpt-4o',
			apiKey: 'sk-1',
			corsBypassEnabled: false,
			wispProxyUrl: 'ws://localhost:6001',
		});
		const c2 = addProviderConfig({
			name: 'Other',
			provider: 'openai-compatible',
			apiType: 'chat-completions',
			baseURL: '',
			model: 'llama3',
			apiKey: '',
			corsBypassEnabled: false,
			wispProxyUrl: 'ws://localhost:6001',
		});

		assignRole('main', c1.id);
		expect(getSettings().roleAssignments['main']).toBe(c1.id);

		deleteProviderConfig(c1.id);

		expect(getSettings().providers).toHaveLength(1);
		expect(getSettings().providers[0].id).toBe(c2.id);
		expect(getSettings().roleAssignments['main']).toBeUndefined();
	});

	it('getMainProviderConfig returns the config assigned to main role', async () => {
		vi.resetModules();
		const { addProviderConfig, assignRole, getMainProviderConfig } = await import('#lib/stores/settings.svelte.ts');
		const config = addProviderConfig({
			name: 'Main',
			provider: 'openai',
			apiType: 'responses',
			baseURL: '',
			model: 'gpt-4o',
			apiKey: 'sk-test',
			corsBypassEnabled: false,
			wispProxyUrl: 'ws://localhost:6001',
		});
		assignRole('main', config.id);

		const main = getMainProviderConfig();
		expect(main?.id).toBe(config.id);
		expect(main?.name).toBe('Main');
	});

	it('getMainProviderConfig returns undefined when no main is assigned', async () => {
		vi.resetModules();
		const { getMainProviderConfig } = await import('#lib/stores/settings.svelte.ts');
		expect(getMainProviderConfig()).toBeUndefined();
	});

	it('assignRole correctly updates the map', async () => {
		vi.resetModules();
		const { addProviderConfig, assignRole, getSettings } = await import('#lib/stores/settings.svelte.ts');
		const config = addProviderConfig({
			name: 'Test',
			provider: 'openai',
			apiType: 'responses',
			baseURL: '',
			model: 'gpt-4o',
			apiKey: 'sk-test',
			corsBypassEnabled: false,
			wispProxyUrl: 'ws://localhost:6001',
		});

		assignRole('embedding', config.id);
		expect(getSettings().roleAssignments['embedding']).toBe(config.id);
	});

	it('persists to localStorage', async () => {
		vi.resetModules();
		const { addProviderConfig, assignRole } = await import('#lib/stores/settings.svelte.ts');
		const config = addProviderConfig({
			name: 'Test',
			provider: 'openai',
			apiType: 'responses',
			baseURL: '',
			model: 'gpt-4o',
			apiKey: 'sk-test',
			corsBypassEnabled: false,
			wispProxyUrl: 'ws://localhost:6001',
		});
		assignRole('main', config.id);

		const stored = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
		expect(stored.providers).toHaveLength(1);
		expect(stored.roleAssignments.main).toBe(config.id);
	});

	it('reorderProviders reorders providers by the given ids and persists', async () => {
		vi.resetModules();
		const { addProviderConfig, assignRole, getSettings, reorderProviders } = await import('#lib/stores/settings.svelte.ts');
		const c1 = addProviderConfig({
			name: 'First',
			provider: 'openai',
			apiType: 'responses',
			baseURL: '',
			model: 'gpt-4o',
			apiKey: 'sk-1',
			corsBypassEnabled: false,
			wispProxyUrl: 'ws://localhost:6001',
		});
		const c2 = addProviderConfig({
			name: 'Second',
			provider: 'openai-compatible',
			apiType: 'chat-completions',
			baseURL: '',
			model: 'llama3',
			apiKey: '',
			corsBypassEnabled: false,
			wispProxyUrl: 'ws://localhost:6001',
		});
		const c3 = addProviderConfig({
			name: 'Third',
			provider: 'ollama',
			apiType: 'chat-completions',
			baseURL: '',
			model: 'qwen3',
			apiKey: '',
			corsBypassEnabled: false,
			wispProxyUrl: 'ws://localhost:6001',
		});
		assignRole('main', c1.id);
		assignRole('writer', c2.id);

		reorderProviders([c3.id, c1.id, c2.id]);

		expect(getSettings().providers.map((p) => p.id)).toEqual([c3.id, c1.id, c2.id]);
		expect(getSettings().roleAssignments['main']).toBe(c1.id);
		expect(getSettings().roleAssignments['writer']).toBe(c2.id);

		const stored = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
		expect(stored.providers.map((p: { id: string }) => p.id)).toEqual([c3.id, c1.id, c2.id]);
	});

	it('reorderProviders keeps unlisted providers at the end in their relative order', async () => {
		vi.resetModules();
		const { addProviderConfig, getSettings, reorderProviders } = await import('#lib/stores/settings.svelte.ts');
		const make = (name: string) =>
			addProviderConfig({
				name,
				provider: 'openai-compatible',
				apiType: 'chat-completions',
				baseURL: '',
				model: 'model',
				apiKey: '',
				corsBypassEnabled: false,
				wispProxyUrl: 'ws://localhost:6001',
			});
		const c1 = make('First');
		const c2 = make('Second');
		const c3 = make('Third');

		reorderProviders([c3.id]);

		expect(getSettings().providers.map((p) => p.id)).toEqual([c3.id, c1.id, c2.id]);
	});

	it('syncs logLevel to logging layer and Rust backend on change', async () => {
		vi.resetModules();
		const { updateSettings } = await import('#lib/stores/settings.svelte.ts');
		const { invoke } = await import('@tauri-apps/api/core');
		const { setLogLevel } = await import('#lib/logging/logger.ts');
		const mockInvoke = vi.mocked(invoke);
		const mockSetLogLevel = vi.mocked(setLogLevel);
		mockInvoke.mockClear();
		mockSetLogLevel.mockClear();

		await updateSettings({ logLevel: 'debug' });
		expect(mockSetLogLevel).toHaveBeenCalledWith('debug');
		expect(mockInvoke).toHaveBeenCalledWith('set_log_level', { level: 'debug' });
	});

	it('duplicate copies provider with new id and (copy) suffix', async () => {
		vi.resetModules();
		const { addProviderConfig, getSettings } = await import('#lib/stores/settings.svelte.ts');
		const original = addProviderConfig({
			name: 'My Provider',
			provider: 'openai',
			apiType: 'responses',
			baseURL: 'https://api.openai.com/v1',
			model: 'gpt-4o',
			apiKey: 'sk-test',
			corsBypassEnabled: false,
			wispProxyUrl: 'ws://localhost:6001',
		});

		// Simulate duplicate like the UI does
		const copy = addProviderConfig({
			name: original.name + ' (copy)',
			provider: original.provider,
			apiType: original.apiType,
			baseURL: original.baseURL,
			model: original.model,
			apiKey: original.apiKey,
			corsBypassEnabled: false,
			wispProxyUrl: 'ws://localhost:6001',
		});

		expect(copy.id).not.toBe(original.id);
		expect(copy.name).toBe('My Provider (copy)');
		expect(copy.provider).toBe('openai');
		expect(copy.apiKey).toBe('sk-test');
		expect(getSettings().providers).toHaveLength(2);
	});

	describe('role Advanced Settings overrides', () => {
		async function setup() {
			vi.resetModules();
			const mod = await import('#lib/stores/settings.svelte.ts');
			const config = mod.addProviderConfig({
				name: 'Main',
				provider: 'openai',
				apiType: 'responses',
				baseURL: '',
				model: 'gpt-4o',
				apiKey: 'sk-test',
				corsBypassEnabled: false,
				wispProxyUrl: 'ws://localhost:6001',
				callSettings: { temperature: 0.5, reasoning: 'high' },
			});
			mod.assignRole('main', config.id);
			return mod;
		}

		it('pipeline role without override follows the provider callSettings', async () => {
			const mod = await setup();
			expect(mod.getWriterProviderConfig()?.callSettings).toEqual({ temperature: 0.5, reasoning: 'high' });
		});

		it('pipeline role override replaces the provider callSettings entirely', async () => {
			const mod = await setup();
			mod.setRoleCallSettings('writer', { reasoning: 'low' });
			// Block-replace semantics: the provider's temperature must not leak through
			expect(mod.getWriterProviderConfig()?.callSettings).toEqual({ reasoning: 'low' });
		});

		it('an enabled but empty override disables all advanced settings', async () => {
			const mod = await setup();
			mod.setRoleCallSettings('writer', {});
			expect(mod.getWriterProviderConfig()?.callSettings).toEqual({});
		});

		it('pipeline role assigned to main inherits the main role override', async () => {
			const mod = await setup();
			mod.setRoleCallSettings('main', { temperature: 0.9 });
			expect(mod.getWriterProviderConfig()?.callSettings).toEqual({ temperature: 0.9 });
		});

		it('pipeline role own override takes precedence over the main role override', async () => {
			const mod = await setup();
			mod.setRoleCallSettings('main', { temperature: 0.9 });
			mod.setRoleCallSettings('writer', { topP: 0.5 });
			expect(mod.getWriterProviderConfig()?.callSettings).toEqual({ topP: 0.5 });
		});

		it('getMainProviderConfig applies the main role override', async () => {
			const mod = await setup();
			mod.setRoleCallSettings('main', { reasoning: 'minimal' });
			expect(mod.getMainProviderConfig()?.callSettings).toEqual({ reasoning: 'minimal' });
		});

		it('removing an override restores fallback to provider settings', async () => {
			const mod = await setup();
			mod.setRoleCallSettings('writer', { topK: 5 });
			mod.setRoleCallSettings('writer', undefined);
			expect(mod.getWriterProviderConfig()?.callSettings).toEqual({ temperature: 0.5, reasoning: 'high' });

			const stored = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
			expect(stored.roleCallSettings.writer).toBeUndefined();
		});

		it('persists roleCallSettings to localStorage', async () => {
			const mod = await setup();
			mod.setRoleCallSettings('reviewer', { reasoning: 'high' });

			const stored = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
			expect(stored.roleCallSettings.reviewer).toEqual({ reasoning: 'high' });
		});

		it('equal-value writes keep the same reference so reactive readers are not re-triggered', async () => {
			const mod = await setup();
			mod.setRoleCallSettings('main', {});
			const before = mod.getRoleCallSettings('main');
			mod.setRoleCallSettings('main', {});
			expect(mod.getRoleCallSettings('main')).toBe(before);

			mod.setRoleCallSettings('main', { temperature: 0.5 });
			const withTemp = mod.getRoleCallSettings('main');
			mod.setRoleCallSettings('main', { temperature: 0.5 });
			expect(mod.getRoleCallSettings('main')).toBe(withTemp);
		});
	});

	it('defaults backgroundContextMode to rich', async () => {
		vi.resetModules();
		const { settings } = await import('#lib/stores/settings.svelte.ts');
		expect(settings.backgroundContextMode).toBe('rich');
	});

	it('persists backgroundContextMode via updateSettings', async () => {
		vi.resetModules();
		const { settings, updateSettings } = await import('#lib/stores/settings.svelte.ts');
		await updateSettings({ backgroundContextMode: 'compact' });
		expect(settings.backgroundContextMode).toBe('compact');
	});

	describe('characterProfileUpdateMethod', () => {
		it('defaults to structuredMarkdown when storage is empty', async () => {
			vi.resetModules();
			const { settings } = await import('#lib/stores/settings.svelte.ts');
			expect(settings.characterProfileUpdateMethod).toBe('structuredMarkdown');
		});

		it('defaults to structuredMarkdown when saved settings omit the field', async () => {
			localStorage.setItem(STORAGE_KEY, JSON.stringify({ logLevel: 'debug' }));
			vi.resetModules();
			const { settings } = await import('#lib/stores/settings.svelte.ts');
			expect(settings.characterProfileUpdateMethod).toBe('structuredMarkdown');
			expect(settings.logLevel).toBe('debug');
		});

		it('defaults to structuredMarkdown when the saved value is invalid', async () => {
			localStorage.setItem(STORAGE_KEY, JSON.stringify({ characterProfileUpdateMethod: 'toolCallsV2' }));
			vi.resetModules();
			const { settings } = await import('#lib/stores/settings.svelte.ts');
			expect(settings.characterProfileUpdateMethod).toBe('structuredMarkdown');
		});

		it('loads and persists toolCalls across module reloads', async () => {
			vi.resetModules();
			const first = await import('#lib/stores/settings.svelte.ts');
			await first.updateSettings({ characterProfileUpdateMethod: 'toolCalls' });
			expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).characterProfileUpdateMethod).toBe('toolCalls');

			vi.resetModules();
			const second = await import('#lib/stores/settings.svelte.ts');
			expect(second.settings.characterProfileUpdateMethod).toBe('toolCalls');
		});

		it('resetConfiguration restores structuredMarkdown', async () => {
			vi.resetModules();
			const mod = await import('#lib/stores/settings.svelte.ts');
			await mod.updateSettings({ characterProfileUpdateMethod: 'toolCalls' });
			await mod.resetConfiguration();
			expect(mod.settings.characterProfileUpdateMethod).toBe('structuredMarkdown');
		});
	});

	describe('getCharacterProfileUpdateMethodItems', () => {
		it('lists structuredMarkdown before toolCalls with resolved English labels', async () => {
			vi.resetModules();
			const { loadLocale } = await import('#lib/i18n/index.ts');
			await loadLocale('en');
			const { getCharacterProfileUpdateMethodItems } = await import('#lib/features/settings-options.ts');

			const items = getCharacterProfileUpdateMethodItems();

			expect(items.map((item) => item.value)).toEqual(['structuredMarkdown', 'toolCalls']);
			expect(items[0].label).toBe('Structured Markdown');
			expect(items[1].label).toBe('Tool Calls');
		});

		it('resolves labels in zh-Hant-HK', async () => {
			vi.resetModules();
			const { loadLocale } = await import('#lib/i18n/index.ts');
			await loadLocale('zh-Hant-HK');
			const { getCharacterProfileUpdateMethodItems } = await import('#lib/features/settings-options.ts');

			const items = getCharacterProfileUpdateMethodItems();

			expect(items.map((item) => item.label)).toEqual(['結構化 Markdown', '工具呼叫']);
		});
	});

	it('character profile update method i18n keys exist in both locales', async () => {
		const en = (await import('../i18n/locales/en.json')).default;
		const zh = (await import('../i18n/locales/zh-Hant-HK.json')).default;
		const keys = [
			'characterProfileUpdateMethod',
			'characterProfileStructuredMarkdown',
			'characterProfileToolCalls',
			'characterProfileStructuredMarkdownDescription',
			'characterProfileToolCallsDescription',
		] as const;
		for (const key of keys) {
			expect(en.settings[key]).toBeTruthy();
			expect(zh.settings[key]).toBeTruthy();
		}
	});

	it('background context mode i18n keys exist in both locales', async () => {
		const en = (await import('../i18n/locales/en.json')).default;
		const zh = (await import('../i18n/locales/zh-Hant-HK.json')).default;
		const keys = [
			'backgroundContextMode',
			'backgroundContextRich',
			'backgroundContextCompact',
			'backgroundContextRichDescription',
			'backgroundContextCompactDescription',
		] as const;
		for (const key of keys) {
			expect(en.settings[key]).toBeTruthy();
			expect(zh.settings[key]).toBeTruthy();
		}
	});

	describe('role profiles', () => {
		async function setup() {
			vi.resetModules();
			const mod = await import('#lib/stores/settings.svelte.ts');
			const p1 = mod.addProviderConfig({
				name: 'Provider 1',
				provider: 'openai',
				apiType: 'responses',
				baseURL: 'https://api.openai.com/v1',
				model: 'gpt-4o',
				apiKey: 'sk-1',
				corsBypassEnabled: false,
				wispProxyUrl: 'ws://localhost:6001',
			});
			const p2 = mod.addProviderConfig({
				name: 'Provider 2',
				provider: 'openai-compatible',
				apiType: 'chat-completions',
				baseURL: 'http://localhost:1234/v1',
				model: 'local-model',
				apiKey: '',
				corsBypassEnabled: false,
				wispProxyUrl: 'ws://localhost:6001',
			});
			return { mod, p1, p2 };
		}

		it('defaults to no saved profiles and inactive state', async () => {
			vi.resetModules();
			const mod = await import('#lib/stores/settings.svelte.ts');

			expect(mod.settings.roleProfiles).toEqual([]);
			expect(mod.settings.activeRoleProfileId).toBeNull();
			expect(mod.isActiveRoleProfileModified()).toBe(false);
		});

		it('createRoleProfile captures all role fields, trims the name, sets active, and persists', async () => {
			const { mod, p1, p2 } = await setup();
			mod.assignRole('main', p1.id);
			mod.assignRole('alt', p2.id);
			mod.setRoleCallSettings('main', { temperature: 0.3 });
			mod.setRoleCallSettings('writer', { temperature: 0.7, topP: 0.8 });
			await mod.updateSettings({
				minorTaskAgentProviderRole: p1.id,
				plotPlannerEnabled: false,
				plotPlannerProviderRole: 'alt',
				defaultPlotMode: 'guidance',
				reevaluationFrequency: 7,
				reviewerEnabled: false,
				reviewerProviderRole: p2.id,
				reviewerMode: 'quick',
				writerProviderRole: 'alt',
				editorProviderRole: p1.id,
				gameMasterProviderRole: 'alt',
				summarizerProviderRole: p2.id,
				memoryProviderRole: p1.id,
				embeddingProviderRole: 'alt',
			});

			const profile = mod.createRoleProfile('  Fast & Cheap  ');

			expect(profile.name).toBe('Fast & Cheap');
			expect(profile.snapshot).toEqual({
				roleAssignments: { main: p1.id, alt: p2.id },
				roleCallSettings: { main: { temperature: 0.3 }, writer: { temperature: 0.7, topP: 0.8 } },
				minorTaskAgentProviderRole: p1.id,
				plotPlannerEnabled: false,
				plotPlannerProviderRole: 'alt',
				defaultPlotMode: 'guidance',
				reevaluationFrequency: 7,
				reviewerEnabled: false,
				reviewerProviderRole: p2.id,
				reviewerMode: 'quick',
				writerProviderRole: 'alt',
				editorProviderRole: p1.id,
				gameMasterProviderRole: 'alt',
				summarizerProviderRole: p2.id,
				memoryProviderRole: p1.id,
				embeddingProviderRole: 'alt',
			});
			expect(mod.settings.activeRoleProfileId).toBe(profile.id);
			const stored = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
			expect(stored.roleProfiles).toHaveLength(1);
			expect(stored.roleProfiles[0].name).toBe('Fast & Cheap');
			expect(stored.activeRoleProfileId).toBe(profile.id);
			expect(() => mod.createRoleProfile('   ')).toThrow();
		});

		it('detects modifications without mutating the saved snapshot and reverts cleanly', async () => {
			const { mod, p1, p2 } = await setup();
			mod.assignRole('main', p1.id);
			mod.assignRole('writer', p2.id);
			mod.setRoleCallSettings('main', { temperature: 0.4 });
			await mod.updateSettings({ writerProviderRole: p2.id, reviewerMode: 'quick' });
			const profile = mod.createRoleProfile('Baseline');
			const savedBefore = JSON.parse(JSON.stringify(mod.settings.roleProfiles[0].snapshot));

			expect(mod.isActiveRoleProfileModified()).toBe(false);

			await mod.updateSettings({ reviewerMode: 'detailed' });
			mod.setRoleCallSettings('writer', { topP: 0.5 });

			expect(mod.isActiveRoleProfileModified()).toBe(true);
			expect(JSON.parse(JSON.stringify(mod.settings.roleProfiles[0].snapshot))).toEqual(savedBefore);

			mod.applyRoleProfile(profile.id);

			expect(mod.isActiveRoleProfileModified()).toBe(false);
			expect(mod.settings.reviewerMode).toBe('quick');
			expect(mod.settings.roleCallSettings.writer).toBeUndefined();
			expect(mod.settings.roleCallSettings.main).toEqual({ temperature: 0.4 });
		});

		it('applyRoleProfile switches all fields, clears absent overrides, bumps revision, and sets active', async () => {
			const { mod, p1, p2 } = await setup();
			mod.assignRole('main', p1.id);
			mod.assignRole('alt', p2.id);
			mod.setRoleCallSettings('main', { temperature: 0.2 });
			mod.setRoleCallSettings('writer', { temperature: 0.4 });
			await mod.updateSettings({
				minorTaskAgentProviderRole: 'alt',
				plotPlannerEnabled: false,
				plotPlannerProviderRole: p1.id,
				defaultPlotMode: 'guidance',
				reevaluationFrequency: 6,
				reviewerEnabled: false,
				reviewerProviderRole: 'main',
				reviewerMode: 'quick',
				writerProviderRole: 'alt',
				editorProviderRole: p2.id,
				gameMasterProviderRole: p2.id,
				summarizerProviderRole: 'alt',
				memoryProviderRole: 'main',
				embeddingProviderRole: 'alt',
			});
			const profileA = mod.createRoleProfile('A');

			mod.assignRole('main', p2.id);
			mod.setRoleCallSettings('main', undefined);
			mod.setRoleCallSettings('writer', undefined);
			mod.setRoleCallSettings('reviewer', { topP: 0.6 });
			await mod.updateSettings({
				minorTaskAgentProviderRole: 'main',
				plotPlannerEnabled: true,
				plotPlannerProviderRole: 'main',
				defaultPlotMode: 'phaseEvent',
				reevaluationFrequency: 14,
				reviewerEnabled: true,
				reviewerProviderRole: 'main',
				reviewerMode: 'detailed',
				writerProviderRole: 'main',
				editorProviderRole: 'main',
				gameMasterProviderRole: 'main',
				summarizerProviderRole: 'main',
				memoryProviderRole: 'main',
				embeddingProviderRole: 'main',
			});
			const profileB = mod.createRoleProfile('B');
			expect(mod.settings.activeRoleProfileId).toBe(profileB.id);
			const revisionBefore = mod.getRoleProfileRevision();

			const result = mod.applyRoleProfile(profileA.id);

			expect(result).toEqual({ applied: true, missingProviderRoles: [] });
			expect(mod.getRoleProfileRevision()).toBe(revisionBefore + 1);
			expect(mod.settings.activeRoleProfileId).toBe(profileA.id);
			const savedA = mod.settings.roleProfiles.find((p) => p.id === profileA.id)!.snapshot;
			expect(mod.settings.roleAssignments).toEqual(savedA.roleAssignments);
			expect(mod.settings.roleCallSettings).toEqual(savedA.roleCallSettings);
			expect(mod.settings.roleCallSettings.reviewer).toBeUndefined();
			expect(mod.settings.minorTaskAgentProviderRole).toBe('alt');
			expect(mod.settings.plotPlannerEnabled).toBe(false);
			expect(mod.settings.plotPlannerProviderRole).toBe(p1.id);
			expect(mod.settings.defaultPlotMode).toBe('guidance');
			expect(mod.settings.reevaluationFrequency).toBe(6);
			expect(mod.settings.reviewerEnabled).toBe(false);
			expect(mod.settings.reviewerProviderRole).toBe('main');
			expect(mod.settings.reviewerMode).toBe('quick');
			expect(mod.settings.writerProviderRole).toBe('alt');
			expect(mod.settings.editorProviderRole).toBe(p2.id);
			expect(mod.settings.gameMasterProviderRole).toBe(p2.id);
			expect(mod.settings.summarizerProviderRole).toBe('alt');
			expect(mod.settings.memoryProviderRole).toBe('main');
			expect(mod.settings.embeddingProviderRole).toBe('alt');
		});

		it('applyRoleProfile returns not applied for an unknown id', async () => {
			vi.resetModules();
			const mod = await import('#lib/stores/settings.svelte.ts');
			expect(mod.applyRoleProfile('missing')).toEqual({ applied: false, missingProviderRoles: [] });
		});

		it('updateRoleProfile, renameRoleProfile, and deleteRoleProfile persist changes', async () => {
			const { mod, p1 } = await setup();
			mod.assignRole('main', p1.id);
			const profile = mod.createRoleProfile('Setup');

			await mod.updateSettings({ reviewerMode: 'quick' });
			expect(mod.isActiveRoleProfileModified()).toBe(true);
			expect(mod.updateRoleProfile('missing')).toBe(false);
			expect(mod.updateRoleProfile(profile.id)).toBe(true);
			expect(mod.isActiveRoleProfileModified()).toBe(false);
			expect(mod.settings.roleProfiles[0].snapshot.reviewerMode).toBe('quick');
			expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).roleProfiles[0].snapshot.reviewerMode).toBe('quick');

			expect(mod.renameRoleProfile(profile.id, '   ')).toBe(false);
			expect(mod.renameRoleProfile('missing', 'X')).toBe(false);
			expect(mod.renameRoleProfile(profile.id, '  Renamed  ')).toBe(true);
			expect(mod.settings.roleProfiles[0].name).toBe('Renamed');
			expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).roleProfiles[0].name).toBe('Renamed');

			await mod.updateSettings({ plotPlannerEnabled: false });
			expect(mod.deleteRoleProfile('missing')).toBe(false);
			expect(mod.deleteRoleProfile(profile.id)).toBe(true);
			expect(mod.settings.roleProfiles).toEqual([]);
			expect(mod.settings.activeRoleProfileId).toBeNull();
			expect(mod.settings.reviewerMode).toBe('quick');
			expect(mod.settings.plotPlannerEnabled).toBe(false);
			const stored = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
			expect(stored.roleProfiles).toEqual([]);
			expect(stored.activeRoleProfileId).toBeNull();
		});

		it('deleting a non-active profile keeps the active profile selected', async () => {
			vi.resetModules();
			const mod = await import('#lib/stores/settings.svelte.ts');
			const first = mod.createRoleProfile('First');
			const second = mod.createRoleProfile('Second');
			expect(mod.settings.activeRoleProfileId).toBe(second.id);
			expect(mod.deleteRoleProfile(first.id)).toBe(true);
			expect(mod.settings.activeRoleProfileId).toBe(second.id);
		});

		it('applyRoleProfile falls back stale providers without mutating the saved snapshot', async () => {
			const { mod, p1, p2 } = await setup();
			const catalog = mod.addCatalogProvider({
				catalogId: 'openrouter',
				displayName: 'OpenRouter',
				apiKey: 'sk-cat',
				baseURL: 'https://openrouter.ai/api/v1',
				corsBypassEnabled: false,
				wispProxyUrl: 'ws://localhost:6001',
				enabledModels: [
					{
						id: 'cat-model-1',
						modelId: 'vendor/model',
						providerType: 'openrouter',
						apiType: 'chat-completions',
						snapshot: { name: 'Vendor Model', reasoning: false, tool_call: false, attachment: false, context: 1000 },
					},
				],
			});
			mod.assignRole('main', 'cat-model-1');
			mod.assignRole('alt', p2.id);
			mod.setRoleCallSettings('writer', { temperature: 0.3 });
			await mod.updateSettings({
				writerProviderRole: 'alt',
				editorProviderRole: p2.id,
				reviewerProviderRole: 'cat-model-1',
			});
			const profile = mod.createRoleProfile('Stale');
			const snapshotBefore = JSON.parse(JSON.stringify(mod.settings.roleProfiles[0].snapshot));

			mod.deleteCatalogProvider(catalog.id);
			mod.deleteProviderConfig(p2.id);
			mod.assignRole('main', p1.id);

			const result = mod.applyRoleProfile(profile.id);

			expect(result.applied).toBe(true);
			expect(new Set(result.missingProviderRoles)).toEqual(new Set(['main', 'writer', 'editor', 'reviewer']));
			expect(mod.settings.roleAssignments.main).toBe(p1.id);
			expect(mod.settings.roleAssignments.alt).toBeUndefined();
			expect(mod.settings.writerProviderRole).toBe('main');
			expect(mod.settings.editorProviderRole).toBe('main');
			expect(mod.settings.reviewerProviderRole).toBe('main');
			expect(JSON.parse(JSON.stringify(mod.settings.roleProfiles[0].snapshot))).toEqual(snapshotBefore);
		});

		it('applyRoleProfile falls back after a single catalog model entry is disabled', async () => {
			const { mod } = await setup();
			const makeEntry = (id: string, name: string) => ({
				id,
				modelId: `vendor/${id}`,
				providerType: 'openrouter' as const,
				apiType: 'chat-completions' as const,
				snapshot: { name, reasoning: false, tool_call: false, attachment: false, context: 1000 },
			});
			const m1 = makeEntry('cat-m1', 'Model 1');
			const m2 = makeEntry('cat-m2', 'Model 2');
			const catalog = mod.addCatalogProvider({
				catalogId: 'openrouter',
				displayName: 'OpenRouter',
				apiKey: 'sk-cat',
				baseURL: 'https://openrouter.ai/api/v1',
				corsBypassEnabled: false,
				wispProxyUrl: 'ws://localhost:6001',
				enabledModels: [m1, m2],
			});
			mod.assignRole('main', m1.id);
			mod.assignRole('alt', m2.id);
			await mod.updateSettings({ writerProviderRole: m2.id, editorProviderRole: 'alt' });
			const profile = mod.createRoleProfile('Catalog');
			const snapshotBefore = JSON.parse(JSON.stringify(mod.settings.roleProfiles[0].snapshot));

			mod.updateCatalogProvider(catalog.id, { enabledModels: [m1] });
			mod.cleanupRoleAssignments([m2.id]);

			const result = mod.applyRoleProfile(profile.id);

			expect(result.applied).toBe(true);
			expect(new Set(result.missingProviderRoles)).toEqual(new Set(['writer', 'editor']));
			expect(mod.settings.roleAssignments.main).toBe(m1.id);
			expect(mod.settings.roleAssignments.alt).toBeUndefined();
			expect(mod.settings.writerProviderRole).toBe('main');
			expect(mod.settings.editorProviderRole).toBe('main');
			expect(JSON.parse(JSON.stringify(mod.settings.roleProfiles[0].snapshot))).toEqual(snapshotBefore);
		});

		it('canRevertActiveRoleProfile is false after fallback apply until an additional edit is made', async () => {
			const { mod, p1, p2 } = await setup();
			expect(mod.canRevertActiveRoleProfile()).toBe(false);
			mod.assignRole('main', p1.id);
			await mod.updateSettings({ writerProviderRole: p2.id });
			const profile = mod.createRoleProfile('Stale writer');

			mod.deleteProviderConfig(p2.id);
			const result = mod.applyRoleProfile(profile.id);

			expect(result.applied).toBe(true);
			expect(result.missingProviderRoles).toContain('writer');
			expect(mod.isActiveRoleProfileModified()).toBe(true);
			expect(mod.canRevertActiveRoleProfile()).toBe(false);

			await mod.updateSettings({ reviewerMode: 'quick' });
			expect(mod.canRevertActiveRoleProfile()).toBe(true);

			mod.applyRoleProfile(profile.id);
			expect(mod.canRevertActiveRoleProfile()).toBe(false);
		});

		it('loadSettings normalizes top-level role fields, filters malformed enabledModels, and dedupes profile ids', async () => {
			localStorage.setItem(
				STORAGE_KEY,
				JSON.stringify({
					defaultPlotMode: 'nope',
					reevaluationFrequency: 999,
					reviewerMode: 'nope',
					reviewerEnabled: 'yes',
					writerProviderRole: null,
					roleAssignments: { main: 'p1', bad: 42 },
					roleCallSettings: { writer: { temperature: 0.4 }, bad: 'x' },
					catalogProviders: [
						{
							id: 'cat',
							catalogId: 'openrouter',
							displayName: 'OpenRouter',
							baseURL: 'https://openrouter.ai/api/v1',
							apiKey: 'sk',
							enabledModels: [
								{
									id: 'm1',
									modelId: 'vendor/m',
									providerType: 'openrouter',
									apiType: 'chat-completions',
									snapshot: { name: 'M' },
								},
								null,
								'junk',
								{ id: '', modelId: 'empty', providerType: 'openrouter', apiType: 'chat-completions', snapshot: { name: 'E' } },
								{ id: 'no-snapshot', modelId: 'x', providerType: 'openrouter', apiType: 'chat-completions' },
								{ id: 'bad-snapshot', modelId: 'x', providerType: 'openrouter', apiType: 'chat-completions', snapshot: [] },
							],
						},
					],
					roleProfiles: [
						{ id: 'dup', name: 'First', snapshot: { defaultPlotMode: 'guidance' } },
						{ id: 'dup', name: 'Second', snapshot: { defaultPlotMode: 'phaseEvent' } },
						{ id: 'other', name: 'Other', snapshot: {} },
					],
					activeRoleProfileId: 'dup',
				})
			);
			vi.resetModules();
			const mod = await import('#lib/stores/settings.svelte.ts');
			const s = mod.settings;

			expect(s.defaultPlotMode).toBe('phaseEvent');
			expect(s.reevaluationFrequency).toBe(20);
			expect(s.reviewerMode).toBe('detailed');
			expect(s.reviewerEnabled).toBe(true);
			expect(s.writerProviderRole).toBe('main');
			expect(s.roleAssignments).toEqual({ main: 'p1' });
			expect(s.roleCallSettings).toEqual({ writer: { temperature: 0.4 } });
			expect(s.catalogProviders).toHaveLength(1);
			expect(s.catalogProviders[0].enabledModels.map((m) => m.id)).toEqual(['m1']);
			expect(s.roleProfiles.map((p) => [p.id, p.name])).toEqual([
				['dup', 'First'],
				['other', 'Other'],
			]);
			expect(s.activeRoleProfileId).toBe('dup');
		});

		it('importSettingsJson normalizes top-level role fields and dedupes profile ids', async () => {
			vi.resetModules();
			const mod = await import('#lib/stores/settings.svelte.ts');

			mod.importSettingsJson(
				JSON.stringify({
					defaultPlotMode: 'invalid',
					reevaluationFrequency: -5,
					reviewerMode: 'invalid',
					writerProviderRole: null,
					roleProfiles: [
						{ id: 'dup', name: 'First', snapshot: { defaultPlotMode: 'guidance' } },
						{ id: 'dup', name: 'Second', snapshot: {} },
					],
					activeRoleProfileId: 'dup',
				})
			);

			expect(mod.settings.defaultPlotMode).toBe('phaseEvent');
			expect(mod.settings.reevaluationFrequency).toBe(1);
			expect(mod.settings.reviewerMode).toBe('detailed');
			expect(mod.settings.writerProviderRole).toBe('main');
			expect(mod.settings.roleProfiles).toHaveLength(1);
			expect(mod.settings.roleProfiles[0].name).toBe('First');
			expect(mod.settings.activeRoleProfileId).toBe('dup');
		});

		it('loadSettings normalizes missing fields and invalid profile data', async () => {
			localStorage.setItem(
				STORAGE_KEY,
				JSON.stringify({
					providers: [{ id: 'p1', name: 'P', provider: 'openai', apiType: 'responses', baseURL: '', model: 'm', apiKey: 'sk' }],
					catalogProviders: null,
					roleAssignments: ['bad'],
					roleCallSettings: null,
					roleProfiles: [
						{
							id: 'a',
							name: '  Alpha  ',
							snapshot: {
								defaultPlotMode: 'nope',
								reviewerMode: 'nope',
								reevaluationFrequency: 999,
								roleAssignments: null,
								roleCallSettings: { writer: { temperature: 0.4 }, bad: 'x', arr: [] },
								writerProviderRole: 'p1',
								reviewerEnabled: 'yes',
							},
						},
						{ id: 'low', name: 'Low', snapshot: { reevaluationFrequency: 0 } },
						{ id: 'b', name: '   ', snapshot: {} },
						{ id: '', name: 'No id', snapshot: {} },
						{ id: 'c', name: 'No snapshot', snapshot: [] },
					],
					activeRoleProfileId: 'missing',
					characterProfileUpdateMethod: 'bogus',
					cloudSync: { enabled: true, backend: 's3' },
				})
			);
			vi.resetModules();
			const mod = await import('#lib/stores/settings.svelte.ts');
			const s = mod.settings;

			expect(s.providers).toHaveLength(1);
			expect(s.providers[0].corsBypassEnabled).toBe(false);
			expect(s.providers[0].wispProxyUrl).toBe('ws://localhost:6001');
			expect(s.providers[0].apiKey).toBe('sk');
			expect(s.catalogProviders).toEqual([]);
			expect(s.roleAssignments).toEqual({});
			expect(s.roleCallSettings).toEqual({});
			expect(s.roleProfiles).toHaveLength(2);
			const alpha = s.roleProfiles[0];
			expect(alpha.id).toBe('a');
			expect(alpha.name).toBe('Alpha');
			expect(alpha.snapshot.defaultPlotMode).toBe('phaseEvent');
			expect(alpha.snapshot.reviewerMode).toBe('detailed');
			expect(alpha.snapshot.reevaluationFrequency).toBe(20);
			expect(alpha.snapshot.roleAssignments).toEqual({});
			expect(alpha.snapshot.roleCallSettings).toEqual({ writer: { temperature: 0.4 } });
			expect(alpha.snapshot.writerProviderRole).toBe('p1');
			expect(alpha.snapshot.reviewerEnabled).toBe(true);
			expect(s.roleProfiles[1].snapshot.reevaluationFrequency).toBe(1);
			expect(s.activeRoleProfileId).toBeNull();
			expect(s.characterProfileUpdateMethod).toBe('structuredMarkdown');
			expect(s.cloudSync).toMatchObject({
				enabled: true,
				backend: 's3',
				corsBypassEnabled: false,
				wispProxyUrl: 'ws://localhost:6001',
			});
		});

		it('importSettingsJson rejects invalid input without touching storage and replaces settings when valid', async () => {
			vi.resetModules();
			const mod = await import('#lib/stores/settings.svelte.ts');
			const { setLogLevel } = await import('#lib/logging/logger.ts');
			const mockSetLogLevel = vi.mocked(setLogLevel);
			mockSetLogLevel.mockClear();
			await mod.updateSettings({
				fontSize: 1.2,
				cloudSync: { enabled: true, backend: 'webdav', webdav: { url: 'https://example.com', username: 'u', password: 'p' } },
			});
			const storedBefore = localStorage.getItem(STORAGE_KEY);

			for (const invalid of ['{broken', 'null', '42', '"str"', '[]']) {
				expect(() => mod.importSettingsJson(invalid)).toThrow('Invalid settings.json: expected a JSON object');
				expect(localStorage.getItem(STORAGE_KEY)).toBe(storedBefore);
				expect(mod.settings.fontSize).toBe(1.2);
				expect(mod.settings.cloudSync?.enabled).toBe(true);
			}

			const revisionBefore = mod.getRoleProfileRevision();
			mod.importSettingsJson(
				JSON.stringify({
					logLevel: 'warn',
					catalogProviders: null,
					roleCallSettings: null,
					roleProfiles: [
						{
							id: 'p1',
							name: ' Profile ',
							snapshot: {
								reevaluationFrequency: 0,
								defaultPlotMode: 'guidance',
								reviewerMode: 'quick',
								roleCallSettings: { writer: { temperature: 0.2 }, invalid: 5 },
							},
						},
						{ id: 'p2', name: 'Other', snapshot: { reevaluationFrequency: 5 } },
					],
					activeRoleProfileId: 'p1',
					providers: [
						{ id: 'custom', name: 'Custom', provider: 'openai', apiType: 'responses', baseURL: '', model: 'gpt', apiKey: 'sk' },
					],
				})
			);

			expect(mockSetLogLevel).toHaveBeenCalledWith('warn');
			expect(mod.getRoleProfileRevision()).toBe(revisionBefore + 1);
			expect(mod.settings.cloudSync).toBeUndefined();
			expect('cloudSync' in mod.settings).toBe(false);
			expect(mod.settings.logLevel).toBe('warn');
			expect(mod.settings.fontSize).toBe(1.0);
			expect(mod.settings.catalogProviders).toEqual([]);
			expect(mod.settings.roleCallSettings).toEqual({});
			expect(mod.settings.providers[0]).toMatchObject({
				id: 'custom',
				apiKey: 'sk',
				corsBypassEnabled: false,
				wispProxyUrl: 'ws://localhost:6001',
			});
			expect(mod.settings.roleProfiles).toHaveLength(2);
			expect(mod.settings.roleProfiles[0].name).toBe('Profile');
			expect(mod.settings.roleProfiles[0].snapshot.reevaluationFrequency).toBe(1);
			expect(mod.settings.roleProfiles[0].snapshot.roleCallSettings).toEqual({ writer: { temperature: 0.2 } });
			expect(mod.settings.activeRoleProfileId).toBe('p1');
			const stored = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
			expect(stored.logLevel).toBe('warn');
			expect(stored.cloudSync).toBeUndefined();
		});

		it('resetConfiguration clears role profiles and removes optional cloudSync', async () => {
			vi.resetModules();
			const mod = await import('#lib/stores/settings.svelte.ts');
			mod.createRoleProfile('Temp');
			await mod.updateSettings({ cloudSync: { enabled: true, backend: 's3' }, reviewerEnabled: false });
			const revisionBefore = mod.getRoleProfileRevision();

			await mod.resetConfiguration();

			expect(mod.getRoleProfileRevision()).toBe(revisionBefore + 1);
			expect(mod.settings.roleProfiles).toEqual([]);
			expect(mod.settings.activeRoleProfileId).toBeNull();
			expect(mod.settings.cloudSync).toBeUndefined();
			expect('cloudSync' in mod.settings).toBe(false);
			expect(mod.settings.reviewerEnabled).toBe(true);
			const stored = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
			expect(stored.roleProfiles).toEqual([]);
			expect(stored.activeRoleProfileId).toBeNull();
			expect(stored.cloudSync).toBeUndefined();
		});
	});

	it('role profile i18n keys exist and are non-empty in all locale files', async () => {
		const localeFiles = import.meta.glob('../i18n/locales/*.json', { eager: true }) as Record<
			string,
			{ default: { settings: Record<string, unknown> } }
		>;
		const entries = Object.entries(localeFiles);
		expect(entries.length).toBeGreaterThanOrEqual(2);
		const keys = [
			'title',
			'description',
			'empty',
			'selectPlaceholder',
			'saveAsNew',
			'saveNew',
			'active',
			'modified',
			'update',
			'revert',
			'rename',
			'delete',
			'createTitle',
			'renameTitle',
			'nameLabel',
			'namePlaceholder',
			'nameRequired',
			'nameDuplicate',
			'deleteTitle',
			'deleteConfirm',
			'missingProvidersWarning',
		];
		for (const [file, mod] of entries) {
			const roleProfiles = mod.default.settings.roleProfiles as Record<string, unknown> | undefined;
			expect(roleProfiles, `${file} missing settings.roleProfiles`).toBeTruthy();
			for (const key of keys) {
				expect(typeof roleProfiles?.[key], `${file} settings.roleProfiles.${key}`).toBe('string');
				expect((roleProfiles?.[key] as string).trim().length, `${file} settings.roleProfiles.${key}`).toBeGreaterThan(0);
			}
			expect(typeof mod.default.settings.configDataDescription).toBe('string');
			expect(typeof mod.default.settings.importConfigDataWarning).toBe('string');
		}
	});
});

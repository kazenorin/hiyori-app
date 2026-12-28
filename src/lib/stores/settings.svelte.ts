import { v4 as uuidv4 } from 'uuid';
import { isEqual, omitBy } from 'lodash-es';
import { SvelteSet } from 'svelte/reactivity';
import { getDatabase } from '#lib/db/database.ts';
import { DEFAULT_NAME_QUOTAS, type NameQuotaConfig } from '#lib/features/name-suggestion/quota.ts';
import { fs } from '#lib/fs/file-system.ts';
import { detectDefaultLocale, setLocale, type Locale } from '#lib/i18n/index.ts';
import { setLogLevel, type LogLevel } from '#lib/logging/logger.ts';
import type { LanguageModelCallOptions } from 'ai';
import type { VoiceId } from '#lib/kokoro/kokoro-hiyori/index.ts';
import type { CatalogModelEntry, CatalogProviderEntity } from '#lib/ai/catalog/types.ts';

export type { LogLevel };

export type Provider = 'openai' | 'openai-compatible' | 'ollama' | 'openrouter';
export type ApiType = 'chat-completions' | 'responses';
export type ThemeMode = 'system' | 'light' | 'dark';
export type CharacterNameSuggestionMode = 'ai' | 'analytic';
export type ParallelRunMode = 'auto' | 'singleThreaded' | 'parallelAfterWriter' | 'parallelWithWriter';
export type BackgroundContextMode = 'rich' | 'compact';
export type CharacterProfileUpdateMethod = 'structuredMarkdown' | 'toolCalls';

export interface ProviderConfig {
	id: string;
	name: string;
	provider: Provider;
	apiType: ApiType;
	baseURL: string;
	model: string;
	apiKey?: string;
	corsBypassEnabled: boolean;
	wispProxyUrl: string;
	callSettings?: ProviderCallSettings;
}

/**
 * JSON-serializable provider option value; mirrors the AI SDK's internal providerOptions shape
 * so these settings can be spread directly into model calls.
 */
export type ProviderOptionValue = null | string | number | boolean | { [key: string]: ProviderOptionValue } | ProviderOptionValue[];

/**
 * Standard call options plus a provider-specific `providerOptions` passthrough,
 * used by catalog materialization for OpenRouter reasoning toggle/budget transport.
 */
export type ProviderCallSettings = LanguageModelCallOptions & {
	providerOptions?: Record<string, { [key: string]: ProviderOptionValue }>;
};

export interface RoleProfileSnapshot {
	roleAssignments: Record<string, string>;
	roleCallSettings: Record<string, LanguageModelCallOptions>;
	minorTaskAgentProviderRole: string;
	plotPlannerEnabled: boolean;
	plotPlannerProviderRole: string;
	defaultPlotMode: 'guidance' | 'phaseEvent';
	reevaluationFrequency: number;
	reviewerEnabled: boolean;
	reviewerProviderRole: string;
	reviewerMode: 'detailed' | 'quick';
	writerProviderRole: string;
	editorProviderRole: string;
	gameMasterProviderRole: string;
	summarizerProviderRole: string;
	memoryProviderRole: string;
	embeddingProviderRole: string;
}

export interface RoleProfile {
	id: string;
	name: string;
	snapshot: RoleProfileSnapshot;
}

export interface ApplyRoleProfileResult {
	applied: boolean;
	/** Role keys whose saved provider/model id no longer exists and fell back */
	missingProviderRoles: string[];
}

export interface Settings {
	providers: ProviderConfig[];
	/** models.dev catalog providers; models are configured here rather than as custom providers */
	catalogProviders: CatalogProviderEntity[];
	roleAssignments: Record<string, string>;
	/** Per-role Advanced Settings overrides; presence of an entry means the role overrides its provider's callSettings */
	roleCallSettings: Record<string, LanguageModelCallOptions>;
	roleProfiles: RoleProfile[];
	activeRoleProfileId: string | null;
	locale: string;
	themeMode: ThemeMode;
	colorTheme: string;
	logLevel: LogLevel;
	llmStreamLogInputMessages: boolean;
	llmStreamLogCompletedResponse: boolean;
	fontSize: number;
	memoryEnabled: boolean;
	inventoryEnabled: boolean;
	memoryProviderRole: string;
	embeddingProviderRole: string;
	plotPlannerProviderRole: string;
	plotPlannerEnabled: boolean;
	writerProviderRole: string;
	reviewerProviderRole: string;
	reviewerEnabled: boolean;
	reviewerMode: 'detailed' | 'quick';
	editorProviderRole: string;
	gameMasterProviderRole: string;
	summarizerProviderRole: string;
	minorTaskAgentProviderRole: string;
	importantPhraseHighlighting: boolean;
	targetWordCount: number;
	directorModeEnabled: boolean;
	characterProfileCompressorInterval: number;
	/** Scenes between summarization points; the Summaries snapshot is frozen for this many scenes. 0 = disabled. */
	summarizationPointInterval: number;
	/** When the background chain starts relative to the sequential phases; 'auto' resolves from the writer/summarizer providers. */
	parallelRun: ParallelRunMode;
	/** Background-phase context: rich = shared cacheable prefix; compact = act summary + latest scene material only. */
	backgroundContextMode: BackgroundContextMode;
	/** How the compressor submits profile updates: structured Markdown text or update-character-profile tool calls. */
	characterProfileUpdateMethod: CharacterProfileUpdateMethod;
	characterProfileImportanceThreshold: number;
	characterProfileMaxIncluded: number;
	phaseAdvancementThreshold: number;
	playerDivergenceThreshold: number;
	defaultPlotMode: 'guidance' | 'phaseEvent';
	reevaluationFrequency: number;
	ttsVoices: Record<Locale, VoiceId | null>;
	ttsSpeed: number;
	characterNameSuggestionMode: CharacterNameSuggestionMode;
	nameSuggestionQuotas: NameQuotaConfig;
	/** Manual sidebar story order; stories not listed sort first by updated_at DESC */
	storySortOrder: string[];
	/** Per-story "Group by Act Line" sidebar toggle (keyed by story id; absent = off) */
	groupByActLine: Record<string, boolean>;
	/** Desktop left sidebar width in px (md+ only) */
	sidebarWidth: number;
	/** Desktop left sidebar collapsed to icon strip (md+ only) */
	sidebarCollapsed: boolean;
	/** Desktop right input panel width in px (lg+ only) */
	rightPanelWidth: number;
	/** Desktop right input panel collapsed to icon strip (lg+ only) */
	rightPanelCollapsed: boolean;
	cloudSync?: {
		enabled: boolean;
		backend: 's3' | 'webdav';
		excludedStories?: { id: string; name: string }[];
		corsBypassEnabled?: boolean;
		wispProxyUrl?: string;
		s3?: {
			endpoint: string;
			region: string;
			bucket: string;
			prefix?: string;
			accessKeyId: string;
			secretAccessKey: string;
		};
		webdav?: { url: string; username: string; password: string };
	};
}

const STORAGE_KEY = 'hiyori-settings';

// Factory (not a module-level const) so detectDefaultLocale() runs lazily,
// avoiding a circular-init crash when i18n -> logger -> settings loads first.
function createDefaultRoleSnapshot(): RoleProfileSnapshot {
	return {
		roleAssignments: {},
		roleCallSettings: {},
		minorTaskAgentProviderRole: 'main',
		plotPlannerEnabled: true,
		plotPlannerProviderRole: 'main',
		defaultPlotMode: 'phaseEvent',
		reevaluationFrequency: 10,
		reviewerEnabled: true,
		reviewerProviderRole: 'main',
		reviewerMode: 'detailed',
		writerProviderRole: 'main',
		editorProviderRole: 'main',
		gameMasterProviderRole: 'main',
		summarizerProviderRole: 'main',
		memoryProviderRole: 'main',
		embeddingProviderRole: 'main',
	};
}

function createDefaults(): Settings {
	return {
		providers: [],
		catalogProviders: [],
		...createDefaultRoleSnapshot(),
		roleProfiles: [],
		activeRoleProfileId: null,
		locale: detectDefaultLocale(),
		themeMode: 'system',
		colorTheme: 'hiyori',
		logLevel: 'info',
		llmStreamLogInputMessages: false,
		llmStreamLogCompletedResponse: false,
		fontSize: 1.0,
		memoryEnabled: false,
		inventoryEnabled: false,
		importantPhraseHighlighting: false,
		targetWordCount: 400,
		directorModeEnabled: false,
		characterProfileCompressorInterval: 5, // scenes between compressor runs; 0 = disabled
		summarizationPointInterval: 8, // scenes between summarization points; 0 = disabled
		parallelRun: 'auto',
		backgroundContextMode: 'rich',
		characterProfileUpdateMethod: 'structuredMarkdown',
		characterProfileImportanceThreshold: 2, // 1=Protagonist, 2=Main, 3=Supporting, 4=Minor
		characterProfileMaxIncluded: 5, // hard cap on number of full-profile inlines
		phaseAdvancementThreshold: 5,
		playerDivergenceThreshold: 8,
		ttsVoices: { en: null, 'zh-Hant-HK': null },
		ttsSpeed: 1,
		characterNameSuggestionMode: 'analytic',
		nameSuggestionQuotas: DEFAULT_NAME_QUOTAS,
		storySortOrder: [],
		groupByActLine: {},
		sidebarWidth: 288,
		sidebarCollapsed: false,
		rightPanelWidth: 320,
		rightPanelCollapsed: false,
	};
}

/**
 * Apply font size preference by setting the --text-scaling CSS variable.
 */
export function applyFontSizePreference(fontSize: number): void {
	if (typeof document !== 'undefined') {
		document.documentElement.style.setProperty('--text-scaling', String(fontSize));
	}
}

export function applyTheme(mode: ThemeMode, colorTheme: string): void {
	if (typeof document === 'undefined') return;
	const html = document.documentElement;
	html.setAttribute('data-theme', colorTheme);
	html.classList.toggle('dark', mode === 'dark' || (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cloneCallSettingsMap(map: Record<string, LanguageModelCallOptions>): Record<string, LanguageModelCallOptions> {
	const result: Record<string, LanguageModelCallOptions> = {};
	if (!isPlainObject(map)) return result;
	for (const [role, cs] of Object.entries(map)) {
		if (isPlainObject(cs)) {
			result[role] = JSON.parse(JSON.stringify(cs)) as LanguageModelCallOptions;
		}
	}
	return result;
}

function normalizeRoleAssignments(value: unknown): Record<string, string> {
	if (!isPlainObject(value)) return {};
	const result: Record<string, string> = {};
	for (const [role, configId] of Object.entries(value)) {
		if (typeof configId === 'string') result[role] = configId;
	}
	return result;
}

function normalizeRoleField(value: unknown): string {
	return typeof value === 'string' && value.trim() ? value : 'main';
}

function normalizeRoleSnapshot(raw: unknown): RoleProfileSnapshot {
	const defaults = createDefaultRoleSnapshot();
	if (!isPlainObject(raw)) return defaults;
	const defaultPlotMode =
		raw.defaultPlotMode === 'guidance' || raw.defaultPlotMode === 'phaseEvent' ? raw.defaultPlotMode : defaults.defaultPlotMode;
	const reviewerMode = raw.reviewerMode === 'detailed' || raw.reviewerMode === 'quick' ? raw.reviewerMode : defaults.reviewerMode;
	const frequency = raw.reevaluationFrequency;
	const reevaluationFrequency =
		typeof frequency === 'number' && Number.isFinite(frequency)
			? Math.min(20, Math.max(1, frequency))
			: defaults.reevaluationFrequency;
	return {
		roleAssignments: normalizeRoleAssignments(raw.roleAssignments),
		roleCallSettings: isPlainObject(raw.roleCallSettings)
			? cloneCallSettingsMap(raw.roleCallSettings as Record<string, LanguageModelCallOptions>)
			: {},
		minorTaskAgentProviderRole: normalizeRoleField(raw.minorTaskAgentProviderRole),
		plotPlannerEnabled: typeof raw.plotPlannerEnabled === 'boolean' ? raw.plotPlannerEnabled : defaults.plotPlannerEnabled,
		plotPlannerProviderRole: normalizeRoleField(raw.plotPlannerProviderRole),
		defaultPlotMode,
		reevaluationFrequency,
		reviewerEnabled: typeof raw.reviewerEnabled === 'boolean' ? raw.reviewerEnabled : defaults.reviewerEnabled,
		reviewerProviderRole: normalizeRoleField(raw.reviewerProviderRole),
		reviewerMode,
		writerProviderRole: normalizeRoleField(raw.writerProviderRole),
		editorProviderRole: normalizeRoleField(raw.editorProviderRole),
		gameMasterProviderRole: normalizeRoleField(raw.gameMasterProviderRole),
		summarizerProviderRole: normalizeRoleField(raw.summarizerProviderRole),
		memoryProviderRole: normalizeRoleField(raw.memoryProviderRole),
		embeddingProviderRole: normalizeRoleField(raw.embeddingProviderRole),
	};
}

function normalizeRoleProfiles(value: unknown): RoleProfile[] {
	if (!Array.isArray(value)) return [];
	const profiles: RoleProfile[] = [];
	const seenIds = new SvelteSet<string>();
	for (const entry of value) {
		if (!isPlainObject(entry)) continue;
		const { id, name, snapshot } = entry;
		if (typeof id !== 'string' || !id || seenIds.has(id)) continue;
		const trimmedName = typeof name === 'string' ? name.trim() : '';
		if (!trimmedName) continue;
		if (!isPlainObject(snapshot)) continue;
		seenIds.add(id);
		profiles.push({ id, name: trimmedName, snapshot: normalizeRoleSnapshot(snapshot) });
	}
	return profiles;
}

function normalizeEnabledModels(value: unknown): CatalogModelEntry[] {
	if (!Array.isArray(value)) return [];
	return value.filter(
		(entry): entry is CatalogModelEntry =>
			isPlainObject(entry) &&
			typeof entry.id === 'string' &&
			entry.id.trim().length > 0 &&
			isPlainObject(entry.snapshot)
	);
}

function normalizeSettings(raw: Record<string, unknown>): Settings {
	const normalized = { ...createDefaults(), ...raw, ...normalizeRoleSnapshot(raw) } as Settings;

	if (Array.isArray(raw.providers)) {
		normalized.providers = raw.providers.filter(isPlainObject).map((p) => ({
			corsBypassEnabled: false,
			wispProxyUrl: 'ws://localhost:6001',
			...p,
		})) as unknown as ProviderConfig[];
	} else {
		normalized.providers = [];
	}

	if (Array.isArray(raw.catalogProviders)) {
		normalized.catalogProviders = raw.catalogProviders.filter(isPlainObject).map((e) => ({
			corsBypassEnabled: false,
			wispProxyUrl: 'ws://localhost:6001',
			...e,
			enabledModels: normalizeEnabledModels(e.enabledModels),
		})) as unknown as CatalogProviderEntity[];
	} else {
		normalized.catalogProviders = [];
	}

	normalized.roleProfiles = normalizeRoleProfiles(raw.roleProfiles);
	normalized.activeRoleProfileId =
		typeof raw.activeRoleProfileId === 'string' && normalized.roleProfiles.some((p) => p.id === raw.activeRoleProfileId)
			? raw.activeRoleProfileId
			: null;

	if (normalized.characterProfileUpdateMethod !== 'structuredMarkdown' && normalized.characterProfileUpdateMethod !== 'toolCalls') {
		normalized.characterProfileUpdateMethod = 'structuredMarkdown';
	}

	if (isPlainObject(raw.cloudSync)) {
		normalized.cloudSync = {
			corsBypassEnabled: false,
			wispProxyUrl: 'ws://localhost:6001',
			...(raw.cloudSync as NonNullable<Settings['cloudSync']>),
		};
	} else {
		delete normalized.cloudSync;
	}

	return normalized;
}

function loadSettings(): Settings {
	try {
		const stored = localStorage.getItem(STORAGE_KEY);
		if (stored) {
			const raw: unknown = JSON.parse(stored);
			if (isPlainObject(raw)) return normalizeSettings(raw);
		}
	} catch {
		// Invalid JSON or localStorage unavailable — use defaults
	}
	return createDefaults();
}

function persist(): void {
	if (typeof localStorage !== 'undefined') {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
	}
}

// eslint-disable-next-line prefer-const -- $state requires let
export let settings = $state<Settings>(loadSettings());

let roleProfileRevision = $state(0);

/** Apply initial preferences when store is initialized */
applyFontSizePreference(settings.fontSize);
applyTheme(settings.themeMode, settings.colorTheme);
setLogLevel(settings.logLevel);

export function getSettings(): Settings {
	return settings;
}

// --- Provider Config CRUD ---

/** Custom providers take precedence over catalog entries when ids collide. */
export function getProviderConfig(id: string): ProviderConfig | undefined {
	const custom = settings.providers.find((p) => p.id === id);
	if (custom) return custom;
	for (const entity of settings.catalogProviders) {
		const entry = entity.enabledModels.find((m) => m.id === id);
		if (entry) return materializeEntry(entity, entry);
	}
	return undefined;
}

function materializeEntry(entity: CatalogProviderEntity, entry: CatalogModelEntry): ProviderConfig {
	const callSettings: ProviderCallSettings = { ...entry.callSettings };
	if (entry.providerType === 'openrouter' && (entry.reasoningToggle || entry.reasoningBudget !== undefined)) {
		const reasoning: { enabled?: boolean; max_tokens?: number } = {};
		if (entry.reasoningToggle === 'on') reasoning.enabled = true;
		if (entry.reasoningToggle === 'off') reasoning.enabled = false;
		if (entry.reasoningBudget !== undefined) reasoning.max_tokens = entry.reasoningBudget;
		callSettings.providerOptions = {
			...callSettings.providerOptions,
			openrouter: { ...callSettings.providerOptions?.openrouter, reasoning },
		};
	} else if (entry.reasoningToggle === 'off') {
		// BD5: other providers transport the toggle via the standard call option; 'on'/default stays omitted (provider default).
		callSettings.reasoning = 'none';
	}
	return {
		id: entry.id,
		name: `${entity.displayName} · ${entry.snapshot.name}`,
		provider: entry.providerType,
		apiType: entry.apiType,
		baseURL: entry.baseURL ?? entity.baseURL,
		model: entry.modelId,
		apiKey: entity.apiKey,
		corsBypassEnabled: entity.corsBypassEnabled,
		wispProxyUrl: entity.wispProxyUrl,
		callSettings,
	};
}

/**
 * Returns the config with the role's Advanced Settings override applied, if any.
 * A role override replaces the provider's callSettings wholesale, except that catalog-materialized
 * providerOptions (e.g. OpenRouter reasoning transport) survive unless the override brings its own.
 */
function applyRoleCallSettings(config: ProviderConfig, roleKey: string): ProviderConfig {
	const override: ProviderCallSettings | undefined = settings.roleCallSettings[roleKey];
	if (override === undefined) return config;
	if (override.providerOptions === undefined && config.callSettings?.providerOptions !== undefined) {
		return { ...config, callSettings: { ...override, providerOptions: config.callSettings.providerOptions } };
	}
	return { ...config, callSettings: override };
}

export function getMainProviderConfig(): ProviderConfig | undefined {
	const id = settings.roleAssignments['main'];
	if (!id) return undefined;
	const config = getProviderConfig(id);
	if (!config) return undefined;
	return applyRoleCallSettings(config, 'main');
}

/**
 * Resolves a pipeline role's provider config.
 * Advanced Settings precedence: the role's own override > the selected provider role's
 * override (e.g. 'main') > the provider config's own callSettings.
 */
function resolvePipelineRoleProviderConfig(roleKey: string, providerRole: string): ProviderConfig | undefined {
	const role = providerRole || 'main';
	const id = settings.roleAssignments[role];
	const config = id ? getProviderConfig(id) : getProviderConfig(role);
	if (!config?.model) return undefined;
	return applyRoleCallSettings(config, settings.roleCallSettings[roleKey] !== undefined ? roleKey : role);
}

export function getMemoryProviderConfig(): ProviderConfig | undefined {
	return resolvePipelineRoleProviderConfig('memory', settings.memoryProviderRole);
}

/** Resolved memory provider config type (non-nullable after successful resolution) */
export type MemoryProviderConfig = NonNullable<ReturnType<typeof getMemoryProviderConfig>>;

export function getEmbeddingProviderConfig(): ProviderConfig | undefined {
	return resolvePipelineRoleProviderConfig('embedding', settings.embeddingProviderRole);
}

export type EmbeddingProviderConfig = NonNullable<ReturnType<typeof getEmbeddingProviderConfig>>;

export function getReviewerProviderConfig(): ProviderConfig | undefined {
	return resolvePipelineRoleProviderConfig('reviewer', settings.reviewerProviderRole);
}

export type ReviewerProviderConfig = NonNullable<ReturnType<typeof getReviewerProviderConfig>>;

export function getPlotPlannerProviderConfig(): ProviderConfig | undefined {
	return resolvePipelineRoleProviderConfig('plotPlanner', settings.plotPlannerProviderRole);
}

export type PlotPlannerProviderConfig = NonNullable<ReturnType<typeof getPlotPlannerProviderConfig>>;

export function getWriterProviderConfig(): ProviderConfig | undefined {
	return resolvePipelineRoleProviderConfig('writer', settings.writerProviderRole);
}

export type WriterProviderConfig = NonNullable<ReturnType<typeof getWriterProviderConfig>>;

export function getEditorProviderConfig(): ProviderConfig | undefined {
	return resolvePipelineRoleProviderConfig('editor', settings.editorProviderRole);
}

export type EditorProviderConfig = NonNullable<ReturnType<typeof getEditorProviderConfig>>;

export function getGameMasterProviderConfig(): ProviderConfig | undefined {
	return resolvePipelineRoleProviderConfig('gameMaster', settings.gameMasterProviderRole);
}

export type GameMasterProviderConfig = NonNullable<ReturnType<typeof getGameMasterProviderConfig>>;

export function getSummarizerProviderConfig(): ProviderConfig | undefined {
	return resolvePipelineRoleProviderConfig('summarizer', settings.summarizerProviderRole);
}

export type SummarizerProviderConfig = NonNullable<ReturnType<typeof getSummarizerProviderConfig>>;

export function getMinorTaskAgentProviderConfig(): ProviderConfig | undefined {
	return resolvePipelineRoleProviderConfig('minorTaskAgent', settings.minorTaskAgentProviderRole);
}

export type MinorTaskAgentProviderConfig = NonNullable<ReturnType<typeof getMinorTaskAgentProviderConfig>>;

export function isPhraseHighlightingEnabled(): boolean {
	return settings.importantPhraseHighlighting && !!getMinorTaskAgentProviderConfig();
}

export function getTTSVoiceByLocale(locale: Locale): VoiceId | null {
	return settings.ttsVoices[locale] ?? null;
}

export function getTTSSpeed(): number {
	return settings.ttsSpeed;
}

export function isMemoryCapable(): boolean {
	try {
		return getDatabase().isSqliteVecAvailable();
	} catch {
		return false;
	}
}

export function isMemoryAvailable(): boolean {
	return settings.memoryEnabled && isMemoryCapable();
}

export function isInventoryAvailable(): boolean {
	return settings.inventoryEnabled;
}

export function isPlotPlannerEnabled(): boolean {
	return settings.plotPlannerEnabled && !!getPlotPlannerProviderConfig();
}

export function isReviewerEnabled(): boolean {
	return settings.reviewerEnabled;
}

export function isDirectorModeEnabled(): boolean {
	return settings.directorModeEnabled;
}

export function isQuickReview(): boolean {
	return settings.reviewerMode === 'quick';
}

export function getReevaluationFrequency(): number {
	return settings.reevaluationFrequency;
}

export function getDefaultPlotMode(): 'guidance' | 'phaseEvent' {
	return settings.defaultPlotMode;
}

export function getCharacterNameSuggestionMode(): CharacterNameSuggestionMode {
	return settings.characterNameSuggestionMode;
}

export function getNameSuggestionQuotas(): NameQuotaConfig {
	const quotas = settings.nameSuggestionQuotas;
	if (!quotas) return DEFAULT_NAME_QUOTAS;
	return { budgets: quotas.budgets ?? {}, ratio: quotas.ratio ?? DEFAULT_NAME_QUOTAS.ratio };
}

export function getProviderConfigForRole(role: string): ProviderConfig | undefined {
	const id = settings.roleAssignments[role];
	if (!id) return undefined;
	const config = getProviderConfig(id);
	if (!config) return undefined;
	return applyRoleCallSettings(config, role);
}

export function addProviderConfig(partial: Omit<ProviderConfig, 'id'>): ProviderConfig {
	const config: ProviderConfig = { ...partial, id: uuidv4() };
	settings.providers = [...settings.providers, config];
	persist();
	return config;
}

export function updateProviderConfig(id: string, partial: Partial<Omit<ProviderConfig, 'id'>>): void {
	settings.providers = settings.providers.map((p) => (p.id === id ? { ...p, ...partial } : p));
	persist();
}

/** Reorders providers to match the given ids; ids not listed keep their relative order at the end. */
export function reorderProviders(orderedIds: string[]): void {
	const index = (id: string) => {
		const position = orderedIds.indexOf(id);
		return position === -1 ? orderedIds.length : position;
	};
	settings.providers = [...settings.providers].sort((a, b) => index(a.id) - index(b.id));
	persist();
}

/** Removes role assignments pointing at any of the given provider or catalog entry ids. */
export function cleanupRoleAssignments(removedIds: string[]): void {
	if (removedIds.length === 0) return;
	settings.roleAssignments = omitBy(settings.roleAssignments, (configId) => removedIds.includes(configId));
	persist();
}

export function deleteProviderConfig(id: string): void {
	settings.providers = settings.providers.filter((p) => p.id !== id);
	cleanupRoleAssignments([id]);
	persist();
}

export function addCatalogProvider(entity: Omit<CatalogProviderEntity, 'id'>): CatalogProviderEntity {
	const created: CatalogProviderEntity = { ...entity, id: uuidv4() };
	settings.catalogProviders = [...settings.catalogProviders, created];
	if (!settings.roleAssignments['main'] && created.enabledModels.length > 0) {
		settings.roleAssignments['main'] = created.enabledModels[0].id;
	}
	persist();
	return created;
}

export function updateCatalogProvider(id: string, partial: Partial<Omit<CatalogProviderEntity, 'id'>>): void {
	settings.catalogProviders = settings.catalogProviders.map((e) => (e.id === id ? { ...e, ...partial } : e));
	persist();
}

/** Also clears role assignments pointing at any of the entity's model entries. */
export function deleteCatalogProvider(id: string): void {
	const entity = settings.catalogProviders.find((e) => e.id === id);
	if (!entity) return;
	settings.catalogProviders = settings.catalogProviders.filter((e) => e.id !== id);
	cleanupRoleAssignments(entity.enabledModels.map((m) => m.id));
	persist();
}

/** Reorders catalog providers to match the given entity ids; ids not listed keep their relative order at the end. */
export function reorderCatalogProviders(orderedEntityIds: string[]): void {
	const index = (id: string) => {
		const position = orderedEntityIds.indexOf(id);
		return position === -1 ? orderedEntityIds.length : position;
	};
	settings.catalogProviders = [...settings.catalogProviders].sort((a, b) => index(a.id) - index(b.id));
	persist();
}

export function assignRole(role: string, providerConfigId: string): void {
	settings.roleAssignments[role] = providerConfigId;
	persist();
}

export function getRoleCallSettings(role: string): LanguageModelCallOptions | undefined {
	return settings.roleCallSettings[role];
}

/** Pass `undefined` to remove the override (role falls back to its provider's settings) */
export function setRoleCallSettings(role: string, callSettings: LanguageModelCallOptions | undefined): void {
	const current = settings.roleCallSettings[role];
	if (callSettings === undefined) {
		if (current === undefined) return;
		delete settings.roleCallSettings[role];
	} else {
		// Skip no-op writes: a fresh reference would re-trigger reactive readers
		if (isEqual(current, callSettings)) return;
		settings.roleCallSettings[role] = callSettings;
	}
	persist();
}

// --- Role Profiles ---

const PIPELINE_ROLE_FIELDS = [
	['minorTaskAgentProviderRole', 'minorTaskAgent'],
	['plotPlannerProviderRole', 'plotPlanner'],
	['reviewerProviderRole', 'reviewer'],
	['writerProviderRole', 'writer'],
	['editorProviderRole', 'editor'],
	['gameMasterProviderRole', 'gameMaster'],
	['summarizerProviderRole', 'summarizer'],
	['memoryProviderRole', 'memory'],
	['embeddingProviderRole', 'embedding'],
] as const;

function captureCurrentRoleSnapshot(): RoleProfileSnapshot {
	return {
		roleAssignments: { ...settings.roleAssignments },
		roleCallSettings: cloneCallSettingsMap(settings.roleCallSettings),
		minorTaskAgentProviderRole: settings.minorTaskAgentProviderRole,
		plotPlannerEnabled: settings.plotPlannerEnabled,
		plotPlannerProviderRole: settings.plotPlannerProviderRole,
		defaultPlotMode: settings.defaultPlotMode,
		reevaluationFrequency: settings.reevaluationFrequency,
		reviewerEnabled: settings.reviewerEnabled,
		reviewerProviderRole: settings.reviewerProviderRole,
		reviewerMode: settings.reviewerMode,
		writerProviderRole: settings.writerProviderRole,
		editorProviderRole: settings.editorProviderRole,
		gameMasterProviderRole: settings.gameMasterProviderRole,
		summarizerProviderRole: settings.summarizerProviderRole,
		memoryProviderRole: settings.memoryProviderRole,
		embeddingProviderRole: settings.embeddingProviderRole,
	};
}

function replaceSettings(next: Settings): void {
	for (const key of Object.keys(settings)) {
		if (!(key in next)) {
			delete (settings as unknown as Record<string, unknown>)[key];
		}
	}
	Object.assign(settings, next);
	roleProfileRevision += 1;
	persist();
}

export function getRoleProfileRevision(): number {
	return roleProfileRevision;
}

function resolveRoleProfileSnapshot(snapshot: RoleProfileSnapshot): {
	resolvedSnapshot: RoleProfileSnapshot;
	missingProviderRoles: string[];
} {
	const missingProviderRoles: string[] = [];
	const roleAssignments: Record<string, string> = {};

	const savedMain = snapshot.roleAssignments['main'];
	if (savedMain && getProviderConfig(savedMain)) {
		roleAssignments['main'] = savedMain;
	} else {
		if (savedMain) missingProviderRoles.push('main');
		const currentMain = settings.roleAssignments['main'];
		if (currentMain && getProviderConfig(currentMain)) roleAssignments['main'] = currentMain;
	}
	for (const [roleKey, configId] of Object.entries(snapshot.roleAssignments)) {
		if (roleKey === 'main') continue;
		if (getProviderConfig(configId)) roleAssignments[roleKey] = configId;
	}

	const resolvedSnapshot: RoleProfileSnapshot = {
		roleAssignments,
		roleCallSettings: cloneCallSettingsMap(snapshot.roleCallSettings),
		minorTaskAgentProviderRole: snapshot.minorTaskAgentProviderRole,
		plotPlannerEnabled: snapshot.plotPlannerEnabled,
		plotPlannerProviderRole: snapshot.plotPlannerProviderRole,
		defaultPlotMode: snapshot.defaultPlotMode,
		reevaluationFrequency: snapshot.reevaluationFrequency,
		reviewerEnabled: snapshot.reviewerEnabled,
		reviewerProviderRole: snapshot.reviewerProviderRole,
		reviewerMode: snapshot.reviewerMode,
		writerProviderRole: snapshot.writerProviderRole,
		editorProviderRole: snapshot.editorProviderRole,
		gameMasterProviderRole: snapshot.gameMasterProviderRole,
		summarizerProviderRole: snapshot.summarizerProviderRole,
		memoryProviderRole: snapshot.memoryProviderRole,
		embeddingProviderRole: snapshot.embeddingProviderRole,
	};

	for (const [field, roleKey] of PIPELINE_ROLE_FIELDS) {
		const savedValue = snapshot[field] || 'main';
		if (savedValue === 'main' || getProviderConfig(savedValue) || roleAssignments[savedValue]) {
			resolvedSnapshot[field] = savedValue;
		} else {
			missingProviderRoles.push(roleKey);
			resolvedSnapshot[field] = 'main';
		}
	}

	return { resolvedSnapshot, missingProviderRoles };
}

export function isActiveRoleProfileModified(): boolean {
	const activeId = settings.activeRoleProfileId;
	if (!activeId) return false;
	const profile = settings.roleProfiles.find((p) => p.id === activeId);
	if (!profile) return false;
	return !isEqual(captureCurrentRoleSnapshot(), profile.snapshot);
}

export function canRevertActiveRoleProfile(): boolean {
	const activeId = settings.activeRoleProfileId;
	if (!activeId) return false;
	const profile = settings.roleProfiles.find((p) => p.id === activeId);
	if (!profile) return false;
	return !isEqual(captureCurrentRoleSnapshot(), resolveRoleProfileSnapshot(profile.snapshot).resolvedSnapshot);
}

export function createRoleProfile(name: string): RoleProfile {
	const trimmed = name.trim();
	if (!trimmed) throw new Error('Profile name is required');
	const profile: RoleProfile = {
		id: uuidv4(),
		name: trimmed,
		snapshot: captureCurrentRoleSnapshot(),
	};
	settings.roleProfiles = [...settings.roleProfiles, profile];
	settings.activeRoleProfileId = profile.id;
	persist();
	return profile;
}

export function applyRoleProfile(id: string): ApplyRoleProfileResult {
	const profile = settings.roleProfiles.find((p) => p.id === id);
	if (!profile) return { applied: false, missingProviderRoles: [] };

	const { resolvedSnapshot, missingProviderRoles } = resolveRoleProfileSnapshot(profile.snapshot);

	settings.roleAssignments = resolvedSnapshot.roleAssignments;
	settings.roleCallSettings = resolvedSnapshot.roleCallSettings;

	for (const [field] of PIPELINE_ROLE_FIELDS) {
		settings[field] = resolvedSnapshot[field];
	}

	settings.plotPlannerEnabled = resolvedSnapshot.plotPlannerEnabled;
	settings.defaultPlotMode = resolvedSnapshot.defaultPlotMode;
	settings.reevaluationFrequency = resolvedSnapshot.reevaluationFrequency;
	settings.reviewerEnabled = resolvedSnapshot.reviewerEnabled;
	settings.reviewerMode = resolvedSnapshot.reviewerMode;
	settings.activeRoleProfileId = profile.id;
	roleProfileRevision += 1;
	persist();
	return { applied: true, missingProviderRoles };
}

export function updateRoleProfile(id: string): boolean {
	const profile = settings.roleProfiles.find((p) => p.id === id);
	if (!profile) return false;
	profile.snapshot = captureCurrentRoleSnapshot();
	settings.activeRoleProfileId = id;
	persist();
	return true;
}

export function renameRoleProfile(id: string, name: string): boolean {
	const trimmed = name.trim();
	if (!trimmed) return false;
	const profile = settings.roleProfiles.find((p) => p.id === id);
	if (!profile) return false;
	profile.name = trimmed;
	persist();
	return true;
}

export function deleteRoleProfile(id: string): boolean {
	const profile = settings.roleProfiles.find((p) => p.id === id);
	if (!profile) return false;
	settings.roleProfiles = settings.roleProfiles.filter((p) => p.id !== id);
	if (settings.activeRoleProfileId === id) {
		settings.activeRoleProfileId = null;
	}
	persist();
	return true;
}

export function serializeSettings(): string {
	return JSON.stringify(settings, null, 2);
}

export function importSettingsJson(json: string): void {
	let parsed: unknown;
	try {
		parsed = JSON.parse(json);
	} catch {
		throw new Error('Invalid settings.json: expected a JSON object');
	}
	if (!isPlainObject(parsed)) {
		throw new Error('Invalid settings.json: expected a JSON object');
	}
	replaceSettings(normalizeSettings(parsed));
	applyFontSizePreference(settings.fontSize);
	applyTheme(settings.themeMode, settings.colorTheme);
	setLogLevel(settings.logLevel);
}

type UpdatableSettings = Omit<Settings, 'providers' | 'roleAssignments' | 'roleCallSettings' | 'roleProfiles' | 'activeRoleProfileId'>;

// --- Global Settings ---

export async function updateSettings(partial: Partial<UpdatableSettings>): Promise<void> {
	const prevFontSize = settings.fontSize;
	const prevLogLevel = settings.logLevel;
	const prevLocale = settings.locale;

	for (const [key, value] of Object.entries(partial)) {
		if (value !== undefined) {
			(settings as unknown as Record<string, unknown>)[key] = value;
		}
	}
	persist();

	// Apply font size preference when fontSize changes
	if (partial.fontSize !== undefined && partial.fontSize !== prevFontSize) {
		applyFontSizePreference(settings.fontSize);
	}

	// Apply theme when themeMode or colorTheme changes
	if (partial.themeMode !== undefined || partial.colorTheme !== undefined) {
		applyTheme(settings.themeMode, settings.colorTheme);
	}

	// Sync log level to the logging layer and Rust backend
	if (partial.logLevel !== undefined && partial.logLevel !== prevLogLevel) {
		setLogLevel(partial.logLevel);
		try {
			const { invoke } = await import('@tauri-apps/api/core');
			await invoke('set_log_level', { level: partial.logLevel });
		} catch {
			// Rust backend may not be available in all environments
		}
	}

	// Sync locale to i18n system and locale strings
	if (partial.locale !== undefined && partial.locale !== prevLocale) {
		try {
			await setLocale(partial.locale);
		} catch (err) {
			console.error('Failed to sync locale to i18n:', err);
		}
		// Only reload locale strings if no story is active
		// (stories.svelte.ts handles locale string loading on story select)
		try {
			const { getActiveStoryId } = await import('#lib/stores/stories.svelte.ts');
			if (!getActiveStoryId()) {
				const { setActiveLocale } = await import('#lib/fs/prompt-loader.ts');
				setActiveLocale(partial.locale);
				const { loadLocaleStrings } = await import('#lib/localization/index.ts');
				await loadLocaleStrings(partial.locale);
			}
		} catch (err) {
			console.error('Failed to sync locale strings:', err);
		}
	}
}

export async function resetConfiguration(): Promise<void> {
	try {
		await fs.remove('config');
	} catch {
		// config/ may not exist — that's fine
	}
	localStorage.removeItem(STORAGE_KEY);
	replaceSettings(createDefaults());
	setLogLevel(settings.logLevel);
}

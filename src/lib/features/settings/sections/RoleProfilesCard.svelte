<script lang="ts">
	import {
		applyRoleProfile,
		canRevertActiveRoleProfile,
		createRoleProfile,
		deleteRoleProfile,
		isActiveRoleProfileModified,
		renameRoleProfile,
		settings,
		updateRoleProfile,
	} from '#lib/stores/settings.svelte.ts';
	import { t } from '#lib/i18n/index.ts';
	import Card from '#lib/components/ui/Card.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import Icon from '#lib/components/ui/Icon.svelte';
	import Modal from '#lib/components/ui/Modal.svelte';
	import TextField from '#lib/components/ui/TextField.svelte';
	import ThemedSelect from '#lib/components/ThemedSelect.svelte';

	const ROLE_LABEL_KEYS: Record<string, string> = {
		main: 'settings.mainProvider',
		minorTaskAgent: 'settings.minorTaskAgent',
		plotPlanner: 'settings.plotPlanner',
		reviewer: 'settings.reviewer',
		writer: 'settings.writer',
		editor: 'settings.editor',
		gameMaster: 'settings.gameMaster',
		summarizer: 'settings.summarizer',
		memory: 'settings.memoryProvider',
		embedding: 'settings.embeddingProvider',
	};

	let missingProviderRoles = $state<string[]>([]);

	const activeProfile = $derived(settings.roleProfiles.find((p) => p.id === settings.activeRoleProfileId) ?? null);
	const isModified = $derived(isActiveRoleProfileModified());
	const canRevert = $derived(canRevertActiveRoleProfile());
	const profileItems = $derived(settings.roleProfiles.map((p) => ({ label: p.name, value: p.id })));
	const missingRolesLabel = $derived(
		missingProviderRoles
			.map((role) => {
				const key = ROLE_LABEL_KEYS[role];
				return key ? t(key) : role;
			})
			.join(', ')
	);

	let createOpen = $state(false);
	let createName = $state('');
	let createError = $state('');

	let renameOpen = $state(false);
	let renameName = $state('');
	let renameError = $state('');

	let deleteOpen = $state(false);

	$effect(() => {
		void createName;
		createError = '';
	});

	$effect(() => {
		void renameName;
		renameError = '';
	});

	function openCreateModal(): void {
		createName = '';
		createError = '';
		createOpen = true;
	}

	function openRenameModal(): void {
		if (!activeProfile) return;
		renameName = activeProfile.name;
		renameError = '';
		renameOpen = true;
	}

	function handleSelectProfile(value: string): void {
		if (!value) return;
		const result = applyRoleProfile(value);
		missingProviderRoles = result.missingProviderRoles;
	}

	function handleUpdate(): void {
		if (!activeProfile) return;
		updateRoleProfile(activeProfile.id);
		missingProviderRoles = [];
	}

	function handleRevert(): void {
		if (!activeProfile) return;
		const result = applyRoleProfile(activeProfile.id);
		missingProviderRoles = result.missingProviderRoles;
	}

	function handleCreateSubmit(): void {
		const trimmed = createName.trim();
		if (!trimmed) {
			createError = t('settings.roleProfiles.nameRequired');
			return;
		}
		if (settings.roleProfiles.some((p) => p.name.toLowerCase() === trimmed.toLowerCase())) {
			createError = t('settings.roleProfiles.nameDuplicate');
			return;
		}
		createRoleProfile(trimmed);
		missingProviderRoles = [];
		createOpen = false;
	}

	function handleRenameSubmit(): void {
		if (!activeProfile) return;
		const trimmed = renameName.trim();
		if (!trimmed) {
			renameError = t('settings.roleProfiles.nameRequired');
			return;
		}
		if (settings.roleProfiles.some((p) => p.id !== activeProfile.id && p.name.toLowerCase() === trimmed.toLowerCase())) {
			renameError = t('settings.roleProfiles.nameDuplicate');
			return;
		}
		renameRoleProfile(activeProfile.id, trimmed);
		renameOpen = false;
	}

	function handleDeleteConfirm(): void {
		if (!activeProfile) return;
		deleteRoleProfile(activeProfile.id);
		missingProviderRoles = [];
		deleteOpen = false;
	}
</script>

<Card title={t('settings.roleProfiles.title')} description={t('settings.roleProfiles.description')}>
	{#if settings.roleProfiles.length === 0}
		<div class="space-y-3">
			<p class="text-sm text-surface-500">{t('settings.roleProfiles.empty')}</p>
			<Button class="min-h-11" onclick={openCreateModal}>{t('settings.roleProfiles.saveAsNew')}</Button>
		</div>
	{:else}
		<div class="space-y-3">
			<div class="flex flex-wrap items-end gap-2">
				<div class="flex-1 min-w-48">
					<ThemedSelect
						items={profileItems}
						value={settings.activeRoleProfileId ?? ''}
						onValueChange={handleSelectProfile}
						placeholder={t('settings.roleProfiles.selectPlaceholder')}
					/>
				</div>
				<Button class="min-h-11 shrink-0" onclick={openCreateModal}>{t('settings.roleProfiles.saveNew')}</Button>
			</div>

			{#if activeProfile}
				<div class="flex flex-wrap items-center justify-between gap-2">
					{#if isModified}
						<span class="badge preset-tonal text-xs text-warning-600-400">{t('settings.roleProfiles.modified')}</span>
					{:else}
						<span class="badge preset-tonal text-xs text-success-600-400">{t('settings.roleProfiles.active')}</span>
					{/if}
					<div class="flex flex-wrap items-center gap-1.5">
						{#if isModified}
							<Button variant="filled" class="min-h-11" onclick={handleUpdate}>{t('settings.roleProfiles.update')}</Button>
						{/if}
						{#if canRevert}
							<Button variant="tonal" class="min-h-11" onclick={handleRevert}>{t('settings.roleProfiles.revert')}</Button>
						{/if}
						<Button variant="tonal" class="min-h-11" onclick={openRenameModal}>{t('settings.roleProfiles.rename')}</Button>
						<Button variant="tonal" class="min-h-11 text-error-700-300" onclick={() => (deleteOpen = true)}>
							{t('settings.roleProfiles.delete')}
						</Button>
					</div>
				</div>
			{/if}

			{#if missingProviderRoles.length > 0}
				<div
					class="border border-warning-500/30 bg-warning-500/10 rounded-lg p-3 text-xs text-warning-700-300 flex items-start gap-2"
					role="alert"
				>
					<Icon name="triangle-alert" class="h-4 w-4 shrink-0" />
					<span class="flex-1">
						{t('settings.roleProfiles.missingProvidersWarning', { roles: missingRolesLabel })}
					</span>
					<button
						type="button"
						class="shrink-0 inline-flex items-center justify-center min-h-11 min-w-11 -m-2 rounded hover:bg-warning-500/20"
						aria-label={t('settings.close')}
						onclick={() => (missingProviderRoles = [])}
					>
						<Icon name="x" class="h-3.5 w-3.5" />
					</button>
				</div>
			{/if}
		</div>
	{/if}
</Card>

<Modal bind:open={createOpen} title={t('settings.roleProfiles.createTitle')} onclose={() => (createOpen = false)}>
	{#snippet body()}
		<form
			class="space-y-4"
			onsubmit={(e) => {
				e.preventDefault();
				handleCreateSubmit();
			}}
		>
			<div class="space-y-1">
				<TextField
					label={t('settings.roleProfiles.nameLabel')}
					placeholder={t('settings.roleProfiles.namePlaceholder')}
					bind:value={createName}
				/>
				{#if createError}
					<p class="text-xs text-error-500">{createError}</p>
				{/if}
			</div>
			<div class="flex gap-2">
				<Button class="flex-1 min-h-11" onclick={() => (createOpen = false)}>{t('settings.cancel')}</Button>
				<Button variant="filled" type="submit" class="flex-1 min-h-11">{t('settings.save')}</Button>
			</div>
		</form>
	{/snippet}
</Modal>

<Modal bind:open={renameOpen} title={t('settings.roleProfiles.renameTitle')} onclose={() => (renameOpen = false)}>
	{#snippet body()}
		<form
			class="space-y-4"
			onsubmit={(e) => {
				e.preventDefault();
				handleRenameSubmit();
			}}
		>
			<div class="space-y-1">
				<TextField
					label={t('settings.roleProfiles.nameLabel')}
					placeholder={t('settings.roleProfiles.namePlaceholder')}
					bind:value={renameName}
				/>
				{#if renameError}
					<p class="text-xs text-error-500">{renameError}</p>
				{/if}
			</div>
			<div class="flex gap-2">
				<Button class="flex-1 min-h-11" onclick={() => (renameOpen = false)}>{t('settings.cancel')}</Button>
				<Button variant="filled" type="submit" class="flex-1 min-h-11">{t('settings.save')}</Button>
			</div>
		</form>
	{/snippet}
</Modal>

<Modal bind:open={deleteOpen} title={t('settings.roleProfiles.deleteTitle')} variant="danger" onclose={() => (deleteOpen = false)}>
	{#snippet body()}
		<p class="text-sm text-surface-700-300">
			{activeProfile ? t('settings.roleProfiles.deleteConfirm', { name: activeProfile.name }) : ''}
		</p>
	{/snippet}
	{#snippet footer()}
		<div class="flex gap-2">
			<Button class="flex-1 min-h-11" onclick={() => (deleteOpen = false)}>{t('settings.cancel')}</Button>
			<Button variant="filled-error" class="flex-1 min-h-11" onclick={handleDeleteConfirm}>
				{t('settings.roleProfiles.delete')}
			</Button>
		</div>
	{/snippet}
</Modal>

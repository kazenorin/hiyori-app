<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import { getRoleCallSettings, getRoleProfileRevision, setRoleCallSettings } from '#lib/stores/settings.svelte.ts';
	import { roleCatalogConstraints } from '#lib/features/settings/role-catalog.ts';
	import AdvancedSettingsEditor from '#lib/components/chat/AdvancedSettingsEditor.svelte';

	interface Props {
		role: string;
	}

	let { role }: Props = $props();

	const override = $derived(getRoleCallSettings(role));
	const catalogConstraints = $derived(roleCatalogConstraints(role));
	const revision = $derived(getRoleProfileRevision());
</script>

<div class="mt-2 pt-2 border-t border-surface-200-800 space-y-2">
	<label class="flex items-center gap-2 cursor-pointer">
		<input
			type="checkbox"
			class="checkbox"
			checked={override !== undefined}
			onchange={(e) => setRoleCallSettings(role, (e.currentTarget as HTMLInputElement).checked ? {} : undefined)}
		/>
		<span class="text-xs font-medium text-surface-600-400">{t('settings.overrideAdvancedSettings')}</span>
	</label>
	<span class="text-xs text-surface-500 block">{t('settings.advancedSettingsFollowHint')}</span>
	{#if override !== undefined}
		{#key revision}
			<!-- `cs ?? {}`: an enabled override with no fields set still replaces the provider's settings, except catalog `providerOptions`, which `applyRoleCallSettings` preserves -->
			<AdvancedSettingsEditor callSettings={override} {catalogConstraints} onValueChange={(cs) => setRoleCallSettings(role, cs ?? {})} />
		{/key}
	{/if}
</div>

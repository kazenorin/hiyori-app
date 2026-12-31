<script lang="ts">
	import { t } from '#lib/i18n/index.ts';

	interface Props {
		customized: boolean;
	}

	let { customized }: Props = $props();
</script>

<span
	class="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium {customized
		? 'bg-primary-500/15 text-primary-600-400'
		: 'bg-surface-200-800 text-surface-500'}"
>
	{customized ? t('storySettings.prompts.status.customized') : t('storySettings.prompts.status.default')}
</span>

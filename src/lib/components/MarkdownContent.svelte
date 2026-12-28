<script lang="ts">
	import { marked } from 'marked';
	import DOMPurify from 'dompurify';
	import { preprocessDialogue } from '#lib/utils/dialogue-preprocessor.ts';

	interface Props {
		content: string;
		characterNames?: string[];
		importantPhrases?: string[];
	}

	let { content, characterNames = [], importantPhrases = [] }: Props = $props();

	let html = $derived(
		DOMPurify.sanitize(marked.parse(preprocessDialogue(content, characterNames, importantPhrases), { async: false }) as string)
	);
</script>

<div class="markdown-content">
	<!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitized via DOMPurify -->
	{@html html}
</div>

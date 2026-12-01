import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('#lib/localization/index.ts', () => ({
	ls: (key: string) => {
		const labels: Record<string, string> = {
			'common.labels.requirementCategories.must': 'Must',
			'common.labels.requirementCategories.should': 'Should',
			'common.labels.requirementCategories.may': 'May',
			'common.labels.requirementCategories.mustNot': 'Must not',
			'common.labels.requirementCategories.will': 'Will',
		};
		return labels[key] ?? key;
	},
	loadLocaleStrings: vi.fn(async () => {}),
}));

import { InMemoryFileSystem } from '#lib/fs/file-system-in-memory.ts';
import { setFileSystem } from '#lib/fs/file-system.ts';
import { readRequirementsBlock } from '#lib/fs/requirements-files.ts';
import {
	exitWorldBuilderMode,
	getRequirementsBlock,
	getRequirementsLoaded,
	handleRecordRequirement,
	appendRequirementToSidecar,
	saveRequirementsBlock,
} from '#lib/features/world-builder/world-builder.svelte.ts';

describe('world-builder recorded requirements', () => {
	beforeEach(() => {
		exitWorldBuilderMode();
	});

	it('records a world-builder requirement in the verbatim block', async () => {
		await handleRecordRequirement('must', 'A');
		expect(getRequirementsBlock()).toBe('- **Must:** A');
		expect(getRequirementsLoaded()).toBe(true);
	});

	it('dedups an exact rendered line', async () => {
		await handleRecordRequirement('must', 'A');
		await handleRecordRequirement('must', 'A');
		expect(getRequirementsBlock()).toBe('- **Must:** A');
	});

	it('keeps the same text under a different category', async () => {
		await handleRecordRequirement('must', 'A');
		await handleRecordRequirement('may', 'A');
		expect(getRequirementsBlock()).toBe('- **Must:** A\n- **May:** A');
	});

	it('clears the block on reset', async () => {
		await handleRecordRequirement('may', 'B');
		exitWorldBuilderMode();
		expect(getRequirementsBlock()).toBe('');
	});

	it('saves the exact edited block without parsing it', async () => {
		await saveRequirementsBlock('- **Must:** A\n  continuation text\n');
		expect(getRequirementsBlock()).toBe('- **Must:** A\n  continuation text\n');
	});
});

describe('act-plot sidecar concurrency', () => {
	const DIR = '/story/act-1/main-line';

	beforeEach(() => {
		setFileSystem(new InMemoryFileSystem());
	});

	it('serializes concurrent appends so no requirement is dropped', async () => {
		// The AI SDK runs multiple tool calls from one assistant turn concurrently;
		// an unguarded read-modify-write would let the last write clobber the others.
		const bodies = await Promise.all([
			appendRequirementToSidecar(DIR, { category: 'must', requirement: 'A' }),
			appendRequirementToSidecar(DIR, { category: 'should', requirement: 'B' }),
			appendRequirementToSidecar(DIR, { category: 'may', requirement: 'C' }),
		]);

		const body = await readRequirementsBlock(DIR);
		const lines = body.split('\n').filter((line) => line.trim() !== '');
		expect(lines).toHaveLength(3);
		expect(body).toContain('A');
		expect(body).toContain('B');
		expect(body).toContain('C');
		expect(bodies[0]).toContain('A');
		expect(bodies[1]).toContain('B');
		expect(bodies[2]).toContain('C');
	});
});

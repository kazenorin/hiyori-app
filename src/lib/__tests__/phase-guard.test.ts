import { describe, it, expect, vi } from 'vitest';
import { tool, type ToolSet } from 'ai';
import { z } from 'zod';
import { withPhaseGuards, PHASE_RESTRICTED_TOOLS, SIDE_EFFECTING_TOOLS } from '#lib/ai/tools/phase-guard.ts';
import { guardToolsForBackgroundPhase, guardToolsForPhase, PHASE_TOOLS } from '#lib/ai/tools/tools.ts';

// Executing a guarded no-op calls ls() with an unloaded locale cache, which would log a
// missing-key warning; silence it like other tests that exercise ls()-backed code paths.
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

function fakeTools(): ToolSet {
	return {
		'read-scene': tool({
			description: 'read',
			inputSchema: z.object({}),
			execute: async () => 'scene-content',
		}),
		'update-inventory': tool({
			description: 'write',
			inputSchema: z.object({}),
			execute: async () => 'written',
		}),
		'read-phase-event': tool({
			description: 'read restricted',
			inputSchema: z.object({ eventName: z.string() }),
			execute: async () => 'event-details',
		}),
	};
}

describe('withPhaseGuards strict mode', () => {
	it('standard mode passes read-only tools through by reference', () => {
		const tools = fakeTools();
		const guarded = withPhaseGuards(tools, [], () => 'no-op');
		expect(guarded['read-scene']).toBe(tools['read-scene']);
		expect(guarded['update-inventory']).not.toBe(tools['update-inventory']);
		expect(guarded['read-phase-event']).not.toBe(tools['read-phase-event']);
	});

	it('strict mode no-ops read-only tools outside the allow-list', async () => {
		const tools = fakeTools();
		const guarded = withPhaseGuards(tools, [], () => 'no-op', true);
		expect(await guarded['read-scene'].execute!({}, {} as never)).toBe('no-op');
		expect(await guarded['update-inventory'].execute!({}, {} as never)).toBe('no-op');
	});

	it('strict mode preserves description and inputSchema (byte-identical schema)', () => {
		const tools = fakeTools();
		const guarded = withPhaseGuards(tools, [], () => 'no-op', true);
		for (const name of Object.keys(tools)) {
			expect(guarded[name].description).toBe(tools[name].description);
			expect(guarded[name].inputSchema).toBe(tools[name].inputSchema);
		}
	});

	it('allowed tools pass through even in strict mode', async () => {
		const tools = fakeTools();
		const guarded = withPhaseGuards(tools, ['read-scene'], () => 'no-op', true);
		expect(await guarded['read-scene'].execute!({}, {} as never)).toBe('scene-content');
	});

	it('update-inventory is registered as side-effecting', () => {
		expect(SIDE_EFFECTING_TOOLS.has('update-inventory')).toBe(true);
	});

	it('registers read-phase-event as phase-restricted, not side-effecting', () => {
		expect(PHASE_RESTRICTED_TOOLS.has('read-phase-event')).toBe(true);
		expect(SIDE_EFFECTING_TOOLS.has('read-phase-event')).toBe(false);
	});
});

describe('guardToolsForBackgroundPhase', () => {
	it('returns undefined for undefined input', () => {
		expect(guardToolsForBackgroundPhase(undefined, 'SUMMARIZER')).toBeUndefined();
	});

	it('no-ops read-only tools for SUMMARIZER while the standard guard does not', async () => {
		const tools = fakeTools();
		const backgroundGuarded = guardToolsForBackgroundPhase(tools, 'SUMMARIZER')!;
		const standardGuarded = guardToolsForPhase(tools, 'GAME_MASTER')!;
		expect(await backgroundGuarded['read-scene'].execute!({}, {} as never)).not.toBe('scene-content');
		expect(await standardGuarded['read-scene'].execute!({}, {} as never)).toBe('scene-content');
	});

	it('allows read-phase-event for WRITER and no-ops it for disallowed phases', async () => {
		const tools = fakeTools();
		expect(PHASE_TOOLS.WRITER).toContain('read-phase-event');
		expect(guardToolsForPhase(tools, 'WRITER')!['read-phase-event'].execute).toBe(tools['read-phase-event'].execute);
		for (const phase of ['GAME_MASTER', 'REVIEWER', 'EDITOR', 'PLOT_PLANNER'] as const) {
			const guarded = guardToolsForPhase(tools, phase)!;
			expect(guarded['read-phase-event'].description).toBe(tools['read-phase-event'].description);
			expect(guarded['read-phase-event'].inputSchema).toBe(tools['read-phase-event'].inputSchema);
			expect(await guarded['read-phase-event'].execute!({ eventName: 'The Vault' }, {} as never)).toBe(`tools.guarded.notAllowed`);
		}
	});

	it('no-ops read-phase-event for background phases in strict mode', async () => {
		const tools = fakeTools();
		const backgroundGuarded = guardToolsForBackgroundPhase(tools, 'SUMMARIZER')!;
		expect(await backgroundGuarded['read-phase-event'].execute!({}, {} as never)).toBe('tools.guarded.notAllowed');
	});

	it('allows suggest-character-name for PLOT_PLANNER while blocking introduce-character', async () => {
		const suggestExec = vi.fn(async () => 'suggested-names');
		const introduceExec = vi.fn(async () => 'introduced');
		const tools: ToolSet = {
			'suggest-character-name': tool({
				description: 'suggest',
				inputSchema: z.object({}),
				execute: suggestExec,
			}),
			'introduce-character': tool({
				description: 'introduce',
				inputSchema: z.object({}),
				execute: introduceExec,
			}),
		};

		expect(PHASE_TOOLS.PLOT_PLANNER).toContain('suggest-character-name');
		expect(PHASE_TOOLS.PLOT_PLANNER).not.toContain('introduce-character');

		const guarded = guardToolsForPhase(tools, 'PLOT_PLANNER')!;
		expect(guarded['suggest-character-name']).toBe(tools['suggest-character-name']);
		expect(await guarded['suggest-character-name'].execute!({}, {} as never)).toBe('suggested-names');
		expect(suggestExec).toHaveBeenCalledTimes(1);

		expect(guarded['introduce-character'].description).toBe(tools['introduce-character'].description);
		expect(guarded['introduce-character'].inputSchema).toBe(tools['introduce-character'].inputSchema);
		expect(await guarded['introduce-character'].execute!({}, {} as never)).toBe('tools.guarded.notAllowed');
		expect(introduceExec).not.toHaveBeenCalled();
	});
});

describe('RECONCILIATION phase guard', () => {
	function makeTool(name: string) {
		return tool({
			description: name,
			inputSchema: z.object({}),
			execute: async () => name,
		});
	}

	it('shares the WRITER allow-list exactly', () => {
		expect(PHASE_TOOLS.RECONCILIATION).toEqual(PHASE_TOOLS.WRITER);
		expect(PHASE_TOOLS.RECONCILIATION).toContain('read-phase-event');
		expect(PHASE_TOOLS.RECONCILIATION).toContain('update-phase-event-status');
	});

	it('passes all Writer tools through while no-oping update-inventory and update-character-profile', async () => {
		const writerTools: ToolSet = {};
		for (const name of PHASE_TOOLS.WRITER) writerTools[name] = makeTool(name);
		const tools: ToolSet = {
			...writerTools,
			'update-inventory': makeTool('update-inventory'),
			'update-character-profile': makeTool('update-character-profile'),
		};

		const guarded = guardToolsForPhase(tools, 'RECONCILIATION')!;

		for (const name of PHASE_TOOLS.WRITER) {
			expect(guarded[name], name).toBe(tools[name]);
			expect(await guarded[name].execute!({}, {} as never)).toBe(name);
		}
		for (const name of ['update-inventory', 'update-character-profile'] as const) {
			expect(guarded[name].description).toBe(tools[name].description);
			expect(guarded[name].inputSchema).toBe(tools[name].inputSchema);
			expect(await guarded[name].execute!({}, {} as never)).toBe('tools.guarded.notAllowed');
		}
	});
});

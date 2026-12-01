import { describe, it, expect, vi } from 'vitest';

const { loads } = vi.hoisted(() => ({
	loads: {} as Record<string, (() => Promise<Record<string, unknown>>) | undefined>,
}));

vi.mock('#lib/fs/locale-string-loader.ts', () => {
	class LocaleStringBundle {
		readonly locale: string;

		constructor({ locale }: { locale: string }) {
			this.locale = locale;
		}

		async load(): Promise<Record<string, unknown>> {
			const load = loads[this.locale];
			if (!load) throw new Error(`Missing mock load for ${this.locale}`);
			return await load();
		}

		async loadForStory(): Promise<Record<string, unknown>> {
			return await this.load();
		}
	}

	return {
		LocaleStringBundle,
		registerLocaleStringDefaults: vi.fn(),
		flattenToPaths: (data: Record<string, unknown>) => data,
	};
});

vi.mock('#lib/fs/config-manifest.ts', () => ({ registerBundledContent: vi.fn() }));
vi.mock('#lib/logging/logger.ts', () => ({ log: { warn: vi.fn() } }));

import { loadLocaleStrings, ls } from '#lib/localization/index.ts';

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

describe('locale string load settlement', () => {
	it('does not let an older load overwrite a newer locale cache', async () => {
		const older = deferred<Record<string, unknown>>();
		loads.en = () => older.promise;
		loads['zh-Hant-HK'] = async () => ({ marker: 'newer' });

		const staleLoad = loadLocaleStrings('en');
		await loadLocaleStrings('zh-Hant-HK');
		expect(ls('marker')).toBe('newer');

		older.resolve({ marker: 'older' });
		await staleLoad;

		expect(ls('marker')).toBe('newer');
	});
});

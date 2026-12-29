import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('#lib/features/cloud-sync/http-client.ts', () => ({
	syncFetch: vi.fn(),
	withRetry: vi.fn((fn: () => Promise<unknown>) => fn()),
}));

import { WebDavBackend } from '#lib/features/cloud-sync/webdav-backend.ts';
import { AuthError, NotFoundError } from '#lib/features/cloud-sync/sync-backend.ts';
import { syncFetch } from '#lib/features/cloud-sync/http-client.ts';

const mockedFetch = vi.mocked(syncFetch);
const config = { url: 'https://cloud.example.com/remote.php/dav/files/user/Hiyori', username: 'user', password: 'app-pw' };

// Sample shaped after a real Nextcloud multistatus response.
const multistatus = `<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:">
  <d:response>
    <d:href>/remote.php/dav/files/user/Hiyori/</d:href>
    <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat>
  </d:response>
  <d:response>
    <d:href>/remote.php/dav/files/user/Hiyori/hiyori-manifest.json</d:href>
    <d:propstat><d:prop>
      <d:resourcetype/>
      <d:getcontentlength>120</d:getcontentlength>
      <d:getlastmodified>Fri, 14 Aug 2026 10:00:00 GMT</d:getlastmodified>
    </d:prop></d:propstat>
  </d:response>
</d:multistatus>`;

describe('WebDavBackend', () => {
	beforeEach(() => vi.clearAllMocks());

	it('sends Basic auth header on every request', async () => {
		mockedFetch.mockResolvedValue(new Response(multistatus, { status: 207 }));
		const backend = new WebDavBackend(config);
		await backend.list('');
		const init = mockedFetch.mock.calls[0][1] as RequestInit;
		expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${btoa('user:app-pw')}`);
	});

	// WHY: the collection entry itself is always present in a PROPFIND Depth:1
	// response; treating it as a file would corrupt the manifest listing.
	it('excludes the collection itself and strips the base path from entries', async () => {
		mockedFetch.mockResolvedValue(new Response(multistatus, { status: 207 }));
		const backend = new WebDavBackend(config);
		const entries = await backend.list('');
		expect(entries).toHaveLength(1);
		expect(entries[0].path).toBe('hiyori-manifest.json');
		expect(entries[0].size).toBe(120);
	});

	it('testConnection translates 401 into a credentials error', async () => {
		mockedFetch.mockResolvedValue(new Response('Unauthorized', { status: 401 }));
		const backend = new WebDavBackend(config);
		await expect(backend.testConnection()).rejects.toThrow(/username|password/i);
		await expect(backend.testConnection()).rejects.toBeInstanceOf(AuthError);
	});

	it.each([401, 403])('maps HTTP %i to AuthError across all request sites', async (status) => {
		const backend = new WebDavBackend(config);
		mockedFetch.mockResolvedValue(new Response('', { status }));
		await expect(backend.testConnection()).rejects.toBeInstanceOf(AuthError);
		await expect(backend.list('')).rejects.toBeInstanceOf(AuthError);
		await expect(backend.upload('stories/x.zip', new Uint8Array([1]))).rejects.toBeInstanceOf(AuthError);
		await expect(backend.download('stories/x.zip')).rejects.toBeInstanceOf(AuthError);
		await expect(backend.delete('stories/x.zip')).rejects.toBeInstanceOf(AuthError);
	});

	it('maps MKCOL auth failure to AuthError without issuing the PUT', async () => {
		mockedFetch.mockResolvedValueOnce(new Response('', { status: 403 }));
		const backend = new WebDavBackend(config);
		await expect(backend.upload('stories/x.zip', new Uint8Array([1]))).rejects.toBeInstanceOf(AuthError);
		expect(mockedFetch).toHaveBeenCalledTimes(1);
	});

	it.each([401, 403])('maps PUT HTTP %i to AuthError after MKCOL succeeds', async (status) => {
		mockedFetch.mockResolvedValueOnce(new Response('', { status: 201 })).mockResolvedValueOnce(new Response('', { status }));
		const backend = new WebDavBackend(config);
		await expect(backend.upload('stories/x.zip', new Uint8Array([1]))).rejects.toBeInstanceOf(AuthError);
		expect(mockedFetch).toHaveBeenCalledTimes(2);
	});

	it.each([404, 423, 500])('keeps PUT HTTP %i as non-auth error', async (status) => {
		mockedFetch.mockResolvedValueOnce(new Response('', { status }));
		const backend = new WebDavBackend(config);
		const uploadError = await backend.upload('hiyori-manifest.json', new Uint8Array([1])).catch((e: unknown) => e);
		expect(uploadError).toBeInstanceOf(Error);
		expect(uploadError).not.toBeInstanceOf(AuthError);
	});

	it.each([404, 405, 423, 500])('keeps HTTP %i on write/download/delete as non-auth', async (status) => {
		const backend = new WebDavBackend(config);
		mockedFetch.mockResolvedValue(new Response('', { status }));
		const uploadError = await backend.upload('stories/x.zip', new Uint8Array([1])).catch((e: unknown) => e);
		expect(uploadError).toBeInstanceOf(Error);
		expect(uploadError).not.toBeInstanceOf(AuthError);

		if (status === 404) {
			await expect(backend.download('missing')).rejects.toBeInstanceOf(NotFoundError);
		} else {
			const downloadError = await backend.download('stories/x.zip').catch((e: unknown) => e);
			expect(downloadError).toBeInstanceOf(Error);
			expect(downloadError).not.toBeInstanceOf(AuthError);
		}

		const deleteError = await backend.delete('stories/x.zip').catch((e: unknown) => e);
		if (status === 404) {
			expect(deleteError).toBeUndefined();
		} else {
			expect(deleteError).toBeInstanceOf(Error);
			expect(deleteError).not.toBeInstanceOf(AuthError);
		}
	});

	it('tolerates 405 on MKCOL as already existing', async () => {
		mockedFetch.mockResolvedValueOnce(new Response('', { status: 405 })).mockResolvedValueOnce(new Response('', { status: 201 }));
		const backend = new WebDavBackend(config);
		await expect(backend.upload('stories/x.zip', new Uint8Array([1]))).resolves.toBeUndefined();
	});
});

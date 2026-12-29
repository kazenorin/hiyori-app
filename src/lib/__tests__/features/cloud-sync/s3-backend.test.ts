import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('#lib/features/cloud-sync/http-client.ts', () => ({
	syncFetch: vi.fn(),
	withRetry: vi.fn((fn: () => Promise<unknown>) => fn()),
}));

import { S3Backend } from '#lib/features/cloud-sync/s3-backend.ts';
import { AuthError, NotFoundError } from '#lib/features/cloud-sync/sync-backend.ts';
import { syncFetch, withRetry } from '#lib/features/cloud-sync/http-client.ts';

const mockedFetch = vi.mocked(syncFetch);
const mockedRetry = vi.mocked(withRetry);

const config = {
	endpoint: 'https://account.r2.cloudflarestorage.com',
	region: 'auto',
	bucket: 'hiyori',
	prefix: 'sync',
	accessKeyId: 'AK',
	secretAccessKey: 'SK',
};

function xmlResponse(body: string, status = 200): Response {
	return new Response(body, { status, headers: { 'Content-Type': 'application/xml' } });
}

describe('S3Backend', () => {
	beforeEach(() => vi.clearAllMocks());
	afterEach(() => mockedRetry.mockImplementation((fn: () => Promise<unknown>) => fn()));

	// WHY: path-style key layout with prefix is what makes both R2 and MinIO
	// work without virtual-host DNS requirements.
	it('uploads with path-style URL including prefix and bucket', async () => {
		mockedFetch.mockResolvedValue(new Response(null, { status: 200 }));
		const backend = new S3Backend(config);
		await backend.upload('stories/x.zip', new Uint8Array([1, 2, 3]));

		const request = mockedFetch.mock.calls[0][0] as Request;
		expect(request.method).toBe('PUT');
		expect(request.url).toBe('https://account.r2.cloudflarestorage.com/hiyori/sync/stories/x.zip');
		// WHY: aws4fetch silently drops the request body during signing when no
		// Content-Type header exists — uploads would write 0-byte objects.
		expect(request.headers.get('Content-Type')).toContain('application/octet-stream');
	});

	it('follows ListObjectsV2 pagination until IsTruncated is false', async () => {
		mockedFetch
			.mockResolvedValueOnce(
				xmlResponse(`<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>tok1</NextContinuationToken>
  <Contents><Key>sync/stories/a.zip</Key><Size>1</Size><LastModified>2026-08-14T10:00:00.000Z</LastModified></Contents>
</ListBucketResult>`)
			)
			.mockResolvedValueOnce(
				xmlResponse(`<ListBucketResult><IsTruncated>false</IsTruncated>
  <Contents><Key>sync/stories/b.zip</Key><Size>2</Size><LastModified>2026-08-15T10:00:00.000Z</LastModified></Contents>
</ListBucketResult>`)
			);
		const backend = new S3Backend(config);
		const entries = await backend.list('');

		expect(mockedFetch).toHaveBeenCalledTimes(2);
		expect((mockedFetch.mock.calls[1][0] as Request).url).toContain('continuation-token=tok1');
		expect(entries.map((e) => e.path)).toEqual(['stories/a.zip', 'stories/b.zip']);
	});

	it('parses ListObjectsV2 XML into SyncEntry list', async () => {
		mockedFetch.mockResolvedValue(
			xmlResponse(`<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult>
  <Contents><Key>sync/hiyori-manifest.json</Key><Size>120</Size><LastModified>2026-08-14T10:00:00.000Z</LastModified></Contents>
  <Contents><Key>sync/stories/a.zip</Key><Size>999</Size><LastModified>2026-08-15T11:00:00.000Z</LastModified></Contents>
</ListBucketResult>`)
		);
		const backend = new S3Backend(config);
		const entries = await backend.list('');

		expect(entries).toHaveLength(2);
		expect(entries[0]).toEqual({ path: 'hiyori-manifest.json', size: 120, modifiedAt: new Date('2026-08-14T10:00:00.000Z') });
		expect(entries[1].path).toBe('stories/a.zip');
	});

	// WHY: 403 on list is the signature of bad credentials — the error text
	// must steer the user to check keys, not just say "failed".
	it('testConnection translates 403 into a credentials error', async () => {
		mockedFetch.mockResolvedValue(new Response('Forbidden', { status: 403 }));
		const backend = new S3Backend(config);
		await expect(backend.testConnection()).rejects.toThrow(/credential|access key/i);
		await expect(backend.testConnection()).rejects.toBeInstanceOf(AuthError);
	});

	it.each([
		['testConnection', (b: S3Backend) => b.testConnection()],
		['list', (b: S3Backend) => b.list('')],
		['upload', (b: S3Backend) => b.upload('stories/x.zip', new Uint8Array([1]))],
		['download', (b: S3Backend) => b.download('stories/x.zip')],
		['delete', (b: S3Backend) => b.delete('stories/x.zip')],
	])('%s maps HTTP 401 and 403 to AuthError', async (_name, call) => {
		const backend = new S3Backend(config);
		mockedFetch.mockResolvedValueOnce(new Response('', { status: 401 }));
		await expect(call(backend)).rejects.toBeInstanceOf(AuthError);
		mockedFetch.mockResolvedValueOnce(new Response('', { status: 403 }));
		await expect(call(backend)).rejects.toBeInstanceOf(AuthError);
	});

	it.each([
		'InvalidAccessKeyId',
		'SignatureDoesNotMatch',
		'AccessDenied',
		'ExpiredToken',
		'InvalidToken',
		'InvalidSecurity',
		'AuthorizationHeaderMalformed',
		'AuthorizationQueryParametersError',
		'CredentialsNotSupported',
		'MissingSecurityHeader',
		'InvalidSignature',
		'UnrecognizedClientException',
	])('classifies HTTP 400 with %s as AuthError', async (code) => {
		mockedFetch.mockResolvedValue(new Response(`<Error><Code>${code}</Code></Error>`, { status: 400 }));
		const backend = new S3Backend(config);
		await expect(backend.testConnection()).rejects.toBeInstanceOf(AuthError);
	});

	it('classifies HTTP 400 with a non-auth S3 code as a plain Error', async () => {
		mockedFetch.mockResolvedValue(new Response('<Error><Code>InvalidBucketName</Code></Error>', { status: 400 }));
		const backend = new S3Backend(config);
		const error = await backend.testConnection().catch((e: unknown) => e);
		expect(error).toBeInstanceOf(Error);
		expect(error).not.toBeInstanceOf(AuthError);
	});

	it('treats 403 RequestTimeTooSkewed as non-auth', async () => {
		mockedFetch.mockResolvedValue(new Response('<Error><Code>RequestTimeTooSkewed</Code></Error>', { status: 403 }));
		const backend = new S3Backend(config);
		const error = await backend.testConnection().catch((e: unknown) => e);
		expect(error).toBeInstanceOf(Error);
		expect(error).not.toBeInstanceOf(AuthError);
	});

	it('treats 404/429/500 as non-auth', async () => {
		const backend = new S3Backend(config);
		for (const status of [404, 429, 500]) {
			mockedFetch.mockResolvedValueOnce(new Response('', { status }));
			const error = await backend.list('').catch((e: unknown) => e);
			expect(error).toBeInstanceOf(Error);
			expect(error).not.toBeInstanceOf(AuthError);
		}
	});

	it('still throws NotFoundError on download 404', async () => {
		mockedFetch.mockResolvedValue(new Response('', { status: 404 }));
		const backend = new S3Backend(config);
		await expect(backend.download('missing')).rejects.toBeInstanceOf(NotFoundError);
	});

	it('tolerates delete 404', async () => {
		mockedFetch.mockResolvedValue(new Response('', { status: 404 }));
		const backend = new S3Backend(config);
		await expect(backend.delete('missing')).resolves.toBeUndefined();
	});

	// WHY (regression): a Request body is single-use. If the signed Request is
	// built once and reused across retry attempts, the second PUT fails with a
	// disturbed body — defeat of the retry mechanism for uploads. Each attempt
	// must construct and sign a fresh request.
	it('builds a fresh signed request per retry attempt so PUT bodies stay usable', async () => {
		mockedRetry.mockImplementation(async (fn: () => Promise<unknown>) => {
			await fn().catch(() => {}); // first attempt fails
			return (await fn()) as Response; // retry must still carry the full body
		});
		mockedFetch.mockResolvedValue(new Response(null, { status: 200 }));
		const backend = new S3Backend(config);
		await backend.upload('stories/x.zip', new Uint8Array([7, 8, 9]));

		expect(mockedFetch).toHaveBeenCalledTimes(2);
		// aws4fetch hashes the body during signing and rebuilds the request with
		// a string body (jsdom's polyfill renders it as "undefined" — a Node/
		// browser run preserves the bytes), so compare attempts against each
		// other: a reused single-use Request body would be disturbed instead.
		const first = mockedFetch.mock.calls[0][0] as Request;
		const retried = mockedFetch.mock.calls[1][0] as Request;
		expect(first).not.toBe(retried);
		expect(await retried.text()).toBe(await first.text());
	});
});

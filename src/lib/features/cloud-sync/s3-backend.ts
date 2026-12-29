import { AwsClient } from 'aws4fetch';
import { AuthError, NotFoundError, type SyncBackend, type SyncEntry } from './sync-backend';
import { syncFetch, withRetry } from './http-client';

export interface S3Config {
	endpoint: string;
	region: string;
	bucket: string;
	prefix?: string;
	accessKeyId: string;
	secretAccessKey: string;
}

const RETRY = { attempts: 3, baseDelayMs: 1000 };
const AUTH_400_CODES = new Set([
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
]);

function extractErrorCode(xml: string): string | undefined {
	return xml.match(/<Code>\s*([^<\s]+)\s*<\/Code>/)?.[1];
}

export class S3Backend implements SyncBackend {
	private aws: AwsClient;

	constructor(private config: S3Config) {
		this.aws = new AwsClient({
			accessKeyId: config.accessKeyId,
			secretAccessKey: config.secretAccessKey,
			region: config.region || 'auto',
			service: 's3',
		});
	}

	private key(path: string): string {
		const prefix = this.config.prefix?.replace(/\/+$/, '');
		return prefix ? `${prefix}/${path}` : path;
	}

	private url(path: string, query?: string): string {
		const base = this.config.endpoint.replace(/\/+$/, '');
		const encodedKey = this.key(path).split('/').map(encodeURIComponent).join('/');
		return `${base}/${this.config.bucket}/${encodedKey}${query ? `?${query}` : ''}`;
	}

	private async signedFetch(path: string, init: RequestInit, query?: string): Promise<Response> {
		// Build and sign inside the retried closure: a Request body is single-use,
		// so reusing one signed Request across retries breaks body-bearing PUTs.
		return withRetry(async () => {
			const request = new Request(this.url(path, query), init);
			return syncFetch(await this.aws.sign(request));
		}, RETRY);
	}

	private async throwForErrorResponse(res: Response, operation: string): Promise<never> {
		const code = extractErrorCode(await res.text().catch(() => ''));
		const isAuth =
			res.status === 401 ||
			(res.status === 403 && code !== 'RequestTimeTooSkewed') ||
			(res.status === 400 && code !== undefined && AUTH_400_CODES.has(code));
		if (isAuth) {
			const detail = res.status === 401 ? 'unauthorized' : res.status === 403 ? 'access denied' : 'authentication failed';
			throw new AuthError(`S3 ${operation} failed: ${detail}${code ? ` (${code})` : ''}. Check the access key ID, secret, and region.`, {
				status: res.status,
				code,
			});
		}
		throw new Error(`S3 ${operation} failed: HTTP ${res.status}${code ? ` (${code})` : ''}`);
	}

	async testConnection(): Promise<void> {
		const res = await this.signedFetch('', { method: 'GET' }, 'list-type=2&max-keys=1');
		if (res.status === 404) throw new Error('S3 connection failed: bucket not found. Check the endpoint and bucket name.');
		if (!res.ok) await this.throwForErrorResponse(res, 'connection');
	}

	async list(prefix: string): Promise<SyncEntry[]> {
		const keyPrefix = this.key('');
		const entries: SyncEntry[] = [];
		let continuationToken: string | undefined;
		// ListObjectsV2 caps at 1000 keys per page; a truncated listing would make
		// the sync engine treat unlisted stories as absent, so we must page fully.
		do {
			let query = `list-type=2&prefix=${encodeURIComponent(this.key(prefix))}`;
			if (continuationToken) query += `&continuation-token=${encodeURIComponent(continuationToken)}`;
			const res = await this.signedFetch('', { method: 'GET' }, query);
			if (!res.ok) await this.throwForErrorResponse(res, 'list');

			const xml = new DOMParser().parseFromString(await res.text(), 'application/xml');
			for (const node of xml.getElementsByTagName('Contents')) {
				const fullKey = node.getElementsByTagName('Key')[0]?.textContent ?? '';
				entries.push({
					// key('') yields 'prefix/' (with trailing slash), so a plain slice
					// strips exactly the config prefix from the full S3 key.
					path: keyPrefix ? fullKey.slice(keyPrefix.length) : fullKey,
					size: Number(node.getElementsByTagName('Size')[0]?.textContent ?? 0),
					modifiedAt: new Date(node.getElementsByTagName('LastModified')[0]?.textContent ?? 0),
				});
			}
			const truncated = xml.getElementsByTagName('IsTruncated')[0]?.textContent === 'true';
			continuationToken = truncated ? xml.getElementsByTagName('NextContinuationToken')[0]?.textContent : undefined;
		} while (continuationToken);
		return entries;
	}

	async upload(path: string, data: Uint8Array): Promise<void> {
		// Copy into an ArrayBuffer-backed view: Uint8Array<ArrayBufferLike> is not
		// assignable to BlobPart/BodyInit under the project's TS lib version.
		// The explicit type is load-bearing: aws4fetch drops the request body
		// during signing when no Content-Type header is present.
		const body = new Blob([data.slice()], { type: 'application/octet-stream' });
		const res = await this.signedFetch(path, { method: 'PUT', body });
		if (!res.ok) await this.throwForErrorResponse(res, 'upload');
	}

	async download(path: string): Promise<Uint8Array> {
		const res = await this.signedFetch(path, { method: 'GET' });
		if (res.status === 404) throw new NotFoundError(path);
		if (!res.ok) await this.throwForErrorResponse(res, 'download');
		return new Uint8Array(await res.arrayBuffer());
	}

	async delete(path: string): Promise<void> {
		const res = await this.signedFetch(path, { method: 'DELETE' });
		if (!res.ok && res.status !== 404) await this.throwForErrorResponse(res, 'delete');
	}
}

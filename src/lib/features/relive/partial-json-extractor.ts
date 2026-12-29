export interface JsonStringFieldExtractor {
	/** Feed the next chunk of JSON text and return the newly decoded target-string text, or null. */
	push(delta: string): string | null;
	reset(): void;
	/** The accumulated decoded text for the matched top-level target field. */
	getValue(): string;
}

type ScanState =
	| 'seek-open'
	| 'key-or-end'
	| 'key'
	| 'colon'
	| 'value-start'
	| 'capture'
	| 'capture-escape'
	| 'capture-unicode'
	| 'skip-value'
	| 'after-value'
	| 'done';

const HEX_DIGIT = /^[0-9a-fA-F]$/;

function isWhitespace(ch: string): boolean {
	return ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t';
}

function decodeKey(raw: string): string {
	let out = '';
	for (let i = 0; i < raw.length; i++) {
		const ch = raw.charAt(i);
		if (ch !== '\\') {
			out += ch;
			continue;
		}
		i++;
		if (i >= raw.length) break;
		const esc = raw.charAt(i);
		switch (esc) {
			case '"':
			case '\\':
			case '/':
				out += esc;
				break;
			case 'b':
				out += '\b';
				break;
			case 'f':
				out += '\f';
				break;
			case 'n':
				out += '\n';
				break;
			case 'r':
				out += '\r';
				break;
			case 't':
				out += '\t';
				break;
			case 'u': {
				const hex = raw.slice(i + 1, i + 5);
				if (/^[0-9a-fA-F]{4}$/.test(hex)) {
					out += String.fromCharCode(parseInt(hex, 16));
					i += 4;
				} else {
					out += esc;
				}
				break;
			}
			default:
				out += esc;
				break;
		}
	}
	return out;
}

class StreamingJsonStringFieldExtractor implements JsonStringFieldExtractor {
	private readonly targetKeys: Set<string>;
	private state: ScanState = 'seek-open';
	private value = '';
	private keyRaw = '';
	private keyEscaped = false;
	private currentKeyIsTarget = false;
	private hasCaptured = false;
	private unicodeDigits = '';
	private pendingHighSurrogate: number | null = null;
	private skipInString = false;
	private skipEscape = false;
	private skipDepth = 0;
	private skipPrimitive = false;

	constructor(targetKeys: readonly string[]) {
		this.targetKeys = new Set(targetKeys);
	}

	push(delta: string): string | null {
		if (delta.length === 0) return null;

		const out: string[] = [];
		let i = 0;
		while (i < delta.length) {
			const ch = delta.charAt(i);
			const consumed = this.consumeChar(ch, out);
			if (consumed) i++;
		}

		if (out.length === 0) return null;
		const text = out.join('');
		this.value += text;
		return text;
	}

	reset(): void {
		this.state = 'seek-open';
		this.value = '';
		this.keyRaw = '';
		this.keyEscaped = false;
		this.currentKeyIsTarget = false;
		this.hasCaptured = false;
		this.unicodeDigits = '';
		this.pendingHighSurrogate = null;
		this.skipInString = false;
		this.skipEscape = false;
		this.skipDepth = 0;
		this.skipPrimitive = false;
	}

	getValue(): string {
		return this.value;
	}

	private consumeChar(ch: string, out: string[]): boolean {
		switch (this.state) {
			case 'seek-open':
				if (ch === '{') this.state = 'key-or-end';
				return true;

			case 'key-or-end':
				if (ch === '"') {
					this.keyRaw = '';
					this.keyEscaped = false;
					this.state = 'key';
				} else if (ch === '}') {
					this.state = 'done';
				}
				return true;

			case 'key': {
				if (this.keyEscaped) {
					this.keyRaw += ch;
					this.keyEscaped = false;
					return true;
				}
				if (ch === '\\') {
					this.keyRaw += ch;
					this.keyEscaped = true;
					return true;
				}
				if (ch === '"') {
					this.currentKeyIsTarget = !this.hasCaptured && this.targetKeys.has(decodeKey(this.keyRaw));
					this.state = 'colon';
					return true;
				}
				this.keyRaw += ch;
				return true;
			}

			case 'colon':
				if (ch === ':') this.state = 'value-start';
				return true;

			case 'value-start':
				if (isWhitespace(ch)) return true;
				if (ch === '}') {
					this.state = 'done';
					return true;
				}
				this.skipInString = false;
				this.skipEscape = false;
				this.skipPrimitive = false;
				if (this.currentKeyIsTarget && ch === '"') {
					this.skipDepth = 0;
					this.hasCaptured = true;
					this.state = 'capture';
					return true;
				}
				if (ch === '"') {
					this.skipDepth = 0;
					this.skipInString = true;
				} else if (ch === '{' || ch === '[') {
					this.skipDepth = 1;
				} else {
					this.skipDepth = 0;
					this.skipPrimitive = true;
				}
				this.state = 'skip-value';
				return true;

			case 'skip-value': {
				if (this.skipPrimitive) {
					if (ch === ',' || ch === '}' || ch === ']') {
						this.skipPrimitive = false;
						this.state = 'after-value';
						return false;
					}
					if (isWhitespace(ch)) {
						this.skipPrimitive = false;
						this.state = 'after-value';
					}
					return true;
				}
				if (this.skipInString) {
					if (this.skipEscape) {
						this.skipEscape = false;
						return true;
					}
					if (ch === '\\') {
						this.skipEscape = true;
						return true;
					}
					if (ch === '"') {
						this.skipInString = false;
						if (this.skipDepth === 0) this.state = 'after-value';
					}
					return true;
				}
				if (ch === '"') {
					this.skipInString = true;
					this.skipEscape = false;
				} else if (ch === '{' || ch === '[') {
					this.skipDepth++;
				} else if (ch === '}' || ch === ']') {
					this.skipDepth--;
					if (this.skipDepth <= 0) this.state = 'after-value';
				}
				return true;
			}

			case 'capture':
				if (ch === '\\') {
					this.state = 'capture-escape';
					return true;
				}
				if (ch === '"') {
					this.flushPendingHighSurrogate(out);
					this.state = 'after-value';
					return true;
				}
				this.appendCodeUnit(ch.charCodeAt(0), out);
				return true;

			case 'capture-escape':
				switch (ch) {
					case '"':
						this.appendCodeUnit(0x22, out);
						break;
					case '\\':
						this.appendCodeUnit(0x5c, out);
						break;
					case '/':
						this.appendCodeUnit(0x2f, out);
						break;
					case 'b':
						this.appendCodeUnit(0x08, out);
						break;
					case 'f':
						this.appendCodeUnit(0x0c, out);
						break;
					case 'n':
						this.appendCodeUnit(0x0a, out);
						break;
					case 'r':
						this.appendCodeUnit(0x0d, out);
						break;
					case 't':
						this.appendCodeUnit(0x09, out);
						break;
					case 'u':
						this.unicodeDigits = '';
						this.state = 'capture-unicode';
						return true;
					default:
						this.appendCodeUnit(ch.charCodeAt(0), out);
						break;
				}
				this.state = 'capture';
				return true;

			case 'capture-unicode':
				if (HEX_DIGIT.test(ch)) {
					this.unicodeDigits += ch;
					if (this.unicodeDigits.length === 4) {
						const unit = parseInt(this.unicodeDigits, 16);
						this.unicodeDigits = '';
						this.state = 'capture';
						this.appendCodeUnit(unit, out);
					}
					return true;
				}
				// Malformed escape: drop the escape prefix and reprocess the character as string content.
				this.unicodeDigits = '';
				this.state = 'capture';
				return false;

			case 'after-value':
				if (ch === ',') {
					this.state = 'key-or-end';
				} else if (ch === '}') {
					this.state = 'done';
				}
				return true;

			case 'done':
				return true;
		}
	}

	private appendCodeUnit(unit: number, out: string[]): void {
		if (this.pendingHighSurrogate !== null) {
			if (unit >= 0xdc00 && unit <= 0xdfff) {
				const high = this.pendingHighSurrogate;
				const codePoint = ((high - 0xd800) << 10) + (unit - 0xdc00) + 0x10000;
				this.pendingHighSurrogate = null;
				out.push(String.fromCodePoint(codePoint));
				return;
			}
			out.push(String.fromCharCode(this.pendingHighSurrogate));
			this.pendingHighSurrogate = null;
		}
		if (unit >= 0xd800 && unit <= 0xdbff) {
			this.pendingHighSurrogate = unit;
			return;
		}
		out.push(String.fromCharCode(unit));
	}

	private flushPendingHighSurrogate(out: string[]): void {
		if (this.pendingHighSurrogate === null) return;
		out.push(String.fromCharCode(this.pendingHighSurrogate));
		this.pendingHighSurrogate = null;
	}
}

export function createJsonStringFieldExtractor(targetKeys: readonly string[]): JsonStringFieldExtractor {
	return new StreamingJsonStringFieldExtractor(targetKeys);
}

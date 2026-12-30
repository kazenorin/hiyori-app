import { isStepCount, streamText, type JSONValue, type ModelMessage, type ToolModelMessage, type ToolSet } from 'ai';
import type { z } from 'zod';
import { buildMetadata, type MessageMetadata } from '#lib/ai/chat-stream.ts';
import { createModel } from '#lib/ai/provider/provider.ts';
import { extractCacheTokens, type StreamResultMetadata } from '#lib/ai/streaming.ts';
import { ERR_NO_PROVIDER_FOR_PHASE } from '#lib/definitions/error-messages.ts';
import { ls } from '#lib/localization/index.ts';
import { fileLog } from '#lib/logging/logger.ts';
import { getWriterProviderConfig, type ProviderConfig } from '#lib/stores/settings.svelte.ts';
import { isAbortLikeError } from '#lib/utils/async.ts';
import { createJsonStringFieldExtractor, type JsonStringFieldExtractor } from './partial-json-extractor.ts';
import {
	finishReliveSchema,
	presentTurnSchema,
	submitCompiledSceneSchema,
	type FinishReliveInput,
	type PresentTurnInput,
	type SubmitCompiledSceneInput,
} from './relive-tools.ts';

const RELIVE_MAX_STEPS = 12;
const DEFAULT_MAX_RECOVERY_ATTEMPTS = 2;

const ACTIVE_TERMINATING_TOOLS = ['present_turn', 'finish_relive'] as const;
const COMPILE_TERMINATING_TOOLS = ['submit_compiled_scene'] as const;

type ReliveTerminatingToolName = (typeof ACTIVE_TERMINATING_TOOLS)[number] | (typeof COMPILE_TERMINATING_TOOLS)[number];
type Phase = 'active' | 'compile';

export interface ReliveStreamCallbacks {
	onReasoningDelta?: (text: string) => void;
	onTextDelta?: (text: string) => void;
	onTextReset?: () => void;
}

export interface ReliveRunOptions {
	systemPrompt: string;
	messages: ModelMessage[];
	tools: ToolSet;
	providerConfig?: ProviderConfig;
	abortSignal?: AbortSignal;
	callbacks?: ReliveStreamCallbacks;
	/** Automatic corrective retries after a missing/malformed terminating tool call. Defaults to 2. */
	maxRecoveryAttempts?: number;
}

export type ReliveTurnResult =
	| {
			toolCallId: string;
			toolName: 'present_turn';
			input: PresentTurnInput;
			modelMessages: ModelMessage[];
			metadata: MessageMetadata;
	  }
	| {
			toolCallId: string;
			toolName: 'finish_relive';
			input: FinishReliveInput;
			modelMessages: ModelMessage[];
			metadata: MessageMetadata;
	  };

export interface ReliveCompileResult {
	toolCallId: string;
	toolName: 'submit_compiled_scene';
	input: SubmitCompiledSceneInput;
	modelMessages: ModelMessage[];
	metadata: MessageMetadata;
}

interface ToolInputStreamState {
	toolName: ReliveTerminatingToolName;
	extractor: JsonStringFieldExtractor;
}

interface CapturedToolCall {
	toolCallId: string;
	toolName: string;
	input: unknown;
	invalid?: boolean;
}

interface ValidatedToolCall {
	toolCallId: string;
	toolName: ReliveTerminatingToolName;
	input: unknown;
	prose: string;
}

type PhaseFailure = { kind: 'missing' } | { kind: 'invalid'; toolName: string; error: string };

interface PhaseSuccess {
	toolCall: ValidatedToolCall;
	modelMessages: ModelMessage[];
	metadata: MessageMetadata;
}

interface ProseToolSpec {
	proseField: 'narrativeSegment' | 'endingSegment' | 'narrativeBody';
	validate: (input: unknown) => { ok: true; value: unknown } | { ok: false; error: string };
}

const PROSE_TOOL_SPECS: Record<ReliveTerminatingToolName, ProseToolSpec> = {
	present_turn: {
		proseField: 'narrativeSegment',
		validate: (input) => validateWithSchema(presentTurnSchema, input),
	},
	finish_relive: {
		proseField: 'endingSegment',
		validate: (input) => validateWithSchema(finishReliveSchema, input),
	},
	submit_compiled_scene: {
		proseField: 'narrativeBody',
		validate: (input) => validateWithSchema(submitCompiledSceneSchema, input),
	},
};

function isTerminatingToolName(toolName: string): toolName is ReliveTerminatingToolName {
	return Object.hasOwn(PROSE_TOOL_SPECS, toolName);
}

function createProseExtractor(toolName: ReliveTerminatingToolName): JsonStringFieldExtractor {
	return createJsonStringFieldExtractor([PROSE_TOOL_SPECS[toolName].proseField]);
}

function validateWithSchema(schema: z.ZodType, input: unknown) {
	const parsed = schema.safeParse(input);
	if (parsed.success) return { ok: true as const, value: parsed.data };
	const error = parsed.error.issues.map((issue) => `${issue.path.map(String).join('.') || 'input'}: ${issue.message}`).join('; ');
	return { ok: false as const, error };
}

function throwIfAborted(abortSignal?: AbortSignal): void {
	if (abortSignal?.aborted) {
		throw new DOMException('Aborted', 'AbortError');
	}
}

function extractProseField(input: unknown, proseField: string): string {
	if (!input || typeof input !== 'object') return '';
	const value = (input as Record<string, unknown>)[proseField];
	return typeof value === 'string' ? value : '';
}

function validateRelevantToolCalls(
	relevant: readonly CapturedToolCall[]
): { ok: true; call: ValidatedToolCall } | { ok: false; failure: PhaseFailure } {
	if (relevant.length === 0) {
		return { ok: false, failure: { kind: 'missing' } };
	}
	if (relevant.length > 1) {
		return {
			ok: false,
			failure: {
				kind: 'invalid',
				toolName: relevant.map((call) => call.toolName).join(', '),
				error: 'multiple terminating tool calls in one turn; call exactly one',
			},
		};
	}
	const call = relevant[0];
	if (!isTerminatingToolName(call.toolName)) {
		return { ok: false, failure: { kind: 'missing' } };
	}
	const spec = PROSE_TOOL_SPECS[call.toolName];
	const validation = spec.validate(call.input);
	if (!validation.ok) {
		return { ok: false, failure: { kind: 'invalid', toolName: call.toolName, error: validation.error } };
	}
	return {
		ok: true,
		call: {
			toolCallId: call.toolCallId,
			toolName: call.toolName,
			input: validation.value,
			prose: extractProseField(validation.value, spec.proseField),
		},
	};
}

function buildCorrectiveMessage(phase: Phase, failure: PhaseFailure): string {
	if (phase === 'active') {
		if (failure.kind === 'missing') return ls('relive.recovery.activeMissingTool');
		return ls('relive.recovery.activeInvalidTool', { toolName: failure.toolName, error: failure.error });
	}
	if (failure.kind === 'missing') return ls('relive.recovery.compileMissingTool');
	return ls('relive.recovery.compileInvalidTool', { error: failure.error });
}

function describeFailure(phase: Phase, failure: PhaseFailure): string {
	const expected = phase === 'active' ? '`present_turn` or `finish_relive`' : '`submit_compiled_scene`';
	if (failure.kind === 'missing') {
		return `no valid ${expected} tool call was produced`;
	}
	return `${failure.toolName} failed validation: ${failure.error}`;
}

function extractAssistantText(messages: readonly ModelMessage[]): string | null {
	const chunks: string[] = [];
	for (const message of messages) {
		if (message.role !== 'assistant') continue;
		if (typeof message.content === 'string') {
			if (message.content.trim().length > 0) chunks.push(message.content);
			continue;
		}
		if (!Array.isArray(message.content)) continue;
		for (const part of message.content) {
			if (part.type === 'text' && part.text.trim().length > 0) {
				chunks.push(part.text);
			}
		}
	}
	const combined = chunks.join('\n\n').trim();
	return combined.length > 0 ? combined : null;
}

function hasUnansweredToolCalls(messages: readonly ModelMessage[]): boolean {
	const called = new Set<string>();
	const answered = new Set<string>();
	for (const message of messages) {
		if (!Array.isArray(message.content)) continue;
		if (message.role === 'assistant') {
			for (const part of message.content) {
				if (part.type === 'tool-call') called.add(part.toolCallId);
			}
		} else if (message.role === 'tool') {
			for (const part of message.content) {
				if (part.type === 'tool-result') answered.add(part.toolCallId);
			}
		}
	}
	for (const toolCallId of called) {
		if (!answered.has(toolCallId)) return true;
	}
	return false;
}

function applyCorrectiveTurn(
	messages: readonly ModelMessage[],
	failedResponseMessages: readonly ModelMessage[],
	correctiveMessage: string
): ModelMessage[] {
	const plainAssistantText = hasUnansweredToolCalls(failedResponseMessages) ? null : extractAssistantText(failedResponseMessages);
	if (plainAssistantText) {
		return [...messages, { role: 'assistant', content: plainAssistantText }, { role: 'user', content: correctiveMessage }];
	}
	const trailing = messages[messages.length - 1];
	if (trailing?.role === 'user' && typeof trailing.content === 'string') {
		const merged = trailing.content.trim().length > 0 ? `${trailing.content}\n\n${correctiveMessage}` : correctiveMessage;
		return [...messages.slice(0, -1), { role: 'user', content: merged }];
	}
	return [...messages, { role: 'user', content: correctiveMessage }];
}

interface ConsumedReliveStream {
	capturedCalls: CapturedToolCall[];
	erroredCallIds: Set<string>;
	streamedCallIds: Set<string>;
}

async function consumeReliveStream(
	stream: ReturnType<typeof streamText>['stream'],
	expectedNames: readonly string[],
	abortSignal?: AbortSignal,
	callbacks?: ReliveStreamCallbacks
): Promise<ConsumedReliveStream> {
	const inputStreams = new Map<string, ToolInputStreamState>();
	const toolNames = new Map<string, string>();
	const streamedCallIds = new Set<string>();
	let capturedCalls: CapturedToolCall[] = [];
	const erroredCallIds = new Set<string>();

	for await (const part of stream) {
		throwIfAborted(abortSignal);
		switch (part.type) {
			case 'start-step':
			case 'reset-step': {
				if (streamedCallIds.size > 0) callbacks?.onTextReset?.();
				capturedCalls = [];
				inputStreams.clear();
				streamedCallIds.clear();
				toolNames.clear();
				erroredCallIds.clear();
				break;
			}
			case 'reasoning-delta':
				callbacks?.onReasoningDelta?.(part.text);
				break;
			case 'tool-input-start': {
				const callId = part.id;
				if (!callId) break;
				toolNames.set(callId, part.toolName);
				if (!isTerminatingToolName(part.toolName) || !expectedNames.includes(part.toolName)) break;
				if (streamedCallIds.size > 0 && !inputStreams.has(callId)) {
					callbacks?.onTextReset?.();
					streamedCallIds.clear();
				}
				inputStreams.set(callId, {
					toolName: part.toolName,
					extractor: createProseExtractor(part.toolName),
				});
				break;
			}
			case 'tool-input-delta': {
				const callId = part.id;
				if (!callId) break;
				let streamState = inputStreams.get(callId);
				if (!streamState) {
					const toolName = toolNames.get(callId);
					if (!toolName || !isTerminatingToolName(toolName) || !expectedNames.includes(toolName)) break;
					streamState = {
						toolName,
						extractor: createProseExtractor(toolName),
					};
					inputStreams.set(callId, streamState);
				}
				if (!part.delta) break;
				const decoded = streamState.extractor.push(part.delta);
				if (decoded !== null) {
					streamedCallIds.add(callId);
					callbacks?.onTextDelta?.(decoded);
				}
				break;
			}
			case 'tool-call':
				capturedCalls.push({
					toolCallId: part.toolCallId,
					toolName: part.toolName,
					input: part.input,
					invalid: part.invalid === true,
				});
				break;
			case 'tool-error':
				if (typeof part.toolCallId === 'string') erroredCallIds.add(part.toolCallId);
				break;
			case 'error':
				throw part.error instanceof Error ? part.error : new Error(String(part.error));
			case 'abort':
				throw new DOMException('Aborted', 'AbortError');
			default:
				break;
		}
	}

	return { capturedCalls, erroredCallIds, streamedCallIds };
}

async function runRelivePhase(options: ReliveRunOptions & { phase: Phase }): Promise<PhaseSuccess> {
	throwIfAborted(options.abortSignal);

	const providerConfig = options.providerConfig ?? getWriterProviderConfig();
	if (!providerConfig) {
		throw new Error(ERR_NO_PROVIDER_FOR_PHASE('relive'));
	}

	const model = await createModel(providerConfig);
	throwIfAborted(options.abortSignal);

	const maxRecoveryAttempts = options.maxRecoveryAttempts ?? DEFAULT_MAX_RECOVERY_ATTEMPTS;
	let workingMessages: ModelMessage[] = [...options.messages];
	const startedAt = Date.now();
	let lastFailure: PhaseFailure = { kind: 'missing' };
	const expectedNames: readonly string[] = options.phase === 'active' ? ACTIVE_TERMINATING_TOOLS : COMPILE_TERMINATING_TOOLS;

	let totalInputTokens = 0;
	let totalOutputTokens = 0;
	let totalTokens = 0;
	let totalCacheReadTokens: number | undefined;
	let totalCacheWriteTokens: number | undefined;

	for (let attempt = 0; attempt <= maxRecoveryAttempts; attempt++) {
		throwIfAborted(options.abortSignal);
		if (attempt > 0) options.callbacks?.onTextReset?.();

		try {
			const result = streamText({
				model,
				messages: [...workingMessages],
				instructions: options.systemPrompt,
				abortSignal: options.abortSignal,
				...(providerConfig.callSettings ?? {}),
				tools: options.tools,
				stopWhen: isStepCount(RELIVE_MAX_STEPS),
			});

			const { capturedCalls, erroredCallIds, streamedCallIds } = await consumeReliveStream(
				result.stream,
				expectedNames,
				options.abortSignal,
				options.callbacks
			);
			throwIfAborted(options.abortSignal);

			const [usage, finishReason, rawResponseMessages] = await Promise.all([result.usage, result.finishReason, result.responseMessages]);
			const responseMessages = Array.isArray(rawResponseMessages) ? rawResponseMessages : [];
			throwIfAborted(options.abortSignal);

			totalInputTokens += usage?.inputTokens ?? 0;
			totalOutputTokens += usage?.outputTokens ?? 0;
			totalTokens += usage?.totalTokens ?? 0;
			const cacheTokens = extractCacheTokens((usage ?? {}) as unknown as Record<string, unknown>);
			if (cacheTokens.cacheReadTokens !== undefined) {
				totalCacheReadTokens = (totalCacheReadTokens ?? 0) + cacheTokens.cacheReadTokens;
			}
			if (cacheTokens.cacheWriteTokens !== undefined) {
				totalCacheWriteTokens = (totalCacheWriteTokens ?? 0) + cacheTokens.cacheWriteTokens;
			}

			const relevant = capturedCalls.filter(
				(call) => expectedNames.includes(call.toolName) && !call.invalid && !erroredCallIds.has(call.toolCallId)
			);
			const validation = validateRelevantToolCalls(relevant);

			if (!validation.ok) {
				lastFailure = validation.failure;
				if (attempt < maxRecoveryAttempts) {
					await fileLog(
						'warn',
						'relive',
						`Relive ${options.phase} attempt ${attempt + 1}/${maxRecoveryAttempts + 1} failed (${describeFailure(options.phase, validation.failure)}); retrying with corrective turn`
					);
					workingMessages = applyCorrectiveTurn(
						workingMessages,
						responseMessages,
						buildCorrectiveMessage(options.phase, validation.failure)
					);
					continue;
				}
				break;
			}

			const validated = validation.call;
			if (!streamedCallIds.has(validated.toolCallId) && validated.prose.length > 0) {
				options.callbacks?.onTextDelta?.(validated.prose);
			}

			const streamMetadata: StreamResultMetadata = {
				finishReason: finishReason ?? 'unknown',
				usage: {
					inputTokens: totalInputTokens,
					outputTokens: totalOutputTokens,
					totalTokens,
					...(totalCacheReadTokens !== undefined ? { cacheReadTokens: totalCacheReadTokens } : {}),
					...(totalCacheWriteTokens !== undefined ? { cacheWriteTokens: totalCacheWriteTokens } : {}),
				},
				durationMs: Date.now() - startedAt,
				models: new Set(providerConfig.model ? [providerConfig.model] : []),
			};

			return {
				toolCall: validated,
				modelMessages: [...options.messages, ...responseMessages],
				metadata: buildMetadata(streamMetadata, providerConfig.model),
			};
		} catch (err) {
			if (options.abortSignal?.aborted || isAbortLikeError(err)) {
				throw new DOMException('Aborted', 'AbortError');
			}
			throw err;
		}
	}

	const attempts = maxRecoveryAttempts + 1;
	throw new Error(
		`Relive ${options.phase === 'active' ? 'turn' : 'compilation'} failed after ${attempts} attempts (${maxRecoveryAttempts} recovery attempts): ${describeFailure(options.phase, lastFailure)}`
	);
}

export async function runReliveTurn(options: ReliveRunOptions): Promise<ReliveTurnResult> {
	const success = await runRelivePhase({ ...options, phase: 'active' });
	const { toolCallId, toolName, input } = success.toolCall;
	if (toolName === 'present_turn') {
		return {
			toolCallId,
			toolName,
			input: input as PresentTurnInput,
			modelMessages: success.modelMessages,
			metadata: success.metadata,
		};
	}
	return {
		toolCallId,
		toolName: 'finish_relive',
		input: input as FinishReliveInput,
		modelMessages: success.modelMessages,
		metadata: success.metadata,
	};
}

export async function runReliveCompile(options: ReliveRunOptions): Promise<ReliveCompileResult> {
	const success = await runRelivePhase({ ...options, phase: 'compile' });
	return {
		toolCallId: success.toolCall.toolCallId,
		toolName: 'submit_compiled_scene',
		input: success.toolCall.input as SubmitCompiledSceneInput,
		modelMessages: success.modelMessages,
		metadata: success.metadata,
	};
}

export function createToolResultMessage(toolCallId: string, toolName: string, output: string | JSONValue): ToolModelMessage {
	return {
		role: 'tool',
		content: [
			{
				type: 'tool-result',
				toolCallId,
				toolName,
				output: typeof output === 'string' ? { type: 'text', value: output } : { type: 'json', value: output },
			},
		],
	};
}

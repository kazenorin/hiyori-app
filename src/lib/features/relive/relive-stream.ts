import { stepCountIs, streamText, type JSONValue, type ModelMessage, type ToolModelMessage, type ToolSet } from 'ai';
import { buildMetadata, type MessageMetadata } from '#lib/ai/chat-stream.ts';
import { createModel } from '#lib/ai/provider/provider.ts';
import { extractCacheTokens, type StreamResultMetadata } from '#lib/ai/streaming.ts';
import { ERR_NO_PROVIDER_FOR_PHASE } from '#lib/definitions/error-messages.ts';
import { ls } from '#lib/localization/index.ts';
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
const RELIVE_PROSE_KEYS = ['narrativeSegment', 'endingSegment', 'narrativeBody'] as const;

const ACTIVE_TERMINATING_TOOLS = ['present_turn', 'finish_relive'] as const;
const COMPILE_TERMINATING_TOOLS = ['submit_compiled_scene'] as const;

type ReliveTerminatingToolName = (typeof ACTIVE_TERMINATING_TOOLS)[number] | (typeof COMPILE_TERMINATING_TOOLS)[number];
type ReliveProseToolName = ReliveTerminatingToolName;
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
	toolName: ReliveProseToolName;
	extractor: JsonStringFieldExtractor;
}

interface CapturedToolCall {
	toolCallId: string;
	toolName: string;
	input: unknown;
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
	name: ReliveTerminatingToolName;
	proseField: 'narrativeSegment' | 'endingSegment' | 'narrativeBody';
	validate: (input: unknown) => { ok: true; value: unknown } | { ok: false; error: string };
}

const PROSE_TOOLS: readonly ProseToolSpec[] = [
	{
		name: 'present_turn',
		proseField: 'narrativeSegment',
		validate: (input) => validateWithSchema(presentTurnSchema, input),
	},
	{
		name: 'finish_relive',
		proseField: 'endingSegment',
		validate: (input) => validateWithSchema(finishReliveSchema, input),
	},
	{
		name: 'submit_compiled_scene',
		proseField: 'narrativeBody',
		validate: (input) => validateWithSchema(submitCompiledSceneSchema, input),
	},
];

function isProseTool(toolName: string): toolName is ReliveProseToolName {
	return toolName === 'present_turn' || toolName === 'finish_relive' || toolName === 'submit_compiled_scene';
}

function validateWithSchema(
	schema: {
		safeParse: (
			input: unknown
		) => { success: true; data: unknown } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
	},
	input: unknown
) {
	const parsed = schema.safeParse(input);
	if (parsed.success) return { ok: true as const, value: parsed.data };
	const error = parsed.error.issues.map((issue) => `${issue.path.map(String).join('.') || 'input'}: ${issue.message}`).join('; ');
	return { ok: false as const, error };
}

function getPartCallId(part: { id?: unknown; toolCallId?: unknown }): string | null {
	if (typeof part.id === 'string') return part.id;
	if (typeof part.toolCallId === 'string') return part.toolCallId;
	return null;
}

function getPartInputDelta(part: { delta?: unknown; inputTextDelta?: unknown }): string | null {
	if (typeof part.delta === 'string') return part.delta;
	if (typeof part.inputTextDelta === 'string') return part.inputTextDelta;
	return null;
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

interface ResponseMessageCarrier {
	responseMessages?: PromiseLike<ModelMessage[] | undefined>;
	response?: PromiseLike<{ messages?: ModelMessage[] } | undefined>;
}

async function captureResponseMessages(result: unknown): Promise<ModelMessage[]> {
	const carrier = result as ResponseMessageCarrier;
	if (carrier.responseMessages) {
		const messages = await carrier.responseMessages;
		if (Array.isArray(messages)) return messages;
	}
	if (carrier.response) {
		const response = await carrier.response;
		if (response && Array.isArray(response.messages)) return response.messages;
	}
	return [];
}

function validateRelevantToolCalls(
	phase: Phase,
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
	const spec = PROSE_TOOLS.find((entry) => entry.name === call.toolName);
	if (!spec) {
		return { ok: false, failure: { kind: 'missing' } };
	}
	const validation = spec.validate(call.input);
	if (!validation.ok) {
		return { ok: false, failure: { kind: 'invalid', toolName: call.toolName, error: validation.error } };
	}
	return {
		ok: true,
		call: {
			toolCallId: call.toolCallId,
			toolName: spec.name,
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

async function runRelivePhase(options: ReliveRunOptions & { phase: Phase }): Promise<PhaseSuccess> {
	throwIfAborted(options.abortSignal);

	const providerConfig = options.providerConfig ?? getWriterProviderConfig();
	if (!providerConfig) {
		throw new Error(ERR_NO_PROVIDER_FOR_PHASE('relive'));
	}

	const model = await createModel(providerConfig);
	throwIfAborted(options.abortSignal);

	const maxRecoveryAttempts = options.maxRecoveryAttempts ?? DEFAULT_MAX_RECOVERY_ATTEMPTS;
	const workingMessages: ModelMessage[] = [...options.messages];
	const startedAt = Date.now();
	let lastFailure: PhaseFailure = { kind: 'missing' };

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
				stopWhen: stepCountIs(RELIVE_MAX_STEPS),
			});

			const inputStreams = new Map<string, ToolInputStreamState>();
			const toolNames = new Map<string, string>();
			const streamedCallIds = new Set<string>();
			const capturedCalls: CapturedToolCall[] = [];

			const fullStream = result.fullStream ?? result.stream;
			for await (const part of fullStream) {
				throwIfAborted(options.abortSignal);
				switch (part.type) {
					case 'reasoning-delta':
						options.callbacks?.onReasoningDelta?.(part.text);
						break;
					case 'tool-input-start': {
						const callId = getPartCallId(part);
						if (!callId) break;
						toolNames.set(callId, part.toolName);
						if (!isProseTool(part.toolName)) break;
						if (streamedCallIds.size > 0 && !inputStreams.has(callId)) {
							options.callbacks?.onTextReset?.();
							streamedCallIds.clear();
						}
						inputStreams.set(callId, {
							toolName: part.toolName,
							extractor: createJsonStringFieldExtractor(RELIVE_PROSE_KEYS),
						});
						break;
					}
					case 'tool-input-delta': {
						const callId = getPartCallId(part);
						if (!callId) break;
						let streamState = inputStreams.get(callId);
						if (!streamState) {
							const toolName = toolNames.get(callId);
							if (!toolName || !isProseTool(toolName)) break;
							streamState = {
								toolName,
								extractor: createJsonStringFieldExtractor(RELIVE_PROSE_KEYS),
							};
							inputStreams.set(callId, streamState);
						}
						const delta = getPartInputDelta(part);
						if (!delta) break;
						const decoded = streamState.extractor.push(delta);
						if (decoded !== null) {
							streamedCallIds.add(callId);
							options.callbacks?.onTextDelta?.(decoded);
						}
						break;
					}
					case 'tool-call':
						capturedCalls.push({
							toolCallId: part.toolCallId,
							toolName: part.toolName,
							input: part.input,
						});
						break;
					case 'error':
						throw part.error instanceof Error ? part.error : new Error(String(part.error));
					case 'abort':
						throw new DOMException('Aborted', 'AbortError');
					default:
						break;
				}
			}

			throwIfAborted(options.abortSignal);

			const [usage, finishReason] = await Promise.all([result.usage, result.finishReason]);
			const responseMessages = await captureResponseMessages(result);
			throwIfAborted(options.abortSignal);

			const expectedNames: readonly string[] = options.phase === 'active' ? ACTIVE_TERMINATING_TOOLS : COMPILE_TERMINATING_TOOLS;
			const relevant = capturedCalls.filter((call) => expectedNames.includes(call.toolName));
			const validation = validateRelevantToolCalls(options.phase, relevant);

			if (!validation.ok) {
				lastFailure = validation.failure;
				if (attempt < maxRecoveryAttempts) {
					workingMessages.push({ role: 'user', content: buildCorrectiveMessage(options.phase, validation.failure) });
					continue;
				}
				break;
			}

			const validated = validation.call;
			if (!streamedCallIds.has(validated.toolCallId) && validated.prose.length > 0) {
				options.callbacks?.onTextDelta?.(validated.prose);
			}

			const usageRecord = (usage ?? {}) as unknown as Record<string, unknown>;
			const cacheTokens = extractCacheTokens(usageRecord);
			const streamMetadata: StreamResultMetadata = {
				finishReason: finishReason ?? 'unknown',
				usage: {
					inputTokens: usage?.inputTokens ?? 0,
					outputTokens: usage?.outputTokens ?? 0,
					totalTokens: usage?.totalTokens ?? 0,
					...cacheTokens,
				},
				durationMs: Date.now() - startedAt,
				models: new Set(providerConfig.model ? [providerConfig.model] : []),
			};

			return {
				toolCall: validated,
				modelMessages: [...workingMessages, ...responseMessages],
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

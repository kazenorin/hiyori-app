import { SvelteSet } from 'svelte/reactivity';

// Shared by the World Builder store and Act Plot finalization. The tail deliberately
// survives interview session resets so old sidecar writes cannot race newer operations.
interface RequirementsOperation {
	scope: number | undefined;
	finalizing: boolean;
	settled: Promise<void>;
}

let operationTail: Promise<void> = Promise.resolve();
const pendingOperations = new SvelteSet<RequirementsOperation>();
let operationCount = $state(0);
let finalizationCount = $state(0);

export function getRequirementsOperationPending(): boolean {
	return operationCount > 0;
}

export function getIsRequirementsFinalizationActive(): boolean {
	return finalizationCount > 0;
}

export function runRequirementsOperation<T>(operation: () => Promise<T>, finalizing = false, scope?: number): Promise<T> {
	operationCount += 1;
	if (finalizing) finalizationCount += 1;
	const run = operationTail.then(operation);
	const record: RequirementsOperation = {
		scope,
		finalizing,
		settled: run.then(
			() => {
				pendingOperations.delete(record);
			},
			() => {
				pendingOperations.delete(record);
			}
		),
	};
	pendingOperations.add(record);
	operationTail = record.settled;
	return run.finally(() => {
		operationCount -= 1;
		if (finalizing) finalizationCount -= 1;
	});
}

export async function waitForRequirementsOperations(scope?: number): Promise<void> {
	while (true) {
		const pending = [...pendingOperations].filter(
			(operation) => scope === undefined || operation.scope === undefined || operation.scope === scope || operation.finalizing
		);
		if (pending.length === 0) return;
		await Promise.all(pending.map((operation) => operation.settled));
	}
}

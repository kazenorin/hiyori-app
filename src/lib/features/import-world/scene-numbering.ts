export function assignSceneNumbers(messages: { role: string; removed?: boolean }[]): Map<number, number> {
	const result = new Map<number, number>();
	let completedScenes = 0;

	for (let i = 0; i < messages.length; i++) {
		const msg = messages[i];
		if (msg.role === 'system' || msg.removed) continue;

		if (msg.role === 'assistant') completedScenes++;
		result.set(i, completedScenes);
	}

	return result;
}

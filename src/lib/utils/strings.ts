export function stripCodeFences(text: string): string {
	const lines = text.trim().split(/\r?\n/);
	if (lines.length < 2) return text;

	const opening = /^(`{3,}|~{3,})[^\r\n]*$/.exec(lines[0]);
	if (!opening) return text;

	const openingFence = opening[1];
	for (let i = 1; i < lines.length; i++) {
		const closing = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/.exec(lines[i]);
		if (!closing) continue;

		const closingFence = closing[1];
		if (openingFence[0] !== closingFence[0] || closingFence.length < openingFence.length) continue;
		if (i !== lines.length - 1) return text;
		return lines.slice(1, -1).join('\n');
	}

	return text;
}

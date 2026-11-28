import { kebabCase } from 'lodash-es';
import { fs } from '#lib/fs/file-system.ts';
import { getLineDir } from '#lib/ai/card-output-path.ts';

export async function resolveImportCharactersDir(
	storyFolder: string,
	firstAct: { actNumber: number; actLineId: string } | null
): Promise<string> {
	if (!firstAct) return `${storyFolder}/characters`;
	const lineDir = await getLineDir(storyFolder, firstAct.actNumber, true, firstAct.actLineId);
	return `${lineDir}/characters`;
}

export async function saveCharacterCards(
	charactersDir: string,
	characterCards: { name: string; content: string }[],
	log: (msg: string) => void
): Promise<void> {
	if (characterCards.length === 0) return;

	const usedNames = new Set<string>();
	for (const card of characterCards) {
		let canonicalName = kebabCase(card.name);
		if (!canonicalName) {
			canonicalName = 'unnamed-character';
		}

		if (usedNames.has(canonicalName)) {
			let counter = 1;
			while (usedNames.has(`${canonicalName}-${counter}`)) {
				counter++;
			}
			canonicalName = `${canonicalName}-${counter}`;
		}
		usedNames.add(canonicalName);

		const filePath = `${charactersDir}/${canonicalName}.md`;
		await fs.writeTextFileEnsuringDir(filePath, card.content);
		log(`Character card saved: ${canonicalName}.md`);
	}
}

export async function saveActCard(storyFolder: string, actNumber: number, content: string): Promise<void> {
	const filePath = `${storyFolder}/act-${actNumber}/act-card.md`;
	await fs.writeTextFileEnsuringDir(filePath, content);
}

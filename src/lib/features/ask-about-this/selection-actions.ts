import type { IconName } from '#lib/ui/icons.ts';
import { openAskDialog } from './ask-dialog-state.svelte.ts';

export interface SelectionActionContext {
	messageId: string;
	excerpt: string;
	close: () => void;
}

export interface SelectionAction {
	id: string;
	icon: IconName;
	labelKey: string;
	run: (ctx: SelectionActionContext) => void;
}

export function getSelectionActions(): SelectionAction[] {
	return [
		{
			id: 'askAboutThis',
			icon: 'message-circle-question',
			labelKey: 'chat.ask.action',
			run: ({ messageId, excerpt, close }) => {
				close();
				openAskDialog(messageId, excerpt);
			},
		},
	];
}

import type { IconName } from '#lib/ui/icons.ts';
import type { SelectionSection } from './selection.ts';
import { openAskDialog } from './ask-dialog-state.svelte.ts';

export interface SelectionActionContext {
	messageId: string;
	excerpt: string;
	close: () => void;
	isLatestEligibleScene?: boolean;
	section?: SelectionSection;
	onRelive?: (excerpt: string) => void;
}

export interface SelectionAction {
	id: string;
	icon: IconName;
	labelKey: string;
	run: (ctx: SelectionActionContext) => void;
}

export interface SelectionActionFilter {
	isLatestEligibleScene?: boolean;
	section?: SelectionSection;
}

export function getSelectionActions(filter?: SelectionActionFilter): SelectionAction[] {
	const actions: SelectionAction[] = [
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

	if (filter?.isLatestEligibleScene === true && filter.section === 'narrative') {
		actions.push({
			id: 'relive',
			icon: 'history',
			labelKey: 'chat.relive.action',
			run: ({ excerpt, close, onRelive }) => {
				close();
				onRelive?.(excerpt);
			},
		});
	}

	return actions;
}

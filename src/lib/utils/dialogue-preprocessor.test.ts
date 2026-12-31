import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { renderTemplate } from '#lib/ai/template-renderer.ts';
import { preprocessDialogue } from './dialogue-preprocessor';

describe('preprocessDialogue', () => {
	describe('dialogue highlighting', () => {
		it('wraps basic dialogue in span.dialogue', () => {
			expect(preprocessDialogue('He said "hello"')).toBe('He said <span class="dialogue">"hello"</span>');
		});

		it('wraps multiple dialogue quotes', () => {
			expect(preprocessDialogue('"a" and "b"')).toBe('<span class="dialogue">"a"</span> and <span class="dialogue">"b"</span>');
		});

		it('does not modify unpaired quotes', () => {
			expect(preprocessDialogue('He said "hello')).toBe('He said "hello');
		});

		it('wraps empty quotes', () => {
			expect(preprocessDialogue('""')).toBe('<span class="dialogue">""</span>');
		});

		it('protects quotes inside HTML block elements', () => {
			expect(preprocessDialogue('<div class="foo">"hello"</div>')).toBe('<div class="foo">"hello"</div>');
		});

		it('protects quotes inside <header> blocks', () => {
			expect(preprocessDialogue('<header class="x">"skip"</header>')).toBe('<header class="x">"skip"</header>');
		});

		it('protects quotes inside <aside> blocks', () => {
			expect(preprocessDialogue('<aside class="x">"skip"</aside>')).toBe('<aside class="x">"skip"</aside>');
		});

		it('processes prose between HTML blocks', () => {
			expect(preprocessDialogue('Text <div>"skip"</div> "wrap"')).toBe('Text <div>"skip"</div> <span class="dialogue">"wrap"</span>');
		});

		it('wraps quotes inside bold markdown', () => {
			expect(preprocessDialogue('**"bold"**')).toBe('**<span class="dialogue">"bold"</span>**');
		});

		it('wraps quotes inside italic markdown', () => {
			expect(preprocessDialogue('*"italic"*')).toBe('*<span class="dialogue">"italic"</span>*');
		});

		it('handles dialogue with punctuation inside', () => {
			expect(preprocessDialogue('She whispered "hello, world!"')).toBe('She whispered <span class="dialogue">"hello, world!"</span>');
		});

		it('does not double-wrap existing span.dialogue in HTML blocks', () => {
			expect(preprocessDialogue('<div><span class="dialogue">"hi"</span></div>')).toBe('<div><span class="dialogue">"hi"</span></div>');
		});

		it('handles multiple HTML blocks and prose', () => {
			const input = '"start" <div>"skip1"</div> middle <aside>"skip2"</aside> "end"';
			const result = preprocessDialogue(input);
			expect(result).toBe(
				'<span class="dialogue">"start"</span> <div>"skip1"</div> middle <aside>"skip2"</aside> <span class="dialogue">"end"</span>'
			);
		});

		it('handles self-closing HTML tags inside HTML blocks', () => {
			expect(preprocessDialogue('<div class="foo"><br/>"text"</div>')).toBe('<div class="foo"><br/>"text"</div>');
		});

		it('preserves content with no quotes unchanged', () => {
			expect(preprocessDialogue('No quotes here')).toBe('No quotes here');
		});

		it('preserves empty string', () => {
			expect(preprocessDialogue('')).toBe('');
		});

		it('does not match quotes in HTML attributes of inline tags', () => {
			expect(preprocessDialogue('<span class="foo">text</span>')).toBe('<span class="foo">text</span>');
		});

		it('protects quotes inside nested block elements', () => {
			expect(preprocessDialogue('<div>before<div>"nested"</div>after</div>')).toBe('<div>before<div>"nested"</div>after</div>');
		});

		it('protects quotes inside deeply nested blocks', () => {
			expect(preprocessDialogue('<div>outer<aside>"deep"</aside>tail</div>')).toBe('<div>outer<aside>"deep"</aside>tail</div>');
		});

		it('protects character names inside nested block elements', () => {
			expect(preprocessDialogue('<div><div>Arthur</div>more</div>', ['Arthur'])).toBe('<div><div>Arthur</div>more</div>');
		});
	});

	describe('character name highlighting', () => {
		it('wraps a single character name', () => {
			expect(preprocessDialogue('Arthur nodded.', ['Arthur'])).toBe('<span class="character-name">Arthur</span> nodded.');
		});

		it('wraps multiple occurrences of the same name', () => {
			expect(preprocessDialogue('Arthur spoke. Arthur left.', ['Arthur'])).toBe(
				'<span class="character-name">Arthur</span> spoke. <span class="character-name">Arthur</span> left.'
			);
		});

		it('wraps aliases after articles', () => {
			expect(preprocessDialogue('The King entered.', ['King'])).toBe('The <span class="character-name">King</span> entered.');
		});

		it('matches longer names before shorter ones to avoid partial matches', () => {
			expect(preprocessDialogue('Sir Arthur nodded.', ['Arthur', 'Sir Arthur'])).toBe(
				'<span class="character-name">Sir Arthur</span> nodded.'
			);
		});

		it('uses word boundaries to avoid partial matches', () => {
			expect(preprocessDialogue('The cathedral loomed.', ['Cath'])).toBe('The cathedral loomed.');
		});

		it('does not wrap names inside dialogue spans', () => {
			expect(preprocessDialogue('"Hello Arthur"', ['Arthur'])).toBe('<span class="dialogue">"Hello Arthur"</span>');
		});

		it('wraps names outside dialogue but not inside', () => {
			expect(preprocessDialogue('Arthur said "hello"', ['Arthur'])).toBe(
				'<span class="character-name">Arthur</span> said <span class="dialogue">"hello"</span>'
			);
		});

		it('does not wrap names inside HTML blocks', () => {
			expect(preprocessDialogue('<div>Arthur</div>', ['Arthur'])).toBe('<div>Arthur</div>');
		});

		it('wraps names between HTML blocks', () => {
			expect(preprocessDialogue('Arthur <div>skip</div> Merlin', ['Arthur', 'Merlin'])).toBe(
				'<span class="character-name">Arthur</span> <div>skip</div> <span class="character-name">Merlin</span>'
			);
		});

		it('handles empty characterNames array (no-op)', () => {
			expect(preprocessDialogue('Arthur nodded.', [])).toBe('Arthur nodded.');
		});

		it('handles characterNames undefined (no-op)', () => {
			expect(preprocessDialogue('Arthur nodded.')).toBe('Arthur nodded.');
		});
	});

	describe('combined dialogue + character names', () => {
		it('highlights both dialogue and names in prose', () => {
			expect(preprocessDialogue('Arthur said "hello" to Merlin.', ['Arthur', 'Merlin'])).toBe(
				'<span class="character-name">Arthur</span> said <span class="dialogue">"hello"</span> to <span class="character-name">Merlin</span>.'
			);
		});

		it('does not highlight name inside dialogue', () => {
			expect(preprocessDialogue('"Hello, Arthur!" he said.', ['Arthur'])).toBe('<span class="dialogue">"Hello, Arthur!"</span> he said.');
		});

		it('highlights name after dialogue on same line', () => {
			expect(preprocessDialogue('"Yes," Arthur replied.', ['Arthur'])).toBe(
				'<span class="dialogue">"Yes,"</span> <span class="character-name">Arthur</span> replied.'
			);
		});
	});

	describe('Chinese bracket dialogue 「」', () => {
		it('wraps basic Chinese bracket dialogue in span.dialogue', () => {
			expect(preprocessDialogue('他說「你好」')).toBe('他說<span class="dialogue">「你好」</span>');
		});

		it('wraps multiple Chinese bracket dialogues', () => {
			expect(preprocessDialogue('「啊」和「嗯」')).toBe('<span class="dialogue">「啊」</span>和<span class="dialogue">「嗯」</span>');
		});

		it('wraps empty Chinese brackets', () => {
			expect(preprocessDialogue('「」')).toBe('<span class="dialogue">「」</span>');
		});

		it('does not match unpaired opening bracket', () => {
			expect(preprocessDialogue('他說「你好')).toBe('他說「你好');
		});

		it('does not match unpaired closing bracket', () => {
			expect(preprocessDialogue('他說你好」')).toBe('他說你好」');
		});

		it('handles Chinese bracket dialogue with punctuation inside', () => {
			expect(preprocessDialogue('她低聲說「你好，世界！」')).toBe('她低聲說<span class="dialogue">「你好，世界！」</span>');
		});

		it('protects Chinese bracket dialogue inside HTML blocks', () => {
			expect(preprocessDialogue('<div class="foo">「跳過」</div>')).toBe('<div class="foo">「跳過」</div>');
		});

		it('processes Chinese brackets between HTML blocks', () => {
			expect(preprocessDialogue('「開始」 <div>「跳過」</div> 「結束」')).toBe(
				'<span class="dialogue">「開始」</span> <div>「跳過」</div> <span class="dialogue">「結束」</span>'
			);
		});

		it('does not wrap character names inside Chinese bracket dialogue', () => {
			expect(preprocessDialogue('「你好，Arthur！」', ['Arthur'])).toBe('<span class="dialogue">「你好，Arthur！」</span>');
		});

		it('wraps character names outside Chinese bracket dialogue', () => {
			expect(preprocessDialogue('Arthur說「你好」', ['Arthur'])).toBe(
				'<span class="character-name">Arthur</span>說<span class="dialogue">「你好」</span>'
			);
		});

		it('does not wrap important phrases inside Chinese bracket dialogue', () => {
			expect(preprocessDialogue('「古老的劍閃閃發光」', [], ['古老的劍'])).toBe('<span class="dialogue">「古老的劍閃閃發光」</span>');
		});

		it('mixes double-quoted and Chinese bracket dialogue on the same line', () => {
			expect(preprocessDialogue('He said "hello" and 她說「你好」')).toBe(
				'He said <span class="dialogue">"hello"</span> and 她說<span class="dialogue">「你好」</span>'
			);
		});

		it('protects Chinese brackets in HTML attributes of inline tags', () => {
			expect(preprocessDialogue('<span title="「text」">content</span>')).toBe('<span title="「text」">content</span>');
		});
	});

	describe('curly double-quote dialogue “”', () => {
		it('wraps basic curly-quote dialogue in span.dialogue', () => {
			expect(preprocessDialogue('她說“你好”')).toBe('她說<span class="dialogue">“你好”</span>');
		});

		it('wraps multiple curly-quote dialogues', () => {
			expect(preprocessDialogue('“啊”和“嗯”')).toBe('<span class="dialogue">“啊”</span>和<span class="dialogue">“嗯”</span>');
		});

		it('wraps empty curly quotes', () => {
			expect(preprocessDialogue('“”')).toBe('<span class="dialogue">“”</span>');
		});

		it('does not match unpaired opening curly quote', () => {
			expect(preprocessDialogue('她說“你好')).toBe('她說“你好');
		});

		it('does not match unpaired closing curly quote', () => {
			expect(preprocessDialogue('她說你好”')).toBe('她說你好”');
		});

		it('handles curly-quote dialogue with punctuation inside', () => {
			expect(preprocessDialogue('她低聲說“你好，世界！”')).toBe('她低聲說<span class="dialogue">“你好，世界！”</span>');
		});

		it('protects curly-quote dialogue inside HTML blocks', () => {
			expect(preprocessDialogue('<div class="foo">“跳過”</div>')).toBe('<div class="foo">“跳過”</div>');
		});

		it('does not wrap character names inside curly-quote dialogue', () => {
			expect(preprocessDialogue('“你好，Arthur！”', ['Arthur'])).toBe('<span class="dialogue">“你好，Arthur！”</span>');
		});

		it('wraps character names outside curly-quote dialogue', () => {
			expect(preprocessDialogue('Arthur說“你好”', ['Arthur'])).toBe(
				'<span class="character-name">Arthur</span>說<span class="dialogue">“你好”</span>'
			);
		});

		it('mixes all three dialogue styles on the same line', () => {
			expect(preprocessDialogue('He said "hi" and 她說“你好” then 「嗯」')).toBe(
				'He said <span class="dialogue">"hi"</span> and 她說<span class="dialogue">“你好”</span> then <span class="dialogue">「嗯」</span>'
			);
		});
	});

	describe('important phrase highlighting', () => {
		it('wraps a single phrase', () => {
			expect(preprocessDialogue('The ancient sword glowed.', [], ['ancient sword'])).toBe(
				'The <span class="highlighted-phrase">ancient sword</span> glowed.'
			);
		});

		it('wraps multiple phrases', () => {
			expect(preprocessDialogue('The ancient sword and dark forest.', [], ['ancient sword', 'dark forest'])).toBe(
				'The <span class="highlighted-phrase">ancient sword</span> and <span class="highlighted-phrase">dark forest</span>.'
			);
		});

		it('matches longer phrases before shorter to avoid partial matches', () => {
			expect(preprocessDialogue('The ancient sword of power glowed.', [], ['ancient sword', 'ancient sword of power'])).toBe(
				'The <span class="highlighted-phrase">ancient sword of power</span> glowed.'
			);
		});

		it('does not wrap phrases inside dialogue', () => {
			expect(preprocessDialogue('"The ancient sword glowed"', [], ['ancient sword'])).toBe(
				'<span class="dialogue">"The ancient sword glowed"</span>'
			);
		});

		it('wraps phrases outside dialogue but not inside', () => {
			expect(preprocessDialogue('The ancient sword "glowed"', [], ['ancient sword'])).toBe(
				'The <span class="highlighted-phrase">ancient sword</span> <span class="dialogue">"glowed"</span>'
			);
		});

		it('phrase takes precedence over character name', () => {
			expect(preprocessDialogue('The ancient sword Arthur gleamed.', ['Arthur'], ['ancient sword Arthur'])).toBe(
				'The <span class="highlighted-phrase">ancient sword Arthur</span> gleamed.'
			);
		});

		it('does not wrap phrases inside HTML blocks', () => {
			expect(preprocessDialogue('<div>ancient sword</div>', [], ['ancient sword'])).toBe('<div>ancient sword</div>');
		});

		it('wraps phrases between HTML blocks', () => {
			expect(preprocessDialogue('ancient sword <div>skip</div> dark forest', [], ['ancient sword', 'dark forest'])).toBe(
				'<span class="highlighted-phrase">ancient sword</span> <div>skip</div> <span class="highlighted-phrase">dark forest</span>'
			);
		});

		it('empty array is no-op', () => {
			expect(preprocessDialogue('The ancient sword glowed.', [], [])).toBe('The ancient sword glowed.');
		});

		it('phrase matches without word boundaries', () => {
			expect(preprocessDialogue('The xancient swordy glowed.', [], ['ancient sword'])).toBe(
				'The x<span class="highlighted-phrase">ancient sword</span>y glowed.'
			);
		});
	});

	describe('story message template narrative-body wrapper', () => {
		it('highlights dialogue, character names, and important phrases inside narrative-body only', () => {
			const template = readFileSync(resolve('src/lib/fs/en/view-templates/story-message-template.md'), 'utf8');
			const rendered = renderTemplate(template, {
				sceneTitle: 'The Gate "Sera" ancient sword',
				background: 'Rain falls on "the gate" as Sera grips the ancient sword.',
				narrativeBody: [
					'Sera stepped forward. "We must go," she said.',
					"The ancient sword glowed in Sera's hand.",
					'<div class="scene-note">Sera said "hidden" with the ancient sword.</div>',
					'"Wait!" Sera called.',
				].join('\n\n'),
				turnOfEvents: null,
				cg: 'A lantern flickers "brightly" as Sera watches the ancient sword.',
				gameData: null,
			});

			const preprocessed = preprocessDialogue(rendered, ['Sera'], ['ancient sword']);
			const container = document.createElement('div');
			container.innerHTML = DOMPurify.sanitize(marked.parse(preprocessed, { async: false }) as string);

			const header = container.querySelector('header')!;
			const background = container.querySelector('div.bg-primary-500\\/10')!;
			const narrativeBody = container.querySelector('.narrative-body')!;
			const aside = container.querySelector('aside')!;
			const innerNote = narrativeBody.querySelector('.scene-note')!;

			expect(header).not.toBeNull();
			expect(background).not.toBeNull();
			expect(narrativeBody).not.toBeNull();
			expect(aside).not.toBeNull();
			expect(innerNote).not.toBeNull();

			expect(narrativeBody.querySelectorAll('span.dialogue').length).toBeGreaterThan(0);
			expect(narrativeBody.querySelectorAll('span.character-name').length).toBeGreaterThan(0);
			expect(narrativeBody.querySelectorAll('span.highlighted-phrase').length).toBeGreaterThan(0);

			for (const protectedRegion of [header, background, aside, innerNote]) {
				expect(protectedRegion.querySelectorAll('span.dialogue, span.character-name, span.highlighted-phrase').length).toBe(0);
			}
		});

		it('does not treat data-class="narrative-body" as a transparent narrative wrapper', () => {
			expect(preprocessDialogue('<div data-class="narrative-body">Sera said "hidden"</div>', ['Sera'])).toBe(
				'<div data-class="narrative-body">Sera said "hidden"</div>'
			);
		});

		it('recognizes unquoted self-closing class=narrative-body/ without swallowing the trailing slash', () => {
			expect(preprocessDialogue('<div class=narrative-body/>Sera said "hello"</div>', ['Sera'])).toBe(
				'<div class=narrative-body/><span class="character-name">Sera</span> said <span class="dialogue">"hello"</span></div>'
			);
		});
	});
});

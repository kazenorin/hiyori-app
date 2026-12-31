import { describe, expect, it } from 'vitest';
import { filterActiveDirectorNotes, formatActiveDirectorNotes, type DirectorNote } from '#lib/db/director-notes.ts';

function note(overrides: Partial<DirectorNote>): DirectorNote {
	return {
		id: 'note-1',
		actLineId: 'line-1',
		text: 'Note',
		isActive: true,
		effectiveFromScene: null,
		effectiveToScene: null,
		createdAt: 1,
		...overrides,
	};
}

describe('filterActiveDirectorNotes', () => {
	it('excludes inactive notes', () => {
		const notes = [note({ id: 'active', text: 'Active' }), note({ id: 'inactive', text: 'Inactive', isActive: false })];
		expect(filterActiveDirectorNotes(notes, 3)).toEqual([notes[0]]);
	});

	it('enforces inclusive lower and upper scene bounds and open-ended null bounds', () => {
		const notes = [
			note({ id: 'open', text: 'Open' }),
			note({ id: 'from', text: 'From 2', effectiveFromScene: 2 }),
			note({ id: 'to', text: 'To 4', effectiveToScene: 4 }),
			note({ id: 'range', text: 'Range 2-4', effectiveFromScene: 2, effectiveToScene: 4 }),
		];

		expect(filterActiveDirectorNotes(notes, 1).map((n) => n.id)).toEqual(['open', 'to']);
		expect(filterActiveDirectorNotes(notes, 2).map((n) => n.id)).toEqual(['open', 'from', 'to', 'range']);
		expect(filterActiveDirectorNotes(notes, 4).map((n) => n.id)).toEqual(['open', 'from', 'to', 'range']);
		expect(filterActiveDirectorNotes(notes, 5).map((n) => n.id)).toEqual(['open', 'from']);
	});

	it('preserves input order', () => {
		const notes = [note({ id: 'c', text: 'C' }), note({ id: 'a', text: 'A' }), note({ id: 'b', text: 'B' })];
		expect(filterActiveDirectorNotes(notes, 1).map((n) => n.id)).toEqual(['c', 'a', 'b']);
	});
});

describe('formatActiveDirectorNotes', () => {
	it('returns an empty string when no notes match', () => {
		const notes = [note({ isActive: false }), note({ effectiveFromScene: 5 })];
		expect(formatActiveDirectorNotes(notes, 1)).toBe('');
	});

	it('returns 1-based numbered lines for active matching notes in order', () => {
		const notes = [
			note({ id: 'b', text: 'B', effectiveFromScene: 2 }),
			note({ id: 'skip-inactive', text: 'Skip', isActive: false }),
			note({ id: 'a', text: 'A' }),
			note({ id: 'skip-range', text: 'Skip range', effectiveToScene: 1 }),
			note({ id: 'c', text: 'C', effectiveToScene: 3 }),
		];
		expect(formatActiveDirectorNotes(notes, 2)).toBe('1. B\n2. A\n3. C');
	});
});

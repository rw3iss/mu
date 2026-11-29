import { slugifyPersonName } from '@mu/shared';
import { describe, expect, it } from 'vitest';
import { directorStubsFromTmdb } from '../person-stubs.js';

describe('slugifyPersonName', () => {
	it('folds accents instead of dropping letters', () => {
		expect(slugifyPersonName('Alejandro G. Iñárritu')).toBe('alejandro-g-inarritu');
		expect(slugifyPersonName('Pedro Almodóvar')).toBe('pedro-almodovar');
		expect(slugifyPersonName('Lars von Trier')).toBe('lars-von-trier');
		expect(slugifyPersonName('Søren Kragh-Jacobsen')).toBe('soren-kragh-jacobsen');
		expect(slugifyPersonName('S.S. Wilson')).toBe('s-s-wilson');
	});
});

describe('directorStubsFromTmdb', () => {
	it('keeps directors with an id', () => {
		const stubs = directorStubsFromTmdb({
			credits: {
				crew: [
					{ id: 223, name: 'Alejandro G. Iñárritu', job: 'Director' },
					{ id: 9, name: 'Someone', job: 'Producer' },
				],
			},
		});
		expect(stubs).toEqual([
			{ name: 'Alejandro G. Iñárritu', tmdbId: 223, department: 'Directing' },
		]);
	});
});

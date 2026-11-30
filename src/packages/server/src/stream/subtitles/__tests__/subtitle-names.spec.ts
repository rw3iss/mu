import { describe, expect, it } from 'vitest';
import { uniqueSubtitleLabels } from '../subtitle-manage.controller.js';
import { matchLanguageName, SubtitleService } from '../subtitle.service.js';

const parse = (f: string) =>
	SubtitleService.prototype.parseSubtitleFilename.call({} as SubtitleService, f);

describe('subtitle file names', () => {
	it('reads language names used as the whole file name', () => {
		expect(parse('/m/Subs/English.srt')).toMatchObject({ language: 'eng', title: 'ENG' });
		expect(parse('/m/Subs/English(SDH).srt')).toMatchObject({
			language: 'eng',
			title: 'ENG · SDH',
		});
		expect(parse('/m/Subs/Portuguese.srt').language).toBe('por');
		expect(parse('/m/Movie.2020.en.srt').language).toBe('en');
	});

	it('does not read a movie title as a language', () => {
		expect(matchLanguageName('French Kiss')).toBeNull();
		expect(matchLanguageName('English_SDH')).toEqual({ code: 'eng', qualifier: 'SDH' });
		expect(parse('/m/French Kiss.srt').language).toBe('und');
	});

	it('makes repeated labels distinct', () => {
		expect(
			uniqueSubtitleLabels([
				{ index: 0, title: 'UND', fileName: 'a.srt' },
				{ index: 1, title: 'UND' },
				{ index: 2, title: 'ENG' },
			]),
		).toEqual(['UND · a', 'UND · #2', 'ENG']);
	});
});

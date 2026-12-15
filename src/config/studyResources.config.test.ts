import { describe, expect, it } from 'vitest';
import {
  APPROVED_STUDY_BOOKS,
  findApprovedStudyBook,
  formatApprovedStudyBooksForPrompt,
} from './studyResources.config';

describe('studyResources.config', () => {
  it('matches canonical approved book title and author', () => {
    const book = findApprovedStudyBook('English Grammar in Use (5th Edition)', 'Raymond Murphy');
    expect(book).toMatchObject({
      id: 'egiu5',
      title: 'English Grammar in Use (5th Edition)',
      author: 'Raymond Murphy',
      publisher: 'Cambridge University Press',
    });
  });

  it('matches approved study books when models append the publisher in parentheses', () => {
    const egiu = findApprovedStudyBook(
      'English Grammar in Use (5th Edition)',
      'Raymond Murphy (Cambridge University Press)',
    );
    expect(egiu?.id).toBe('egiu5');
    expect(egiu?.author).toBe('Raymond Murphy');

    const awl = findApprovedStudyBook(
      '  academic word list (awl sublists 1-10) ',
      ' averil coxhead (victoria university of wellington) ',
    );
    expect(awl?.id).toBe('awl');
    expect(awl?.author).toBe('Averil Coxhead');
  });

  it('still rejects unapproved titles, wrong authors, wrong publishers, and empty strings', () => {
    expect(findApprovedStudyBook('Unapproved Grammar Book', 'Raymond Murphy')).toBeNull();
    expect(findApprovedStudyBook('English Grammar in Use (5th Edition)', 'Martin Hewings')).toBeNull();
    expect(
      findApprovedStudyBook(
        'English Grammar in Use (5th Edition)',
        'Raymond Murphy (Oxford University Press)',
      ),
    ).toBeNull();
    expect(findApprovedStudyBook('', 'Raymond Murphy')).toBeNull();
    expect(findApprovedStudyBook('English Grammar in Use (5th Edition)', '')).toBeNull();
  });

  it('formats all approved books with author and publisher for prompts', () => {
    const formatted = formatApprovedStudyBooksForPrompt();
    for (const book of APPROVED_STUDY_BOOKS) {
      expect(formatted).toContain(`"${book.title}" — ${book.author} (${book.publisher})`);
    }
  });
});

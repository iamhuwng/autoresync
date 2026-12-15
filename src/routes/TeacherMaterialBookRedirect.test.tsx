import React, { Suspense } from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const mockBookEditorPage = vi.fn(() => <div data-testid="mock-book-editor-page">Book Editor Loaded</div>);

vi.mock('../components/books/BookEditorPage', () => ({
  default: (props: Record<string, unknown>) => mockBookEditorPage(props),
}));

import TeacherMaterialBookRedirect from './TeacherMaterialBookRedirect';

describe('TeacherMaterialBookRedirect', () => {
  it('retains the TeacherMaterialBookRedirect component name for route assertions', () => {
    expect(TeacherMaterialBookRedirect.name).toBe('TeacherMaterialBookRedirect');
  });

  it('does not statically import BookEditorPage and loads it via lazyWithRetry', () => {
    const source = readFileSync(resolve('src/routes/TeacherMaterialBookRedirect.tsx'), 'utf8');

    expect(source).not.toMatch(/^\s*import\s+BookEditorPage\s+from\s+['"]\.\.\/components\/books\/BookEditorPage['"]/m);
    expect(source).toContain('lazyWithRetry');
    expect(source).toContain("import('../components/books/BookEditorPage')");
  });

  it('lazily resolves and renders BookEditorPage with zero props inside Suspense', async () => {
    mockBookEditorPage.mockClear();

    render(
      <Suspense fallback={<div data-testid="book-loading">Loading editor...</div>}>
        <TeacherMaterialBookRedirect />
      </Suspense>,
    );

    expect(await screen.findByTestId('mock-book-editor-page')).toBeInTheDocument();
    expect(mockBookEditorPage).toHaveBeenCalledTimes(1);
    expect(mockBookEditorPage).toHaveBeenCalledWith({});
  });
});

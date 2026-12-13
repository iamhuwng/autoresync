import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import TestTypeBlockModule from './TestTypeBlockModule';

const testTypes = [
  {
    testTypeId: 'ielts',
    canonicalKey: 'IELTS',
    label: 'IELTS',
    shortLabel: 'IELTS',
    active: true,
    teacherSelectable: true,
    displayOrder: 1,
    defaultPinnedRank: 1,
    logoUrl: '/assets/material-test-types/ielts.svg',
    logoAlt: 'IELTS logo',
    allowedMaterialKinds: ['full-test', 'reading-passage', 'book'],
  },
  {
    testTypeId: 'toeic',
    canonicalKey: 'TOEIC',
    label: 'TOEIC',
    shortLabel: 'TOEIC',
    active: true,
    teacherSelectable: true,
    displayOrder: 2,
    defaultPinnedRank: 2,
    logoUrl: '/assets/material-test-types/toeic.svg',
    logoAlt: 'TOEIC logo',
    allowedMaterialKinds: ['full-test'],
  },
  {
    testTypeId: 'archived',
    canonicalKey: 'OLD',
    label: 'Old Test Type',
    shortLabel: 'OLD',
    active: false,
    teacherSelectable: true,
    displayOrder: 3,
    defaultPinnedRank: 3,
    logoAlt: 'Old logo',
    allowedMaterialKinds: ['full-test'],
  },
  {
    testTypeId: 'long-label',
    canonicalKey: 'LONG',
    label: 'Very Long Institution Specific Placement Exam',
    shortLabel: 'Placement',
    active: true,
    teacherSelectable: true,
    displayOrder: 4,
    defaultPinnedRank: 4,
    logoAlt: 'Placement exam logo',
    allowedMaterialKinds: ['full-test'],
  },
];

describe('TestTypeBlockModule', () => {
  it('renders only real active Test Types from pinned order and never renders an All block', () => {
    render(
      <TestTypeBlockModule
        testTypes={testTypes}
        pinnedTestTypeIds={['toeic', 'archived', 'ielts']}
        activeTestTypeId={null}
        onActiveTestTypeChange={vi.fn()}
      />,
    );

    const blocks = screen.getAllByRole('button', { name: /filter materials by/i });

    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toHaveAccessibleName(/TOEIC/);
    expect(blocks[1]).toHaveAccessibleName(/IELTS/);
    expect(screen.queryByRole('button', { name: /all/i })).not.toBeInTheDocument();
  });

  it('positions replacement covers when the number of pins stays the same', () => {
    const { rerender } = render(<TestTypeBlockModule testTypes={testTypes} pinnedTestTypeIds={['ielts', 'toeic']} />);
    rerender(<TestTypeBlockModule testTypes={testTypes} pinnedTestTypeIds={['ielts', 'long-label']} />);

    expect(screen.getByRole('button', { name: /Filter materials by Very Long Institution/ }).style.transform)
      .toContain('translate3d(');
  });

  it('falls back to admin default top four, uses logo alt text, and avoids repeated visible title when logo exists', () => {
    render(
      <TestTypeBlockModule
        testTypes={testTypes}
        activeTestTypeId={null}
        onActiveTestTypeChange={vi.fn()}
      />,
    );

    const ieltsBlock = screen.getByRole('button', { name: /filter materials by IELTS/i });

    expect(within(ieltsBlock).getByRole('img', { name: 'IELTS logo' })).toHaveAttribute(
      'src',
      '/assets/material-test-types/ielts.svg',
    );
    expect(within(ieltsBlock).queryByText('IELTS')).not.toBeInTheDocument();
  });

  it('renders compact fallback badge with accessible overflow label when no logo exists', () => {
    render(
      <TestTypeBlockModule
        testTypes={testTypes}
        activeTestTypeId={null}
        onActiveTestTypeChange={vi.fn()}
      />,
    );

    const placementBlock = screen.getByRole('button', {
      name: /Filter materials by Very Long Institution Specific Placement Exam/i,
    });

    expect(within(placementBlock).queryByRole('img')).not.toBeInTheDocument();
    expect(within(placementBlock).getByText('Placement')).toHaveAttribute(
      'title',
      'Very Long Institution Specific Placement Exam',
    );
  });

  it('falls back to the configured initials if cover artwork fails to load', () => {
    render(<TestTypeBlockModule testTypes={testTypes} pinnedTestTypeIds={['ielts']} />);

    const cover = screen.getByRole('button', { name: 'Filter materials by IELTS' });
    fireEvent.error(within(cover).getByRole('img', { name: 'IELTS logo' }));

    expect(within(cover).getByText('IELTS')).toHaveAttribute('title', 'IELTS');
    expect(cover.querySelectorAll('.book-cover')).toHaveLength(1);
  });

  it('toggles active filter from block body and clears when clicked again', async () => {
    const user = userEvent.setup();
    const onActiveTestTypeChange = vi.fn();
    const { rerender } = render(
      <TestTypeBlockModule
        testTypes={testTypes}
        activeTestTypeId={null}
        onActiveTestTypeChange={onActiveTestTypeChange}
      />,
    );

    await user.click(screen.getByRole('button', { name: /filter materials by IELTS/i }));
    expect(onActiveTestTypeChange).toHaveBeenCalledWith('ielts');

    rerender(
      <TestTypeBlockModule
        testTypes={testTypes}
        activeTestTypeId="ielts"
        onActiveTestTypeChange={onActiveTestTypeChange}
      />,
    );

    await user.click(screen.getByRole('button', { name: /filter materials by IELTS/i }));
    expect(onActiveTestTypeChange).toHaveBeenLastCalledWith(null);
  });

  it('announces when the selected Test Type is cleared outside the shelf', () => {
    const { rerender } = render(<TestTypeBlockModule testTypes={testTypes} activeTestTypeId="ielts" />);
    expect(screen.getByRole('status')).toHaveTextContent('Filtered by IELTS');

    rerender(<TestTypeBlockModule testTypes={testTypes} activeTestTypeId={null} />);

    expect(screen.getByRole('status')).toHaveTextContent('Showing all Test Types');
  });

  it('keeps cover navigation on the keyboard', async () => {
    const user = userEvent.setup();
    const onActiveTestTypeChange = vi.fn();
    render(<TestTypeBlockModule testTypes={testTypes} onActiveTestTypeChange={onActiveTestTypeChange} />);

    await user.tab();
    expect(screen.getByRole('button', { name: 'Filter materials by IELTS' })).toHaveFocus();
    await user.keyboard('{ArrowRight}{Enter}');
    expect(screen.getByRole('button', { name: 'Filter materials by TOEIC' })).toHaveFocus();
    expect(onActiveTestTypeChange).toHaveBeenCalledExactlyOnceWith('toeic');
    expect(screen.queryByLabelText('Test Type positions')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit pinned Test Types' })).not.toBeInTheDocument();
  });
});

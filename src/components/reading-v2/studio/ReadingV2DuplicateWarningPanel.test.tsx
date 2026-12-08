import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ReadingV2DuplicateWarningPanel } from './ReadingV2DuplicateWarningPanel';

const warning = {
  passageMaterialId: 'new-passage',
  result: {
    shouldWarn: true,
    blockPublish: false,
    matches: [
      {
        materialId: 'active-passage',
        title: 'Active similar passage',
        source: { sourceFullTestId: 'full-1' },
        ownerId: 'teacher-1',
        visibility: 'private',
        state: 'published',
        currentVersionId: 'snapshot-active',
        bodySimilarityPercent: 88,
        questionSimilarityPercent: 92,
        combinedSimilarityPercent: 90,
        shouldWarn: true,
        actions: ['use-existing', 'create-new-anyway'],
        answerKey: 'A',
        canonicalPayload: { hidden: true },
      },
      {
        materialId: 'archived-passage',
        title: 'Archived similar passage',
        source: {},
        ownerId: 'teacher-1',
        visibility: 'private',
        state: 'archived',
        currentVersionId: 'snapshot-archived',
        bodySimilarityPercent: 84,
        questionSimilarityPercent: 90,
        combinedSimilarityPercent: 87,
        shouldWarn: true,
        actions: ['restore-and-use', 'create-new-anyway'],
        hiddenProvenance: 'unsafe',
      },
    ],
  },
} as any;

describe('ReadingV2DuplicateWarningPanel', () => {
  it('renders a clean read-only post-publish notice without dead no-op action buttons or leaked secrets', () => {
    render(<ReadingV2DuplicateWarningPanel warnings={[warning]} />);

    const region = screen.getByRole('status', { name: /duplicate reading passage warning/i });
    expect(region).toHaveTextContent(/non-blocking/i);
    expect(screen.getByText('Active similar passage')).toBeInTheDocument();
    expect(screen.getByText('90% similar')).toBeInTheDocument();
    expect(screen.getByText('Archived similar passage')).toBeInTheDocument();
    expect(screen.getByText('87% similar')).toBeInTheDocument();

    expect(screen.queryByText('answerKey')).not.toBeInTheDocument();
    expect(screen.queryByText('canonicalPayload')).not.toBeInTheDocument();
    expect(screen.queryByText('hiddenProvenance')).not.toBeInTheDocument();

    expect(within(region).queryByRole('button')).not.toBeInTheDocument();
  });

  it('returns null when there are no visible duplicate warnings', () => {
    const { container } = render(<ReadingV2DuplicateWarningPanel warnings={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

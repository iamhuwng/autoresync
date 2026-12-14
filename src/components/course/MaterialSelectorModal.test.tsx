import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';

import { MaterialSelectorModal } from './MaterialSelectorModal';

const mockGetAllTests = vi.fn();

vi.mock('../../services/firebaseQueryOptimizer', () => ({
  default: {
    getAllTests: () => mockGetAllTests(),
  },
}));

const mockUserObj = { uid: 'u1' };
vi.mock('../../hooks/useAuth', () => ({
  useAuth: () => ({
    user: mockUserObj,
  }),
}));

describe('MaterialSelectorModal', () => {
  const mockTests = [
    { id: 't1', title: 'Test 1', ownerId: 'u1', type: 'IELTS', skill: 'Reading' },
    { id: 't2', title: 'Test 2', ownerId: 'u2', isPublic: true },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAllTests.mockResolvedValue(mockTests);
  });

  it('renders and lists own tests', async () => {
    render(<MaterialSelectorModal opened={true} onClose={() => {}} onSelect={async () => {}} />);

    // Should find Test 1
    const element = await screen.findByText('Test 1');
    expect(element).toBeInTheDocument();

    // Should NOT find Test 2 (not own)
    expect(screen.queryByText('Test 2')).not.toBeInTheDocument();
  });

  it('calls onSelect with correct arguments when Link is clicked', async () => {
    const onSelect = vi.fn().mockResolvedValue(true);
    render(<MaterialSelectorModal opened={true} onClose={() => {}} onSelect={onSelect} />);

    await screen.findByText('Test 1');

    const linkButton = screen.getByRole('button', { name: 'Link' });
    fireEvent.click(linkButton);

    await waitFor(() => {
      expect(onSelect).toHaveBeenCalledWith('t1', 'link');
    });
  });

  it('calls onSelect with correct arguments when Copy is clicked', async () => {
    const onSelect = vi.fn().mockResolvedValue(true);
    render(<MaterialSelectorModal opened={true} onClose={() => {}} onSelect={onSelect} />);

    await screen.findByText('Test 1');

    const copyButton = screen.getByRole('button', { name: 'Copy' });
    fireEvent.click(copyButton);

    await waitFor(() => {
      expect(onSelect).toHaveBeenCalledWith('t1', 'copy');
    });
  });

  it('lists public materials in Public Library tab and excludes Copy button', async () => {
    render(<MaterialSelectorModal opened={true} onClose={() => {}} onSelect={async () => {}} />);

    // Switch to Public Library tab
    const publicTab = screen.getByText('Public Library');
    fireEvent.click(publicTab);

    // Should find Test 2 (Public)
    const element = await screen.findByText('Test 2');
    expect(element).toBeInTheDocument();

    // Should find Link button for Test 2
    expect(screen.getByRole('button', { name: 'Link' })).toBeInTheDocument();

    // Should NOT find Copy button in Public Library tab
    expect(screen.queryByRole('button', { name: 'Copy' })).not.toBeInTheDocument();

    // Should NOT find Test 1 in Public Library tab
    expect(screen.queryByText('Test 1')).not.toBeInTheDocument();
  });

  it('does not load or show retired Quiz materials', async () => {
    render(<MaterialSelectorModal opened={true} onClose={() => {}} onSelect={async () => {}} />);

    await screen.findByText('Test 1');

    expect(screen.queryByText('My Quizzes')).not.toBeInTheDocument();
    expect(screen.queryByText('Retired Quiz')).not.toBeInTheDocument();
  });
});

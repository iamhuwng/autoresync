import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ContentTabs from './ContentTabs';

describe('ContentTabs', () => {
  const enabledCapabilities = {
    canUseReadingPassageLibrary: true,
    canUseMaterialBooks: true,
  };

  it('renders the expanded teacher material tabs and reports selected tab ids', () => {
    const onTabChange = vi.fn();

    render(<ContentTabs activeTab="my" onTabChange={onTabChange} capabilities={enabledCapabilities} />);

    expect(screen.getByRole('tablist', { name: /Material content filters/i })).toBeInTheDocument();

    const myContent = screen.getByRole('tab', { name: /My Content/i });
    const publicLibrary = screen.getByRole('tab', { name: /Public Library/i });

    expect(myContent).toHaveAttribute('aria-selected', 'true');
    expect(publicLibrary).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('tab', { name: /Drafts/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Reading Passage/i })).toBeInTheDocument();
    const listeningParts = screen.getByRole('tab', { name: 'Listening Parts' });
    expect(listeningParts).toHaveAttribute('id', 'listening-parts-tab');
    expect(screen.getByRole('tab', { name: /Book/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Reading Passage/i }));
    fireEvent.click(screen.getByRole('tab', { name: /Book/i }));
    fireEvent.click(listeningParts);

    expect(onTabChange).toHaveBeenNthCalledWith(1, 'reading-passage');
    expect(onTabChange).toHaveBeenNthCalledWith(2, 'book');
    expect(onTabChange).toHaveBeenNthCalledWith(3, 'listening-part');
  }, 15000);

  it('draws all six folder faces on the initial mount', () => {
    const measure = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({ width: 118, height: 39 });
    try {
      render(<ContentTabs activeTab="my" onTabChange={vi.fn()} capabilities={enabledCapabilities} />);

      const tabs = screen.getAllByRole('tab');
      expect(tabs).toHaveLength(6);
      for (const tab of tabs) {
        expect(tab.querySelector('.s-tab__svg')).toHaveAttribute('viewBox', '0 0 118 39');
        expect(tab.querySelectorAll('.s-tab__svg path')).toHaveLength(2);
      }
    } finally {
      measure.mockRestore();
    }
  });

  it('hides PRD-0052 gated tabs when capabilities are disabled', () => {
    render(<ContentTabs activeTab="my" onTabChange={vi.fn()} capabilities={{
      canUseReadingPassageLibrary: false,
      canUseMaterialBooks: false,
    }} />);

    expect(screen.getByRole('tab', { name: /My Content/i })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Reading Passage/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Book/i })).not.toBeInTheDocument();
  }, 15000);
});

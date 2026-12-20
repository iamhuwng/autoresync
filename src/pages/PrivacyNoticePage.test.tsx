import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import PrivacyNoticePage from './PrivacyNoticePage';

describe('PrivacyNoticePage', () => {
  it('states the integrity data boundary and retention period', () => {
    render(
      <MemoryRouter>
        <PrivacyNoticePage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { name: 'Privacy Notice' })).toBeInTheDocument();
    expect(screen.getByText(/Keystrokes, draft text, answers, screen images/i)).toBeInTheDocument();
    expect(screen.getByText(/retained for up to 90 days/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/login');
  });
});

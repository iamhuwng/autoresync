import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ROUTES } from '../constants/routes';
import GuestJoinPage from './GuestJoinPage';

describe('GuestJoinPage', () => {
  it('renders a paused unavailable notice with declarative login link and zero network fetches', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    render(
      <MemoryRouter initialEntries={['/guest-join']}>
        <GuestJoinPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { name: /live guest join unavailable/i })).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /sign in/i });
    expect(link).toHaveAttribute('href', ROUTES.LOGIN_PAGE);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

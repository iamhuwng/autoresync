import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import RetiredMaterialNoticePage from './RetiredMaterialNoticePage';
import { buildRoute } from '../constants/routes';

const mockTrackAction = vi.fn();

vi.mock('../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({
    trackAction: mockTrackAction,
  }),
}));

function LocationDisplay() {
  const location = useLocation();
  return <div data-testid="current-pathname">{location.pathname}</div>;
}

function renderWithRouter(ui: React.ReactElement) {
  return render(
    <MemoryRouter initialEntries={['/retired']}>
      {ui}
      <LocationDisplay />
    </MemoryRouter>,
  );
}

describe('RetiredMaterialNoticePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders a generic unavailable-source notice for students', () => {
    renderWithRouter(<RetiredMaterialNoticePage audience="student" retiredFeature="material" />);

    expect(screen.getAllByText('Material no longer available')).toHaveLength(2);
    expect(screen.getByRole('heading', { name: 'Material no longer available' })).toBeInTheDocument();
    expect(screen.getByText(/source for this material is no longer available/i)).toBeInTheDocument();
    expect(mockTrackAction).toHaveBeenCalledWith('materialUnavailableNoticeViewed', {
      audience: 'student',
      retiredFeature: 'material',
    });
  });

  it('uses registered return routes for teacher and student notices', () => {
    const { rerender } = renderWithRouter(<RetiredMaterialNoticePage audience="teacher" retiredFeature="material" />);

    expect(screen.getByRole('button', { name: 'Back to Teacher Lobby' })).toHaveAttribute(
      'data-return-route',
      buildRoute('TEACHER_MATERIALS'),
    );

    rerender(
      <MemoryRouter initialEntries={['/retired']}>
        <RetiredMaterialNoticePage audience="student" retiredFeature="material" />
        <LocationDisplay />
      </MemoryRouter>,
    );

    expect(screen.getByRole('button', { name: 'Back to Student Dashboard' })).toHaveAttribute(
      'data-return-route',
      buildRoute('STUDENT_DASHBOARD'),
    );
  });

  it('tracks return actions before navigating through the registered route helper target', () => {
    renderWithRouter(<RetiredMaterialNoticePage audience="student" retiredFeature="material" />);

    fireEvent.click(screen.getByRole('button', { name: 'Back to Student Dashboard' }));

    expect(mockTrackAction).toHaveBeenCalledWith('materialUnavailableNoticeReturn', {
      audience: 'student',
      retiredFeature: 'material',
      returnRoute: 'STUDENT_DASHBOARD',
    });
    expect(screen.getByTestId('current-pathname')).toHaveTextContent(buildRoute('STUDENT_DASHBOARD'));
  });
});

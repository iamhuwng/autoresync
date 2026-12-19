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

  it('renders generic unavailable copy for missing retired material routes', () => {
    renderWithRouter(<RetiredMaterialNoticePage audience="teacher" retiredFeature="quiz" />);

    expect(screen.getByText('Material no longer available')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Quiz Mode has been retired' })).toBeInTheDocument();
    expect(screen.getByText(/no longer opens legacy gameplay or reads retired Quiz records/i)).toBeInTheDocument();
    expect(mockTrackAction).toHaveBeenCalledWith('retiredQuizNoticeViewed', {
      audience: 'teacher',
      retiredFeature: 'quiz',
    });
  });

  it('renders a generic unavailable-source notice without retired Quiz wording', () => {
    renderWithRouter(<RetiredMaterialNoticePage audience="student" retiredFeature="material" />);

    expect(screen.getAllByText('Material no longer available')).toHaveLength(2);
    expect(screen.getByRole('heading', { name: 'Material no longer available' })).toBeInTheDocument();
    expect(screen.getByText(/source for this material is no longer available/i)).toBeInTheDocument();
    expect(screen.queryByText(/Quiz Mode/i)).not.toBeInTheDocument();
    expect(mockTrackAction).toHaveBeenCalledWith('materialUnavailableNoticeViewed', {
      audience: 'student',
      retiredFeature: 'material',
    });
  });

  it('uses registered return routes for teacher and student notices', () => {
    const { rerender } = renderWithRouter(<RetiredMaterialNoticePage audience="teacher" retiredFeature="quiz" />);

    expect(screen.getByRole('button', { name: 'Back to Teacher Lobby' })).toHaveAttribute(
      'data-return-route',
      buildRoute('TEACHER_MATERIALS'),
    );

    rerender(
      <MemoryRouter initialEntries={['/retired']}>
        <RetiredMaterialNoticePage audience="student" retiredFeature="quiz" />
        <LocationDisplay />
      </MemoryRouter>,
    );

    expect(screen.getByRole('button', { name: 'Back to Student Dashboard' })).toHaveAttribute(
      'data-return-route',
      buildRoute('STUDENT_DASHBOARD'),
    );
  });

  it('tracks return actions before navigating through the registered route helper target', () => {
    renderWithRouter(<RetiredMaterialNoticePage audience="student" retiredFeature="quiz" />);

    fireEvent.click(screen.getByRole('button', { name: 'Back to Student Dashboard' }));

    expect(mockTrackAction).toHaveBeenCalledWith('retiredQuizNoticeReturn', {
      audience: 'student',
      retiredFeature: 'quiz',
      returnRoute: 'STUDENT_DASHBOARD',
    });
    expect(screen.getByTestId('current-pathname')).toHaveTextContent(buildRoute('STUDENT_DASHBOARD'));
  });

  it('renders paused live-session notice for students and returns to Student Dashboard', () => {
    renderWithRouter(<RetiredMaterialNoticePage audience="student" retiredFeature="live-session" />);

    expect(screen.getByText('Live sessions paused')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Live sessions are currently paused' })).toBeInTheDocument();
    expect(screen.getByText(/Past test results remain available in Results \/ Academic Record/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View Historical Session Results' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Back to Student Dashboard' }));
    expect(screen.getByTestId('current-pathname')).toHaveTextContent(buildRoute('STUDENT_DASHBOARD'));
  });

  it('renders Teacher Home return and historical results CTA when sessionCode is present on teacher live-session routes', () => {
    render(
      <MemoryRouter initialEntries={['/teacher-lobby/ABC123']}>
        <Routes>
          <Route
            path="/teacher-lobby/:sessionCode"
            element={<RetiredMaterialNoticePage audience="teacher" retiredFeature="live-session" />}
          />
          <Route path="*" element={null} />
        </Routes>
        <LocationDisplay />
      </MemoryRouter>,
    );

    const homeButton = screen.getByRole('button', { name: 'Return to Teacher Home' });
    expect(homeButton).toHaveAttribute('data-return-route', buildRoute('TEACHER_HOME'));

    const resultsButton = screen.getByRole('button', { name: 'View Historical Session Results' });
    expect(resultsButton).toHaveAttribute(
      'data-results-route',
      buildRoute('TEACHER_TEST_RESULTS', { sessionCode: 'ABC123' }),
    );

    fireEvent.click(resultsButton);
    expect(screen.getByTestId('current-pathname')).toHaveTextContent('/teacher-test-results/ABC123');
  });

  it('omits historical results CTA on teacher /sessions when no sessionCode param is present', () => {
    renderWithRouter(<RetiredMaterialNoticePage audience="teacher" retiredFeature="live-session" />);

    expect(screen.getByRole('button', { name: 'Return to Teacher Home' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View Historical Session Results' })).not.toBeInTheDocument();
  });
});

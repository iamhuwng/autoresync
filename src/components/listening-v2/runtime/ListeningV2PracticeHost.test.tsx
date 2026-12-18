import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildRoute } from '../../../constants/routes';
import { createCanonical40QuestionListeningV2Document } from '../../../services/listening-v2/fixtures/listeningV2CanonicalFixtures';
import { buildListeningV2StudentProjection } from '../../../services/listening-v2/listeningV2Projection.service';
import { ListeningV2PracticeHost } from './ListeningV2PracticeHost';
import { extractListeningV2PartPackage } from '../../../services/listening-v2/listeningV2PartPackages.service';

const mockTrackAction = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
const mockSubmitAttempt = vi.fn();
const mockGetProjection = vi.fn();
const mockLoadPart = vi.fn();
const mockClearResume = vi.fn();

vi.mock('../../../services/studentResume.service', () => ({
  studentResumeService: { clearResume: () => mockClearResume() },
}));

vi.mock('../../../services/listening-v2/listeningV2DeliveryClient', () => ({
  loadListeningV2PartProjection: (...args: unknown[]) => mockLoadPart(...args),
  resolveListeningV2PartAudio: (_scope: unknown, part: { audio?: { audioUrl?: string } }) => part.audio?.audioUrl ?? null,
}));

vi.mock('../../../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: mockTrackAction }),
}));

vi.mock('../../modern', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}));

vi.mock('../../../services/listening-v2/listeningV2Repository.service', () => ({
  getListeningV2StudentProjection: (...args: unknown[]) => mockGetProjection(...args),
}));

vi.mock('../../../services/listening-v2/listeningV2SubmitClient', () => ({
  submitListeningV2Attempt: (...args: unknown[]) => mockSubmitAttempt(...args),
}));

function LocationProbe() {
  const location = useLocation();
  return (
    <div
      data-testid="router-location-probe"
      data-pathname={location.pathname}
      data-state={JSON.stringify(location.state)}
    />
  );
}

function renderWithRouter(ui: React.ReactElement, initialEntry = '/student/practice/test-1') {
  const rendered = render(
    <MemoryRouter initialEntries={[initialEntry]}>
      {ui}
      <LocationProbe />
    </MemoryRouter>,
  );
  return {
    ...rendered,
    rerenderWithRouter: (nextUi: React.ReactElement) =>
      rendered.rerender(
        <MemoryRouter initialEntries={[initialEntry]}>
          {nextUi}
          <LocationProbe />
        </MemoryRouter>,
      ),
  };
}

describe('ListeningV2PracticeHost', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads the assigned Part at its pin and displays only questions 1–10 without reloading on inline context rerenders', async () => {
    const testId = 'source_part_part-3';
    const versionId = `${testId}_v1`;
    const full = createCanonical40QuestionListeningV2Document();
    const doc = extractListeningV2PartPackage(full, full.parts[2], testId);
    mockLoadPart.mockResolvedValue(buildListeningV2StudentProjection(doc, { testId, versionId }));
    const { rerenderWithRouter } = renderWithRouter(
      <ListeningV2PracticeHost testId={testId} versionId={versionId} studentId="student-1" materialKind="listening-v2-part" skipSoundCheck
        practiceContext={{ mode: 'homework', homeworkId: 'hw-1', submissionId: 'sub-1' }} />,
    );
    expect(await screen.findByTestId('lisv2-runtime-shell')).toBeInTheDocument();
    expect(mockLoadPart).toHaveBeenCalledTimes(1);
    expect(mockLoadPart).toHaveBeenCalledWith(expect.objectContaining({ testId, versionId, homeworkId: 'hw-1', submissionId: 'sub-1' }));
    expect(mockGetProjection).not.toHaveBeenCalled();
    expect(screen.getByText('Questions 1–10')).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Part [234]/ })).not.toBeInTheDocument();

    rerenderWithRouter(
      <ListeningV2PracticeHost testId={testId} versionId={versionId} studentId="student-1" materialKind="listening-v2-part" skipSoundCheck
        practiceContext={{ mode: 'homework', homeworkId: 'hw-1', submissionId: 'sub-1' }} />,
    );
    expect(mockLoadPart).toHaveBeenCalledTimes(1);
  });

  it('wires Homework Inspera-strict audio policy, anti-select class, trusted submit, toast announcement, and navigation', async () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const projection = buildListeningV2StudentProjection(doc, {
      testId: 'test-hw-1',
      versionId: 'v1',
    });
    mockGetProjection.mockResolvedValueOnce(projection);
    mockSubmitAttempt.mockResolvedValueOnce({
      ok: true,
      resultId: 'lisv2_result_abc',
      totalScore: 35,
      maxScore: 40,
      percentage: 88,
      bandScore: 8.0,
      correct: 35,
      incorrect: 5,
      totalQuestions: 40,
      reviewPayload: {
        version: 1,
        testTitle: doc.title,
        totalScore: 35,
        maxScore: 40,
        percentage: 88,
        bandScore: 8.0,
        parts: [],
      },
    });

    renderWithRouter(
      <ListeningV2PracticeHost
        testId="test-hw-1"
        versionId="v1"
        studentId="student-1"
        candidateLabel="Alice"
        skipSoundCheck
        practiceContext={{
          mode: 'homework',
          homeworkId: 'hw-1',
          submissionId: 'sub-1',
        }}
        resolvedSettings={{
          allowReplay: false,
          allowSpeedControl: false,
          allowSkipSection: false,
          allowPauseAudio: false,
          antiCheat: {
            enabled: true,
            detectTabSwitch: true,
            detectCopyPaste: true,
            detectRightClick: true,
            detectKeyboardShortcuts: true,
            enforceFullscreen: false,
            warningThreshold: 3,
            autoSubmitThreshold: 5,
          } as any,
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('lisv2-runtime-shell')).toBeInTheDocument();
    });

    // Strict audio policy + anti-select pass-through + NO Exit button on homework
    expect(screen.getByTestId('lisv2-audio-bar')).toHaveAttribute('data-inspera-strict', 'true');
    expect(screen.getByTestId('lisv2-runtime-shell')).toHaveClass('anti-select');
    expect(screen.queryByTestId('lisv2-exit-btn')).not.toBeInTheDocument();

    // Submit flow
    fireEvent.change(screen.getByLabelText('Question 1'), { target: { value: 'Harrison' } });
    fireEvent.click(screen.getByRole('button', { name: 'Finish test' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm submit' }));
    });

    await waitFor(() => {
      expect(mockSubmitAttempt).toHaveBeenCalledTimes(1);
    });

    expect(mockSubmitAttempt.mock.calls[0]![0]).toMatchObject({
      mode: 'homework',
      testId: 'test-hw-1',
      versionId: 'v1',
      homeworkId: 'hw-1',
      submissionId: 'sub-1',
      answers: expect.objectContaining({ i1: 'Harrison' }),
    });
    expect(mockTrackAction).toHaveBeenCalledWith(
      'submitListeningV2',
      expect.objectContaining({ testId: 'test-hw-1', mode: 'homework' }),
    );
    expect(mockToastSuccess).toHaveBeenCalledWith('Listening test submitted.');
    expect(screen.getByTestId('router-location-probe')).toHaveAttribute(
      'data-pathname',
      buildRoute('RESULT_DETAIL', { resultId: 'lisv2_result_abc' }),
    );
  });

  it('enables open audio controls in Solo mode (basic in bar, secondary in Options) and supports Exit save/discard', async () => {
    const projection = buildListeningV2StudentProjection(
      createCanonical40QuestionListeningV2Document(),
    );

    const { unmount } = renderWithRouter(
      <ListeningV2PracticeHost
        testId="test-solo-1"
        versionId="v1"
        studentId="student-1"
        initialProjection={projection}
        skipSoundCheck
        practiceContext={{ mode: 'self_study' }}
        resolvedSettings={{
          allowReplay: true,
          allowSpeedControl: true,
          allowSkipSection: true,
          allowPauseAudio: true,
        }}
      />,
    );

    expect(screen.getByTestId('lisv2-audio-bar')).toHaveAttribute('data-inspera-strict', 'false');
    expect(screen.getByLabelText('Seek audio')).toBeInTheDocument();
    expect(screen.queryByLabelText('Replay audio')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Audio playback speed')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Options' }));
    expect(screen.getByLabelText('Replay audio')).toBeInTheDocument();
    expect(screen.getByLabelText('Audio playback speed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    // Exit -> Close Without Saving navigates back to STUDENT_LIBRARY without submitting
    fireEvent.click(screen.getByTestId('lisv2-exit-btn'));
    expect(screen.getByTestId('lisv2-exit-modal')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('lisv2-exit-discard-btn'));
    });

    expect(mockSubmitAttempt).not.toHaveBeenCalled();
    expect(screen.getByTestId('router-location-probe')).toHaveAttribute(
      'data-pathname',
      buildRoute('STUDENT_LIBRARY'),
    );
    expect(mockClearResume).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('clears auto-resume before routing a saved course attempt back to its course', async () => {
    const projection = buildListeningV2StudentProjection(createCanonical40QuestionListeningV2Document());
    let pathnameWhenClearResumeCalled: string | null = null;
    mockClearResume.mockImplementationOnce(async () => {
      pathnameWhenClearResumeCalled = screen.getByTestId('router-location-probe').getAttribute('data-pathname');
    });

    renderWithRouter(
      <ListeningV2PracticeHost
        testId="course-test"
        versionId="v1"
        studentId="student-1"
        initialProjection={projection}
        practiceContext={{ mode: 'course_material', courseId: 'course-1', moduleId: 'module-1', placementId: 'placement-1' }}
      />,
      '/student/practice/course-test',
    );
    expect(screen.getByRole('heading', { name: 'Sound Check' })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('lisv2-exit-btn'));
    const save = screen.getByTestId('lisv2-exit-save-btn');
    await waitFor(() => expect(save).toBeEnabled());
    await act(async () => fireEvent.click(save));

    expect(mockClearResume).toHaveBeenCalledTimes(1);
    expect(pathnameWhenClearResumeCalled).toBe('/student/practice/course-test');
    expect(screen.getByTestId('router-location-probe')).toHaveAttribute(
      'data-pathname',
      buildRoute('STUDENT_COURSE_DETAIL', { courseId: 'course-1' }),
    );
    expect(mockSubmitAttempt).not.toHaveBeenCalled();
  });

  it('forwards returnContext to RESULT_DETAIL on Listening V2 submission', async () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const projection = buildListeningV2StudentProjection(doc, {
      testId: 'test-course-1',
      versionId: 'v1',
    });
    mockSubmitAttempt.mockResolvedValueOnce({
      ok: true,
      resultId: 'lisv2_course_res_1',
      totalScore: 30,
      maxScore: 40,
      percentage: 75,
      bandScore: 7.0,
      correct: 30,
      incorrect: 10,
      totalQuestions: 40,
      reviewPayload: {
        version: 1,
        testTitle: doc.title,
        totalScore: 30,
        maxScore: 40,
        percentage: 75,
        bandScore: 7.0,
        parts: [],
      },
    });
    const returnContext = {
      route: 'STUDENT_COURSE_DETAIL',
      params: { courseId: 'course-99' },
      originLabel: 'IELTS Listening Course',
    };

    renderWithRouter(
      <ListeningV2PracticeHost
        testId="test-course-1"
        versionId="v1"
        studentId="student-1"
        initialProjection={projection}
        skipSoundCheck
        practiceContext={{ mode: 'course_material', courseId: 'course-99', moduleId: 'm1', placementId: 'p1' }}
        returnContext={returnContext}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Finish test' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm submit' }));
    });

    await waitFor(() => {
      const probe = screen.getByTestId('router-location-probe');
      expect(probe).toHaveAttribute(
        'data-pathname',
        buildRoute('RESULT_DETAIL', { resultId: 'lisv2_course_res_1' }),
      );
      expect(JSON.parse(probe.getAttribute('data-state') || 'null')).toEqual({
        returnContext,
      });
    });
  });
});

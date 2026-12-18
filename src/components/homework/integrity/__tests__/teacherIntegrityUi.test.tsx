import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';
import { IntegrityLevelChip } from '../IntegrityLevelChip';
import { IntegrityReportDrawer } from '../IntegrityReportDrawer';
import { IntegrityModeSelector } from '../IntegrityModeSelector';
import {
  adaptLegacyIntegrityToV2,
  type HomeworkIntegrityReportDoc,
} from '../../../../services/homeworkIntegrityTeacherService';

const { getHomeworkIntegrityTimelineMock } = vi.hoisted(() => ({
  getHomeworkIntegrityTimelineMock: vi.fn(),
}));

vi.mock('../../../../services/homeworkIntegrityTeacherService', async () => {
  const actual = await vi.importActual<typeof import('../../../../services/homeworkIntegrityTeacherService')>(
    '../../../../services/homeworkIntegrityTeacherService',
  );
  return {
    ...actual,
    getHomeworkIntegrityTimeline: (...args: unknown[]) => getHomeworkIntegrityTimelineMock(...args),
  };
});

describe('Teacher Integrity v2 Warm-Matte UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders IntegrityLevelChip with explicit text label and triggers click', () => {
    const onClick = vi.fn();
    const { getByRole } = render(
      <IntegrityLevelChip level="Notice" studentName="Minh An" accommodated onClick={onClick} />,
    );
    const btn = getByRole('button', { name: /Open integrity report for Minh An: Notice \(Accommodated\)/i });
    expect(btn.textContent).toContain('Notice');
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('lazy-loads timeline only when IntegrityReportDrawer opens and displays honest Clear copy + Writing context disclaimer', async () => {
    getHomeworkIntegrityTimelineMock.mockResolvedValue({
      attemptId: 'hw_att_1',
      events: [
        { type: 'exit_started', at: 1_700_000_000_000, duringAudio: true },
        { type: 'bulk_input_detected', at: 1_700_000_060_000 },
      ],
      writingTimeline: [
        { at: 1_700_000_030_000, wordCount: 92, activeTypingSeconds: 28 },
      ],
    });

    const report: HomeworkIntegrityReportDoc = {
      attemptId: 'hw_att_1',
      homeworkId: 'hw-1',
      studentId: 'student-1',
      teacherId: 'teacher-1',
      policy: { mode: 'monitored', timed: true, accommodated: true, thresholdVersion: 1 },
      counters: {
        blockedPasteCount: 0,
        blockedDropCount: 0,
        bulkInputDetectedCount: 1,
        blockedCopyOutCount: 0,
        extendedExitCount: 0,
        totalExitCount: 1,
        totalAwayMs: 4000,
        resumeCount: 0,
      },
      summary: {
        blockedPasteCount: 0,
        blockedDropCount: 0,
        bulkInputDetectedCount: 1,
        blockedCopyOutCount: 0,
        extendedExitCount: 0,
        totalExitCount: 1,
        totalAwayMs: 4000,
        resumeCount: 0,
        level: 'Clear',
        thresholdVersion: 1,
        telemetryIncomplete: true,
        timed: true,
      },
      sealed: true,
    };

    const { rerender, getByText } = render(
      <IntegrityReportDrawer opened={false} report={report} studentName="Minh An" onClose={vi.fn()} />,
    );
    expect(getHomeworkIntegrityTimelineMock).not.toHaveBeenCalled();

    rerender(
      <IntegrityReportDrawer opened={true} report={report} studentName="Minh An" onClose={vi.fn()} />,
    );

    await waitFor(() => {
      expect(getHomeworkIntegrityTimelineMock).toHaveBeenCalledWith('hw_att_1');
    });
    expect(getByText(/Clear — No recorded signals/i)).toBeTruthy();
    expect(getByText(/Accommodated/i)).toBeTruthy();
    expect(getByText(/Telemetry incomplete/i)).toBeTruthy();
    expect(getByText(/Drafting context only/i)).toBeTruthy();
    expect(getByText(/Left tab\/window \(during audio\)/i)).toBeTruthy();
  });

  it('toggles Monitored vs Open Homework mode and adapts legacy HomeworkIntegrity records', () => {
    const onChange = vi.fn();
    const { getByRole } = render(<IntegrityModeSelector value="monitored" onChange={onChange} />);
    fireEvent.click(getByRole('button', { name: /Open Homework/i }));
    expect(onChange).toHaveBeenCalledWith('open');

    const adapted = adaptLegacyIntegrityToV2({
      violationCount: 3,
      totalEvents: 3,
      tabSwitchCount: 1,
      totalTimeAwayMs: 18_000,
      copyAttempts: 0,
      pasteAttempts: 2,
      rightClickAttempts: 0,
      fullscreenExitCount: 0,
      keyboardShortcutAttempts: 0,
      riskLevel: 'high',
      forceSubmitted: false,
      forceSubmittedBy: null,
      eventCount: 3,
      eventSummary: '2 paste attempts, 1 tab switch',
    });
    expect(adapted.summary.level).toBe('High');
    expect(adapted.summary.blockedPasteCount).toBe(2);
    expect(adapted.isLegacyAdapted).toBe(true);
  });
});

import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CriteriaScoringPanel from './CriteriaScoringPanel';

describe('CriteriaScoringPanel', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it('renders editing-mode scoring sliders with abbreviations, decimal score display, aria-valuetext, and no 4.5 midpoint label', () => {
        const onChange = vi.fn();
        const { container } = render(
            <CriteriaScoringPanel
                taskNumber={2}
                scores={{ ta: 7, cc: 6, lr: 6, gra: null }}
                onChange={onChange}
            />,
        );

        const trSlider = screen.getByLabelText('Task Response (TR)');
        const graSlider = screen.getByLabelText('Grammatical Range & Accuracy (GRA)');

        expect(trSlider).toHaveAttribute('aria-valuetext', '7.0');
        expect(graSlider).toHaveAttribute('aria-valuetext', 'Unset');
        expect(screen.getByText('Task Response (TR)')).toBeInTheDocument();
        expect(screen.getByText('7.0')).toBeInTheDocument();
        expect(container.querySelectorAll('.criteria-scoring-panel__slider')).toHaveLength(4);
        expect(screen.queryByText('Task 2 Criteria')).toBeNull();
        expect(screen.queryByText('Band 6')).toBeNull();
        expect(screen.queryByText('4.5')).toBeNull();
    });

    it('updates criterion scores in 0.5 increments', () => {
        const onChange = vi.fn();
        render(
            <CriteriaScoringPanel
                taskNumber={1}
                scores={{ ta: null, cc: null, lr: null, gra: null }}
                onChange={onChange}
            />,
        );

        const taSlider = screen.getByLabelText('Task Achievement (TA)');
        fireEvent.change(taSlider, { target: { value: '6.5' } });

        expect(onChange).toHaveBeenCalledWith({
            ta: 6.5,
            cc: null,
            lr: null,
            gra: null,
        });
    });

    it('commits 0.0 on unset decrease and carries forward last set sibling on unset increase (falling back to 5.5)', () => {
        const onChange = vi.fn();
        const { rerender } = render(
            <CriteriaScoringPanel
                taskNumber={1}
                scores={{ ta: null, cc: null, lr: null, gra: null }}
                liveTaskBand={null}
                liveOverallBand={null}
                testFormat="full-test"
                onChange={onChange}
            />,
        );

        // When all 4 are unset, + falls back to 5.5
        fireEvent.click(screen.getByRole('button', { name: 'Increase TA by 0.5' }));
        expect(onChange).toHaveBeenLastCalledWith({
            ta: 5.5,
            cc: null,
            lr: null,
            gra: null,
        });

        // When siblings exist, - on unset still commits 0.0 and + carries forward last set sibling
        rerender(
            <CriteriaScoringPanel
                taskNumber={1}
                scores={{ ta: null, cc: 6, lr: 6.5, gra: null }}
                liveTaskBand={6.5}
                liveOverallBand={7.0}
                testFormat="full-test"
                onChange={onChange}
            />,
        );

        expect(screen.getByText('Task 1 Band')).toBeInTheDocument();
        expect(screen.getAllByText('6.5').length).toBeGreaterThanOrEqual(2);
        expect(screen.getByText(/Overall Writing/)).toBeInTheDocument();
        expect(screen.getByText('7.0')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Decrease TA by 0.5' }));
        expect(onChange).toHaveBeenLastCalledWith({
            ta: 0,
            cc: 6,
            lr: 6.5,
            gra: null,
        });

        // User sets CC to 7.5, then clicks + on unset GRA -> carries forward 7.5!
        fireEvent.change(screen.getByLabelText('Coherence & Cohesion (CC)'), { target: { value: '7.5' } });
        rerender(
            <CriteriaScoringPanel
                taskNumber={1}
                scores={{ ta: null, cc: 7.5, lr: 6.5, gra: null }}
                onChange={onChange}
            />,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Increase GRA by 0.5' }));
        expect(onChange).toHaveBeenLastCalledWith({
            ta: null,
            cc: 7.5,
            lr: 6.5,
            gra: 7.5,
        });
    });

    it('supports per-criterion 0.5-step digit type-ahead (6+5, 6+.+5, 9 immediate, non-0/5 reset, modifier & arrow preservation)', () => {
        vi.useFakeTimers();
        const onChange = vi.fn();
        render(
            <CriteriaScoringPanel
                taskNumber={2}
                scores={{ ta: null, cc: null, lr: null, gra: null }}
                onChange={onChange}
            />,
        );

        const trSlider = screen.getByLabelText('Task Response (TR)');

        // 6 -> 6.0, then 5 within 600ms -> 6.5
        fireEvent.keyDown(trSlider, { key: '6' });
        expect(onChange).toHaveBeenLastCalledWith({ ta: 6, cc: null, lr: null, gra: null });
        fireEvent.keyDown(trSlider, { key: '5' });
        expect(onChange).toHaveBeenLastCalledWith({ ta: 6.5, cc: null, lr: null, gra: null });

        // 6, '.', 5 -> 6.5
        fireEvent.keyDown(trSlider, { key: '6' });
        fireEvent.keyDown(trSlider, { key: '.' });
        fireEvent.keyDown(trSlider, { key: '5' });
        expect(onChange).toHaveBeenLastCalledWith({ ta: 6.5, cc: null, lr: null, gra: null });

        // 6 then non-0/5 digit 7 -> starts fresh 7.0
        fireEvent.keyDown(trSlider, { key: '6' });
        fireEvent.keyDown(trSlider, { key: '7' });
        expect(onChange).toHaveBeenLastCalledWith({ ta: 7, cc: null, lr: null, gra: null });

        // Wait > 600ms -> buffer clears, pressing 5 starts fresh 5.0
        act(() => {
            vi.advanceTimersByTime(650);
        });
        fireEvent.keyDown(trSlider, { key: '5' });
        expect(onChange).toHaveBeenLastCalledWith({ ta: 5, cc: null, lr: null, gra: null });

        // 9 commits 9.0 immediately (no 9.5); subsequent 5 starts fresh 5.0
        fireEvent.keyDown(trSlider, { key: '9' });
        expect(onChange).toHaveBeenLastCalledWith({ ta: 9, cc: null, lr: null, gra: null });
        fireEvent.keyDown(trSlider, { key: '5' });
        expect(onChange).toHaveBeenLastCalledWith({ ta: 5, cc: null, lr: null, gra: null });

        // Ignores Ctrl/Meta/Alt modified digits and preserves ArrowRight without preventDefault
        const callCountBefore = onChange.mock.calls.length;
        fireEvent.keyDown(trSlider, { key: '7', ctrlKey: true });
        fireEvent.keyDown(trSlider, { key: '7', altKey: true });
        expect(onChange).toHaveBeenCalledTimes(callCountBefore);

        const arrowNotPrevented = fireEvent.keyDown(trSlider, { key: 'ArrowRight' });
        expect(arrowNotPrevented).toBe(true);
    });

    it('keeps Band Guide unmounted when closed and renders rubricNotes + only 2 adjacent bands around liveTaskBand when open', () => {
        const onToggleBandGuide = vi.fn();
        const { rerender } = render(
            <CriteriaScoringPanel
                taskNumber={1}
                scores={{ ta: 6.5, cc: 6.5, lr: 6.5, gra: 6.5 }}
                liveTaskBand={6.5}
                bandGuideOpen={false}
                onToggleBandGuide={onToggleBandGuide}
                rubricNotes="Require explicit overview of all three categories."
                onChange={vi.fn()}
            />,
        );

        expect(screen.queryByRole('dialog', { name: /Band Guide/i })).toBeNull();
        expect(screen.queryByText('Band 6')).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Band Guide' }));
        expect(onToggleBandGuide).toHaveBeenCalledWith(true, expect.any(HTMLButtonElement));

        rerender(
            <CriteriaScoringPanel
                taskNumber={1}
                scores={{ ta: 6.5, cc: 6.5, lr: 6.5, gra: 6.5 }}
                liveTaskBand={6.5}
                bandGuideOpen
                onToggleBandGuide={onToggleBandGuide}
                rubricNotes="Require explicit overview of all three categories."
                onChange={vi.fn()}
            />,
        );

        expect(screen.getByRole('dialog', { name: /Band Guide/i })).toBeInTheDocument();
        expect(screen.getByText('Require explicit overview of all three categories.')).toBeInTheDocument();
        expect(screen.getByText('Band 6')).toBeInTheDocument();
        expect(screen.getByText('Band 7')).toBeInTheDocument();
        expect(screen.queryByText('Band 5')).toBeNull();
        expect(screen.queryByText('Band 8')).toBeNull();

        // When unset (null), shows Bands 5-7
        rerender(
            <CriteriaScoringPanel
                taskNumber={2}
                scores={{ ta: null, cc: null, lr: null, gra: null }}
                liveTaskBand={null}
                bandGuideOpen
                onToggleBandGuide={onToggleBandGuide}
                onChange={vi.fn()}
            />,
        );

        expect(screen.getByText('Band 5')).toBeInTheDocument();
        expect(screen.getByText('Band 6')).toBeInTheDocument();
        expect(screen.getByText('Band 7')).toBeInTheDocument();
        expect(screen.queryByText('Band 8')).toBeNull();
    });
});

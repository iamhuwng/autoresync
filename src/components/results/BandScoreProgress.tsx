import React from 'react';
import './TeacherHistoryWidgets.css';

interface BandScoreProgressProps {
    currentBand: number;
    targetBand?: number;
}

const MILESTONES = [5.0, 5.5, 6.0, 6.5, 7.0, 7.5, 8.0, 8.5, 9.0];

export const BandScoreProgress: React.FC<BandScoreProgressProps> = ({
    currentBand,
    targetBand = 7.0 // Default target often desired
}) => {
    // Calculate progress percentage for visual bar
    // Range from 4.5 (start) to 9.0 (end)
    const MIN_BAND = 4.5;
    const MAX_BAND = 9.0;

    const progressPercent = Math.max(0, Math.min(100,
        ((currentBand - MIN_BAND) / (MAX_BAND - MIN_BAND)) * 100
    ));

    return (
        <div className="teacher-history-widget">
            <div className="teacher-history-widget__body">
                <div className="teacher-band-progress__header">
                    <div className="teacher-band-progress__heading-group">
                        <h3 className="teacher-history-widget__title teacher-band-progress__title">
                            Band Score Journey
                        </h3>
                        <div className="teacher-band-progress__current">
                            Current Level: <span className="teacher-band-progress__current-value">{currentBand}</span>
                        </div>
                    </div>

                    <div className="teacher-band-progress__target">
                        <div className="teacher-band-progress__target-label">
                            Target
                        </div>
                        <div className="teacher-band-progress__target-value">
                            {targetBand}
                        </div>
                    </div>
                </div>

                {/* Milestone Viz */}
                <div className="teacher-band-progress__track-wrap">
                    <div className="teacher-band-progress__track" aria-hidden="true" />
                    <div
                        className="teacher-band-progress__fill"
                        style={{ width: `${progressPercent}%` }}
                        aria-hidden="true"
                    />

                    <div className="teacher-band-progress__milestones">
                        {MILESTONES.map((milestone) => {
                            const isAchieved = currentBand >= milestone;
                            const isCurrent = currentBand === milestone;
                            const isDimmed = currentBand < 4.5 && milestone > 5.0;

                            return (
                                <div
                                    key={milestone}
                                    className={[
                                        'teacher-band-progress__milestone',
                                        isAchieved ? 'is-achieved' : '',
                                        isCurrent ? 'is-current' : '',
                                        isDimmed ? 'is-dimmed' : '',
                                    ].filter(Boolean).join(' ')}
                                >
                                    <div className="teacher-band-progress__dot-slot">
                                        <span className="teacher-band-progress__dot" aria-hidden="true" />
                                    </div>
                                    <span className="teacher-band-progress__label">
                                        {milestone.toFixed(1)}
                                    </span>
                                </div>
                            );
                        })}
                    </div>
                </div>
            </div>
        </div>
    );
};

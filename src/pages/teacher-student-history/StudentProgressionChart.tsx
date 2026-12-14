import React from 'react';
import {
    CartesianGrid,
    Line,
    LineChart,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from 'recharts';
import { TeacherStateBlock } from '../../components/teacher-ui/TeacherStateBlock';
import { formatAssessmentFormatLabel, type ProgressionPoint } from './studentHistoryAnalytics';

export type ProgressionMetric = 'percentage' | 'bandScore';

export interface StudentProgressionChartProps {
    points: readonly ProgressionPoint[];
    metric: ProgressionMetric;
}

interface TooltipPayloadEntry {
    payload?: ProgressionPoint;
}

const ProgressionTooltip: React.FC<{
    active?: boolean;
    payload?: TooltipPayloadEntry[];
    metric: ProgressionMetric;
}> = ({ active, payload, metric }) => {
    const point = payload?.[0]?.payload;
    if (!active || !point) return null;

    const attemptText = metric === 'bandScore'
        ? (point.bandScore !== null ? `Band ${point.bandScore}` : 'No band')
        : point.percentage !== null ? `${point.percentage}%` : '—';
    const rollingText = metric === 'bandScore'
        ? (point.rollingAvgBand !== null ? `Band ${point.rollingAvgBand}` : '—')
        : point.rollingAvgPercentage !== null ? `${point.rollingAvgPercentage}%` : '—';

    return (
        <div className="teacher-history-tooltip">
            <div className="teacher-history-tooltip__date">{point.fullDateLabel}</div>
            <div className="teacher-history-tooltip__title">{point.testTitle || 'Untitled Test'}</div>
            <div className="teacher-history-tooltip__skill">{point.skillLabel} · {formatAssessmentFormatLabel(point.assessmentFormat)}</div>
            <dl className="teacher-history-tooltip__stats">
                <div>
                    <dt>Attempt</dt>
                    <dd>{attemptText}{point.thcsScore !== null && ` · ${point.thcsScore}/10`}</dd>
                </div>
                <div>
                    <dt>3-test avg</dt>
                    <dd>{rollingText}</dd>
                </div>
            </dl>
        </div>
    );
};

export const StudentProgressionChart: React.FC<StudentProgressionChartProps> = ({
    points,
    metric,
}) => {
    const chartData = metric === 'bandScore'
        ? points.filter((point) => point.bandScore !== null)
        : points.filter(point => point.percentage !== null);

    if (chartData.length === 0) {
        return (
            <TeacherStateBlock
                variant="empty"
                title={metric === 'bandScore' ? 'No band-scored tests in this view.' : 'No measured accuracy in this view.'}
                detail="Try expanding the timeframe or switching skills."
                compact
            />
        );
    }

    const attemptKey = metric === 'bandScore' ? 'bandScore' : 'percentage';
    const rollingKey = metric === 'bandScore' ? 'rollingAvgBand' : 'rollingAvgPercentage';

    return (
        <div className="teacher-history-chart-frame" data-testid="student-progression-chart">
            <ResponsiveContainer width="100%" height={205}>
                <LineChart data={[...chartData]} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
                    <CartesianGrid stroke="#e7e3d8" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                        dataKey="dateLabel"
                        stroke="#63685e"
                        tick={{ fontSize: 12, fill: '#63685e' }}
                        tickLine={false}
                        axisLine={{ stroke: '#d7d3c6' }}
                    />
                    <YAxis
                        domain={metric === 'bandScore' ? [0, 9] : [0, 100]}
                        ticks={metric === 'bandScore' ? [0, 3, 5, 6.5, 7.5, 9] : [0, 25, 50, 75, 100]}
                        tickFormatter={(value: number) => (metric === 'bandScore' ? String(value) : `${value}%`)}
                        stroke="#63685e"
                        tick={{ fontSize: 12, fill: '#63685e' }}
                        tickLine={false}
                        axisLine={false}
                        width={42}
                    />
                    <Tooltip
                        content={<ProgressionTooltip metric={metric} />}
                        cursor={{ stroke: '#d7d3c6', strokeDasharray: '4 4' }}
                    />
                    <Line
                        type="monotone"
                        dataKey={attemptKey}
                        name="Attempt"
                        stroke="#b07142"
                        strokeWidth={1.75}
                        dot={{ r: 4, fill: '#b07142', stroke: '#fffefa', strokeWidth: 1.5 }}
                        activeDot={{ r: 5.5, fill: '#b07142', stroke: '#fffefa', strokeWidth: 2 }}
                        connectNulls
                    />
                    <Line
                        type="monotone"
                        dataKey={rollingKey}
                        name="3-test rolling avg"
                        stroke="#3f6a58"
                        strokeWidth={2.5}
                        dot={false}
                        activeDot={{ r: 4.5, fill: '#3f6a58', stroke: '#fffefa', strokeWidth: 2 }}
                        connectNulls
                    />
                </LineChart>
            </ResponsiveContainer>
            {chartData.length === 1 && (
                <p className="teacher-history-chart-caption">
                    Single attempt in this scope. Additional attempts will establish a rolling trend.
                </p>
            )}
        </div>
    );
};

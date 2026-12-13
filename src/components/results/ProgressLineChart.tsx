import React from 'react';
import {
    LineChart,
    Line,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    ResponsiveContainer,
    Legend
} from 'recharts';
import './TeacherHistoryWidgets.css';

const PERCENTAGE_COLOR = '#b07142';
const BAND_SCORE_COLOR = '#3f6a58';

interface ProgressData {
    date: string;
    timestamp: number;
    score: number;
    percentage: number;
    bandScore: number;
    testTitle: string;
}

interface ProgressLineChartProps {
    data: ProgressData[];
    title?: string;
    height?: number;
}

export const ProgressLineChart: React.FC<ProgressLineChartProps> = ({
    data,
    title = 'Performance History',
    height = 300
}) => {
    if (!data || data.length === 0) {
        return (
            <div className="teacher-history-widget">
                <div className="teacher-history-widget__body teacher-history-widget__empty">
                    No progress data available yet.
                </div>
            </div>
        );
    }

    // Sort data by timestamp
    const sortedData = [...data].sort((a, b) => a.timestamp - b.timestamp);

    const CustomTooltip = ({ active, payload }: any) => {
        if (active && payload && payload.length) {
            const point = payload[0].payload;
            return (
                <div className="teacher-history-tooltip">
                    <div className="teacher-history-tooltip__date">{point.date}</div>
                    <div className="teacher-history-tooltip__title">{point.testTitle}</div>
                    <div className="teacher-history-tooltip__row">
                        <span className="teacher-history-tooltip__label teacher-history-tooltip__label--percentage">Score:</span>
                        <span className="teacher-history-tooltip__value">{point.percentage}%</span>
                    </div>
                    <div className="teacher-history-tooltip__row">
                        <span className="teacher-history-tooltip__label teacher-history-tooltip__label--band">Band:</span>
                        <span className="teacher-history-tooltip__value">{point.bandScore}</span>
                    </div>
                </div>
            );
        }
        return null;
    };

    return (
        <div className="teacher-history-widget">
            <div className="teacher-history-widget__body">
                <h3 className="teacher-history-widget__title">{title}</h3>

                <div className="teacher-history-chart-frame" style={{ height }}>
                    <ResponsiveContainer>
                        <LineChart
                            data={sortedData}
                            margin={{ top: 8, right: 20, left: 10, bottom: 5 }}
                        >
                            <CartesianGrid strokeDasharray="3 3" stroke="var(--teacher-border, #e7e3d8)" />
                            <XAxis
                                dataKey="date"
                                stroke="var(--teacher-muted, #63685e)"
                                fontSize={12}
                                tickMargin={10}
                            />
                            <YAxis
                                yAxisId="left"
                                width={42}
                                stroke={PERCENTAGE_COLOR}
                                fontSize={12}
                                domain={[0, 100]}
                                label={{ value: 'Percentage (%)', angle: -90, position: 'insideLeft', style: { textAnchor: 'middle' }, fill: PERCENTAGE_COLOR, fontSize: 11 }}
                            />
                            <YAxis
                                yAxisId="right"
                                width={38}
                                orientation="right"
                                stroke={BAND_SCORE_COLOR}
                                fontSize={12}
                                domain={[0, 9]}
                                ticks={[0, 1, 2, 3, 4, 5, 6, 7, 8, 9]}
                                label={{ value: 'Band Score', angle: 90, position: 'insideRight', style: { textAnchor: 'middle' }, fill: BAND_SCORE_COLOR, fontSize: 11 }}
                            />
                            <Tooltip content={<CustomTooltip />} />
                            <Legend wrapperStyle={{ fontSize: '0.82rem', paddingTop: '8px' }} />

                            <Line
                                yAxisId="left"
                                type="monotone"
                                dataKey="percentage"
                                name="Percentage"
                                stroke={PERCENTAGE_COLOR}
                                strokeWidth={2.5}
                                dot={{ r: 4, fill: PERCENTAGE_COLOR, strokeWidth: 2, stroke: '#fffefa' }}
                                activeDot={{ r: 6, fill: PERCENTAGE_COLOR, stroke: '#fffefa', strokeWidth: 2 }}
                            />

                            <Line
                                yAxisId="right"
                                type="monotone"
                                dataKey="bandScore"
                                name="Band Score"
                                stroke={BAND_SCORE_COLOR}
                                strokeWidth={2.5}
                                dot={{ r: 4, fill: BAND_SCORE_COLOR, strokeWidth: 2, stroke: '#fffefa' }}
                                activeDot={{ r: 6, fill: BAND_SCORE_COLOR, stroke: '#fffefa', strokeWidth: 2 }}
                            />
                        </LineChart>
                    </ResponsiveContainer>
                </div>
            </div>
        </div>
    );
};

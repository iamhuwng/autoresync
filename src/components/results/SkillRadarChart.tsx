import React from 'react';
import {
    Radar,
    RadarChart,
    PolarGrid,
    PolarAngleAxis,
    PolarRadiusAxis,
    ResponsiveContainer,
    Tooltip
} from 'recharts';
import './TeacherHistoryWidgets.css';

interface SkillData {
    skill: string;
    score: number; // Percentage or Band Score depending on usage
    fullMark: number;
}

interface SkillRadarChartProps {
    data: SkillData[];
    title?: string;
    height?: number;
}

export const SkillRadarChart: React.FC<SkillRadarChartProps> = ({
    data,
    title = 'Skill Breakdown',
    height = 300
}) => {
    if (!data || data.length === 0) {
        return (
            <div className="teacher-history-widget">
                <div className="teacher-history-widget__body teacher-history-widget__empty">
                    No skill data available.
                </div>
            </div>
        );
    }

    // Ensure data structure matches Recharts expectation
    // Recharts RadarChart uses 'subject' (skill) and 'A' (value) usually
    const chartData = data.map(d => ({
        subject: d.skill.charAt(0).toUpperCase() + d.skill.slice(1),
        A: d.score,
        fullMark: d.fullMark
    }));

    const CustomTooltip = ({ active, payload }: any) => {
        if (active && payload && payload.length) {
            const point = payload[0].payload;
            return (
                <div className="teacher-history-tooltip teacher-history-tooltip--compact">
                    <div className="teacher-history-tooltip__date">{point.subject}</div>
                    <div className="teacher-history-tooltip__row">
                        <span className="teacher-history-tooltip__label teacher-history-tooltip__label--band">Score:</span>
                        <span className="teacher-history-tooltip__value">{point.A}</span>
                    </div>
                </div>
            );
        }
        return null;
    };

    return (
        <div className="teacher-history-widget">
            <div className="teacher-history-widget__body">
                <h3 className="teacher-history-widget__title teacher-history-widget__title--centered">
                    {title}
                </h3>

                <div className="teacher-history-chart-frame" style={{ height }}>
                    <ResponsiveContainer>
                        <RadarChart cx="50%" cy="50%" outerRadius="78%" data={chartData}>
                            <PolarGrid stroke="var(--teacher-border, #e7e3d8)" />
                            <PolarAngleAxis
                                dataKey="subject"
                                tick={{ fill: 'var(--teacher-muted, #63685e)', fontSize: 12, fontWeight: 600 }}
                            />
                            <PolarRadiusAxis
                                angle={30}
                                domain={[0, data[0]?.fullMark || 100]}
                                tick={false}
                                axisLine={false}
                            />
                            <Radar
                                name="Skill"
                                dataKey="A"
                                stroke="#3f6a58"
                                strokeWidth={2}
                                fill="#3f6a58"
                                fillOpacity={0.26}
                            />
                            <Tooltip content={<CustomTooltip />} />
                        </RadarChart>
                    </ResponsiveContainer>
                </div>
            </div>
        </div>
    );
};

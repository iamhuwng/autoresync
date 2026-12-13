import React, { useMemo } from 'react';
import './TeacherHistoryWidgets.css';

import { ResultFilters as Filters } from '../../types/results.types';

type FilterResultOptionSource = {
    testType?: string | null;
    testSkill?: string | null;
};

interface ResultFiltersProps {
    filters: Filters;
    results?: FilterResultOptionSource[];
    onChange: (filters: Filters) => void;
    onClear: () => void;
}

export const ResultFilters: React.FC<ResultFiltersProps> = ({
    filters,
    results = [],
    onChange,
    onClear
}) => {
    const handleChange = (key: keyof Filters, value: any) => {
        onChange({ ...filters, [key]: value });
    };

    const testTypeOptions = useMemo(
        () => collectDistinctValues(results.map((result) => result.testType)),
        [results],
    );

    const skillOptions = useMemo(
        () => collectDistinctValues(results.map((result) => result.testSkill)),
        [results],
    );

    return (
        <div className="teacher-history-widget teacher-history-filters">
            <div className="teacher-history-widget__body teacher-history-filters__body">
                <div className="teacher-history-filters__grid">
                    {/* Test Type */}
                    <div className="teacher-history-filters__field">
                        <label
                            htmlFor="result-filter-test-type"
                            className="teacher-history-filters__label"
                        >
                            Test Type
                        </label>
                        <select
                            id="result-filter-test-type"
                            aria-label="Test Type"
                            className="teacher-history-filters__control"
                            value={filters.testType || ''}
                            onChange={(e) => handleChange('testType', e.target.value || undefined)}
                        >
                            <option value="">All Types</option>
                            {testTypeOptions.map((option) => (
                                <option key={option} value={option}>
                                    {formatFilterOptionLabel(option)}
                                </option>
                            ))}
                        </select>
                    </div>

                    {/* Skill */}
                    <div className="teacher-history-filters__field">
                        <label
                            htmlFor="result-filter-skill"
                            className="teacher-history-filters__label"
                        >
                            Skill
                        </label>
                        <select
                            id="result-filter-skill"
                            aria-label="Skill"
                            className="teacher-history-filters__control"
                            value={filters.skill || ''}
                            onChange={(e) => handleChange('skill', e.target.value || undefined)}
                        >
                            <option value="">All Skills</option>
                            {skillOptions.map((option) => (
                                <option key={option} value={option}>
                                    {formatFilterOptionLabel(option)}
                                </option>
                            ))}
                        </select>
                    </div>

                    {/* Date Range */}
                    <div className="teacher-history-filters__field teacher-history-filters__field--date">
                        <label
                            htmlFor="result-filter-date-from"
                            className="teacher-history-filters__label"
                        >
                            Date Range
                        </label>
                        <div className="teacher-history-filters__date-range">
                            <input
                                id="result-filter-date-from"
                                aria-label="Date From"
                                type="date"
                                placeholder="From"
                                className="teacher-history-filters__control teacher-history-filters__date-input"
                                value={formatDateInputValue(filters.dateFrom)}
                                onChange={(e) => {
                                    const val = e.target.value ? getStartOfDayTimestamp(e.target.value) : undefined;
                                    handleChange('dateFrom', val);
                                }}
                            />
                            <span className="teacher-history-filters__date-sep" aria-hidden="true">-</span>
                            <input
                                aria-label="Date To"
                                type="date"
                                placeholder="To"
                                className="teacher-history-filters__control teacher-history-filters__date-input"
                                value={formatDateInputValue(filters.dateTo)}
                                onChange={(e) => {
                                    const val = e.target.value ? getEndOfDayTimestamp(e.target.value) : undefined;
                                    handleChange('dateTo', val);
                                }}
                            />
                        </div>
                    </div>

                    {/* Score Range */}
                    <div className="teacher-history-filters__field teacher-history-filters__field--score">
                        <label
                            htmlFor="result-filter-min-score"
                            className="teacher-history-filters__label"
                        >
                            Min Score (%)
                        </label>
                        <div className="teacher-history-filters__range-row">
                            <input
                                id="result-filter-min-score"
                                aria-label="Min Score"
                                type="range"
                                min="0"
                                max="100"
                                step="5"
                                className="teacher-history-filters__range"
                                value={filters.scoreMin || 0}
                                onChange={(e) => handleChange('scoreMin', parseInt(e.target.value))}
                            />
                            <span className="teacher-history-filters__range-value">
                                {filters.scoreMin || 0}%
                            </span>
                        </div>
                    </div>

                    {/* Clear Action */}
                    <div className="teacher-history-filters__actions">
                        <button
                            type="button"
                            className="teacher-history-button teacher-history-filter-clear"
                            onClick={onClear}
                        >
                            Clear Filters
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

function collectDistinctValues(values: Array<string | null | undefined>): string[] {
    return Array.from(
        new Set(
            values
                .map((value) => value?.trim())
                .filter((value): value is string => Boolean(value)),
        ),
    ).sort((left, right) => left.localeCompare(right));
}

function formatFilterOptionLabel(value: string): string {
    return value
        .split(/[_-]+/g)
        .filter(Boolean)
        .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
        .join(' ');
}

function formatDateInputValue(timestamp?: number): string {
    if (!timestamp) {
        return '';
    }

    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Ho_Chi_Minh',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(new Date(timestamp));
}

function getStartOfDayTimestamp(value: string): number {
    return Date.parse(`${value}T00:00:00+07:00`);
}

function getEndOfDayTimestamp(value: string): number {
    return Date.parse(`${value}T23:59:59.999+07:00`);
}

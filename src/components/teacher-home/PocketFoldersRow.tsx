/**
 * PocketFoldersRow — Three tactile pocket folders for Drafts, Recent Results, and Active Classes.
 * Interaction pattern adapted from TavrixUI `@tavrixui/side-folder`
 * (MIT License, https://github.com/cavaldos/TavrixUI), repurposed onto Warm-Matte tokens
 * with full keyboard (`:focus-within`) and touch accessibility.
 */

import type { LobbyDraft } from '../../hooks/thcs/useTeacherDrafts';
import type { TeacherClassWithMembers } from '../../services/classManager';
import type { TestResultRecord } from '../../services/testResults.service';
import { formatRecentResultScore } from './teacherHomeModel';

export interface PocketFoldersRowProps {
    readonly drafts: readonly LobbyDraft[];
    readonly draftsTotalCount: number;
    readonly draftsLoading: boolean;
    readonly draftsError: string | null;
    readonly onOpenDraft: (draft: LobbyDraft) => void;
    readonly onOpenAllDrafts: () => void;
    readonly onRetryDrafts: () => void;

    readonly recentResults: readonly TestResultRecord[];
    readonly recentResultsTotalCount: number;
    readonly recentResultsStatus: 'loading' | 'ready' | 'error';
    readonly onOpenResult: (result: TestResultRecord) => void;
    readonly onOpenGrading: () => void;
    readonly onRetryResults: () => void;

    readonly activeClasses: readonly TeacherClassWithMembers[];
    readonly classesStatus: 'loading' | 'ready' | 'error';
    readonly onOpenClass: (cls: TeacherClassWithMembers) => void;
    readonly onOpenAllClasses: () => void;
    readonly onRetryClasses: () => void;
}

export function PocketFoldersRow({
    drafts,
    draftsTotalCount,
    draftsLoading,
    draftsError,
    onOpenDraft,
    onOpenAllDrafts,
    onRetryDrafts,
    recentResults,
    recentResultsTotalCount,
    recentResultsStatus,
    onOpenResult,
    onOpenGrading,
    onRetryResults,
    activeClasses,
    classesStatus,
    onOpenClass,
    onOpenAllClasses,
    onRetryClasses,
}: PocketFoldersRowProps) {
    const visibleDrafts = drafts.slice(0, 3);
    const visibleResults = recentResults.slice(0, 3);
    const visibleClasses = activeClasses.slice(0, 3);

    return (
        <div className="tactile-folders-row">
            {/* Folder 1: Forest Sage — Drafts */}
            <section
                className="tactile-folder tactile-folder--sage"
                aria-label="Drafts folder"
                aria-busy={draftsLoading}
            >
                <div className="tactile-sf-back" aria-hidden="true" />
                <div
                    className="tactile-sf-sheets"
                    data-sheet-count={draftsLoading || draftsError ? 1 : Math.max(1, visibleDrafts.length)}
                >
                    {draftsLoading ? (
                        <div className="tactile-sf-sheet tactile-sf-sheet--static" role="status">
                            <span className="tactile-sf-doc-title">Loading your drafts…</span>
                        </div>
                    ) : draftsError ? (
                        <div className="tactile-sf-sheet tactile-sf-sheet--error">
                            <span className="tactile-sf-doc-title" role="alert">
                                Your drafts could not be loaded.
                            </span>
                            <button
                                type="button"
                                className="tactile-sf-retry"
                                onClick={onRetryDrafts}
                            >
                                Try again
                            </button>
                        </div>
                    ) : visibleDrafts.length > 0 ? (
                        visibleDrafts.map((draft, index) => {
                            const title = draft.metadata?.title || draft.title || 'Untitled draft';
                            const badge = draft.draftKind === 'writing' ? 'Writing' : 'THCS';
                            return (
                                <div
                                    key={`${draft.draftKind}:${draft.id}`}
                                    className="tactile-sf-sheet"
                                    data-sheet={index}
                                >
                                    <button
                                        type="button"
                                        className="tactile-sf-sheet-trigger"
                                        aria-label={`Resume ${title}`}
                                        onClick={() => onOpenDraft(draft)}
                                    >
                                        <span className="tactile-sf-doc-title" title={title}>
                                            {title}
                                        </span>
                                        <span className="tactile-sf-doc-meta">{badge}</span>
                                    </button>
                                </div>
                            );
                        })
                    ) : (
                        <div className="tactile-sf-sheet tactile-sf-sheet--static">
                            <span className="tactile-sf-doc-title">No recent THCS or Writing drafts.</span>
                        </div>
                    )}
                </div>

                <button
                    type="button"
                    className="tactile-sf-pocket"
                    aria-label="Open Materials drafts"
                    onClick={onOpenAllDrafts}
                >
                    <span className="tactile-sf-label">
                        <span>Drafts</span>
                        <span className="tactile-sf-count">
                            {draftsLoading ? '…' : draftsTotalCount}
                        </span>
                    </span>
                    <span className="tactile-sf-sub">
                        {draftsTotalCount > 0
                            ? `${draftsTotalCount} unpublished ${draftsTotalCount === 1 ? 'draft' : 'drafts'} · Materials`
                            : 'Open Materials library'}
                    </span>
                </button>
            </section>

            {/* Folder 2: Warm Ochre/Amber — Recent Results */}
            <section
                className="tactile-folder tactile-folder--amber"
                aria-label="Recent Results folder"
                aria-busy={recentResultsStatus === 'loading'}
            >
                <div className="tactile-sf-back" aria-hidden="true" />
                <div
                    className="tactile-sf-sheets"
                    data-sheet-count={recentResultsStatus !== 'ready' ? 1 : Math.max(1, visibleResults.length)}
                >
                    {recentResultsStatus === 'loading' ? (
                        <div className="tactile-sf-sheet tactile-sf-sheet--static" role="status">
                            <span className="tactile-sf-doc-title">Loading recent results…</span>
                        </div>
                    ) : recentResultsStatus === 'error' ? (
                        <div className="tactile-sf-sheet tactile-sf-sheet--error">
                            <span className="tactile-sf-doc-title" role="alert">
                                Recent results could not be loaded.
                            </span>
                            <button
                                type="button"
                                className="tactile-sf-retry"
                                onClick={onRetryResults}
                            >
                                Try again
                            </button>
                        </div>
                    ) : visibleResults.length > 0 ? (
                        visibleResults.map((result, index) => {
                            const student = result.studentName?.trim() || 'Student';
                            const title = result.testTitle?.trim() || 'Test result';
                            const score = formatRecentResultScore(result);
                            const label = `${student} · ${title}`;
                            return (
                                <div
                                    key={result.resultId}
                                    className="tactile-sf-sheet"
                                    data-sheet={index}
                                >
                                    <button
                                        type="button"
                                        className="tactile-sf-sheet-trigger"
                                        aria-label={`Open result ${student} — ${title} (${score})`}
                                        onClick={() => onOpenResult(result)}
                                    >
                                        <span className="tactile-sf-doc-title" title={label}>
                                            {label}
                                        </span>
                                        <span className="tactile-sf-doc-meta">{score}</span>
                                    </button>
                                </div>
                            );
                        })
                    ) : (
                        <div className="tactile-sf-sheet tactile-sf-sheet--static">
                            <span className="tactile-sf-doc-title">No recent student results yet.</span>
                        </div>
                    )}
                </div>

                <button
                    type="button"
                    className="tactile-sf-pocket"
                    aria-label="Open Grading workspace"
                    onClick={onOpenGrading}
                >
                    <span className="tactile-sf-label">
                        <span>Recent Results</span>
                        <span className="tactile-sf-count">
                            {recentResultsStatus === 'loading' ? '…' : recentResultsTotalCount}
                        </span>
                    </span>
                    <span className="tactile-sf-sub">
                        {recentResultsTotalCount > 0
                            ? `${recentResultsTotalCount} recorded ${recentResultsTotalCount === 1 ? 'result' : 'results'} · Grading`
                            : 'Open Grading queue'}
                    </span>
                </button>
            </section>

            {/* Folder 3: Academic Slate — Active Classes */}
            <section
                className="tactile-folder tactile-folder--slate"
                aria-label="Active Classes folder"
                aria-busy={classesStatus === 'loading'}
            >
                <div className="tactile-sf-back" aria-hidden="true" />
                <div
                    className="tactile-sf-sheets"
                    data-sheet-count={classesStatus !== 'ready' ? 1 : Math.max(1, visibleClasses.length)}
                >
                    {classesStatus === 'loading' ? (
                        <div className="tactile-sf-sheet tactile-sf-sheet--static" role="status">
                            <span className="tactile-sf-doc-title">Loading your classes…</span>
                        </div>
                    ) : classesStatus === 'error' ? (
                        <div className="tactile-sf-sheet tactile-sf-sheet--error">
                            <span className="tactile-sf-doc-title" role="alert">
                                Your classes could not be loaded.
                            </span>
                            <button
                                type="button"
                                className="tactile-sf-retry"
                                onClick={onRetryClasses}
                            >
                                Try again
                            </button>
                        </div>
                    ) : visibleClasses.length > 0 ? (
                        visibleClasses.map((cls, index) => {
                            const count = cls.studentIds.length;
                            const label = `${cls.name} · ${cls.classCode}`;
                            const meta = `${count} ${count === 1 ? 'student' : 'students'}`;
                            return (
                                <div
                                    key={cls.id}
                                    className="tactile-sf-sheet"
                                    data-sheet={index}
                                >
                                    <button
                                        type="button"
                                        className="tactile-sf-sheet-trigger"
                                        aria-label={`Open ${cls.name}`}
                                        onClick={() => onOpenClass(cls)}
                                    >
                                        <span className="tactile-sf-doc-title" title={label}>
                                            {label}
                                        </span>
                                        <span className="tactile-sf-doc-meta">{meta}</span>
                                    </button>
                                </div>
                            );
                        })
                    ) : (
                        <div className="tactile-sf-sheet tactile-sf-sheet--static">
                            <span className="tactile-sf-doc-title">No active classes yet.</span>
                        </div>
                    )}
                </div>

                <button
                    type="button"
                    className="tactile-sf-pocket"
                    aria-label="Open all classes"
                    onClick={onOpenAllClasses}
                >
                    <span className="tactile-sf-label">
                        <span>Active Classes</span>
                        <span className="tactile-sf-count">
                            {classesStatus === 'loading' ? '…' : activeClasses.length}
                        </span>
                    </span>
                    <span className="tactile-sf-sub">
                        {activeClasses.length > 0
                            ? `${activeClasses.length} active ${activeClasses.length === 1 ? 'roster' : 'rosters'} · All classes`
                            : 'Create or manage classes'}
                    </span>
                </button>
            </section>
        </div>
    );
}

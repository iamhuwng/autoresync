import React, { useEffect, useState } from 'react';
import {
    archiveListeningV2MaterialViaWorker,
    inspectListeningV2MasterParts,
    type ListeningMasterPartInspection,
} from '../../../services/listening-v2/listeningV2ArchiveClient';
import { NativeDialog } from '../../assignment/NativeDialog';
import { TeacherDialogToastHost } from '../../teacher-ui/TeacherDialogToastHost';
import { toast } from '../../modern';
import '../../teacher-ui/TeacherMaterialsModals.css';

export interface ListeningV2MasterArchiveModalProps {
    readonly open: boolean;
    readonly masterId: string;
    readonly masterTitle: string;
    readonly ownerId: string;
    readonly onArchived: (result: {
        readonly masterId: string;
        readonly archivedDerivedPartIds: readonly string[];
    }) => void;
    readonly onClose: () => void;
}

function MasterArchivePartTree(props: {
    readonly masterTitle: string;
    readonly inspection: ListeningMasterPartInspection;
    readonly mode: 'master-only' | 'master-and-derived';
    readonly onModeChange: (next: 'master-only' | 'master-and-derived') => void;
}) {
    const { masterTitle, inspection, mode, onModeChange } = props;
    const derivedCount = inspection.ownedDerivedParts.length;
    const reusedCount = inspection.reusedLibraryParts.length;
    const archivingDerived = mode === 'master-and-derived' && derivedCount > 0;

    if (derivedCount === 0 && reusedCount === 0) {
        return null;
    }

    return (
        <div className="tm-tree">
            <div className="tm-tree__root">
                <span>{masterTitle}</span>
                <span className="tm-pill tm-pill--red">Will archive</span>
            </div>

            <div className="tm-tree__children">
                {derivedCount > 0 && (
                    <div className="tm-stack tm-stack--tight">
                        <div className="tm-label">
                            Owned derived Listening Parts ({derivedCount})
                        </div>

                        <label className="tm-tree__mode-option">
                            <span>
                                <input
                                    type="radio"
                                    name="lisv2-master-archive-mode"
                                    checked={mode === 'master-only'}
                                    onChange={() => onModeChange('master-only')}
                                />
                                Archive test only (keep linked derived Parts active)
                            </span>
                            <span className="tm-pill tm-pill--sage">Keep Parts</span>
                        </label>

                        <label className="tm-tree__mode-option tm-tree__mode-option--danger">
                            <span>
                                <input
                                    type="radio"
                                    name="lisv2-master-archive-mode"
                                    checked={mode === 'master-and-derived'}
                                    onChange={() => onModeChange('master-and-derived')}
                                />
                                Archive test and {derivedCount} linked derived Listening{' '}
                                {derivedCount === 1 ? 'Part' : 'Parts'}
                            </span>
                            <span className="tm-pill tm-pill--red">Archive all</span>
                        </label>

                        {inspection.ownedDerivedParts.map((part) => (
                            <div key={part.partMaterialId} className="tm-tree__leaf">
                                <span>{part.title}</span>
                                <span
                                    className={`tm-pill ${archivingDerived ? 'tm-pill--red' : 'tm-pill--sage'}`}
                                >
                                    {archivingDerived ? 'Will archive' : 'Kept active'}
                                </span>
                            </div>
                        ))}
                    </div>
                )}

                {reusedCount > 0 && (
                    <div className="tm-stack tm-stack--tight">
                        <div className="tm-label">
                            Kept (reused library {reusedCount === 1 ? 'Part' : 'Parts'})
                        </div>
                        {inspection.reusedLibraryParts.map((part) => (
                            <div key={part.partMaterialId} className="tm-tree__leaf">
                                <span>
                                    {part.title} &mdash; <em>Kept (reused library Part)</em>
                                </span>
                                <span className="tm-pill">Always kept</span>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}

export const ListeningV2MasterArchiveModal: React.FC<ListeningV2MasterArchiveModalProps> = ({
    open,
    masterId,
    masterTitle,
    ownerId,
    onArchived,
    onClose,
}) => {
    const [inspection, setInspection] = useState<ListeningMasterPartInspection | null>(null);
    const [loading, setLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [mode, setMode] = useState<'master-only' | 'master-and-derived'>('master-only');

    useEffect(() => {
        if (!open || !masterId || !ownerId) {
            setInspection(null);
            setMode('master-only');
            return;
        }
        let active = true;
        setLoading(true);
        setMode('master-only');
        void inspectListeningV2MasterParts(masterId, ownerId)
            .then((result) => {
                if (active) setInspection(result);
            })
            .catch(() => {
                if (active) setInspection({ ownedDerivedParts: [], reusedLibraryParts: [] });
            })
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
        };
    }, [open, masterId, ownerId]);

    const derivedCount = inspection?.ownedDerivedParts.length ?? 0;

    async function handleConfirm() {
        setSubmitting(true);
        try {
            const includeDerivedParts = mode === 'master-and-derived' && derivedCount > 0;
            const result = await archiveListeningV2MaterialViaWorker({
                materialId: masterId,
                includeDerivedParts,
            });
            if (result.archivedDerivedPartIds.length > 0) {
                toast.success(
                    `Archived "${masterTitle}". ${result.archivedDerivedPartIds.length} linked derived Listening ${result.archivedDerivedPartIds.length === 1 ? 'Part was' : 'Parts were'} also archived.`,
                );
            } else if (derivedCount > 0) {
                toast.success(`Archived "${masterTitle}". Linked Listening Parts were kept.`);
            } else {
                toast.success(`Archived "${masterTitle}".`);
            }
            onArchived({ masterId, archivedDerivedPartIds: result.archivedDerivedPartIds });
        } catch (err) {
            toast.error(err instanceof Error ? err.message : `Could not archive "${masterTitle}".`);
        } finally {
            setSubmitting(false);
        }
    }

    return (
        <NativeDialog
            opened={open}
            onClose={onClose}
            title="Archive Listening Test"
            busy={submitting}
            className="tm-modal tm-modal--md"
        >
            <TeacherDialogToastHost active={open} />
            <div className="tm-stack" data-testid="listening-v2-master-archive-modal">
                <p className="tm-muted">
                    Archiving <strong>{masterTitle}</strong> removes it from My Content and Public
                    Library. Existing student assignments and saved results remain intact.
                </p>

                {loading && (
                    <p role="status" className="tm-muted">
                        Inspecting linked Listening Parts...
                    </p>
                )}

                {!loading && inspection && (
                    <MasterArchivePartTree
                        masterTitle={masterTitle}
                        inspection={inspection}
                        mode={mode}
                        onModeChange={setMode}
                    />
                )}

                <div className="tm-footer tm-footer--inline">
                    <div className="tm-footer__actions">
                        <button
                            type="button"
                            className="tm-btn"
                            disabled={submitting}
                            onClick={onClose}
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            className="tm-btn tm-btn--danger"
                            disabled={submitting || loading}
                            onClick={() => {
                                void handleConfirm();
                            }}
                        >
                            {submitting
                                ? 'Archiving...'
                                : mode === 'master-and-derived' && derivedCount > 0
                                    ? `Archive test and ${derivedCount} ${derivedCount === 1 ? 'Part' : 'Parts'}`
                                    : 'Archive test only'}
                        </button>
                    </div>
                </div>
            </div>
        </NativeDialog>
    );
};

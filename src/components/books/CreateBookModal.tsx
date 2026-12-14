import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { IconX } from '@tabler/icons-react';
import { TeacherConfirmDialog } from '../teacher-ui/TeacherConfirmDialog';
import { TeacherDialogToastHost } from '../teacher-ui/TeacherDialogToastHost';
import { toast } from '../modern/ToastNotification';
import type {
    MaterialBookMode,
    MaterialBookVisibility,
    MaterialTestTypeConfig,
} from '../../types/materialCatalog.types';
import './CreateBookModal.css';

export interface CreateBookModalValue {
    readonly bookMode: MaterialBookMode;
    readonly title: string;
    readonly subtitle?: string;
    readonly authors: readonly string[];
    readonly publisher?: string;
    readonly edition?: string;
    readonly series?: string;
    readonly isbn?: string;
    readonly coverUrl?: string;
    readonly testTypeIds: readonly string[];
    readonly tags: readonly string[];
    readonly description?: string;
    readonly visibility: MaterialBookVisibility;
}

interface CreateBookModalProps {
    readonly opened: boolean;
    readonly testTypes: readonly MaterialTestTypeConfig[];
    readonly initialValue?: Partial<CreateBookModalValue>;
    readonly title?: string;
    readonly pdfModeEnabled?: boolean;
    readonly onClose: () => void;
    readonly onModeSelect?: (bookMode: MaterialBookMode) => void;
    readonly onSave: (value: CreateBookModalValue) => Promise<void> | void;
}

const splitList = (value: string): string[] =>
    value
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean);

const getString = (value: unknown): string => String(value ?? '').trim();

const toPublicVisibility = (value: string): MaterialBookVisibility =>
    value === 'public' ? 'public-library-pending-review' : 'private';

const fromVisibility = (visibility?: string): 'private' | 'public' =>
    visibility && visibility !== 'private' ? 'public' : 'private';

const CreateBookModal = ({
    opened,
    testTypes,
    initialValue,
    title = 'Create Book',
    // The caller owns product availability; this reusable modal stays fail-closed by default.
    pdfModeEnabled = false,
    onClose,
    onModeSelect,
    onSave,
}: CreateBookModalProps) => {
    const selectableTestTypes = useMemo(
        () => testTypes.filter((testType) => testType.active !== false && testType.teacherSelectable !== false),
        [testTypes],
    );

    const [titleValue, setTitleValue] = useState(initialValue?.title ?? '');
    const [subtitle, setSubtitle] = useState(initialValue?.subtitle ?? '');
    const [authors, setAuthors] = useState((initialValue?.authors ?? []).join(', '));
    const [publisher, setPublisher] = useState(initialValue?.publisher ?? '');
    const [edition, setEdition] = useState(initialValue?.edition ?? '');
    const [series, setSeries] = useState(initialValue?.series ?? '');
    const [isbn, setIsbn] = useState(initialValue?.isbn ?? '');
    const [coverUrl, setCoverUrl] = useState(initialValue?.coverUrl ?? '');
    const [tags, setTags] = useState((initialValue?.tags ?? []).join(', '));
    const [description, setDescription] = useState(initialValue?.description ?? '');
    const [visibility, setVisibility] = useState<'private' | 'public'>(fromVisibility(initialValue?.visibility));
    const [selectedTestTypeIds, setSelectedTestTypeIds] = useState<string[]>(
        (initialValue?.testTypeIds ?? []).map(String),
    );
    const [bookMode, setBookMode] = useState<MaterialBookMode | null>(null);
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [saving, setSaving] = useState(false);
    const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
    const dialogRef = useRef<HTMLDialogElement | null>(null);
    const titleId = useId();
    const formId = useId();

    const isDirty = useMemo(() => {
        const initTestTypeIds = (initialValue?.testTypeIds ?? []).map(String);
        const testTypesChanged =
            selectedTestTypeIds.length !== initTestTypeIds.length ||
            selectedTestTypeIds.some((id, index) => id !== initTestTypeIds[index]);
        return (
            titleValue !== (initialValue?.title ?? '') ||
            subtitle !== (initialValue?.subtitle ?? '') ||
            authors !== (initialValue?.authors ?? []).join(', ') ||
            publisher !== (initialValue?.publisher ?? '') ||
            edition !== (initialValue?.edition ?? '') ||
            series !== (initialValue?.series ?? '') ||
            isbn !== (initialValue?.isbn ?? '') ||
            coverUrl !== (initialValue?.coverUrl ?? '') ||
            tags !== (initialValue?.tags ?? []).join(', ') ||
            description !== (initialValue?.description ?? '') ||
            visibility !== fromVisibility(initialValue?.visibility) ||
            testTypesChanged
        );
    }, [
        authors,
        bookMode,
        coverUrl,
        description,
        edition,
        initialValue,
        isbn,
        publisher,
        selectedTestTypeIds,
        series,
        subtitle,
        tags,
        titleValue,
        visibility,
    ]);

    const resetForm = useCallback(() => {
        setTitleValue(initialValue?.title ?? '');
        setSubtitle(initialValue?.subtitle ?? '');
        setAuthors((initialValue?.authors ?? []).join(', '));
        setPublisher(initialValue?.publisher ?? '');
        setEdition(initialValue?.edition ?? '');
        setSeries(initialValue?.series ?? '');
        setIsbn(initialValue?.isbn ?? '');
        setCoverUrl(initialValue?.coverUrl ?? '');
        setTags((initialValue?.tags ?? []).join(', '));
        setDescription(initialValue?.description ?? '');
        setVisibility(fromVisibility(initialValue?.visibility));
        setSelectedTestTypeIds((initialValue?.testTypeIds ?? []).map(String));
        setBookMode(null);
        setErrors({});
        setShowDiscardConfirm(false);
    }, [initialValue]);

    const toggleTestType = (testTypeId: string) => {
        setSelectedTestTypeIds((current) =>
            current.includes(testTypeId)
                ? current.filter((entry) => entry !== testTypeId)
                : [...current, testTypeId],
        );
    };

    const forceClose = useCallback(() => {
        resetForm();
        onClose();
    }, [onClose, resetForm]);

    const requestClose = useCallback(() => {
        if (saving) return;
        if (isDirty) {
            setShowDiscardConfirm(true);
            return;
        }
        forceClose();
    }, [forceClose, isDirty, saving]);

    useLayoutEffect(() => {
        const dialog = dialogRef.current;
        if (!opened || !dialog) return undefined;

        if (!dialog.open) {
            if (typeof dialog.showModal === 'function') {
                dialog.showModal();
            } else {
                dialog.setAttribute('open', '');
            }
        }

        return () => {
            if (!dialog.open) return;
            if (typeof dialog.close === 'function') {
                dialog.close();
            } else {
                dialog.removeAttribute('open');
            }
        };
    }, [opened]);

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!opened || !dialog) return undefined;

        const handleCancel = (event: Event) => {
            if (saving || showDiscardConfirm) {
                event.preventDefault();
                return;
            }
            if (isDirty) {
                event.preventDefault();
                setShowDiscardConfirm(true);
            }
        };

        const handleNativeClose = () => {
            if (!dialog.isConnected || dialog.open) return;
            dialog.returnValue = '';
            forceClose();
        };

        dialog.addEventListener('cancel', handleCancel);
        dialog.addEventListener('close', handleNativeClose);

        const supportsClosedBy =
            typeof HTMLDialogElement !== 'undefined' &&
            'closedBy' in HTMLDialogElement.prototype;

        let pressedOutside = false;
        const isOutside = (event: PointerEvent) => {
            const rect = dialog.getBoundingClientRect();
            return (
                event.clientX < rect.left ||
                event.clientX > rect.right ||
                event.clientY < rect.top ||
                event.clientY > rect.bottom
            );
        };
        const handlePointerDown = (event: PointerEvent) => {
            pressedOutside = isOutside(event);
        };
        const handlePointerUp = (event: PointerEvent) => {
            if (pressedOutside && !saving && !isDirty && !showDiscardConfirm && isOutside(event)) {
                if (typeof dialog.close === 'function') {
                    dialog.close();
                } else {
                    dialog.removeAttribute('open');
                    forceClose();
                }
            }
            pressedOutside = false;
        };

        if (!supportsClosedBy) {
            dialog.addEventListener('pointerdown', handlePointerDown);
            dialog.addEventListener('pointerup', handlePointerUp);
        }

        return () => {
            dialog.removeEventListener('cancel', handleCancel);
            dialog.removeEventListener('close', handleNativeClose);
            if (!supportsClosedBy) {
                dialog.removeEventListener('pointerdown', handlePointerDown);
                dialog.removeEventListener('pointerup', handlePointerUp);
            }
        };
    }, [forceClose, isDirty, opened, saving, showDiscardConfirm]);

    const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();

        if (bookMode === 'pdf' && !pdfModeEnabled) {
            setBookMode(null);
            setErrors({ bookMode: 'PDF source is no longer available. Choose another option.' });
            return;
        }

        if (!bookMode) {
            setErrors({ bookMode: 'Choose how to create this Book.' });
            return;
        }

        const nextErrors: Record<string, string> = {};
        const trimmedTitle = getString(titleValue);
        if (!trimmedTitle) {
            nextErrors.title = 'Book title is required.';
        }
        if (selectedTestTypeIds.length === 0) {
            nextErrors.testTypeIds = 'Choose at least one Test Type.';
        }
        setErrors(nextErrors);
        if (Object.keys(nextErrors).length > 0) {
            return;
        }

        setSaving(true);
        try {
            await onSave({
                bookMode,
                title: trimmedTitle,
                subtitle: getString(subtitle) || undefined,
                authors: splitList(authors),
                publisher: getString(publisher) || undefined,
                edition: getString(edition) || undefined,
                series: getString(series) || undefined,
                isbn: getString(isbn) || undefined,
                coverUrl: getString(coverUrl) || undefined,
                testTypeIds: selectedTestTypeIds,
                tags: splitList(tags),
                description: getString(description) || undefined,
                visibility: toPublicVisibility(visibility),
            });
            resetForm();
        } catch {
            toast.error('Could not save Book. Please try again.');
        } finally {
            setSaving(false);
        }
    };

    if (!opened) return null;

    const dialogAttrs = {
        closedby: saving || showDiscardConfirm ? 'none' : isDirty ? 'closerequest' : 'any',
    } as Record<string, string>;

    return (
        <>
            <dialog
                ref={dialogRef}
                className="tm-modal tm-modal--lg"
                aria-labelledby={titleId}
                {...dialogAttrs}
            >
                <TeacherDialogToastHost active={opened && !showDiscardConfirm} />
                <header className="tm-header">
                    <div className="tm-header__lead">
                        <div className="tm-header__titles">
                            <h1 id={titleId} className="tm-title">
                                {title}
                            </h1>
                        </div>
                    </div>
                    <button
                        type="button"
                        className="tm-close-btn"
                        aria-label={`Close ${title}`}
                        onClick={requestClose}
                        disabled={saving}
                    >
                        <IconX size={18} aria-hidden="true" />
                    </button>
                </header>
                <div className="tm-body">
                    <form id={formId} className="tm-stack" onSubmit={handleSubmit}>
                <div>
                    <fieldset className="create-book-modal__fieldset">
                        <legend className="create-book-modal__legend">
                            How would you like to create this Book?
                        </legend>
                        <div className="tm-folder-tabs">
                            <label className="tm-folder-tab">
                                <input
                                    type="radio"
                                    name="book-mode"
                                    checked={bookMode === 'materials'}
                                    onChange={() => {
                                        setBookMode('materials');
                                        onModeSelect?.('materials');
                                        setErrors((current) => ({ ...current, bookMode: '' }));
                                    }}
                                />
                                Materials
                            </label>
                            <label className="tm-folder-tab">
                                <input
                                    type="radio"
                                    name="book-mode"
                                    checked={bookMode === 'pdf'}
                                    disabled={!pdfModeEnabled}
                                    onChange={() => {
                                        setBookMode('pdf');
                                        onModeSelect?.('pdf');
                                        setErrors((current) => ({ ...current, bookMode: '' }));
                                    }}
                                />
                                PDF source
                            </label>
                        </div>
                    </fieldset>

                    {!pdfModeEnabled && (
                        <p className="tm-callout tm-callout--warm" role="status" style={{ marginTop: 10 }}>
                            PDF source creation is not available yet.
                        </p>
                    )}

                    {errors.bookMode && (
                        <p className="tm-callout tm-callout--error" role="alert" style={{ marginTop: 10 }}>
                            {errors.bookMode}
                        </p>
                    )}

                    {bookMode && (
                        <div className="tm-folder-sheet">
                            {bookMode === 'pdf' && (
                                <p className="tm-callout tm-callout--sage" role="status">
                                    Complete the required Book details below, then choose Save Book to open PDF Assembly.
                                </p>
                            )}

                            {/* Essential Details First */}
                            <div className="tm-stack">
                                <label className="tm-field">
                                    <span className="tm-label">Title</span>
                                    <input
                                        className="tm-input"
                                        value={titleValue}
                                        onChange={(event) => setTitleValue(event.target.value)}
                                    />
                                    {errors.title && (
                                        <p className="create-book-modal__error">{errors.title}</p>
                                    )}
                                </label>

                                <fieldset className="create-book-modal__fieldset">
                                    <legend className="create-book-modal__legend">Test Types</legend>
                                    <div className="tm-chip-group">
                                        {selectableTestTypes.map((testType) => {
                                            const testTypeId = String(testType.testTypeId);
                                            return (
                                                <label key={testTypeId} className="tm-chip">
                                                    <input
                                                        type="checkbox"
                                                        checked={selectedTestTypeIds.includes(testTypeId)}
                                                        onChange={() => toggleTestType(testTypeId)}
                                                    />
                                                    {testType.label}
                                                </label>
                                            );
                                        })}
                                    </div>
                                    {errors.testTypeIds && (
                                        <p className="create-book-modal__error">{errors.testTypeIds}</p>
                                    )}
                                </fieldset>

                                <fieldset className="create-book-modal__fieldset">
                                    <legend className="create-book-modal__legend">Visibility</legend>
                                    <div className="tm-chip-group">
                                        <label className="tm-chip">
                                            <input
                                                type="radio"
                                                name="book-visibility"
                                                checked={visibility === 'private'}
                                                onChange={() => setVisibility('private')}
                                            />
                                            Private
                                        </label>
                                        <label className="tm-chip">
                                            <input
                                                type="radio"
                                                name="book-visibility"
                                                checked={visibility === 'public'}
                                                onChange={() => setVisibility('public')}
                                            />
                                            Public
                                        </label>
                                    </div>
                                </fieldset>
                            </div>

                            {/* Quiet Bibliographic & Optional Details */}
                            <div className="tm-inset tm-stack">
                                <h2 className="create-book-modal__section-title">
                                    Bibliographic &amp; Optional Details
                                </h2>
                                <div className="tm-grid-2">
                                    <label className="tm-field">
                                        <span className="tm-label">Subtitle</span>
                                        <input
                                            className="tm-input"
                                            value={subtitle}
                                            onChange={(event) => setSubtitle(event.target.value)}
                                        />
                                    </label>

                                    <label className="tm-field">
                                        <span className="tm-label">Authors</span>
                                        <input
                                            className="tm-input"
                                            value={authors}
                                            onChange={(event) => setAuthors(event.target.value)}
                                        />
                                    </label>

                                    <label className="tm-field">
                                        <span className="tm-label">Publisher</span>
                                        <input
                                            className="tm-input"
                                            value={publisher}
                                            onChange={(event) => setPublisher(event.target.value)}
                                        />
                                    </label>

                                    <label className="tm-field">
                                        <span className="tm-label">Edition</span>
                                        <input
                                            className="tm-input"
                                            value={edition}
                                            onChange={(event) => setEdition(event.target.value)}
                                        />
                                    </label>

                                    <label className="tm-field">
                                        <span className="tm-label">Series</span>
                                        <input
                                            className="tm-input"
                                            value={series}
                                            onChange={(event) => setSeries(event.target.value)}
                                        />
                                    </label>

                                    <label className="tm-field">
                                        <span className="tm-label">ISBN</span>
                                        <input
                                            className="tm-input"
                                            value={isbn}
                                            onChange={(event) => setIsbn(event.target.value)}
                                        />
                                    </label>

                                    <label className="tm-field tm-field--wide">
                                        <span className="tm-label">Cover URL</span>
                                        <input
                                            className="tm-input"
                                            value={coverUrl}
                                            onChange={(event) => setCoverUrl(event.target.value)}
                                        />
                                    </label>

                                    <label className="tm-field tm-field--wide">
                                        <span className="tm-label">Tags</span>
                                        <input
                                            className="tm-input"
                                            value={tags}
                                            onChange={(event) => setTags(event.target.value)}
                                        />
                                    </label>

                                    <label className="tm-field tm-field--wide">
                                        <span className="tm-label">Description</span>
                                        <textarea
                                            className="tm-textarea"
                                            value={description}
                                            onChange={(event) => setDescription(event.target.value)}
                                        />
                                    </label>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
                    </form>
                </div>
                <footer className="tm-footer">
                    <div className="tm-footer__actions">
                        <button
                            className="tm-btn"
                            type="button"
                            onClick={requestClose}
                            disabled={saving}
                        >
                            Cancel
                        </button>
                        {bookMode && (
                            <button
                                className="tm-btn tm-btn--primary"
                                type="submit"
                                form={formId}
                                disabled={saving}
                            >
                                Save Book
                            </button>
                        )}
                    </div>
                </footer>
            </dialog>
            <TeacherConfirmDialog
                open={showDiscardConfirm}
                title="Discard unsaved Book?"
                message="Your unsaved Book details will be lost if you close now."
                confirmLabel="Discard"
                cancelLabel="Keep editing"
                tone="danger"
                onConfirm={forceClose}
                onCancel={() => setShowDiscardConfirm(false)}
            />
        </>
    );
};

export default CreateBookModal;

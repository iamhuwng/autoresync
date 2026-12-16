import {
    useCallback,
    useEffect,
    useId,
    useMemo,
    useRef,
    useState,
    type FormEvent,
    type KeyboardEvent,
} from 'react';
import {
    IconAdjustmentsHorizontal,
    IconAlertCircle,
    IconArrowLeft,
    IconCheck,
    IconChevronRight,
    IconFolder,
    IconFolderOpen,
    IconLayoutList,
    IconMusic,
    IconRefresh,
    IconSearch,
    IconX,
} from '@tabler/icons-react';
import { toast } from '@/components/modern/ToastNotification';
import {
    externalAudioFeedback,
    type ExternalAudioClient,
    type ExternalAudioConnection,
    type ExternalAudioFile,
} from '@/services/externalAudioClient';
import {
    buildBreadcrumbs,
    buildFolderView,
    filterAudioEntries,
    formatAudioCompactDate,
    formatAudioDate,
    formatAudioSize,
    formatFolderTrail,
    hasNestedFolders,
    isValidServerFilenamePrefix,
    normalizeFolderPath,
    toAudioFileEntry,
} from './externalAudioBrowserModel';
import { isImeComposingKeyEvent } from './externalAudioDialogMotion';
import './ExternalAudioStorage.css';

interface Props {
    client: ExternalAudioClient;
    connection: ExternalAudioConnection;
    onInspect?: (file: ExternalAudioFile | null) => void;
    track: (action: string) => void;
}

export const fileDate = formatAudioDate;

export function ExternalAudioPicker({ client, connection, onInspect, track }: Props) {
    const id = useId();
    const listTask = useRef<AbortController | null>(null);
    const inspectTask = useRef<AbortController | null>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);
    const rowRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const focusFirstRowOnNavRef = useRef(false);

    const [files, setFiles] = useState<ExternalAudioFile[]>([]);
    const [prefix, setPrefix] = useState(connection.prefix);
    const [filenamePrefix, setFilenamePrefix] = useState('');
    const [prefixDraft, setPrefixDraft] = useState(connection.prefix);
    const [filenamePrefixDraft, setFilenamePrefixDraft] = useState('');
    const [showServerPanel, setShowServerPanel] = useState(false);

    const [searchQuery, setSearchQuery] = useState('');
    const searchQueryRef = useRef(searchQuery);
    searchQueryRef.current = searchQuery;
    const [activeFolder, setActiveFolder] = useState('');
    const [viewMode, setViewMode] = useState<'folders' | 'all'>('folders');

    const [nextCursor, setNextCursor] = useState<string | null>(null);
    const [listBusy, setListBusy] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);
    const [listError, setListError] = useState<{
        message: string;
        prefix: string;
        cursor?: string;
        filenamePrefix: string;
    } | null>(null);

    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [inspectingId, setInspectingId] = useState<string | null>(null);
    const [fileError, setFileError] = useState<string | null>(null);

    const beginList = useCallback((isLoadMore: boolean) => {
        listTask.current?.abort();
        const controller = new AbortController();
        listTask.current = controller;
        setListBusy(true);
        setLoadingMore(isLoadMore);
        return controller.signal;
    }, []);

    const list = useCallback(async (directory: string, cursor?: string, announce = false, search = '') => {
        const isLoadMore = Boolean(cursor);
        const signal = beginList(isLoadMore);
        setListError(null);
        if (!isLoadMore) {
            inspectTask.current?.abort();
            setInspectingId(null);
            setPrefix(directory);
            setFilenamePrefix(search);
            setPrefixDraft(directory);
            setFilenamePrefixDraft(search);
            setActiveFolder('');
            setFiles([]);
            setNextCursor(null);
            setSelectedId(null);
            setFileError(null);
        }
        try {
            const result = await client.list(
                {
                    connectionId: connection.id,
                    prefix: directory,
                    cursor,
                    ...(search ? { filenamePrefix: search } : {}),
                },
                signal,
            );
            if (signal.aborted) return;
            setFiles((existing) => (cursor ? [...existing, ...result.files] : result.files));
            setNextCursor(result.nextCursor);
        } catch (error) {
            if (signal.aborted) return;
            const message = externalAudioFeedback(error);
            setListError({ message, prefix: directory, cursor, filenamePrefix: search });
            if (announce) toast.error(message);
        } finally {
            if (!signal.aborted) {
                setListBusy(false);
                setLoadingMore(false);
            }
        }
    }, [beginList, client, connection.id]);

    useEffect(() => {
        void list(connection.prefix);
        return () => {
            listTask.current?.abort();
            inspectTask.current?.abort();
        };
    }, [list, connection.prefix]);

    const entries = useMemo(
        () => files.map((item) => toAudioFileEntry(item, prefix)),
        [files, prefix],
    );

    const hasFolders = useMemo(() => hasNestedFolders(entries), [entries]);
    const isSearching = searchQuery.trim().length > 0;
    const effectiveView = isSearching || !hasFolders ? 'all' : viewMode;

    const folderView = useMemo(
        () => buildFolderView(entries, activeFolder),
        [entries, activeFolder],
    );

    const filteredEntries = useMemo(
        () => filterAudioEntries(entries, searchQuery),
        [entries, searchQuery],
    );

    const visibleFolders = effectiveView === 'folders' ? folderView.folders : [];
    const visibleFiles = effectiveView === 'folders' ? folderView.files : filteredEntries;

    const rootLabel = useMemo(() => {
        const trimmed = prefix.replace(/^\/+|\/+$/g, '');
        if (!trimmed) return 'All files';
        return trimmed.split('/').at(-1) || 'All files';
    }, [prefix]);

    const breadcrumbs = useMemo(
        () => buildBreadcrumbs(activeFolder, rootLabel),
        [activeFolder, rootLabel],
    );

    const hasCustomServerScope = prefix !== connection.prefix || filenamePrefix !== '';
    const canOfferServerSearch = Boolean(
        isSearching && nextCursor && isValidServerFilenamePrefix(searchQuery),
    );

    function browse(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const directory = normalizeFolderPath(prefixDraft);
        const serverSearch = filenamePrefixDraft.trim();
        track('externalAudioBrowse');
        onInspect?.(null);
        setSearchQuery('');
        setShowServerPanel(false);
        void list(directory, undefined, true, serverSearch);
    }

    function runServerFilenameSearch(queryText: string) {
        const trimmed = queryText.trim();
        if (!isValidServerFilenamePrefix(trimmed)) return;
        track('externalAudioBrowse');
        onInspect?.(null);
        setSearchQuery('');
        void list(prefix, undefined, true, trimmed);
    }

    function resetServerScope() {
        track('externalAudioBrowse');
        onInspect?.(null);
        setSearchQuery('');
        setShowServerPanel(false);
        void list(connection.prefix, undefined, true, '');
    }

    function handleRefresh() {
        track('externalAudioRefresh');
        onInspect?.(null);
        void list(prefix, undefined, true, filenamePrefix);
    }

    async function selectFile(candidate: ExternalAudioFile) {
        track('externalAudioInspect');
        onInspect?.(null);
        inspectTask.current?.abort();
        const controller = new AbortController();
        inspectTask.current = controller;
        const { signal } = controller;

        setSelectedId(candidate.providerVersionId);
        setInspectingId(candidate.providerVersionId);
        setFileError(null);
        try {
            const verified = await client.inspect(
                {
                    connectionId: connection.id,
                    objectKey: candidate.objectKey,
                    providerVersionId: candidate.providerVersionId,
                },
                signal,
            );
            if (signal.aborted) return;
            onInspect?.(verified);
        } catch (error) {
            if (!signal.aborted) {
                setSelectedId(null);
                const message = externalAudioFeedback(error);
                setFileError(message);
                toast.error(message);
            }
        } finally {
            if (!signal.aborted) setInspectingId(null);
        }
    }

    function navigateToFolder(folderPath: string, focusList = false) {
        focusFirstRowOnNavRef.current = focusList;
        setActiveFolder(folderPath);
    }

    function stepToParentFolder(focusList = false) {
        if (breadcrumbs.length <= 1) return;
        const parent = breadcrumbs[breadcrumbs.length - 2];
        navigateToFolder(parent.path, focusList);
    }

    useEffect(() => {
        if (!focusFirstRowOnNavRef.current) return;
        focusFirstRowOnNavRef.current = false;
        (rowRefs.current[0] ?? searchInputRef.current)?.focus();
    }, [activeFolder]);

    // Capture Escape natively on the search input so clearing an active filter
    // stops before reaching the enclosing native <dialog> close handler.
    useEffect(() => {
        const input = searchInputRef.current;
        if (!input) return;
        const onNativeKeyDown = (event: globalThis.KeyboardEvent) => {
            if (event.key === 'Escape' && searchQueryRef.current) {
                event.preventDefault();
                event.stopPropagation();
                setSearchQuery('');
            }
        };
        input.addEventListener('keydown', onNativeKeyDown);
        return () => input.removeEventListener('keydown', onNativeKeyDown);
    }, []);

    function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
        if (event.key === 'ArrowDown') {
            const firstRow = rowRefs.current[0];
            if (firstRow) {
                event.preventDefault();
                firstRow.focus();
            }
            return;
        }
        if (event.key === 'Enter') {
            if (isImeComposingKeyEvent(event)) return;
            event.preventDefault();
            if (visibleFolders.length === 0 && visibleFiles.length === 0 && canOfferServerSearch) {
                runServerFilenameSearch(searchQuery);
                return;
            }
            rowRefs.current[0]?.focus();
        }
    }

    const totalVisibleRows = visibleFolders.length + visibleFiles.length;
    rowRefs.current.length = totalVisibleRows;

    function handleRowKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            const next = Math.min(totalVisibleRows - 1, index + 1);
            rowRefs.current[next]?.focus();
            return;
        }
        if (event.key === 'ArrowUp') {
            event.preventDefault();
            if (index === 0) {
                searchInputRef.current?.focus();
            } else {
                rowRefs.current[index - 1]?.focus();
            }
            return;
        }
        if (event.key === 'Home') {
            event.preventDefault();
            rowRefs.current[0]?.focus();
            return;
        }
        if (event.key === 'End') {
            event.preventDefault();
            rowRefs.current[totalVisibleRows - 1]?.focus();
            return;
        }
        if (event.key === 'ArrowLeft' && effectiveView === 'folders' && activeFolder) {
            event.preventDefault();
            stepToParentFolder(true);
        }
    }

    const isInitialLoading = listBusy && !loadingMore && files.length === 0;

    return (
        <section className="external-audio-picker ea-browser" aria-label="Browse audio">
            {/* Toolbar: instant search + optional server path toggle + refresh */}
            <div className="ea-toolbar">
                <div className="ea-search-wrap">
                    <label htmlFor={`${id}-filter`} className="ea-sr-only">
                        Search audio files
                    </label>
                    <IconSearch className="ea-search-icon" size={16} stroke={1.8} aria-hidden="true" />
                    <input
                        ref={searchInputRef}
                        id={`${id}-filter`}
                        className="ea-search-input"
                        type="search"
                        autoFocus
                        value={searchQuery}
                        onChange={(event) => setSearchQuery(event.target.value)}
                        onKeyDown={handleSearchKeyDown}
                        placeholder="Filter by filename or folder…"
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        maxLength={255}
                    />
                    {searchQuery && (
                        <button
                            type="button"
                            className="ea-search-clear"
                            aria-label="Clear filter"
                            onClick={() => {
                                setSearchQuery('');
                                searchInputRef.current?.focus();
                            }}
                        >
                            <IconX size={14} stroke={2} aria-hidden="true" />
                        </button>
                    )}
                </div>

                <div className="ea-toolbar-actions">
                    <button
                        type="button"
                        className={`ea-tool-btn${showServerPanel || hasCustomServerScope ? ' is-active' : ''}`}
                        aria-expanded={showServerPanel}
                        aria-controls={`${id}-server-panel`}
                        onClick={() => setShowServerPanel((open) => !open)}
                    >
                        <IconAdjustmentsHorizontal size={15} stroke={1.8} aria-hidden="true" />
                        <span>Path</span>
                    </button>
                    <button
                        type="button"
                        className="ea-tool-btn ea-tool-btn--icon"
                        aria-label="Refresh files"
                        disabled={listBusy}
                        onClick={handleRefresh}
                    >
                        <IconRefresh size={15} stroke={1.8} className={listBusy ? 'ea-spin' : undefined} aria-hidden="true" />
                    </button>
                </div>
            </div>

            {/* Active server scope chips */}
            {hasCustomServerScope && !showServerPanel && (
                <div className="ea-scope-chips" aria-label="Active bucket filters">
                    {prefix !== connection.prefix && (
                        <span className="ea-chip">
                            <span className="ea-chip-label">Folder: {prefix || '/'}</span>
                            <button
                                type="button"
                                className="ea-chip-dismiss"
                                aria-label="Clear folder prefix"
                                disabled={listBusy}
                                onClick={() => {
                                    track('externalAudioBrowse');
                                    onInspect?.(null);
                                    void list(connection.prefix, undefined, true, filenamePrefix);
                                }}
                            >
                                <IconX size={12} stroke={2.2} aria-hidden="true" />
                            </button>
                        </span>
                    )}
                    {filenamePrefix && (
                        <span className="ea-chip">
                            <span className="ea-chip-label">Prefix: {filenamePrefix}</span>
                            <button
                                type="button"
                                className="ea-chip-dismiss"
                                aria-label="Clear server filename prefix"
                                disabled={listBusy}
                                onClick={() => {
                                    track('externalAudioBrowse');
                                    onInspect?.(null);
                                    void list(prefix, undefined, true, '');
                                }}
                            >
                                <IconX size={12} stroke={2.2} aria-hidden="true" />
                            </button>
                        </span>
                    )}
                </div>
            )}

            {/* Progressive-disclosure server prefix / bucket search panel */}
            {showServerPanel && (
                <form
                    id={`${id}-server-panel`}
                    className="ea-server-panel"
                    onSubmit={browse}
                >
                    <div className="ea-server-fields">
                        <label htmlFor={`${id}-prefix`} className="ea-field">
                            <span className="ea-field-label">Folder prefix</span>
                            <input
                                id={`${id}-prefix`}
                                name="prefix"
                                className="ea-input"
                                value={prefixDraft}
                                onChange={(event) => setPrefixDraft(event.target.value)}
                                placeholder={connection.prefix || 'folder/'}
                                autoCorrect="off"
                                autoCapitalize="none"
                                spellCheck={false}
                            />
                        </label>
                        <label htmlFor={`${id}-search`} className="ea-field">
                            <span className="ea-field-label">Search filename</span>
                            <input
                                id={`${id}-search`}
                                name="filenamePrefix"
                                type="search"
                                className="ea-input"
                                maxLength={255}
                                value={filenamePrefixDraft}
                                onChange={(event) => setFilenamePrefixDraft(event.target.value)}
                                placeholder="Exact prefix…"
                                autoCorrect="off"
                                autoCapitalize="none"
                                spellCheck={false}
                            />
                        </label>
                    </div>
                    <div className="ea-server-actions">
                        {hasCustomServerScope && (
                            <button
                                type="button"
                                className="ea-btn ea-btn--sm"
                                disabled={listBusy}
                                onClick={resetServerScope}
                            >
                                Reset
                            </button>
                        )}
                        <button
                            type="submit"
                            className="ea-btn ea-btn--sm ea-btn--primary"
                            disabled={listBusy}
                        >
                            Browse
                        </button>
                    </div>
                </form>
            )}

            {/* Sub-bar: TavrixUI Breadcrumb trail + view switcher + count */}
            {!isInitialLoading && !listError && files.length > 0 && (
                <div className="ea-subbar">
                    {isSearching ? (
                        <span className="ea-subbar-summary">
                            {visibleFiles.length} {visibleFiles.length === 1 ? 'match' : 'matches'}
                            {nextCursor ? ' in loaded files' : ''}
                        </span>
                    ) : effectiveView === 'folders' ? (
                        <div className="ea-breadcrumb-bar">
                            {activeFolder && (
                                <button
                                    type="button"
                                    className="ea-up-btn"
                                    aria-label="Up one folder"
                                    onClick={() => stepToParentFolder(true)}
                                >
                                    <IconArrowLeft size={14} stroke={2} aria-hidden="true" />
                                </button>
                            )}
                            <nav className="ea-breadcrumb" aria-label="Folder path">
                                <ol className="ea-breadcrumb-list">
                                    {breadcrumbs.map((crumb, idx) => {
                                        const isCurrent = idx === breadcrumbs.length - 1;
                                        return (
                                            <li
                                                key={crumb.path || '__root__'}
                                                className="ea-breadcrumb-item"
                                                data-current={isCurrent ? 'true' : undefined}
                                            >
                                                {idx > 0 && (
                                                    <span className="ea-breadcrumb-sep" aria-hidden="true">/</span>
                                                )}
                                                {isCurrent ? (
                                                    <span
                                                        className="ea-breadcrumb-current"
                                                        aria-current="location"
                                                        title={crumb.label}
                                                    >
                                                        {crumb.label}
                                                    </span>
                                                ) : (
                                                    <button
                                                        type="button"
                                                        className="ea-breadcrumb-link"
                                                        title={crumb.label}
                                                        onClick={() => navigateToFolder(crumb.path, true)}
                                                    >
                                                        {crumb.label}
                                                    </button>
                                                )}
                                            </li>
                                        );
                                    })}
                                </ol>
                            </nav>
                        </div>
                    ) : (
                        <span className="ea-subbar-summary">
                            {visibleFiles.length} {visibleFiles.length === 1 ? 'file' : 'files'}
                            {nextCursor ? '+' : ''}
                        </span>
                    )}

                    <div className="ea-subbar-right">
                        {effectiveView === 'folders' && !isSearching && (
                            <span className="ea-subbar-count">
                                {visibleFolders.length > 0
                                    ? `${visibleFolders.length} ${visibleFolders.length === 1 ? 'folder' : 'folders'}`
                                    : null}
                                {visibleFolders.length > 0 && visibleFiles.length > 0 ? ' · ' : null}
                                {visibleFiles.length > 0 || visibleFolders.length === 0
                                    ? `${visibleFiles.length} ${visibleFiles.length === 1 ? 'file' : 'files'}`
                                    : null}
                            </span>
                        )}
                        {hasFolders && !isSearching && (
                            <div className="ea-seg" role="group" aria-label="Browse view">
                                <button
                                    type="button"
                                    className="ea-seg-btn"
                                    aria-pressed={viewMode === 'folders'}
                                    onClick={() => setViewMode('folders')}
                                >
                                    <IconFolderOpen size={13} stroke={1.8} aria-hidden="true" />
                                    <span>Folders</span>
                                </button>
                                <button
                                    type="button"
                                    className="ea-seg-btn"
                                    aria-pressed={viewMode === 'all'}
                                    onClick={() => setViewMode('all')}
                                >
                                    <IconLayoutList size={13} stroke={1.8} aria-hidden="true" />
                                    <span>All</span>
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {fileError && (
                <div className="ea-inline-alert ea-inline-alert--danger" role="alert">
                    <IconAlertCircle size={17} stroke={1.8} className="ea-inline-alert-icon" aria-hidden="true" />
                    <span className="ea-inline-alert-text">{fileError}</span>
                </div>
            )}

            {/* Independently scrollable ledger with scrollability-affordance shadows */}
            <div className="ea-file-scroll">
                {isInitialLoading && (
                    <div className="ea-loading-block">
                        <progress className="ea-progress" aria-label="Loading audio files" />
                        <div className="ea-skeleton-list" aria-hidden="true">
                            <div className="ea-skeleton-row" />
                            <div className="ea-skeleton-row" />
                            <div className="ea-skeleton-row" />
                            <div className="ea-skeleton-row" />
                        </div>
                    </div>
                )}

                {listError && (
                    <div className="ea-inline-alert ea-inline-alert--danger" role="alert">
                        <IconAlertCircle size={17} stroke={1.8} className="ea-inline-alert-icon" aria-hidden="true" />
                        <span className="ea-inline-alert-text">{listError.message}</span>
                        <button
                            type="button"
                            className="ea-btn ea-btn--sm"
                            disabled={listBusy}
                            onClick={() => {
                                track('externalAudioRetryBrowse');
                                void list(listError.prefix, listError.cursor, true, listError.filenamePrefix);
                            }}
                        >
                            Retry
                        </button>
                    </div>
                )}

                {!listError && !isInitialLoading && visibleFolders.length === 0 && visibleFiles.length === 0 && (
                    <div className="ea-empty">
                        <span className="ea-empty-tile" aria-hidden="true">
                            <IconMusic size={20} stroke={1.6} />
                        </span>
                        <p className="ea-empty-title">
                            {isSearching || filenamePrefix
                                ? 'No matching audio files'
                                : 'No supported audio files in this folder'}
                        </p>
                        <div className="ea-empty-actions">
                            {isSearching && (
                                <button
                                    type="button"
                                    className="ea-btn ea-btn--sm"
                                    onClick={() => {
                                        setSearchQuery('');
                                        searchInputRef.current?.focus();
                                    }}
                                >
                                    Clear filter
                                </button>
                            )}
                            {canOfferServerSearch && (
                                <button
                                    type="button"
                                    className="ea-btn ea-btn--sm ea-btn--primary"
                                    disabled={listBusy}
                                    onClick={() => runServerFilenameSearch(searchQuery)}
                                >
                                    Search bucket for “{searchQuery.trim()}”
                                </button>
                            )}
                            {hasCustomServerScope && (
                                <button
                                    type="button"
                                    className="ea-btn ea-btn--sm"
                                    disabled={listBusy}
                                    onClick={resetServerScope}
                                >
                                    Reset path
                                </button>
                            )}
                        </div>
                    </div>
                )}

                {(visibleFolders.length > 0 || visibleFiles.length > 0) && (
                    <ul className="ea-ledger" role="list" aria-label="Audio files">
                        {visibleFolders.map((folder, index) => (
                            <li key={folder.path} className="ea-ledger-item">
                                <button
                                    ref={(el) => { rowRefs.current[index] = el; }}
                                    type="button"
                                    className="ea-row ea-folder-row"
                                    onClick={() => navigateToFolder(folder.path, true)}
                                    onKeyDown={(event) => handleRowKeyDown(event, index)}
                                >
                                    <span className="ea-row-icon ea-row-icon--folder" aria-hidden="true">
                                        <IconFolder size={16} stroke={1.75} />
                                    </span>
                                    <span className="ea-row-main">
                                        <span className="ea-row-title">{folder.label}</span>
                                    </span>
                                    <span className="ea-row-meta">
                                        {folder.fileCount} {folder.fileCount === 1 ? 'file' : 'files'}
                                    </span>
                                    <IconChevronRight size={15} stroke={1.8} className="ea-row-chevron" aria-hidden="true" />
                                </button>
                            </li>
                        ))}

                        {visibleFiles.map((entry, fileIdx) => {
                            const rowIndex = visibleFolders.length + fileIdx;
                            const candidate = entry.file;
                            const isSelected = selectedId === candidate.providerVersionId;
                            const isVerifying = inspectingId === candidate.providerVersionId;
                            const showTrail = (isSearching || effectiveView === 'all') && Boolean(entry.folderPath);

                            return (
                                <li key={candidate.providerVersionId} className="ea-ledger-item">
                                    <button
                                        ref={(el) => { rowRefs.current[rowIndex] = el; }}
                                        type="button"
                                        className={`ea-row ea-file-row external-audio-file-card${isSelected ? ' is-selected' : ''}`}
                                        aria-pressed={isSelected}
                                        onClick={() => void selectFile(candidate)}
                                        onKeyDown={(event) => handleRowKeyDown(event, rowIndex)}
                                    >
                                        <span
                                            className={`ea-row-icon ${isSelected ? 'ea-row-icon--selected' : 'ea-row-icon--file'}`}
                                            aria-hidden="true"
                                        >
                                            {isSelected
                                                ? <IconCheck size={15} stroke={2.3} />
                                                : <IconMusic size={15} stroke={1.75} />}
                                        </span>
                                        <span className="ea-row-main">
                                            <span className="ea-row-title-line">
                                                <span className="ea-row-title">
                                                    {entry.keyDirectoryPrefix && (
                                                        <span className="ea-sr-only">{entry.keyDirectoryPrefix}</span>
                                                    )}
                                                    {entry.filename}
                                                </span>
                                                {entry.formatTag && (
                                                    <span className="ea-format-tag" aria-hidden="true">
                                                        {entry.formatTag}
                                                    </span>
                                                )}
                                            </span>
                                            {showTrail && (
                                                <span className="ea-row-trail" aria-hidden="true">
                                                    {formatFolderTrail(entry.folderPath)}
                                                </span>
                                            )}
                                        </span>
                                        <span className="ea-row-meta">
                                            <span>{formatAudioSize(candidate.sizeBytes)}</span>
                                            {candidate.lastModifiedAt !== undefined && (
                                                <span className="ea-row-date">
                                                    {' · '}
                                                    <time dateTime={new Date(candidate.lastModifiedAt).toISOString()}>
                                                        {formatAudioCompactDate(candidate.lastModifiedAt)}
                                                    </time>
                                                </span>
                                            )}
                                        </span>
                                        {isVerifying ? (
                                            <span className="ea-status-pill ea-status-pill--busy">
                                                <span className="ea-spin-ring" aria-hidden="true" />
                                                Verifying…
                                            </span>
                                        ) : isSelected ? (
                                            <span className="ea-selected-pill" aria-hidden="true">
                                                Selected
                                            </span>
                                        ) : null}
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                )}

                {nextCursor && !listError && (
                    <div className="ea-load-more">
                        <button
                            type="button"
                            className="ea-btn ea-btn--sm"
                            disabled={listBusy}
                            onClick={() => {
                                track('externalAudioLoadMore');
                                void list(prefix, nextCursor, true, filenamePrefix);
                            }}
                        >
                            {loadingMore ? 'Loading more…' : 'Load more'}
                        </button>
                        {canOfferServerSearch && (
                            <button
                                type="button"
                                className="ea-btn ea-btn--sm"
                                disabled={listBusy}
                                onClick={() => runServerFilenameSearch(searchQuery)}
                            >
                                Search bucket
                            </button>
                        )}
                    </div>
                )}
            </div>
        </section>
    );
}

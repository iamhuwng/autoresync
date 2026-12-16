import type { ExternalAudioFile } from '@/services/externalAudioClient';

export interface AudioFolderEntry {
    /** Folder path relative to the active server prefix, always ending with '/'. */
    readonly path: string;
    /** Display label (may compact single-child folder chains like "Cam14 / TEST 2"). */
    readonly label: string;
    /** Total audio files nested anywhere under this folder. */
    readonly fileCount: number;
}

export interface AudioFileEntry {
    readonly file: ExternalAudioFile;
    /** Relative key after stripping the active server prefix. */
    readonly relativeKey: string;
    /** Basename only (e.g. "C14T2S1.mp3"). */
    readonly filename: string;
    /** Directory path relative to server prefix without trailing slash (e.g. "Cam14/TEST 2"), or "". */
    readonly folderPath: string;
    /** Exact directory prefix before basename in objectKey (including trailing '/'), or "". */
    readonly keyDirectoryPrefix: string;
    /** Uppercase short format tag when present (e.g. "MP3", "WAV"), or "". */
    readonly formatTag: string;
}

export interface AudioBreadcrumbSegment {
    readonly label: string;
    /** Relative folder path ending in '/' (or '' for root). */
    readonly path: string;
}

const naturalCollator = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: 'base',
});

export function formatAudioSize(bytes: number): string {
    if (bytes < 1024 * 1024) {
        return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatAudioDate(timestamp: number): string {
    return new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
    }).format(timestamp);
}

export function formatAudioCompactDate(timestamp: number): string {
    return new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium',
    }).format(timestamp);
}

export function normalizeFolderPath(value: string): string {
    const trimmed = value.trim().replace(/^\/+/, '');
    if (!trimmed) return '';
    return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
}

export function extractFileExtension(filename: string): string {
    const dot = filename.lastIndexOf('.');
    if (dot <= 0 || dot >= filename.length - 1) return '';
    const ext = filename.slice(dot + 1).trim();
    if (ext.length > 5 || !/^[a-z0-9]+$/iu.test(ext)) return '';
    return ext.toUpperCase();
}

export function toAudioFileEntry(file: ExternalAudioFile, basePrefix: string): AudioFileEntry {
    const normalizedBase = basePrefix && file.objectKey.startsWith(basePrefix) ? basePrefix : '';
    const relativeKey = normalizedBase ? file.objectKey.slice(normalizedBase.length) : file.objectKey;
    const lastKeySlash = file.objectKey.lastIndexOf('/');
    const filename = lastKeySlash >= 0 ? file.objectKey.slice(lastKeySlash + 1) : file.objectKey;
    const keyDirectoryPrefix = lastKeySlash >= 0 ? file.objectKey.slice(0, lastKeySlash + 1) : '';

    const lastRelSlash = relativeKey.lastIndexOf('/');
    const folderPath = lastRelSlash >= 0 ? relativeKey.slice(0, lastRelSlash) : '';

    return {
        file,
        relativeKey,
        filename: filename || file.objectKey,
        folderPath,
        keyDirectoryPrefix,
        formatTag: extractFileExtension(filename || file.objectKey),
    };
}

export function hasNestedFolders(entries: readonly AudioFileEntry[]): boolean {
    return entries.some((entry) => entry.folderPath.length > 0);
}

export function buildBreadcrumbs(activeFolder: string, rootLabel = 'All files'): AudioBreadcrumbSegment[] {
    const segments: AudioBreadcrumbSegment[] = [{ label: rootLabel, path: '' }];
    const normalized = activeFolder.replace(/^\/+|\/+$/g, '');
    if (!normalized) return segments;

    const parts = normalized.split('/').filter(Boolean);
    let cumulative = '';
    for (const part of parts) {
        cumulative = `${cumulative}${part}/`;
        segments.push({ label: part, path: cumulative });
    }
    return segments;
}

export function filterAudioEntries(entries: readonly AudioFileEntry[], rawQuery: string): AudioFileEntry[] {
    const tokens = rawQuery
        .trim()
        .toLowerCase()
        .split(/\s+/u)
        .filter(Boolean);
    if (tokens.length === 0) {
        return [...entries].sort((a, b) => naturalCollator.compare(a.relativeKey, b.relativeKey));
    }

    return entries
        .filter((entry) => {
            const haystack = `${entry.filename} ${entry.folderPath} ${entry.file.objectKey}`.toLowerCase();
            return tokens.every((token) => haystack.includes(token));
        })
        .sort((a, b) => {
            const aStarts = a.filename.toLowerCase().startsWith(tokens[0]);
            const bStarts = b.filename.toLowerCase().startsWith(tokens[0]);
            if (aStarts !== bStarts) return aStarts ? -1 : 1;
            return naturalCollator.compare(a.relativeKey, b.relativeKey);
        });
}

/**
 * Derives immediate subfolders (with single-child folder chain compaction) and direct files
 * inside `activeFolder` from already-loaded B2 entries.
 */
export function buildFolderView(
    entries: readonly AudioFileEntry[],
    activeFolder: string,
): { folders: AudioFolderEntry[]; files: AudioFileEntry[] } {
    const scope = activeFolder ? normalizeFolderPath(activeFolder) : '';
    const directFiles: AudioFileEntry[] = [];
    const childBuckets = new Map<string, AudioFileEntry[]>();

    for (const entry of entries) {
        if (scope && !entry.relativeKey.startsWith(scope)) continue;
        const remainder = scope ? entry.relativeKey.slice(scope.length) : entry.relativeKey;
        const slashIdx = remainder.indexOf('/');
        if (slashIdx < 0) {
            directFiles.push(entry);
            continue;
        }
        const firstSegment = remainder.slice(0, slashIdx);
        const list = childBuckets.get(firstSegment) ?? [];
        list.push(entry);
        childBuckets.set(firstSegment, list);
    }

    const folders: AudioFolderEntry[] = [];
    for (const [segment, bucketEntries] of childBuckets.entries()) {
        const chain: string[] = [segment];
        let currentPrefix = `${scope}${segment}/`;

        // Compact single-child empty intermediate folders (e.g. "Cam14 / TEST 2")
        // so teachers reach recordings in one click instead of two.
        while (true) {
            let hasDirectFile = false;
            const nextSegments = new Set<string>();
            for (const item of bucketEntries) {
                const rest = item.relativeKey.slice(currentPrefix.length);
                const nextSlash = rest.indexOf('/');
                if (nextSlash < 0) {
                    hasDirectFile = true;
                    break;
                }
                nextSegments.add(rest.slice(0, nextSlash));
                if (nextSegments.size > 1) break;
            }
            if (hasDirectFile || nextSegments.size !== 1) break;
            const [onlyChild] = nextSegments;
            chain.push(onlyChild);
            currentPrefix = `${currentPrefix}${onlyChild}/`;
        }

        folders.push({
            path: currentPrefix,
            label: chain.join(' / '),
            fileCount: bucketEntries.length,
        });
    }

    folders.sort((a, b) => naturalCollator.compare(a.label, b.label));
    directFiles.sort((a, b) => naturalCollator.compare(a.filename, b.filename));

    return { folders, files: directFiles };
}

export function formatFolderTrail(folderPath: string): string {
    return folderPath
        .split('/')
        .filter(Boolean)
        .join(' / ');
}

export function isValidServerFilenamePrefix(value: string): boolean {
    const trimmed = value.trim();
    return trimmed.length > 0 && trimmed.length <= 255 && !/[\/\\\u0000-\u001f\u007f]/u.test(trimmed);
}

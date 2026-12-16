import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createExternalAudioClient, type ExternalAudioConnection, type ExternalAudioFile } from '@/services/externalAudioClient';
import { ExternalAudioPicker } from './ExternalAudioPicker';

const toastError = vi.hoisted(() => vi.fn());
vi.mock('@/components/modern/ToastNotification', () => ({ toast: { error: toastError } }));

const baseConnection: ExternalAudioConnection = {
    id: 'connection-1',
    prefix: '',
    bucketName: 'bucket',
    state: 'active',
    health: 'healthy',
    checkedAt: 100,
};

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

describe('ExternalAudioPicker', () => {
    it('selects a file row on click, verifies exact version via inspect, and skips preview fetches in the modal', async () => {
        const file: ExternalAudioFile = {
            objectKey: 'teacher/dialogue.wav',
            providerVersionId: 'selected-version',
            contentType: 'audio/wav',
            sizeBytes: 32000,
        };
        const fetchImpl = vi.fn<typeof fetch>()
            .mockResolvedValueOnce(Response.json({ files: [file], nextCursor: null }))
            .mockResolvedValueOnce(Response.json(file));
        const client = createExternalAudioClient('http://localhost:8787', async () => 'id-token', fetchImpl);
        const inspect = vi.fn();
        const track = vi.fn();

        render(
            <ExternalAudioPicker
                client={client}
                connection={{ ...baseConnection, prefix: 'teacher/' }}
                onInspect={inspect}
                track={track}
            />,
        );

        const card = await screen.findByRole('button', { name: /teacher\/dialogue\.wav/i });
        fireEvent.click(card);

        await waitFor(() => expect(inspect.mock.calls).toEqual([[null], [file]]));
        expect(card).toHaveAttribute('aria-pressed', 'true');
        expect(card).toHaveClass('is-selected');
        expect(track.mock.calls).toEqual([['externalAudioInspect']]);
        expect(fetchImpl).toHaveBeenCalledTimes(2);
        expect(screen.queryByLabelText('Audio preview')).not.toBeInTheDocument();
    });

    it('groups nested B2 keys into compacted folders with breadcrumbs and instant cross-folder filtering', async () => {
        const files: ExternalAudioFile[] = [
            { objectKey: 'C14T1S2.mp3', providerVersionId: 'v1', contentType: 'audio/mpeg', sizeBytes: 3_100_000 },
            { objectKey: 'Cam14/TEST 2/C14T2S1.mp3', providerVersionId: 'v2', contentType: 'audio/mpeg', sizeBytes: 3_600_000 },
            { objectKey: 'Cam14/TEST 2/C14T2S2.mp3', providerVersionId: 'v3', contentType: 'audio/mpeg', sizeBytes: 3_400_000 },
            { objectKey: 'Track_01.mp3', providerVersionId: 'v4', contentType: 'audio/mpeg', sizeBytes: 4_700_000 },
        ];
        const fetchImpl = vi.fn<typeof fetch>()
            .mockResolvedValueOnce(Response.json({ files, nextCursor: null }));
        const client = createExternalAudioClient('http://localhost:8787', async () => 'id-token', fetchImpl);

        render(<ExternalAudioPicker client={client} connection={baseConnection} track={vi.fn()} />);

        // Single-child chain Cam14 -> TEST 2 compacts into a single 1-click folder row
        const folderRow = await screen.findByRole('button', { name: /Cam14 \/ TEST 2/i });
        expect(screen.getByRole('button', { name: /C14T1S2\.mp3/i })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /C14T2S1\.mp3/i })).not.toBeInTheDocument();

        // Enter folder and inspect breadcrumb trail
        fireEvent.click(folderRow);
        expect(await screen.findByRole('button', { name: /C14T2S1\.mp3/i })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Track_01\.mp3/i })).not.toBeInTheDocument();

        const nav = screen.getByRole('navigation', { name: 'Folder path' });
        expect(within(nav).getByText('TEST 2')).toHaveAttribute('aria-current', 'location');

        // Navigate back to root via breadcrumb
        fireEvent.click(within(nav).getByRole('button', { name: 'All files' }));
        expect(await screen.findByRole('button', { name: /Track_01\.mp3/i })).toBeInTheDocument();

        // Instant multi-token client filter searches across folders without hitting the server again
        const search = screen.getByLabelText('Search audio files');
        fireEvent.change(search, { target: { value: 'cam14 s2' } });
        expect(screen.getByRole('button', { name: /C14T2S2\.mp3/i })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /C14T2S1\.mp3/i })).not.toBeInTheDocument();
        expect(fetchImpl).toHaveBeenCalledTimes(1);

        // Escape clears the active search filter instead of bubbling
        const escapeBubbleSpy = vi.fn();
        search.parentElement?.addEventListener('keydown', escapeBubbleSpy);
        fireEvent.keyDown(search, { key: 'Escape' });
        expect(search).toHaveValue('');
        expect(escapeBubbleSpy).not.toHaveBeenCalled();

        // Flat "All" toggle shows every file at once
        fireEvent.click(screen.getByRole('button', { name: 'All' }));
        expect(screen.getByRole('button', { name: /C14T2S1\.mp3/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Track_01\.mp3/i })).toBeInTheDocument();
    });

    it('reports inspect verification errors inline and clears selection', async () => {
        const file: ExternalAudioFile = {
            objectKey: 'Cam14/TEST 2/C14T2S1.mp3',
            providerVersionId: 'ver-stale',
            contentType: 'audio/mpeg',
            sizeBytes: 3_600_000,
        };
        const fetchImpl = vi.fn<typeof fetch>()
            .mockResolvedValueOnce(Response.json({ files: [file], nextCursor: null }))
            .mockResolvedValueOnce(Response.json({ error: 'object_changed' }, { status: 409 }));
        const client = createExternalAudioClient('http://localhost:8787', async () => 'id-token', fetchImpl);
        const inspect = vi.fn();

        render(<ExternalAudioPicker client={client} connection={baseConnection} onInspect={inspect} track={vi.fn()} />);

        fireEvent.click(await screen.findByRole('button', { name: /Cam14 \/ TEST 2/i }));
        const row = await screen.findByRole('button', { name: /C14T2S1\.mp3/i });
        fireEvent.click(row);

        expect(await screen.findByRole('alert')).toHaveTextContent(/exact file version changed/i);
        expect(row).toHaveAttribute('aria-pressed', 'false');
        expect(inspect.mock.calls).toEqual([[null]]);
        expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/exact file version changed/i));
    });

    it('supports server path browsing with trailing-slash normalization and IME-safe Enter handling', async () => {
        const firstFile: ExternalAudioFile = {
            objectKey: 'Track_01.mp3',
            providerVersionId: 'v1',
            contentType: 'audio/mpeg',
            sizeBytes: 1_500_000,
        };
        const secondFile: ExternalAudioFile = {
            objectKey: 'Cam14/C14T1S1.mp3',
            providerVersionId: 'v2',
            contentType: 'audio/mpeg',
            sizeBytes: 2_500_000,
        };
        const fetchImpl = vi.fn<typeof fetch>()
            .mockResolvedValueOnce(Response.json({ files: [firstFile], nextCursor: 'next-page-token' }))
            .mockResolvedValueOnce(Response.json({ files: [secondFile], nextCursor: null }));
        const client = createExternalAudioClient('http://localhost:8787', async () => 'id-token', fetchImpl);
        const track = vi.fn();

        render(<ExternalAudioPicker client={client} connection={baseConnection} track={track} />);
        await screen.findByRole('button', { name: /Track_01\.mp3/i });

        // IME composing Enter on search with zero local matches must NOT trigger server search
        const search = screen.getByLabelText('Search audio files');
        fireEvent.change(search, { target: { value: 'missing' } });
        fireEvent.keyDown(search, { key: 'Enter', keyCode: 229 });
        expect(fetchImpl).toHaveBeenCalledTimes(1);

        // Open Path drawer and submit prefix without trailing slash -> normalized to 'Cam14/'
        fireEvent.click(screen.getByRole('button', { name: 'Path' }));
        fireEvent.change(screen.getByLabelText('Folder prefix'), { target: { value: 'Cam14' } });
        fireEvent.click(screen.getByRole('button', { name: 'Browse' }));

        expect(await screen.findByRole('button', { name: /C14T1S1\.mp3/i })).toBeInTheDocument();
        expect(track).toHaveBeenCalledWith('externalAudioBrowse');

        const secondCallBody = JSON.parse(String(fetchImpl.mock.calls[1][1]?.body));
        expect(secondCallBody.prefix).toBe('Cam14/');
    });

    it('preserves active verified selection when loading more files', async () => {
        const file1: ExternalAudioFile = {
            objectKey: 'Track_01.mp3',
            providerVersionId: 'v1',
            contentType: 'audio/mpeg',
            sizeBytes: 1_200_000,
        };
        const file2: ExternalAudioFile = {
            objectKey: 'Track_02.mp3',
            providerVersionId: 'v2',
            contentType: 'audio/mpeg',
            sizeBytes: 1_800_000,
        };
        const fetchImpl = vi.fn<typeof fetch>()
            .mockResolvedValueOnce(Response.json({ files: [file1], nextCursor: 'Track_02.mp3' }))
            .mockResolvedValueOnce(Response.json(file1))
            .mockResolvedValueOnce(Response.json({ files: [file2], nextCursor: null }));
        const client = createExternalAudioClient('http://localhost:8787', async () => 'id-token', fetchImpl);
        const inspect = vi.fn();

        render(<ExternalAudioPicker client={client} connection={baseConnection} onInspect={inspect} track={vi.fn()} />);

        const row1 = await screen.findByRole('button', { name: /Track_01\.mp3/i });
        fireEvent.click(row1);
        await waitFor(() => expect(inspect).toHaveBeenLastCalledWith(file1));

        fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
        expect(await screen.findByRole('button', { name: /Track_02\.mp3/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Track_01\.mp3/i })).toHaveAttribute('aria-pressed', 'true');
    });
});

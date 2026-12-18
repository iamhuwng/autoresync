import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildRoute } from '@/constants/routes';
import { DraftAudioChooser } from './DraftAudioChooser';

const mocks = vi.hoisted(() => ({
    user: { uid: 'teacher-1', getIdToken: vi.fn(async () => 'fixture-token') },
    profile: { uid: 'teacher-1', role: 'teacher' } as { uid: string; role: string } | null,
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
    toastInfo: vi.fn(),
}));

let latestLocation: { pathname: string; state: unknown } | null = null;

function LocationObserver() {
    const location = useLocation();
    latestLocation = { pathname: location.pathname, state: location.state };
    return null;
}

function renderWithRouter(ui: React.ReactElement) {
    const result = render(
        <MemoryRouter initialEntries={['/lobby']}>
            {ui}
            <LocationObserver />
        </MemoryRouter>,
    );
    return {
        ...result,
        rerender: (nextUi: React.ReactElement) => result.rerender(
            <MemoryRouter initialEntries={['/lobby']}>
                {nextUi}
                <LocationObserver />
            </MemoryRouter>,
        ),
    };
}

vi.mock('@/contexts/AuthContext', () => ({
    useAuth: () => ({ user: mocks.user, profile: mocks.profile }),
}));
vi.mock('@/components/modern', async () => {
    const actual = await vi.importActual<typeof import('@/components/modern')>('@/components/modern');
    return {
        ...actual,
        toast: {
            success: mocks.toastSuccess,
            error: mocks.toastError,
            info: mocks.toastInfo,
            warning: vi.fn(),
        },
    };
});
vi.mock('@/components/modern/ToastNotification', () => ({
    useDialogToastTarget: vi.fn(),
    toast: {
        success: mocks.toastSuccess,
        error: mocks.toastError,
        info: mocks.toastInfo,
        warning: vi.fn(),
    },
}));

describe('DraftAudioChooser', () => {
    beforeEach(() => {
        latestLocation = null;
        vi.stubEnv('DEV', true);
        vi.stubEnv('VITE_EXTERNAL_AUDIO_LOCAL_QA', 'enabled');
        vi.stubEnv('VITE_EXTERNAL_AUDIO_AUTHORING_LOCAL_QA', 'enabled');
        vi.stubEnv('VITE_FIREBASE_LOCAL_ONLY', 'true');
        vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'demo-luyentap-local');
        vi.stubEnv('VITE_R2_UPLOAD_WORKER_URL', 'http://localhost:8787');
        vi.stubGlobal('location', new URL('http://localhost:5173/lobby'));
        HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
            this.setAttribute('open', '');
        });
        HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
            this.removeAttribute('open');
            this.dispatchEvent(new Event('close'));
        });
    });

    afterEach(() => {
        cleanup();
        mocks.profile = { uid: 'teacher-1', role: 'teacher' };
        vi.clearAllMocks();
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
    });

    it('shows the no-active-account warning modal without credential inputs and routes to Profile storage settings', async () => {
        const track = vi.fn();
        vi.stubGlobal('fetch', vi.fn(async () => Response.json({
            generation: 0,
            activeConnectionId: null,
            connections: [],
        })));

        renderWithRouter(
            <DraftAudioChooser
                testType="ielts-listening"
                draftId="draft-1"
                sectionId="1"
                onChange={vi.fn()}
                track={track}
            />,
        );

        const trigger = screen.getByRole('button', { name: 'Choose external audio' });
        fireEvent.click(trigger);

        expect(await screen.findByTestId('no-active-b2-modal')).toBeInTheDocument();
        expect(screen.getByText(/Connect a private Backblaze B2 bucket in Profile/i)).toBeInTheDocument();
        expect(screen.queryByText(/listBuckets|listFiles|readFiles/i)).not.toBeInTheDocument();
        expect(screen.queryByLabelText(/Application key/i)).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(document.activeElement).toBe(trigger));

        fireEvent.click(trigger);
        expect(await screen.findByTestId('no-active-b2-modal')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Open Profile storage settings' }));

        expect(track).toHaveBeenCalledWith('externalAudioOpenProfileFromAuthoring');
        expect(mocks.toastInfo).toHaveBeenCalledWith('Opening External audio storage in Profile.');
        expect(latestLocation).toEqual({
            pathname: buildRoute('PROFILE'),
            state: { section: 'external-audio' },
        });
    });

    it('lets teachers switch between retained B2 accounts directly in the chooser without re-entering credentials', async () => {
        const track = vi.fn();
        const connA = { id: '11111111-1111-4111-8111-111111111111', label: 'Account A', state: 'archived', bucketName: 'bucket-a', prefix: '', health: 'healthy', checkedAt: 1000 };
        const connB = { id: '22222222-2222-4222-8222-222222222222', label: 'Account B', state: 'active', bucketName: 'bucket-b', prefix: '', health: 'healthy', checkedAt: 2000 };
        const fetchMock = vi.fn(async (url: string) => {
            if (url.endsWith('/external-audio/connections')) {
                return Response.json({ generation: 2, activeConnectionId: connB.id, connections: [connA, connB] });
            }
            if (url.endsWith('/external-audio/select')) {
                return Response.json({
                    generation: 3,
                    activeConnectionId: connA.id,
                    connections: [{ ...connA, state: 'active' }, { ...connB, state: 'archived' }],
                });
            }
            if (url.endsWith('/external-audio/list')) {
                return Response.json({ files: [], nextCursor: null });
            }
            return Response.json({ error: 'unexpected' }, { status: 400 });
        });
        vi.stubGlobal('fetch', fetchMock);

        renderWithRouter(
            <DraftAudioChooser
                testType="thcs-thpt"
                draftId="draft-thcs"
                sectionId="sec-1"
                onChange={vi.fn()}
                track={track}
            />,
        );

        fireEvent.click(screen.getByRole('button', { name: 'Choose external audio' }));
        const selector = await screen.findByLabelText('Authoring account');
        expect(selector).toHaveValue(connB.id);

        fireEvent.change(selector, { target: { value: connA.id } });
        await waitFor(() => expect(selector).toHaveValue(connA.id));
        expect(track).toHaveBeenCalledWith('externalAudioSelectAccount');
        expect(mocks.toastSuccess).toHaveBeenCalledWith(expect.stringContaining('Account A'));
    });

    it('lets teachers select a file row without modal preview, attach it, and auto-loads draft audio preview without crossOrigin', async () => {
        const track = vi.fn();
        const connA = { id: '11111111-1111-4111-8111-111111111111', label: 'Account A', state: 'active', bucketName: 'bucket-a', prefix: '', health: 'healthy', checkedAt: 1000 };
        const file = { objectKey: 'section1.mp3', providerVersionId: 'ver-1', contentType: 'audio/mpeg', sizeBytes: 42000 };
        const previewUrl = 'https://s3.us-east-005.backblazeb2.com/bucket-a/section1.mp3?versionId=ver-1&X-Amz-Signature=ok';
        const attached = { assetId: '33333333-3333-4333-8333-333333333333', scope: 'section' as const };
        const calledUrls: string[] = [];
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            calledUrls.push(url);
            if (url.endsWith('/external-audio/connections')) {
                return Response.json({ generation: 1, activeConnectionId: connA.id, connections: [connA] });
            }
            if (url.endsWith('/external-audio/list')) {
                return Response.json({ files: [file], nextCursor: null });
            }
            if (url.endsWith('/external-audio/inspect')) {
                return Response.json(file);
            }
            if (url.endsWith('/external-audio/attach-draft')) {
                return Response.json(attached);
            }
            if (url.endsWith('/external-audio/draft-recording')) {
                return Response.json({ filename: 'section1.mp3', lastModifiedAt: 1000 });
            }
            if (url.endsWith('/external-audio/preview-draft')) {
                return Response.json({ url: previewUrl, expiresAt: Date.now() + 120_000 });
            }
            return Response.json({ error: 'unexpected' }, { status: 400 });
        }));

        const onChange = vi.fn();
        const { rerender } = renderWithRouter(
            <DraftAudioChooser
                testType="ielts-listening"
                draftId="draft-1"
                sectionId="1"
                onChange={onChange}
                track={track}
            />,
        );

        fireEvent.click(screen.getByRole('button', { name: 'Choose external audio' }));
        const card = await screen.findByRole('button', { name: /section1\.mp3/i });
        const attachBtn = screen.getByRole('button', { name: 'Attach audio' });
        expect(attachBtn).toBeDisabled();

        fireEvent.click(card);
        await waitFor(() => expect(attachBtn).toBeEnabled());
        expect(screen.queryByLabelText('Audio preview')).not.toBeInTheDocument();
        expect(calledUrls).not.toContainEqual(expect.stringContaining('/external-audio/preview'));

        fireEvent.click(attachBtn);
        await waitFor(() => expect(onChange).toHaveBeenCalledWith(attached));

        rerender(
            <DraftAudioChooser
                testType="ielts-listening"
                draftId="draft-1"
                sectionId="1"
                value={attached}
                onChange={onChange}
                track={track}
            />,
        );

        const draftPlayer = await screen.findByLabelText('Draft audio preview');
        expect(draftPlayer).toHaveAttribute('src', previewUrl);
        expect(draftPlayer).not.toHaveAttribute('crossorigin');
    });

    it('never renders in student UI', () => {
        mocks.profile = { uid: 'student-1', role: 'student' };
        const { container } = renderWithRouter(
            <DraftAudioChooser
                testType="ielts-listening"
                draftId="draft-1"
                sectionId="1"
                onChange={vi.fn()}
                track={vi.fn()}
            />,
        );
        expect(container).toBeEmptyDOMElement();
    });

    it('preserves default inline preview fetches when hideInlinePlayer is omitted or false (THCS & classic parity)', async () => {
        const attached = { assetId: '44444444-4444-4444-8444-444444444444', scope: 'section' as const };
        const previewUrl = 'https://s3.us-east-005.backblazeb2.com/bucket-a/thcs-sec1.mp3?versionId=ver-1&X-Amz-Signature=ok';
        const fetchMock = vi.fn(async (url: string) => {
            if (url.endsWith('/external-audio/draft-recording')) {
                return Response.json({ filename: 'thcs-sec1.mp3', lastModifiedAt: 1000 });
            }
            if (url.endsWith('/external-audio/preview-draft')) {
                return Response.json({ url: previewUrl, expiresAt: Date.now() + 120_000 });
            }
            return Response.json({ error: 'unexpected' }, { status: 400 });
        });
        vi.stubGlobal('fetch', fetchMock);

        renderWithRouter(
            <DraftAudioChooser
                testType="thcs-thpt"
                draftId="draft-thcs-2"
                sectionId="sec-1"
                value={attached}
                hideInlinePlayer={false}
                onChange={vi.fn()}
                track={vi.fn()}
            />,
        );

        const player = await screen.findByLabelText('Draft audio preview');
        expect(player).toHaveAttribute('src', previewUrl);
        expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/external-audio/draft-recording'), expect.anything());
        expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/external-audio/preview-draft'), expect.anything());
    });

    it('skips draft-recording and preview-draft fetches when hideInlinePlayer is true while opening via openTriggerToken and calling onChange', async () => {
        const track = vi.fn();
        const connA = { id: '11111111-1111-4111-8111-111111111111', label: 'Account A', state: 'active', bucketName: 'bucket-a', prefix: '', health: 'healthy', checkedAt: 1000 };
        const file = { objectKey: 'part2.mp3', providerVersionId: 'ver-2', contentType: 'audio/mpeg', sizeBytes: 51200 };
        const existing = { assetId: '55555555-5555-4555-8555-555555555555', scope: 'section' as const };
        const attached = { assetId: '66666666-6666-4666-8666-666666666666', scope: 'section' as const };
        const calledUrls: string[] = [];

        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            calledUrls.push(url);
            if (url.endsWith('/external-audio/connections')) {
                return Response.json({ generation: 1, activeConnectionId: connA.id, connections: [connA] });
            }
            if (url.endsWith('/external-audio/list')) {
                return Response.json({ files: [file], nextCursor: null });
            }
            if (url.endsWith('/external-audio/inspect')) {
                return Response.json(file);
            }
            if (url.endsWith('/external-audio/attach-draft')) {
                return Response.json(attached);
            }
            return Response.json({ error: 'unexpected' }, { status: 400 });
        }));

        const onChange = vi.fn();
        const { rerender } = renderWithRouter(
            <DraftAudioChooser
                testType="ielts-listening"
                draftId="draft-1"
                sectionId="part-2"
                value={existing}
                hideInlinePlayer
                openTriggerToken={0}
                onChange={onChange}
                track={track}
            />,
        );

        expect(screen.queryByLabelText('Draft audio preview')).not.toBeInTheDocument();
        expect(screen.queryByText(/Choose external audio|Replace audio/i)).not.toBeInTheDocument();
        expect(calledUrls).not.toContainEqual(expect.stringContaining('/external-audio/draft-recording'));
        expect(calledUrls).not.toContainEqual(expect.stringContaining('/external-audio/preview-draft'));

        rerender(
            <DraftAudioChooser
                testType="ielts-listening"
                draftId="draft-1"
                sectionId="part-2"
                value={existing}
                hideInlinePlayer
                openTriggerToken={1}
                onChange={onChange}
                track={track}
            />,
        );

        const card = await screen.findByRole('button', { name: /part2\.mp3/i });
        const replaceBtn = screen.getByRole('button', { name: 'Replace audio' });
        fireEvent.click(card);
        await waitFor(() => expect(replaceBtn).toBeEnabled());
        fireEvent.click(replaceBtn);

        await waitFor(() => expect(onChange).toHaveBeenCalledWith(attached));
        expect(calledUrls).not.toContainEqual(expect.stringContaining('/external-audio/draft-recording'));
        expect(calledUrls).not.toContainEqual(expect.stringContaining('/external-audio/preview-draft'));

        // Switching Parts (sectionId changes) with retained openTriggerToken=1 must NOT reopen the dialog
        (HTMLDialogElement.prototype.showModal as ReturnType<typeof vi.fn>).mockClear();
        rerender(
            <DraftAudioChooser
                testType="ielts-listening"
                draftId="draft-1"
                sectionId="part-3"
                value={undefined}
                hideInlinePlayer
                openTriggerToken={1}
                onChange={onChange}
                track={track}
            />,
        );
        expect(HTMLDialogElement.prototype.showModal).not.toHaveBeenCalled();
    });

    it('uses level-1 heading, declarative closedby="any", and pointer outside-rect light-dismiss fallback', async () => {
        const connA = {
            id: '11111111-1111-4111-8111-111111111111',
            label: 'Account A',
            state: 'active',
            bucketName: 'bucket-a',
            prefix: '',
            health: 'healthy',
            checkedAt: 1000,
        };
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            if (url.endsWith('/external-audio/connections')) {
                return Response.json({ generation: 1, activeConnectionId: connA.id, connections: [connA] });
            }
            if (url.endsWith('/external-audio/list')) {
                return Response.json({ files: [], nextCursor: null });
            }
            return Response.json({ error: 'unexpected' }, { status: 400 });
        }));

        renderWithRouter(
            <DraftAudioChooser
                testType="ielts-listening"
                draftId="draft-1"
                sectionId="1"
                onChange={vi.fn()}
                track={vi.fn()}
            />,
        );

        fireEvent.click(screen.getByRole('button', { name: 'Choose external audio' }));
        const heading = await screen.findByRole('heading', { level: 1, name: 'Choose audio' });
        const dialog = heading.closest('dialog') as HTMLDialogElement;
        await waitFor(() => expect(dialog).toHaveAttribute('closedby', 'any'));

        vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue({
            left: 100,
            right: 700,
            top: 80,
            bottom: 600,
            width: 600,
            height: 520,
            x: 100,
            y: 80,
            toJSON: () => ({}),
        });

        // A selection drag starting inside and ending outside must NOT dismiss
        fireEvent.pointerDown(dialog, { clientX: 250, clientY: 200 });
        fireEvent.pointerUp(dialog, { clientX: 20, clientY: 20 });
        expect(dialog).toHaveAttribute('open');

        // Pressing and releasing outside on the backdrop closes the dialog
        fireEvent.pointerDown(dialog, { clientX: 20, clientY: 20 });
        fireEvent.pointerUp(dialog, { clientX: 20, clientY: 20 });
        await waitFor(() => expect(dialog).not.toHaveAttribute('open'));
    });

    it('shows Switching… (not Attaching…) on the primary button while switching accounts', async () => {
        const connA = { id: '11111111-1111-4111-8111-111111111111', label: 'Account A', state: 'archived', bucketName: 'bucket-a', prefix: '', health: 'healthy', checkedAt: 1000 };
        const connB = { id: '22222222-2222-4222-8222-222222222222', label: 'Account B', state: 'active', bucketName: 'bucket-b', prefix: '', health: 'healthy', checkedAt: 2000 };
        let resolveSelect!: (response: Response) => void;
        vi.stubGlobal('fetch', vi.fn((url: string) => {
            if (url.endsWith('/external-audio/connections')) {
                return Promise.resolve(Response.json({ generation: 2, activeConnectionId: connB.id, connections: [connA, connB] }));
            }
            if (url.endsWith('/external-audio/select')) {
                return new Promise<Response>((resolve) => {
                    resolveSelect = resolve;
                });
            }
            if (url.endsWith('/external-audio/list')) {
                return Promise.resolve(Response.json({ files: [], nextCursor: null }));
            }
            return Promise.resolve(Response.json({ error: 'unexpected' }, { status: 400 }));
        }));

        renderWithRouter(
            <DraftAudioChooser
                testType="ielts-listening"
                draftId="draft-1"
                sectionId="1"
                onChange={vi.fn()}
                track={vi.fn()}
            />,
        );

        fireEvent.click(screen.getByRole('button', { name: 'Choose external audio' }));
        const selector = await screen.findByLabelText('Authoring account');

        fireEvent.change(selector, { target: { value: connA.id } });

        await waitFor(() => {
            expect(screen.getByRole('button', { name: 'Switching…' })).toBeDisabled();
        });
        expect(screen.queryByRole('button', { name: 'Attaching…' })).not.toBeInTheDocument();

        resolveSelect(Response.json({
            generation: 3,
            activeConnectionId: connA.id,
            connections: [{ ...connA, state: 'active' }, { ...connB, state: 'archived' }],
        }));

        await waitFor(() => {
            expect(screen.getByRole('button', { name: 'Attach audio' })).toBeInTheDocument();
        });
    });

    it('lets Cancel abort an in-flight attachDraft, closes the dialog, resets busy state on reopen, and never invokes onChange', async () => {
        const connA = { id: '11111111-1111-4111-8111-111111111111', label: 'Account A', state: 'active', bucketName: 'bucket-a', prefix: '', health: 'healthy', checkedAt: 1000 };
        const file = { objectKey: 'section1.mp3', providerVersionId: 'ver-1', contentType: 'audio/mpeg', sizeBytes: 42000 };
        const attached = { assetId: '33333333-3333-4333-8333-333333333333', scope: 'section' as const };
        let attachSignal: AbortSignal | undefined;
        let resolveAttach!: (response: Response) => void;

        vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
            if (url.endsWith('/external-audio/connections')) {
                return Promise.resolve(Response.json({ generation: 1, activeConnectionId: connA.id, connections: [connA] }));
            }
            if (url.endsWith('/external-audio/list')) {
                return Promise.resolve(Response.json({ files: [file], nextCursor: null }));
            }
            if (url.endsWith('/external-audio/inspect')) {
                return Promise.resolve(Response.json(file));
            }
            if (url.endsWith('/external-audio/attach-draft')) {
                attachSignal = init?.signal ?? undefined;
                return new Promise<Response>((resolve) => {
                    resolveAttach = resolve;
                });
            }
            return Promise.resolve(Response.json({ error: 'unexpected' }, { status: 400 }));
        }));

        const onChange = vi.fn();
        renderWithRouter(
            <DraftAudioChooser
                testType="ielts-listening"
                draftId="draft-1"
                sectionId="1"
                onChange={onChange}
                track={vi.fn()}
            />,
        );

        const trigger = screen.getByRole('button', { name: 'Choose external audio' });
        fireEvent.click(trigger);
        const card = await screen.findByRole('button', { name: /section1\.mp3/i });
        fireEvent.click(card);
        const attachBtn = screen.getByRole('button', { name: 'Attach audio' });
        await waitFor(() => expect(attachBtn).toBeEnabled());

        fireEvent.click(attachBtn);
        await waitFor(() => {
            expect(screen.getByRole('button', { name: 'Attaching…' })).toBeDisabled();
        });

        const cancelBtn = screen.getByRole('button', { name: 'Cancel' });
        expect(cancelBtn).toBeEnabled();
        fireEvent.click(cancelBtn);

        const dialog = screen.getByRole('heading', { level: 1, name: 'Choose audio', hidden: true }).closest('dialog') as HTMLDialogElement;
        await waitFor(() => expect(dialog).not.toHaveAttribute('open'));
        expect(attachSignal?.aborted).toBe(true);

        // Even if the stale fetch later resolves, onChange and success toast must NOT fire
        resolveAttach(Response.json(attached));
        await Promise.resolve();
        await Promise.resolve();
        expect(onChange).not.toHaveBeenCalled();
        expect(mocks.toastSuccess).not.toHaveBeenCalled();

        // Reopening must show a clean Attach audio button (not stuck on Attaching…)
        fireEvent.click(trigger);
        await screen.findByRole('button', { name: /section1\.mp3/i });
        expect(screen.getByRole('button', { name: 'Attach audio' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Attaching…' })).not.toBeInTheDocument();
    });

    it('clears Attaching… and shows an error alert when attachDraft or onEnsureDraft rejects so the user can retry or cancel', async () => {
        const connA = { id: '11111111-1111-4111-8111-111111111111', label: 'Account A', state: 'active', bucketName: 'bucket-a', prefix: '', health: 'healthy', checkedAt: 1000 };
        const file = { objectKey: 'section2.mp3', providerVersionId: 'ver-2', contentType: 'audio/mpeg', sizeBytes: 51200 };

        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            if (url.endsWith('/external-audio/connections')) {
                return Response.json({ generation: 1, activeConnectionId: connA.id, connections: [connA] });
            }
            if (url.endsWith('/external-audio/list')) {
                return Response.json({ files: [file], nextCursor: null });
            }
            if (url.endsWith('/external-audio/inspect')) {
                return Response.json(file);
            }
            if (url.endsWith('/external-audio/attach-draft')) {
                return Response.json({ error: 'provider_unavailable' }, { status: 503 });
            }
            return Response.json({ error: 'unexpected' }, { status: 400 });
        }));

        const onEnsureDraft = vi.fn().mockRejectedValueOnce(new Error('Draft save failed')).mockResolvedValueOnce('draft-1');
        const onChange = vi.fn();

        renderWithRouter(
            <DraftAudioChooser
                testType="ielts-listening"
                draftId={null}
                sectionId="2"
                onEnsureDraft={onEnsureDraft}
                onChange={onChange}
                track={vi.fn()}
            />,
        );

        fireEvent.click(screen.getByRole('button', { name: 'Choose external audio' }));
        const card = await screen.findByRole('button', { name: /section2\.mp3/i });
        fireEvent.click(card);
        await waitFor(() => expect(screen.getByRole('button', { name: 'Attach audio' })).toBeEnabled());

        // First attempt: onEnsureDraft rejects
        fireEvent.click(screen.getByRole('button', { name: 'Attach audio' }));
        expect(await screen.findByRole('alert')).toHaveTextContent(/unavailable/i);
        expect(screen.getByRole('button', { name: 'Attach audio' })).toBeEnabled();
        expect(onChange).not.toHaveBeenCalled();

        // Second attempt: onEnsureDraft succeeds, attachDraft returns 503 provider_unavailable
        fireEvent.click(screen.getByRole('button', { name: 'Attach audio' }));
        await waitFor(() => {
            expect(screen.getByRole('alert')).toHaveTextContent(/Backblaze is temporarily unavailable/i);
        });
        expect(screen.getByRole('button', { name: 'Attach audio' })).toBeEnabled();
        expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
        expect(onChange).not.toHaveBeenCalled();
    });
});

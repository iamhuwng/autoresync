import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    DEFAULT_R2_UPLOAD_WORKER_URL,
} from './r2UploadClient';
import {
    DEFAULT_R2_PUBLIC_URL,
    LEGACY_R2_PUBLIC_ORIGINS,
    R2_PUBLIC_URL,
    R2StorageService,
    resolveLegacyR2PublicOrigins,
    resolveR2PublicUrl,
    type MoveResult,
    type R2UploadClientContract,
    type UploadOperationKind,
    type UploadResult,
} from './r2Storage';
import {
    resolveListeningUploadSessionEndpoint,
    type ListeningUploadSessionApi,
} from '../features/assessment/listening/storage/listeningUploadSessionApi';

const makeResult = (key: string, isTemp = false): UploadResult => ({
    url: `https://pub.example/${key}`,
    streamUrl: `https://pub.example/${key}`,
    directUrl: `https://pub.example/${key}`,
    fileName: 'asset.bin',
    key,
    isTemp,
});

const makeClient = () => ({
    upload: vi.fn<(file: File, operationKind: UploadOperationKind, onProgress?: (percent: number, bytes: number, total: number) => void) => Promise<UploadResult>>(),
    uploadWithAssetGrant: vi.fn(),
    move: vi.fn<(key: string) => Promise<MoveResult>>(),
    promoteDraftImage: vi.fn<(key: string) => Promise<MoveResult>>(),
}) satisfies R2UploadClientContract;

const makeListeningUploadSessionApi = () => ({
    createSession: vi.fn(),
    issueAsset: vi.fn(),
    probeAsset: vi.fn(),
}) satisfies ListeningUploadSessionApi;

afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
});

describe('R2StorageService compatibility facade', () => {
    it('resolves Listening upload session authority from Worker env only', () => {
        expect(resolveListeningUploadSessionEndpoint({
            VITE_LISTENING_UPLOAD_SESSION_WORKER_URL: 'https://worker.example///',
            VITE_R2_UPLOAD_WORKER_URL: 'https://legacy-worker.example/',
        })).toBe('https://worker.example');
        expect(resolveListeningUploadSessionEndpoint({
            VITE_R2_UPLOAD_WORKER_URL: 'https://legacy-worker.example/',
        })).toBe('https://legacy-worker.example');
        expect(resolveListeningUploadSessionEndpoint({
        })).toBe(DEFAULT_R2_UPLOAD_WORKER_URL);
        expect(resolveListeningUploadSessionEndpoint({
        }, 'teacher.example.com')).toBe(DEFAULT_R2_UPLOAD_WORKER_URL);
    });

    it('delegates Listening session and asset requests to named backend endpoints without deriving authority', async () => {
        const client = makeClient();
        const bridge = makeListeningUploadSessionApi();
        bridge.createSession.mockResolvedValue({
            uploadSessionId: 'session-from-backend',
            ownerId: 'owner-from-backend',
            status: 'active',
            createdAt: 1,
            expiresAt: 2,
            maxEligibilityExpiresAt: 3,
        });
        bridge.issueAsset.mockResolvedValue({
            assetId: 'asset-from-backend',
            uploadSessionId: 'session-from-backend',
            tempKey: 'temp/listening/owner-from-backend/session-from-backend/asset-from-backend-audio.mp3',
            assetGrant: 'backend-grant',
            assetGrantExpiresAt: 4,
        });
        const service = new R2StorageService(client, bridge);

        await expect(service.createListeningUploadSession({
            idempotencyKey: 'session-request',
            draftId: 'correlation-only-draft',
        })).resolves.toEqual(expect.objectContaining({ uploadSessionId: 'session-from-backend' }));
        await expect(service.issueListeningUploadAsset({
            idempotencyKey: 'asset-request',
            uploadSessionId: 'session-from-backend',
            fileName: 'audio.mp3',
            declaredMimeType: 'audio/mpeg',
            sizeBytes: 4,
        })).resolves.toEqual(expect.objectContaining({ assetId: 'asset-from-backend' }));

        expect(bridge.createSession).toHaveBeenCalledWith({
            idempotencyKey: 'session-request',
            draftId: 'correlation-only-draft',
        });
        expect(bridge.issueAsset).toHaveBeenCalledWith(expect.objectContaining({
            idempotencyKey: 'asset-request',
            uploadSessionId: 'session-from-backend',
        }));
        expect(client.upload).not.toHaveBeenCalled();
    });

    it('probes Listening authoring audio readiness through the Worker authority', async () => {
        const client = makeClient();
        const bridge = makeListeningUploadSessionApi();
        bridge.probeAsset.mockResolvedValue({
            status: 'ready',
            assetId: 'asset-from-backend',
            uploadSessionId: 'session-from-backend',
            contentType: 'audio/m4a',
            sizeBytes: 42,
            range: {
                requestRange: 'bytes=0-0',
                status: 206,
                acceptRanges: 'bytes',
                contentLength: 1,
                contentRange: 'bytes 0-0/42',
            },
        });
        const service = new R2StorageService(client, bridge);

        await expect(service.probeListeningAuthoringAudio({
            uploadSessionId: 'session-from-backend',
            assetId: 'asset-from-backend',
        })).resolves.toEqual(expect.objectContaining({
            status: 'ready',
            assetId: 'asset-from-backend',
        }));
        expect(bridge.probeAsset).toHaveBeenCalledWith({
            uploadSessionId: 'session-from-backend',
            assetId: 'asset-from-backend',
        });
        expect(client.upload).not.toHaveBeenCalled();
        expect(client.uploadWithAssetGrant).not.toHaveBeenCalled();
    });

    it('creates a canonical Listening upload session, issues an asset, then uploads with its grant', async () => {
        const client = makeClient();
        const bridge = makeListeningUploadSessionApi();
        const tempKey = 'temp/listening/owner-a/session-from-backend/asset-from-backend-audio.m4a';
        bridge.createSession.mockResolvedValue({
            uploadSessionId: 'session-from-backend',
            ownerId: 'owner-a',
            status: 'active',
            createdAt: 1,
            expiresAt: 2,
            maxEligibilityExpiresAt: 3,
        });
        bridge.issueAsset.mockResolvedValue({
            assetId: 'asset-from-backend',
            uploadSessionId: 'session-from-backend',
            tempKey,
            assetGrant: 'backend-grant',
            assetGrantExpiresAt: 4,
        });
        client.uploadWithAssetGrant.mockResolvedValue({
            ...makeResult(tempKey, true),
            fileName: 'audio.m4a',
            url: `${R2_PUBLIC_URL}/${tempKey}`,
            streamUrl: `${R2_PUBLIC_URL}/${tempKey}`,
            directUrl: `${R2_PUBLIC_URL}/${tempKey}`,
        });
        const service = new R2StorageService(client, bridge);
        const progress = vi.fn();
        const file = new File(['audio'], 'audio.m4a', { type: 'audio/x-m4a' });

        await expect(service.uploadListeningAuthoringAudio(file, {
            sessionIdempotencyKey: 'upload-attempt-session',
            assetIdempotencyKey: 'upload-attempt-asset',
            draftId: 'draft-1',
        }, progress)).resolves.toEqual(expect.objectContaining({
            assetId: 'asset-from-backend',
            uploadSessionId: 'session-from-backend',
            tempKey,
            contentType: 'audio/m4a',
            sizeBytes: file.size,
        }));

        expect(bridge.createSession).toHaveBeenCalledWith({
            idempotencyKey: 'upload-attempt-session',
            draftId: 'draft-1',
        });
        expect(bridge.issueAsset).toHaveBeenCalledWith({
            idempotencyKey: 'upload-attempt-asset',
            uploadSessionId: 'session-from-backend',
            fileName: 'audio.m4a',
            declaredMimeType: 'audio/m4a',
            sizeBytes: file.size,
        });
        expect(client.uploadWithAssetGrant).toHaveBeenCalledWith(file, {
            assetGrant: 'backend-grant',
            key: tempKey,
            publicUrl: `${R2_PUBLIC_URL}/${tempKey}`,
            contentType: 'audio/m4a',
        }, progress);
        expect(client.upload).not.toHaveBeenCalled();
    });

    it.each([
        ['listening audio temp', (service: R2StorageService, file: File) => service.uploadAudio(file, 'listening-audio'), 'listening_audio_temp'],
        ['test audio temp', (service: R2StorageService, file: File) => service.uploadAudio(file, 'audio'), 'test_audio_temp'],
        ['avatar permanent', (service: R2StorageService, file: File) => service.uploadAvatar(file, 'user-123'), 'avatar_permanent'],
        ['announcement attachment permanent', (service: R2StorageService, file: File) => service.uploadFilePermanent(file, 'announcements'), 'announcement_attachment_permanent'],
        ['book cover permanent', (service: R2StorageService, file: File) => service.uploadFileAtKey(file, 'book-covers/book-123/cover'), 'book_cover_permanent'],
    ] satisfies Array<[string, (service: R2StorageService, file: File) => Promise<UploadResult>, UploadOperationKind]>)
        ('maps %s to approved operation intent', async (_label, invoke, operationKind) => {
            const client = makeClient();
            const result = makeResult(`server/${operationKind}`);
            client.upload.mockResolvedValue(result);
            const service = new R2StorageService(client);
            const file = new File(['asset'], 'asset.bin', { type: 'application/octet-stream' });

            await expect(invoke(service, file)).resolves.toEqual(result);

            expect(client.upload).toHaveBeenCalledWith(file, operationKind, undefined);
        });

    it('preserves progress callback for audio uploads', async () => {
        const client = makeClient();
        const result = makeResult('temp/audio/server-audio.mp3', true);
        client.upload.mockResolvedValue(result);
        const service = new R2StorageService(client);
        const progress = vi.fn();
        const file = new File(['audio'], 'audio.mp3', { type: 'audio/mpeg' });

        await expect(service.uploadAudio(file, 'audio', progress)).resolves.toEqual(result);

        expect(client.upload).toHaveBeenCalledWith(file, 'test_audio_temp', progress);
    });

    it.each([
        ['audio', (service: R2StorageService, file: File, url: string) => service.uploadAudioReplacement(file, url), 'test_audio_temp'],
        ['book cover', (service: R2StorageService, file: File, url: string) => service.uploadFileAtKey(file, url), 'book_cover_permanent'],
    ] satisfies Array<[string, (service: R2StorageService, file: File, current: string) => Promise<UploadResult>, UploadOperationKind]>)
        ('uses server-derived key for existing %s replacement', async (_label, invoke, operationKind) => {
            const client = makeClient();
            const serverResult = makeResult(`server-derived/${operationKind}`);
            client.upload.mockResolvedValue(serverResult);
            const service = new R2StorageService(client);
            const file = new File(['replacement'], 'replacement.png', { type: 'image/png' });
            const browserKey = operationKind === 'book_cover_permanent'
                ? 'book-covers/book-123/browser-selected-cover.png'
                : 'https://pub-9785039d4a7e4f76b2446f9fae6b2ca1.r2.dev/temp/images/browser-selected.png';

            await expect(invoke(service, file, browserKey)).resolves.toEqual(serverResult);

            expect(client.upload).toHaveBeenCalledWith(file, operationKind, undefined);
            expect(client.upload.mock.calls[0]).not.toContain(browserKey);
        });

    it.each([
        ['image', (service: R2StorageService, file: File) => service.uploadImage(file)],
        ['image replacement', (service: R2StorageService, file: File) => service.uploadImageReplacement(file, 'https://pub.example/images/old.png')],
    ] satisfies Array<[string, (service: R2StorageService, file: File) => Promise<UploadResult>]>)(
        'returns a durable %s only after the move succeeds', async (_label, invoke) => {
            const client = makeClient();
            const tempKey = 'temp/images/user-123/image.png';
            const permanentKey = 'images/user-123/image.png';
            const permanentUrl = `https://pub.example/${permanentKey}`;
            client.upload.mockResolvedValue(makeResult(tempKey, true));
            client.move.mockResolvedValue({ success: true, newKey: permanentKey, newUrl: permanentUrl });
            const service = new R2StorageService(client);
            const file = new File(['image'], 'image.png', { type: 'image/png' });

            await expect(invoke(service, file)).resolves.toEqual({
                ...makeResult(tempKey, true),
                url: permanentUrl,
                streamUrl: permanentUrl,
                directUrl: permanentUrl,
                key: permanentKey,
                isTemp: false,
            });
            expect(client.upload).toHaveBeenCalledWith(file, 'test_image_temp', undefined);
            expect(client.move).toHaveBeenCalledWith(tempKey);
        },
    );

    it('rejects an image upload when promotion fails', async () => {
        const client = makeClient();
        client.upload.mockResolvedValue(makeResult('temp/images/user-123/image.png', true));
        client.move.mockResolvedValue({ success: false, newKey: '', newUrl: '' });
        const service = new R2StorageService(client);

        await expect(service.uploadImage(new File(['image'], 'image.png', { type: 'image/png' })))
            .rejects.toThrow('Image move failed');
    });

    it('preserves avatar singleton intent even with an existing URL', async () => {
        const client = makeClient();
        const result = makeResult('avatars/user-123/avatar');
        client.upload.mockResolvedValue(result);
        const service = new R2StorageService(client);
        const file = new File(['avatar'], 'avatar.png', { type: 'image/png' });

        await expect(service.uploadAvatar(
            file,
            'user-123',
            'https://pub-9785039d4a7e4f76b2446f9fae6b2ca1.r2.dev/avatars/legacy/avatar.png',
        )).resolves.toEqual(result);

        expect(client.upload).toHaveBeenCalledWith(file, 'avatar_permanent', undefined);
    });

    it('delegates temp movement and returns exact Worker result', async () => {
        const client = makeClient();
        const result: MoveResult = {
            success: true,
            newKey: 'audio/user-123/server-audio.mp3',
            newUrl: 'https://pub.example/audio/user-123/server-audio.mp3',
        };
        client.move.mockResolvedValue(result);
        const service = new R2StorageService(client);

        await expect(service.moveToPermanent('temp/audio/user-123/server-audio.mp3')).resolves.toEqual(result);

        expect(client.move).toHaveBeenCalledWith('temp/audio/user-123/server-audio.mp3');
    });

    it('defaults production R2 public origin to media.hocthem.net and isolates spare mode', async () => {
        expect(DEFAULT_R2_PUBLIC_URL).toBe('https://media.hocthem.net');
        expect(R2_PUBLIC_URL).toBe('https://media.hocthem.net');
        expect(LEGACY_R2_PUBLIC_ORIGINS).toEqual([
            'https://pub-9785039d4a7e4f76b2446f9fae6b2ca1.r2.dev',
        ]);

        expect(resolveR2PublicUrl({ MODE: 'production' })).toBe('https://media.hocthem.net');
        expect(resolveR2PublicUrl({
            MODE: 'production',
            VITE_R2_PUBLIC_ORIGIN: 'https://media.hocthem.net///',
        })).toBe('https://media.hocthem.net');
        expect(resolveLegacyR2PublicOrigins({ MODE: 'production' })).toEqual([
            'https://pub-9785039d4a7e4f76b2446f9fae6b2ca1.r2.dev',
        ]);

        const spareOrigin = 'https://pub-5cdccfd403e74446a08888b417cac680.r2.dev';
        expect(resolveR2PublicUrl({
            MODE: 'spare',
            VITE_R2_PUBLIC_ORIGIN: `${spareOrigin}/`,
        })).toBe(spareOrigin);
        expect(resolveR2PublicUrl({ MODE: 'spare' })).toBe('');
        expect(resolveLegacyR2PublicOrigins({ MODE: 'spare' })).toEqual([]);

        vi.stubEnv('MODE', 'spare');
        vi.stubEnv('VITE_R2_PUBLIC_ORIGIN', spareOrigin);
        vi.resetModules();
        const spareModule = await import('./r2Storage');
        expect(spareModule.R2_PUBLIC_URL).toBe(spareOrigin);
        expect(spareModule.LEGACY_R2_PUBLIC_ORIGINS).toEqual([]);

        vi.stubEnv('MODE', 'spare');
        vi.stubEnv('VITE_R2_PUBLIC_ORIGIN', '');
        vi.resetModules();
        const unsetSpareModule = await import('./r2Storage');
        expect(unsetSpareModule.R2_PUBLIC_URL).toBe('');
        expect(unsetSpareModule.LEGACY_R2_PUBLIC_ORIGINS).toEqual([]);
    });

    it('extracts keys and detects temp files for both media.hocthem.net and legacy r2.dev URLs', () => {
        const service = new R2StorageService(makeClient());
        const customTempUrl = 'https://media.hocthem.net/temp/images/user-123/image.png?v=123#preview';
        const customDurableUrl = 'https://media.hocthem.net/book-covers/book-123/cover.png?v=1';
        const legacyTempUrl = 'https://pub-9785039d4a7e4f76b2446f9fae6b2ca1.r2.dev/temp/images/user-123/image.png?v=123#preview';
        const legacyDurableUrl = 'https://pub-9785039d4a7e4f76b2446f9fae6b2ca1.r2.dev/book-covers/book-123/cover.png';

        expect(service.getKeyFromUrl(customTempUrl)).toBe('temp/images/user-123/image.png');
        expect(service.isTempFile(customTempUrl)).toBe(true);
        expect(service.getKeyFromUrl(customDurableUrl)).toBe('book-covers/book-123/cover.png');
        expect(service.isTempFile(customDurableUrl)).toBe(false);

        expect(service.getKeyFromUrl(legacyTempUrl)).toBe('temp/images/user-123/image.png');
        expect(service.isTempFile(legacyTempUrl)).toBe(true);
        expect(service.getKeyFromUrl(legacyDurableUrl)).toBe('book-covers/book-123/cover.png');
        expect(service.isTempFile(legacyDurableUrl)).toBe(false);

        expect(service.isTempFile('images/user-123/image.png')).toBe(false);
        expect(service.getKeyFromUrl('https://media.hocthem.net/')).toBeNull();
        expect(service.getKeyFromUrl('https://media.hocthem.net/?v=1')).toBeNull();
        expect(service.getKeyFromUrl('https://media.hocthem.net.evil.example/temp/images/user-123/image.png')).toBeNull();
        expect(service.isTempFile('https://media.hocthem.net.evil.example/temp/images/user-123/image.png')).toBe(false);
    });

    it('keeps spare URL parsing isolated from production custom and legacy origins', () => {
        const spareOrigin = 'https://pub-5cdccfd403e74446a08888b417cac680.r2.dev';
        const spareService = new R2StorageService(makeClient(), undefined, spareOrigin, []);

        expect(spareService.getKeyFromUrl(`${spareOrigin}/temp/images/user-123/image.png?v=1`)).toBe('temp/images/user-123/image.png');
        expect(spareService.isTempFile(`${spareOrigin}/temp/images/user-123/image.png`)).toBe(true);
        expect(spareService.getKeyFromUrl('https://media.hocthem.net/temp/images/user-123/image.png')).toBeNull();
        expect(spareService.isTempFile('https://media.hocthem.net/temp/images/user-123/image.png')).toBe(false);
        expect(spareService.getKeyFromUrl('https://pub-9785039d4a7e4f76b2446f9fae6b2ca1.r2.dev/temp/images/user-123/image.png')).toBeNull();
        expect(spareService.isTempFile('https://pub-9785039d4a7e4f76b2446f9fae6b2ca1.r2.dev/temp/images/user-123/image.png')).toBe(false);

        const misconfiguredSpareService = new R2StorageService(makeClient(), undefined, '', []);
        expect(misconfiguredSpareService.getKeyFromUrl('/temp/images/user-123/image.png')).toBeNull();
        expect(misconfiguredSpareService.getKeyFromUrl('https://media.hocthem.net/temp/images/user-123/image.png')).toBeNull();
    });
});

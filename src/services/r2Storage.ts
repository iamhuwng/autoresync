import R2UploadClient, {
    type AssetGrantUploadAuthorization,
    type MoveResult,
    type R2UploadClientContract,
    type UploadOperationKind,
    type UploadProgress,
    type UploadResult,
} from './r2UploadClient';
import {
    WorkerListeningUploadSessionApi,
    type ListeningUploadAssetResponse,
    type ListeningUploadAssetProbeResponse,
    type ListeningUploadSessionApi,
    type ListeningUploadSessionResponse,
} from '../features/assessment/listening/storage/listeningUploadSessionApi';

export const DEFAULT_R2_PUBLIC_URL = 'https://media.hocthem.net';
const PRODUCTION_LEGACY_R2_PUBLIC_ORIGINS = [
    'https://pub-9785039d4a7e4f76b2446f9fae6b2ca1.r2.dev',
] as const;

const normalizeOrigin = (value: string | undefined): string => (
    typeof value === 'string' ? value.trim().replace(/\/+$/, '') : ''
);

export interface R2PublicOriginEnv {
    readonly MODE?: string;
    readonly VITE_R2_PUBLIC_ORIGIN?: string;
}

export const resolveR2PublicUrl = (
    env: R2PublicOriginEnv = {
        MODE: import.meta.env.MODE,
        VITE_R2_PUBLIC_ORIGIN: import.meta.env.VITE_R2_PUBLIC_ORIGIN,
    },
): string => {
    const configured = normalizeOrigin(env.VITE_R2_PUBLIC_ORIGIN);
    if (env.MODE === 'spare') {
        return configured;
    }
    return configured || DEFAULT_R2_PUBLIC_URL;
};

export const resolveLegacyR2PublicOrigins = (
    env: R2PublicOriginEnv = {
        MODE: import.meta.env.MODE,
        VITE_R2_PUBLIC_ORIGIN: import.meta.env.VITE_R2_PUBLIC_ORIGIN,
    },
): readonly string[] => (
    env.MODE === 'spare' ? [] : PRODUCTION_LEGACY_R2_PUBLIC_ORIGINS
);

export const R2_PUBLIC_URL = import.meta.env.MODE === 'spare'
    ? normalizeOrigin(import.meta.env.VITE_R2_PUBLIC_ORIGIN)
    : (normalizeOrigin(import.meta.env.VITE_R2_PUBLIC_ORIGIN) || DEFAULT_R2_PUBLIC_URL);

export const LEGACY_R2_PUBLIC_ORIGINS: readonly string[] = import.meta.env.MODE === 'spare'
    ? []
    : [...PRODUCTION_LEGACY_R2_PUBLIC_ORIGINS];

export interface ListeningAuthoringUploadInput {
    sessionIdempotencyKey: string;
    assetIdempotencyKey: string;
    draftId?: string;
}

export interface ListeningAuthoringUploadResult extends UploadResult {
    assetId: string;
    uploadSessionId: string;
    tempKey: string;
    contentType: string;
    sizeBytes: number;
}

const LISTENING_MIME_BY_EXTENSION: Record<string, string> = {
    '.aac': 'audio/aac',
    '.m4a': 'audio/m4a',
    '.mp3': 'audio/mpeg',
    '.ogg': 'audio/ogg',
    '.wav': 'audio/wav',
};

const listeningContentType = (file: File): string => {
    const extension = file.name.toLowerCase().match(/\.[^.]+$/)?.[0] ?? '';
    return LISTENING_MIME_BY_EXTENSION[extension] ?? file.type.toLowerCase();
};

const tempOperationForFolder = (folder: string): UploadOperationKind => {
    if (folder === 'listening-audio') return 'listening_audio_temp';
    if (folder === 'audio') return 'test_audio_temp';
    if (folder === 'images') return 'test_image_temp';
    throw new Error(`Unsupported temporary R2 upload folder: ${folder}`);
};

const permanentOperationForHint = (hint: string): UploadOperationKind => {
    const normalized = hint.replace(/^https?:\/\/[^/]+\//, '');
    if (normalized === 'avatars' || normalized.startsWith('avatars/')) return 'avatar_permanent';
    if (normalized === 'announcements' || normalized.startsWith('announcements/')) {
        return 'announcement_attachment_permanent';
    }
    if (normalized === 'book-covers' || normalized.startsWith('book-covers/')) {
        return 'book_cover_permanent';
    }
    throw new Error('Unsupported permanent R2 upload intent');
};

class R2StorageService {
    constructor(
        private readonly client: R2UploadClientContract = new R2UploadClient(),
        private readonly listeningUploadSessionApi: ListeningUploadSessionApi = new WorkerListeningUploadSessionApi(),
        private readonly publicUrl: string = R2_PUBLIC_URL,
        private readonly legacyPublicOrigins: readonly string[] = LEGACY_R2_PUBLIC_ORIGINS,
    ) {}

    createListeningUploadSession(input: {
        idempotencyKey: string;
        draftId?: string;
        testId?: string;
        revisionId?: string;
    }): Promise<ListeningUploadSessionResponse> {
        return this.listeningUploadSessionApi.createSession(input);
    }

    issueListeningUploadAsset(input: {
        idempotencyKey: string;
        uploadSessionId: string;
        fileName: string;
        declaredMimeType: string;
        sizeBytes: number;
    }): Promise<ListeningUploadAssetResponse> {
        return this.listeningUploadSessionApi.issueAsset(input);
    }

    probeListeningAuthoringAudio(input: {
        uploadSessionId?: string;
        assetId: string;
    }): Promise<ListeningUploadAssetProbeResponse> {
        return this.listeningUploadSessionApi.probeAsset(input);
    }

    async uploadListeningAuthoringAudio(
        file: File,
        input: ListeningAuthoringUploadInput,
        onProgress?: UploadProgress,
    ): Promise<ListeningAuthoringUploadResult> {
        const contentType = listeningContentType(file);
        const session = await this.createListeningUploadSession({
            idempotencyKey: input.sessionIdempotencyKey,
            ...(input.draftId ? { draftId: input.draftId } : {}),
        });
        const asset = await this.issueListeningUploadAsset({
            idempotencyKey: input.assetIdempotencyKey,
            uploadSessionId: session.uploadSessionId,
            fileName: file.name,
            declaredMimeType: contentType,
            sizeBytes: file.size,
        });
        const authorization: AssetGrantUploadAuthorization = {
            assetGrant: asset.assetGrant,
            key: asset.tempKey,
            publicUrl: `${this.publicUrl}/${asset.tempKey}`,
            contentType,
        };
        const uploaded = await this.client.uploadWithAssetGrant(file, authorization, onProgress);
        return {
            ...uploaded,
            assetId: asset.assetId,
            uploadSessionId: asset.uploadSessionId,
            tempKey: asset.tempKey,
            contentType,
            sizeBytes: file.size,
        };
    }

    async uploadFile(
        file: File,
        folder = 'uploads',
        onProgress?: UploadProgress,
        signal?: AbortSignal,
    ): Promise<UploadResult> {
        return signal
            ? this.client.upload(file, tempOperationForFolder(folder), onProgress, signal)
            : this.client.upload(file, tempOperationForFolder(folder), onProgress);
    }

    async moveToPermanent(tempKey: string): Promise<MoveResult> {
        if (!this.isTempFile(tempKey)) {
            return {
                success: true,
                newUrl: `${this.publicUrl}/${tempKey}`,
                newKey: tempKey,
            };
        }
        return this.client.move(tempKey);
    }

    async moveMultipleToPermanent(tempKeys: string[]): Promise<MoveResult[]> {
        return Promise.all(tempKeys.map((key) => this.moveToPermanent(key)));
    }

    promoteDraftImage(tempKey: string, signal?: AbortSignal): Promise<MoveResult> {
        return signal
            ? this.client.promoteDraftImage(tempKey, signal)
            : this.client.promoteDraftImage(tempKey);
    }

    getKeyFromUrl(url: string): string | null {
        if (!url) return null;
        for (const origin of [this.publicUrl, ...this.legacyPublicOrigins]) {
            const normalizedOrigin = normalizeOrigin(origin);
            if (!normalizedOrigin) continue;
            const publicPrefix = `${normalizedOrigin}/`;
            if (url.startsWith(publicPrefix)) {
                return url.slice(publicPrefix.length).split(/[?#]/, 1)[0] || null;
            }
        }
        return null;
    }

    isTempFile(urlOrKey: string): boolean {
        const key = urlOrKey.includes('://') ? this.getKeyFromUrl(urlOrKey) : urlOrKey;
        if (!key) return false;
        return key.startsWith('temp/') || key.includes('-temp/') || key.includes('/temp/');
    }

    async uploadAudio(
        file: File,
        folderName = 'audio',
        onProgress?: UploadProgress,
    ): Promise<UploadResult> {
        return this.client.upload(file, tempOperationForFolder(folderName), onProgress);
    }

    async uploadAudioReplacement(
        file: File,
        _currentUrl?: string | null,
        folderName = 'audio',
        onProgress?: UploadProgress,
    ): Promise<UploadResult> {
        return this.client.upload(file, tempOperationForFolder(folderName), onProgress);
    }

    async uploadImage(file: File, folderName = 'images'): Promise<UploadResult> {
        const uploaded = await this.client.upload(file, tempOperationForFolder(folderName), undefined);
        const moved = await this.moveToPermanent(uploaded.key);
        if (!moved.success) throw new Error('Image move failed');
        return {
            ...uploaded,
            url: moved.newUrl,
            streamUrl: moved.newUrl,
            directUrl: moved.newUrl,
            key: moved.newKey,
            isTemp: false,
        };
    }

    async uploadImageReplacement(
        file: File,
        _currentUrl?: string | null,
        folderName = 'images',
    ): Promise<UploadResult> {
        return this.uploadImage(file, folderName);
    }

    async uploadFilePermanent(
        file: File,
        folder = 'uploads',
        onProgress?: UploadProgress,
    ): Promise<UploadResult> {
        return this.client.upload(file, permanentOperationForHint(folder), onProgress);
    }

    async uploadFileAtKey(
        file: File,
        keyName: string,
        onProgress?: UploadProgress,
    ): Promise<UploadResult> {
        return this.client.upload(file, permanentOperationForHint(keyName), onProgress);
    }

    async uploadAvatar(
        file: File,
        _userId?: string,
        _currentUrl?: string | null,
    ): Promise<UploadResult> {
        return this.client.upload(file, 'avatar_permanent', undefined);
    }

    async initialize(): Promise<void> {}

    hasValidToken(): boolean {
        return true;
    }

    async requestAccessToken(): Promise<void> {}
}

const r2StorageService = new R2StorageService();

export default r2StorageService;
export { R2StorageService };
export type {
    AssetGrantUploadAuthorization,
    ListeningUploadAssetResponse,
    ListeningUploadAssetProbeResponse,
    ListeningUploadSessionApi,
    ListeningUploadSessionResponse,
    MoveResult,
    R2UploadClientContract,
    UploadOperationKind,
    UploadProgress,
    UploadResult,
};

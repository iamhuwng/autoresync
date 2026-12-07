import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExternalAudioClient, ExternalAudioConnection, ExternalAudioImpact, ExternalAudioSummary } from '@/services/externalAudioClient';

const mocks = vi.hoisted(() => ({
  client: null as unknown as ExternalAudioClient,
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastWarning: vi.fn(),
  toastInfo: vi.fn(),
}));

vi.mock('@/services/externalAudioClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/externalAudioClient')>();
  return {
    ...actual,
    createExternalAudioClient: () => mocks.client,
  };
});

vi.mock('@/components/modern/ToastNotification', () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    error: (...args: unknown[]) => mocks.toastError(...args),
    warning: (...args: unknown[]) => mocks.toastWarning(...args),
    info: (...args: unknown[]) => mocks.toastInfo(...args),
  },
}));

import { ExternalAudioStorage } from './ExternalAudioStorage';

function makeConnection(overrides: Partial<ExternalAudioConnection> = {}): ExternalAudioConnection {
  return {
    id: 'conn-1',
    label: 'Broken B2',
    state: 'active',
    bucketName: 'teacher-audio',
    prefix: 'ielts/',
    health: 'invalid_key',
    checkedAt: 1_700_000_000_000,
    ...overrides,
  };
}

function makeImpact(overrides: Partial<ExternalAudioImpact> = {}): ExternalAudioImpact {
  return {
    connectionId: 'conn-1',
    linkedFileCount: 0,
    draftCount: 0,
    publishedCount: 0,
    publicTestCount: 0,
    homeworkCount: 0,
    resultCount: 0,
    cleanupEligible: true,
    ...overrides,
  };
}

function createMockClient(overrides: Partial<ExternalAudioClient> = {}): ExternalAudioClient {
  return {
    connections: vi.fn(async (): Promise<ExternalAudioSummary> => ({
      generation: 2,
      activeConnectionId: 'conn-1',
      connections: [makeConnection()],
    })),
    impact: vi.fn(async () => makeImpact()),
    adminHealth: vi.fn(async () => ({ generatedAt: 0, connections: [] })),
    adminImpact: vi.fn(async () => makeImpact()),
    validate: vi.fn(async () => ({ bucketName: 'teacher-audio', prefix: '', health: 'healthy' as const })),
    connect: vi.fn(async () => ({ generation: 3, activeConnectionId: 'conn-2', connections: [] })),
    recheck: vi.fn(async () => ({ generation: 3, activeConnectionId: 'conn-1', connections: [] })),
    rotate: vi.fn(async () => ({ generation: 3, activeConnectionId: 'conn-1', connections: [] })),
    select: vi.fn(async () => ({ generation: 3, activeConnectionId: 'conn-1', connections: [] })),
    switch: vi.fn(async () => ({ generation: 3, activeConnectionId: 'conn-2', connections: [] })),
    revoke: vi.fn(async () => ({ generation: 3, activeConnectionId: null, connections: [] })),
    cleanup: vi.fn(async () => ({ generation: 3, activeConnectionId: null, connections: [] })),
    list: vi.fn(async () => ({ files: [], nextCursor: null })),
    inspect: vi.fn(async () => { throw new Error('unused'); }),
    preview: vi.fn(async () => { throw new Error('unused'); }),
    attachDraft: vi.fn(async () => ({ assetId: 'a1', scope: 'section' as const })),
    previewDraft: vi.fn(async () => ({ url: 'https://example.test/a.mp3', expiresAt: 1 })),
    draftRecording: vi.fn(async () => ({ filename: 'a.mp3' })),
    ...overrides,
  };
}

describe('ExternalAudioStorage corrupted connection removal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // jsdom <dialog> shim
    if (!HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
        this.setAttribute('open', '');
      };
    }
    if (!HTMLDialogElement.prototype.close) {
      HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement, returnValue = '') {
        this.returnValue = returnValue;
        this.removeAttribute('open');
        this.dispatchEvent(new Event('close'));
      };
    }
  });

  afterEach(() => {
    cleanup();
  });

  it('lets a teacher remove an unused corrupted active account so they can add a new one', async () => {
    const track = vi.fn();
    mocks.client = createMockClient();

    render(
      <ExternalAudioStorage
        origin="https://luyentap-qualification-upload-signer.iamhuwng.workers.dev"
        getIdToken={async () => 'token'}
        track={track}
        collapsible={false}
      />,
    );

    const removeBtn = await screen.findByRole('button', { name: 'Remove' });
    fireEvent.click(removeBtn);
    expect(track).toHaveBeenCalledWith('externalAudioRequestRemove');

    const confirmBtn = await screen.findByRole('button', { name: 'Confirm remove' });
    await waitFor(() => expect(confirmBtn).not.toBeDisabled());

    const dialog = confirmBtn.closest('dialog') as HTMLDialogElement;
    dialog.close('confirm');

    await waitFor(() => {
      expect(mocks.client.cleanup).toHaveBeenCalledWith({ connectionId: 'conn-1', generation: 2 }, expect.any(AbortSignal));
    });
    expect(track).toHaveBeenCalledWith('externalAudioCleanup');
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Removed Broken B2. You can now add a new Backblaze B2 account.');
    expect(await screen.findByRole('button', { name: 'Add B2 account' })).toBeInTheDocument();
  });

  it('blocks direct removal when recordings are linked and offers Revoke instead', async () => {
    const track = vi.fn();
    mocks.client = createMockClient({
      impact: vi.fn(async () => makeImpact({ linkedFileCount: 2, publishedCount: 1, cleanupEligible: false })),
    });

    render(
      <ExternalAudioStorage
        origin="https://luyentap-qualification-upload-signer.iamhuwng.workers.dev"
        getIdToken={async () => 'token'}
        track={track}
        collapsible={false}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));

    const confirmBtn = await screen.findByRole('button', { name: 'Confirm remove' });
    const revokeInsteadBtn = await screen.findByRole('button', { name: 'Revoke instead' });
    expect(confirmBtn).toBeDisabled();
    expect(revokeInsteadBtn).toBeInTheDocument();

    const dialog = revokeInsteadBtn.closest('dialog') as HTMLDialogElement;
    dialog.close('revoke');

    expect(await screen.findByRole('heading', { name: 'Revoke Broken B2?' })).toBeInTheDocument();
    expect(track).toHaveBeenCalledWith('externalAudioRequestRevoke');
  });

  it('allows removing an unused revoked account from the Revoked list', async () => {
    const track = vi.fn();
    mocks.client = createMockClient({
      connections: vi.fn(async () => ({
        generation: 4,
        activeConnectionId: null,
        connections: [makeConnection({ id: 'conn-revoked', label: 'Old Revoked', state: 'revoked', health: 'revoked_connection' })],
      })),
      impact: vi.fn(async () => makeImpact({ connectionId: 'conn-revoked', cleanupEligible: true })),
      cleanup: vi.fn(async () => ({ generation: 5, activeConnectionId: null, connections: [] })),
    });

    render(
      <ExternalAudioStorage
        origin="https://luyentap-qualification-upload-signer.iamhuwng.workers.dev"
        getIdToken={async () => 'token'}
        track={track}
        collapsible={false}
      />,
    );

    const summary = await screen.findByText('Revoked (1)');
    fireEvent.click(summary);

    const removeBtn = await screen.findByRole('button', { name: 'Remove' });
    fireEvent.click(removeBtn);

    const confirmBtn = await screen.findByRole('button', { name: 'Confirm remove' });
    await waitFor(() => expect(confirmBtn).not.toBeDisabled());
    (confirmBtn.closest('dialog') as HTMLDialogElement).close('confirm');

    await waitFor(() => {
      expect(mocks.client.cleanup).toHaveBeenCalledWith({ connectionId: 'conn-revoked', generation: 4 }, expect.any(AbortSignal));
    });
  });
});

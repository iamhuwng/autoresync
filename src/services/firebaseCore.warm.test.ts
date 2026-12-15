import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockInitializeApp = vi.fn(() => ({ name: '[DEFAULT]' }));
const mockGetAuth = vi.fn(() => ({ currentUser: null }));
const mockGoogleAuthProvider = vi.fn(() => ({ setCustomParameters: vi.fn() }));
const mockGetDatabase = vi.fn(() => ({ app: { name: '[DEFAULT]' } }));
const mockRef = vi.fn((_db: unknown, path: string) => ({ path }));
const mockOnValue = vi.fn();

vi.mock('firebase/app', () => ({
  initializeApp: mockInitializeApp,
}));

vi.mock('firebase/auth', () => ({
  connectAuthEmulator: vi.fn(),
  getAuth: mockGetAuth,
  GoogleAuthProvider: mockGoogleAuthProvider,
}));

vi.mock('firebase/database', () => ({
  connectDatabaseEmulator: vi.fn(),
  getDatabase: mockGetDatabase,
  onValue: mockOnValue,
  ref: mockRef,
}));

const stubFirebaseConfigEnv = () => {
  vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-api-key');
  vi.stubEnv('VITE_FIREBASE_AUTH_DOMAIN', 'test.firebaseapp.com');
  vi.stubEnv('VITE_FIREBASE_DATABASE_URL', 'https://test-default-rtdb.firebaseio.com');
  vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'test-project');
  vi.stubEnv('VITE_FIREBASE_STORAGE_BUCKET', 'test-project.appspot.com');
  vi.stubEnv('VITE_FIREBASE_MESSAGING_SENDER_ID', '1234567890');
  vi.stubEnv('VITE_FIREBASE_APP_ID', '1:1234567890:web:abcdef');
};

describe('warmRealtimeDatabaseConnection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    vi.useFakeTimers();
    stubFirebaseConfigEnv();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('attaches a one-shot .info/connected listener in production mode and unsubscribes once connected', async () => {
    vi.stubEnv('MODE', 'production');
    vi.stubEnv('DEV', false as unknown as string);

    const unsubscribe = vi.fn();
    let capturedCallback: ((snap: { val: () => boolean }) => void) | null = null;
    mockOnValue.mockImplementation((_ref, callback) => {
      capturedCallback = callback;
      return unsubscribe;
    });

    const { warmRealtimeDatabaseConnection } = await import('./firebaseCore');

    warmRealtimeDatabaseConnection();
    // Duplicate calls while pending are ignored.
    warmRealtimeDatabaseConnection();

    expect(mockRef).toHaveBeenCalledWith(expect.anything(), '.info/connected');
    expect(mockOnValue).toHaveBeenCalledTimes(1);
    expect(unsubscribe).not.toHaveBeenCalled();

    // Initial false emission keeps the listener active.
    capturedCallback?.({ val: () => false });
    expect(unsubscribe).not.toHaveBeenCalled();

    // Connected emission unsubscribes immediately and locks warm state.
    capturedCallback?.({ val: () => true });
    expect(unsubscribe).toHaveBeenCalledTimes(1);

    // Advancing past timeout and calling again should not re-subscribe once connected.
    vi.advanceTimersByTime(20_000);
    warmRealtimeDatabaseConnection();
    expect(mockOnValue).toHaveBeenCalledTimes(1);
  });

  it('handles synchronous snap.val() === true without leaking the listener or scheduling retries', async () => {
    vi.stubEnv('MODE', 'production');
    vi.stubEnv('DEV', false as unknown as string);

    const unsubscribe = vi.fn();
    mockOnValue.mockImplementation((_ref, callback) => {
      callback({ val: () => true });
      return unsubscribe;
    });

    const { warmRealtimeDatabaseConnection } = await import('./firebaseCore');
    warmRealtimeDatabaseConnection();

    expect(unsubscribe).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(20_000);
    warmRealtimeDatabaseConnection();
    expect(mockOnValue).toHaveBeenCalledTimes(1);
  });

  it('unsubscribes after the fallback timeout when offline and allows a later retry', async () => {
    vi.stubEnv('MODE', 'production');
    vi.stubEnv('DEV', false as unknown as string);

    const firstUnsubscribe = vi.fn();
    const secondUnsubscribe = vi.fn();
    mockOnValue
      .mockReturnValueOnce(firstUnsubscribe)
      .mockReturnValueOnce(secondUnsubscribe);

    const { warmRealtimeDatabaseConnection } = await import('./firebaseCore');

    warmRealtimeDatabaseConnection();
    expect(mockOnValue).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(15_000);
    expect(firstUnsubscribe).toHaveBeenCalledTimes(1);

    // Can retry on a subsequent login attempt after timeout reset.
    warmRealtimeDatabaseConnection();
    expect(mockOnValue).toHaveBeenCalledTimes(2);
  });

  it('never throws if RTDB throws or errors and resets so a later login can retry', async () => {
    vi.stubEnv('MODE', 'production');
    vi.stubEnv('DEV', false as unknown as string);

    mockOnValue
      .mockImplementationOnce(() => {
        throw new Error('RTDB unavailable');
      })
      .mockImplementationOnce((_ref, _cb, errorCb) => {
        const unsub = vi.fn();
        errorCb?.(new Error('network error'));
        return unsub;
      })
      .mockReturnValueOnce(vi.fn());

    const { warmRealtimeDatabaseConnection } = await import('./firebaseCore');

    expect(() => warmRealtimeDatabaseConnection()).not.toThrow();
    expect(() => warmRealtimeDatabaseConnection()).not.toThrow();
    warmRealtimeDatabaseConnection();
    expect(mockOnValue).toHaveBeenCalledTimes(3);
  });

  it('is a no-op in test mode', async () => {
    vi.stubEnv('MODE', 'test');
    vi.stubEnv('DEV', false as unknown as string);

    const { warmRealtimeDatabaseConnection } = await import('./firebaseCore');
    warmRealtimeDatabaseConnection();

    expect(mockOnValue).not.toHaveBeenCalled();
  });

  it('is a no-op when dev bootstrap logging already attaches the .info/connected listener', async () => {
    vi.stubEnv('MODE', 'spare');
    vi.stubEnv('DEV', true as unknown as string);
    vi.stubEnv('VITE_SPARE_ENV_VALIDATED', 'true');
    vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'luyentap-pdf-qa-20261021');

    mockOnValue.mockReturnValue(vi.fn());

    const { warmRealtimeDatabaseConnection } = await import('./firebaseCore');
    // Bootstrap already attached 1 listener in dev mode.
    expect(mockOnValue).toHaveBeenCalledTimes(1);

    warmRealtimeDatabaseConnection();
    expect(mockOnValue).toHaveBeenCalledTimes(1);
  });
});

import type { ReadingV2RuntimeState } from '../readingV2Runtime.types';
import { RUNTIME_STATES } from '../readingV2RuntimeHelpers';

interface ReadingV2RuntimeStateViewProps {
  readonly state: ReadingV2RuntimeState;
}

const MACOS_SPINNER_SPOKES = Array.from({ length: 12 }, (_, idx) => idx);

export function ReadingV2LoadingSpinner({ label = 'Loading Reading material' }: { readonly label?: string }) {
  return (
    <div
      className="reading-v2-runtime__loading-stage"
      data-testid="reading-v2-loading-shell"
      role="status"
      aria-label={label}
    >
      <svg
        className="reading-v2-runtime__macos-spinner"
        viewBox="0 0 28 28"
        width="28"
        height="28"
        aria-hidden="true"
      >
        {MACOS_SPINNER_SPOKES.map((index) => (
          <rect
            key={index}
            className="reading-v2-runtime__macos-spinner-spoke"
            x="12.75"
            y="1.5"
            width="2.5"
            height="6.75"
            rx="1.25"
            ry="1.25"
            fill="currentColor"
            transform={`rotate(${index * 30} 14 14)`}
            style={{ animationDelay: `${-((12 - index) * 0.08).toFixed(2)}s` }}
          />
        ))}
      </svg>
    </div>
  );
}

export function ReadingV2RuntimeStateView({ state }: ReadingV2RuntimeStateViewProps) {
  const stateCopy = RUNTIME_STATES[state];
  if (state === 'loading') {
    return (
      <main aria-label="Reading V2 runtime state">
        <ReadingV2LoadingSpinner label={stateCopy.title} />
        <span className="reading-v2-runtime__sr-only">{stateCopy.title}: {stateCopy.message}</span>
      </main>
    );
  }
  return (
    <main aria-label="Reading V2 runtime state">
      <h1>{stateCopy.title}</h1>
      <p>{stateCopy.message}</p>
    </main>
  );
}

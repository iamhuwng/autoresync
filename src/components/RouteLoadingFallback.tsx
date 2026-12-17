import { VanillaLoader } from './modern/VanillaLoader';

export default function RouteLoadingFallback({ label = 'Loading page' }: { label?: string }) {
  return (
    <div
      role="status"
      aria-label={label}
      style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', background: '#FAF8F3' }}
    >
      <VanillaLoader size="xl" color="#3F6A58" />
    </div>
  );
}

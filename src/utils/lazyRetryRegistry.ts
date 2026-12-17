let retryGeneration = 0;

export function getLazyRetryGeneration(): number {
  return retryGeneration;
}

export function requestLazyRetry(): void {
  retryGeneration += 1;
}

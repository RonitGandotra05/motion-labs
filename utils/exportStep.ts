// A browser codec can report support and still stop returning frames. Race
// each blocking codec operation so Cancel and recovery work during a stall.
export async function exportStep<T>(operation: Promise<T>, signal?: AbortSignal, timeoutMs = 20_000): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        abort = () => reject(signal?.reason ?? new DOMException('Export canceled', 'AbortError'));
        if (signal?.aborted) abort();
        else signal?.addEventListener('abort', abort, { once: true });
        timeout = setTimeout(() => reject(new Error('The encoder stopped responding. Try a lower resolution, a lower frame rate, or WebM.')), timeoutMs);
      })
    ]);
  } finally {
    clearTimeout(timeout);
    if (abort) signal?.removeEventListener('abort', abort);
  }
}

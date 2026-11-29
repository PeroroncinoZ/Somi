/**
 * Demo-mode network guard (defense in depth). The runtime contains no network
 * code in M1; this makes any accidental fetch/WebSocket use fail loudly and
 * records the attempt instead of contacting a provider.
 */
export interface NetworkGuard {
  attempts: string[];
  restore(): void;
}

export function installNetworkGuard(target: typeof globalThis = globalThis): NetworkGuard {
  const attempts: string[] = [];
  const originalFetch = target.fetch;
  const originalWebSocket = (target as { WebSocket?: unknown }).WebSocket;
  target.fetch = (async (input: unknown) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : String((input as { url?: string })?.url ?? input);
    attempts.push(url);
    throw new Error(`Network request blocked in demo mode: ${url}`);
  }) as typeof fetch;
  (target as { WebSocket?: unknown }).WebSocket = class {
    constructor(url: string) {
      attempts.push(String(url));
      throw new Error(`WebSocket blocked in demo mode: ${url}`);
    }
  };
  return {
    attempts,
    restore() {
      target.fetch = originalFetch;
      (target as { WebSocket?: unknown }).WebSocket = originalWebSocket;
    },
  };
}

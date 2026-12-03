import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Secret storage for the main process only. Values never reach the
 * renderer, the runtime, prompts, logs, or the database.
 */
export interface SecretStore {
  readonly available: boolean;
  get(name: SecretName): string | null;
  set(name: SecretName, value: string): void;
  delete(name: SecretName): void;
}

export type SecretName = 'google-oauth-client' | 'google-tokens' | 'anthropic-api-key' | 'elevenlabs-api-key' | 'spotify-client-id' | 'spotify-tokens';

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export class SecureStorageUnavailableError extends Error {
  constructor() {
    super('OS-backed secure storage (macOS Keychain via Electron safeStorage) is unavailable; Somi will not store credentials in plaintext.');
  }
}

/**
 * Encrypts with Electron safeStorage, whose key lives in the macOS Keychain,
 * and writes ciphertext files with 0600 permissions. If encryption is
 * unavailable it refuses to store anything — there is no plaintext fallback.
 */
export class SafeStorageSecretStore implements SecretStore {
  constructor(
    private readonly dir: string,
    private readonly safe: SafeStorageLike,
  ) {}

  get available(): boolean {
    try {
      return this.safe.isEncryptionAvailable();
    } catch {
      return false;
    }
  }

  private path(name: SecretName): string {
    return join(this.dir, `${name}.enc`);
  }

  get(name: SecretName): string | null {
    const p = this.path(name);
    if (!existsSync(p)) return null;
    if (!this.available) throw new SecureStorageUnavailableError();
    return this.safe.decryptString(readFileSync(p));
  }

  set(name: SecretName, value: string): void {
    if (!this.available) throw new SecureStorageUnavailableError();
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const p = this.path(name);
    writeFileSync(p, this.safe.encryptString(value), { mode: 0o600 });
    chmodSync(p, 0o600);
  }

  delete(name: SecretName): void {
    rmSync(this.path(name), { force: true });
  }
}

/** In-memory store for tests. */
export class MemorySecretStore implements SecretStore {
  readonly values = new Map<SecretName, string>();
  constructor(readonly available = true) {}
  get(name: SecretName) {
    return this.values.get(name) ?? null;
  }
  set(name: SecretName, value: string) {
    if (!this.available) throw new SecureStorageUnavailableError();
    this.values.set(name, value);
  }
  delete(name: SecretName) {
    this.values.delete(name);
  }
}

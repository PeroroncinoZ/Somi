import { z } from 'zod';
import { ipcRequestSchemas, isIpcChannel, type IpcChannel, type IpcRequest, type IpcResult } from '../shared/ipc';

export interface IpcMainLike {
  handle(channel: string, listener: (event: IpcEventLike, payload: unknown) => Promise<unknown> | unknown): void;
}
export interface IpcEventLike {
  senderFrame: { url: string } | null;
  /** The sending webContents (voice uses its id to tie a capture session to one window). */
  sender?: { id: number };
}

/** Who sent a request: only the webContents id, nothing the renderer can choose. */
export interface IpcContext {
  senderId: number | null;
}

export type IpcHandlers = { [C in IpcChannel]: (request: IpcRequest<C>, ctx: IpcContext) => Promise<unknown> | unknown };

/**
 * Creates the single validated entry point for renderer requests: the
 * channel must be known, the sender must be one of Somi's own pages, and the
 * payload must match the channel schema. Handlers only ever see parsed data,
 * and errors come back as a sanitized envelope.
 */
export function createIpcDispatcher(handlers: IpcHandlers, isTrustedUrl: (url: string) => boolean) {
  return async (channel: unknown, event: IpcEventLike, payload: unknown): Promise<IpcResult> => {
    if (!isIpcChannel(channel)) return { ok: false, error: 'Unknown channel' };
    const url = event.senderFrame?.url;
    if (!url || !isTrustedUrl(url)) return { ok: false, error: 'Untrusted sender' };
    const schema = ipcRequestSchemas[channel] as z.ZodType;
    const parsed = schema.safeParse(payload ?? {});
    if (!parsed.success) return { ok: false, error: `Invalid request: ${z.prettifyError(parsed.error).slice(0, 300)}` };
    try {
      const handler = handlers[channel] as (req: unknown, ctx: IpcContext) => Promise<unknown> | unknown;
      return { ok: true, value: await handler(parsed.data, { senderId: event.sender?.id ?? null }) };
    } catch (err) {
      return { ok: false, error: (err instanceof Error ? err.message : String(err)).slice(0, 300) };
    }
  };
}

export function registerIpc(ipcMain: IpcMainLike, handlers: IpcHandlers, isTrustedUrl: (url: string) => boolean): void {
  const dispatch = createIpcDispatcher(handlers, isTrustedUrl);
  for (const channel of Object.keys(ipcRequestSchemas)) {
    ipcMain.handle(channel, (event, payload) => dispatch(channel, event, payload));
  }
}

/** Trusted renderer origins: the built file or the dev server root. */
export function makeTrustedUrlCheck(rendererFile: string | null, devServerUrl: string | null): (url: string) => boolean {
  return (url: string) => {
    try {
      const u = new URL(url);
      if (devServerUrl) {
        const dev = new URL(devServerUrl);
        if (u.origin === dev.origin) return true;
      }
      if (rendererFile && u.protocol === 'file:') {
        return decodeURIComponent(u.pathname) === rendererFile;
      }
      return false;
    } catch {
      return false;
    }
  };
}

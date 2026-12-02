import { WakeSendRequest, type MessagesBridge, type WakeSendResult } from '../src/shared/messages';

/** Stand-in for main's Messages executor: records each send request; sends nothing. */
export class FakeMessages implements MessagesBridge {
  calls: WakeSendRequest[] = [];
  /** Results to return, in order; default is success. */
  next: WakeSendResult[] = [];

  async send(request: WakeSendRequest): Promise<WakeSendResult> {
    this.calls.push(WakeSendRequest.parse(request));
    return this.next.shift() ?? { ok: true };
  }
}

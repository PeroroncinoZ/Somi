import { ModelRequest, type ModelBridge, type ModelErrorCode, type ModelResult } from '../src/shared/model';

type Scripted = ModelResult | ((req: ModelRequest) => ModelResult);

/** Stand-in for main's Claude broker: records requests and replays scripted results. No network. */
export class FakeModel implements ModelBridge {
  requests: ModelRequest[] = [];
  plans: Scripted[] = [];
  phrases: Scripted[] = [];

  async call(request: ModelRequest): Promise<ModelResult> {
    const req = ModelRequest.parse(request);
    this.requests.push(req);
    const next = (req.purpose === 'plan' ? this.plans : this.phrases).shift();
    if (!next) return { ok: false, code: 'server', message: 'no scripted response' };
    return typeof next === 'function' ? next(req) : next;
  }

  static plan(output: unknown, usage = { inputTokens: 120, outputTokens: 60 }): ModelResult {
    return { ok: true, output, text: null, usage };
  }
  static phrase(text: string, usage = { inputTokens: 80, outputTokens: 30 }): ModelResult {
    return { ok: true, output: null, text, usage };
  }
  static error(code: ModelErrorCode): ModelResult {
    return { ok: false, code, message: code };
  }
}

/** A planner output with one step. */
export function oneStep(agent: 'muse' | 'instinct' | 'desktop', capability: string, instruction: string, effect: 'read' | 'write_own' | 'write_external' = 'read', reply = 'On it.') {
  return { reply, steps: [{ agent, capability, instruction, effect, needs_user_reason: null }] };
}

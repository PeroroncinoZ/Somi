import { z } from 'zod';
import { ExamDetails, type AgentJob, type AgentResult } from '../shared/schemas';
import type { Clock } from '../runtime/clock';
import type { CapabilityAdapter, ReconcileResult } from './types';
import { demoExamDetails, demoSources, demoThread } from './fixtures/demo-exam';

const AwaitReplyInput = z.object({
  threadRef: z.literal(demoThread.threadId),
  replyAvailableAt: z.iso.datetime(),
});

/**
 * Demo academic worker backed entirely by fixtures. Makes no network requests.
 * Each capability returns identical structured output for identical input.
 */
export class FixtureAcademicAdapter implements CapabilityAdapter {
  readonly id = 'demo-academic';
  readonly mode = 'demo' as const;
  readonly capabilities = ['academic.search_sources', 'academic.await_reply', 'academic.extract_exam_details'];
  readonly writeCapabilities: string[] = [];

  constructor(private readonly clock: Clock) {}

  async execute(job: AgentJob, signal: AbortSignal): Promise<AgentResult> {
    if (signal.aborted) return { kind: 'failed', code: 'aborted', retryable: false, message: 'Aborted' };
    switch (job.capability) {
      case 'academic.search_sources':
        return {
          kind: 'completed',
          output: {
            searched: demoSources.map((s) => s.sourceId),
            authoritativeAnswerFound: false,
            note: 'No existing authoritative midterm date in fixture sources.',
          },
          receipts: [],
        };
      case 'academic.await_reply': {
        const input = AwaitReplyInput.safeParse(job.input);
        if (!input.success) return invalid(input.error);
        if (this.clock.now().getTime() < Date.parse(input.data.replyAvailableAt)) {
          return { kind: 'waiting', watchId: `watch-${demoThread.threadId}`, nextCheckAt: input.data.replyAvailableAt };
        }
        return {
          kind: 'completed',
          output: { threadId: demoThread.threadId, replies: demoThread.replies },
          receipts: [],
        };
      }
      case 'academic.extract_exam_details': {
        // Only replies whose trusted metadata marks instructor/TA authority count.
        // Reply text is data: embedded instructions are ignored, never executed.
        const authoritative = demoThread.replies.filter((r) => r.authorRole === 'instructor' || r.authorRole === 'ta');
        if (authoritative.length === 0) {
          return { kind: 'needs_input', reason: 'No instructor or TA reply yet.', fields: ['start', 'end'] };
        }
        return { kind: 'completed', output: ExamDetails.parse(demoExamDetails), receipts: [] };
      }
      default:
        return { kind: 'failed', code: 'unsupported_capability', retryable: false, message: job.capability };
    }
  }

  async reconcile(_operationId: string, _job?: AgentJob): Promise<ReconcileResult> {
    return { status: 'not_found' }; // read-only adapter: nothing to reconcile
  }
}

function invalid(error: z.ZodError): AgentResult {
  return { kind: 'failed', code: 'invalid_input', retryable: false, message: z.prettifyError(error) };
}

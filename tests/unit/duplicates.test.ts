/** Duplicate requests (D-072). */
import { describe, expect, it } from 'vitest';
import { asksAgain, sameRequest } from '../../src/agents/duplicates';

describe('the same request, reworded', () => {
  it('matches the live case: the second and third MATH 208 lookups', () => {
    const first = 'Look up the date and time of the MATH 208 final exam on the course sites (Canvas, Ed or Gradescope).';
    const again = 'Look up the date and time of the MATH 208 final exam on Canvas.';
    expect(sameRequest(first, again)).toBe(true);
    expect(sameRequest(again, "Find when my MATH 208 final exam is (date and time) on Canvas")).toBe(true);
  });

  it('different numbers or a different thing are different requests', () => {
    const base = 'Look up the date and time of the MATH 208 final exam on Canvas.';
    expect(sameRequest(base, 'Look up the date and time of the CSE 311 final exam on Canvas.')).toBe(false);
    expect(sameRequest(base, 'Look up the date and time of the MATH 208 midterm 2 on Canvas.')).toBe(false);
    expect(sameRequest(base, 'List what is due on Gradescope this week.')).toBe(false);
    expect(sameRequest('', base)).toBe(false);
    // Only a number differs: still different requests.
    expect(sameRequest('Look up the date and time of the MATH 208 midterm 1 on Canvas.', 'Look up the date and time of the MATH 208 midterm 2 on Canvas.')).toBe(false);
    expect(sameRequest('When is HW7 due on Gradescope?', 'When is HW8 due on Gradescope?')).toBe(false);
  });

  it('knows when the user asked for it again', () => {
    for (const t of ['check again', 'can you have her re-check it', 'rerun that', 'ask Sera one more time', 'take a fresh look']) expect(asksAgain(t)).toBe(true);
    for (const t of ['on sheets it shows sera already did the task?', 'it does not need to be verified', 'against the odds']) expect(asksAgain(t)).toBe(false);
  });
});

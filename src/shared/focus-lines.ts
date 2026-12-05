/**
 * What Somi says when you wander onto a limited site (M9, D-074). Code-owned
 * pools, about 30 lines per stage, in Somi's voice: teasing, never mean.
 * Slots: {site}, {minutes}, {deadline}. A line is used only when every slot it
 * names has a value, and the same line never comes twice in a row.
 */

export type LineStage = 'warn' | 'scold' | 'block';

export interface LineSlots {
  site: string;
  /** warn: minutes left; scold/block: minutes spent today. Null or 0 → lines with {minutes} are skipped. */
  minutes: number | null;
  /** "CSE 311 midterm 1 on Tuesday": the nearest upcoming course item Somi already knows. */
  deadline: string | null;
}

export const LINES: Readonly<Record<LineStage, readonly string[]>> = {
  warn: [
    '{minutes} more minutes of {site}, then I start glaring.',
    'Heads up: {site} closes in {minutes} minutes. Wrap up the rabbit hole.',
    '{minutes} minutes left on {site}. Make them count. Or, you know, leave early.',
    'Your {site} timer says {minutes} minutes. I say finish that thought and go.',
    'Five-minute warning on {site}. Well, {minutes}. Close enough.',
    '{site} is almost out of minutes. {minutes} to be exact. I counted.',
    'Tick tock: {minutes} minutes of {site} left today.',
    'Almost time to say goodbye to {site}. {minutes} minutes, tops.',
    'You set the {site} limit, not me. {minutes} minutes to go.',
    'Friendly reminder from your favorite hall monitor: {minutes} minutes of {site} left.',
    '{minutes} minutes of {site} left, and {deadline} is still out there.',
    'Wrapping-up time on {site}. {deadline} would love some attention after.',
    '{site} is nearly done for today. {minutes} minutes, then back to the real stuff.',
    'Last call for {site}. {minutes} minutes.',
    'Start looking for a good stopping point on {site}. You have {minutes} minutes.',
    'Somi time check: {site}, {minutes} minutes remaining.',
    'Your {site} allowance is running low. {minutes} minutes.',
    'The {site} meter is almost empty. {minutes} minutes left.',
    "{minutes} minutes until {site} and I have a little chat.",
    'Almost at your {site} limit. Future you says thanks for stopping soon.',
    '{site} ends in {minutes}. No pressure. Some pressure.',
    "I'm not saying close {site}. I'm saying close it in {minutes} minutes.",
    'Just so you know, {site} has {minutes} minutes left in it today.',
    'Wind it down on {site}. {minutes} minutes to go.',
    '{minutes} minutes of {site} left. {deadline} is waiting patiently. Mostly.',
    'Your {site} window is closing: {minutes} minutes.',
    "Hey. {site}. {minutes} minutes. You know what's coming.",
    'Almost out of {site} for today. Pick your last video wisely.',
    'One more thing and then off {site}, okay? {minutes} minutes left.',
    "Daily {site} budget: nearly spent. {minutes} minutes in the jar.",
  ],
  scold: [
    "That's your {site} for today. Back to work, champ.",
    '{site} again? We talked about this. Briefly. But we did.',
    "You've had {minutes} minutes of {site} today. That's plenty.",
    'Caught you on {site}. I promise the internet will still be there tomorrow.',
    "{site} is off limits right now. I'm giving you thirty seconds of dignity.",
    '{deadline} called. It misses you more than {site} does.',
    'Nope. {site} is closed. Close the tab and I will pretend I saw nothing.',
    "You asked me to keep you off {site}. I'm just doing my job.",
    '{minutes} minutes on {site} today. Your limit was less impressive than that.',
    'Excuse me, {site}? With {deadline} coming up?',
    "{site} is blocked. I'd say I'm disappointed, but I'm mostly amused.",
    'Hey. Hey. {site} is not your homework.',
    "Back already? {site} is still blocked. I checked.",
    '{site}: closed. You: wonderful and capable of leaving it.',
    'This is your gentle nudge off {site}. The next one is less gentle.',
    "I see {site}. You see the close button. Let's both do our part.",
    "Time's up on {site}. Go be brilliant somewhere else.",
    'Somi says no to {site}. Somi is very wise.',
    '{site} again! Bold. Wrong, but bold.',
    "Remember {deadline}? It remembers you. Off {site}, please.",
    "You've been on {site} for {minutes} minutes today. I'm calling it.",
    'Plot twist: {site} is blocked, and you have things to do.',
    '{site} is a no-go zone right now. Turn around slowly.',
    "Thirty seconds, then I'm putting myself in front of {site}.",
    "I'm not mad about {site}. I'm just going to stand here. Watching.",
    "You set this rule for a reason. {site} isn't the reason.",
    'Let {site} rest. It has had enough of you today.',
    'Out of {site} minutes. Maybe go drink some water instead?',
    '{site} is closed for focus. {deadline} is very much open.',
    "Ahem. {site}. Let's not.",
  ],
  block: [
    "I'm standing in front of {site} now. Close it, or tell me why you need it.",
    "{site} is blocked. I'm not moving until you pick something.",
    "Okay, you asked for this. {site} stays behind me.",
    "No more {site} today. You'll thank me. Eventually.",
    '{site} is behind me. {deadline} is in front of you.',
    "I'm big now. {site} is small. Close the tab?",
    "{minutes} minutes on {site} today. That's my cue.",
    "Blocked! It's for your own good. Mostly for {deadline}.",
    "You can have {site} back tomorrow. Today, it's mine.",
    "Pick one: close {site}, five more minutes, or a very good reason.",
    'I said I would do this, and here I am, blocking {site}.',
    '{site} is taking a nap. Let it sleep.',
    "This tab is now a Somi tab. Close it and I'll go back to my corner.",
    'Hi. I live here now. Here being in front of {site}.',
    "{site} is closed. If it's for school, just say so.",
    "Blocking {site} like it owes me money.",
    "You've got better things to do than {site}. Like {deadline}.",
    "I'm the screen saver your focus deserves. Bye, {site}.",
    "Nope, nope, nope. {site} is done for today.",
    "Hello from the other side of {site}. Want to close it?",
    "Big Somi energy. {site} isn't getting past me.",
    "That's enough {site}. Go on, close it.",
    'The {site} store is closed. Please come back tomorrow.',
    "You told me to be strict. So: {site}, blocked.",
    "{site} can wait. {deadline} can't.",
    "I'm covering {site} until you choose. Take your time. Not too much.",
    'Look at me, not {site}. Much better.',
    "This is where {site} would be, if you hadn't asked me to block it.",
    'Focus mode, engaged. {site}, disengaged.',
    "Close {site} and I'll stop making this face.",
  ],
};

/** Every slot the line names has a value. */
function usable(template: string, slots: LineSlots): boolean {
  if (template.includes('{minutes}') && !(slots.minutes && slots.minutes > 0)) return false;
  if (template.includes('{deadline}') && !slots.deadline) return false;
  return true;
}

export function fillLine(template: string, slots: LineSlots): string {
  return template
    .replaceAll('{site}', slots.site)
    .replaceAll('{minutes}', String(Math.round(slots.minutes ?? 0)))
    .replaceAll('{deadline}', slots.deadline ?? '');
}

/**
 * Picks a usable line, never the one used last time for this stage.
 * `random` returns [0, 1) (Math.random in production, fixed in tests).
 */
export function pickLine(stage: LineStage, slots: LineSlots, lastIndex: number | null, random: () => number): { text: string; index: number } {
  const pool = LINES[stage];
  const candidates = pool.map((t, i) => ({ t, i })).filter(({ t, i }) => usable(t, slots) && i !== lastIndex);
  const list = candidates.length ? candidates : pool.map((t, i) => ({ t, i })).filter(({ t }) => usable(t, slots));
  const pick = list[Math.min(list.length - 1, Math.floor(random() * list.length))]!;
  return { text: fillLine(pick.t, slots), index: pick.i };
}

const LINK = /(?:https?:|www\.|:\/\/|\b[a-z0-9-]+\.(?:com|net|org|io|edu|gov|co|app|dev|tv|me|ly|gg|ai|be|us|uk|ca|de|fr|jp|info|xyz)\b)/i;

/**
 * A line Claude wrote, checked by code: one line, at most 160 characters, no
 * links or markup. Null → use a pre-written line instead.
 */
export function validFreshLine(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = raw.trim().replace(/^["“'`]+|["”'`]+$/g, '').trim();
  if (!text || text.length > 160 || /[\r\n<>]/.test(text) || LINK.test(text)) return null;
  return text;
}

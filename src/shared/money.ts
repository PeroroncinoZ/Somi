/**
 * Money actions (M10 Part B, D-075). Code decides, not the model:
 * - mentionsMoney: does a request that changes something touch money at all?
 *   (transfer, send money, pay, payment, bill pay, Zelle, Venmo, wire,
 *   withdraw, buy, sell, trade, open/close an account; Spanish too.)
 *   A change step that mentions money always asks, in every approval mode.
 * - isMoneyCommand: is a "read" step really a money command? Only an
 *   imperative that starts with (or has a clause starting with) a money verb
 *   counts: "pay my rent", "send $20 to Alex". Read phrasing ("show my
 *   payments", "how much did I transfer last month") does not.
 * - mentionsBanking: the request is about a bank, card, balance or statement
 *   (Sera's row then forbids account numbers and codes).
 * Renderer-safe: routines are checked in the Settings form too.
 */

const ACCOUNT = String.raw`(?:an?\s+|my\s+|the\s+|new\s+)?(?:\w+\s+){0,2}account`;
const ACCOUNT_ES = String.raw`(?:una\s+|mi\s+|la\s+)?cuenta`;

/** Any money term, anywhere (for steps that change something). */
const MONEY_TERM = new RegExp(
  [
    String.raw`\btransfer(?:s|red|ring)?\b`,
    String.raw`\bsend(?:s|ing)?\s+(?:\w+\s+){0,2}(?:money|funds|cash)\b`,
    String.raw`\bsent\s+(?:\w+\s+){0,2}(?:money|funds|cash)\b`,
    String.raw`\b(?:pay|pays|paying|paid)\b`,
    String.raw`\bpayments?\b`,
    String.raw`\bbill\s*pay\b`,
    String.raw`\bzelle\b`,
    String.raw`\bvenmo\b`,
    String.raw`\bwire(?:s|d)?\b`,
    String.raw`\bwithdraw(?:s|al|als|ing|n)?\b`,
    String.raw`\bwithdrew\b`,
    String.raw`\b(?:buy|buys|buying|bought)\b`,
    String.raw`\b(?:sell|sells|selling|sold)\b`,
    String.raw`\btrad(?:e|es|ed|ing)\b`,
    String.raw`\b(?:open|close|opening|closing)\s+${ACCOUNT}\b`,
    // Spanish
    String.raw`\btransfer(?:ir|encia|encias|ido)\b`,
    String.raw`\btransfiere\b`,
    String.raw`\b(?:enviar|env[ií]a|mandar|manda)\s+(?:\w+\s+){0,2}dinero\b`,
    String.raw`\b(?:pagar|paga|pago|pagos|pagu[eé])\b`,
    String.raw`\b(?:retirar|retira|retiro)\b`,
    String.raw`\b(?:comprar|compra|compr[eé])\b`,
    String.raw`\b(?:vender|vende|vend[ií])\b`,
    String.raw`\b(?:abrir|abre|cerrar|cierra)\s+${ACCOUNT_ES}\b`,
  ].join('|'),
  'i',
);

export function mentionsMoney(text: string): boolean {
  return MONEY_TERM.test(text.normalize('NFKC'));
}

/** Polite or framing words before the actual command ("please", "can you", "ask Sera to", "quiero"). */
const LEAD_IN = new RegExp(
  '^(?:' +
    [
      String.raw`hey\s+somi`,
      String.raw`somi`,
      String.raw`sera`,
      String.raw`please`,
      String.raw`pls`,
      String.raw`(?:can|could|would|will)\s+you(?:\s+please)?`,
      String.raw`(?:ask|tell|have|get)\s+(?:sera|seori|instinct|muse)\s+to`,
      String.raw`i\s+(?:want|need|would\s+like|'d\s+like)\s+(?:you\s+)?to`,
      String.raw`i'd\s+like\s+(?:you\s+)?to`,
      String.raw`go\s+ahead\s+and`,
      String.raw`help\s+me`,
      String.raw`(?:log|sign)\s+in(?:to)?(?:\s+to)?\s+(?:\w+\s+){0,4}?and`,
      String.raw`use\s+(?:\w+\s+){0,4}?to`,
      String.raw`(?:then|and|also|now|just)`,
      // Spanish
      String.raw`por\s+favor`,
      String.raw`(?:puedes|podr[ií]as)`,
      String.raw`(?:quiero|necesito)(?:\s+que)?`,
    ].join('|') +
    String.raw`)[\s,:]+`,
  'i',
);

/** A clause that starts with a money verb, as an order. */
const COMMAND_START = new RegExp(
  '^(?:' +
    [
      String.raw`pay(?:\s+off)?\b(?!\s*(?:history|ments?|stubs?|checks?)\b)`,
      String.raw`make\s+(?:a|the|my)\s+(?:\w+\s+)?payment\b`,
      String.raw`schedule\s+(?:a|the|my)\s+(?:\w+\s+)?(?:payment|transfer)\b`,
      String.raw`set\s+up\s+(?:a\s+)?(?:\w+\s+)?(?:payment|transfer|autopay)\b`,
      String.raw`send\s+(?:(?:\w+\s+){0,3})?(?:\$\s?\d|\d[\d,.]*\s*(?:dollars|bucks|usd)|money|funds|cash)`,
      String.raw`transfer\b(?!\s+(?:history|activity|records?|limits?)\b)`,
      String.raw`move\s+(?:\$\s?\d|\d[\d,.]*\s*(?:dollars|bucks)|money|funds)`,
      String.raw`wire\b`,
      String.raw`withdraw\b`,
      String.raw`buy\b`,
      String.raw`purchase\b`,
      String.raw`sell\b`,
      String.raw`trade\b`,
      String.raw`(?:zelle|venmo)\b(?!\s+(?:history|transactions?|activity|balance|payments?|account)\b)`,
      String.raw`(?:open|close)\s+${ACCOUNT}\b`,
      // Spanish
      String.raw`(?:paga|pagar|pague)\b`,
      String.raw`(?:transfiere|transferir|transfiera)\b`,
      String.raw`(?:env[ií]a|enviar|manda|mandar)\s+(?:(?:\w+\s+){0,3})?(?:\$\s?\d|\d[\d,.]*\s*(?:d[oó]lares|pesos|euros)|dinero)`,
      String.raw`(?:retira|retirar)\b`,
      String.raw`(?:compra|comprar)\b`,
      String.raw`(?:vende|vender)\b`,
      String.raw`(?:abre|abrir|cierra|cerrar)\s+${ACCOUNT_ES}\b`,
    ].join('|') +
    ')',
  'i',
);

function stripLeadIns(clause: string): string {
  // Merged requests are numbered and may carry a label ("2. Bank: pay my rent").
  let s = clause.trim().replace(/^[\s"'“”‘’(¡¿-]+/, '').replace(/^\d+[.)]\s+/, '').replace(/^[\p{L}&' ]{1,40}:\s+/u, '');
  for (let i = 0; i < 6; i++) {
    const next = s.replace(LEAD_IN, '');
    if (next === s) break;
    s = next.trim();
  }
  return s;
}

/** Splits on sentence ends, semicolons, "and then"/"then"/"and" between clauses, and numbered list items. */
function clauses(text: string): string[] {
  return text
    .normalize('NFKC')
    .split(/[.;!?\n]+|\s+(?:and\s+then|then|and|after\s+that|y\s+luego|luego|y)\s+|^\s*\d+[.)]\s+/i)
    .map((c) => c.trim())
    .filter(Boolean);
}

/** The instruction is an order to move or spend money (not a question about past payments). */
export function isMoneyCommand(text: string): boolean {
  return clauses(text).some((c) => COMMAND_START.test(stripLeadIns(c)));
}

/** A request about a bank, card, balance or statement (or its payments, deposits, charges…): Sera's row then forbids numbers and codes. */
const BANKING =
  /\b(?:bank(?:s|ing)?|credit\s+cards?|debit\s+cards?|cards?|balances?|statements?|checking|savings|transactions?|deposits?|charges|payments?|transfers?|spend|spent|spending|zelle|venmo|banco|tarjetas?|saldo|estado\s+de\s+cuenta|dep[oó]sitos?|pagos?|transferencias?)\b/i;
export function mentionsBanking(text: string): boolean {
  return BANKING.test(text.normalize('NFKC'));
}

export interface MoneyDetails {
  amount: string | null;
  destination: string | null;
}

const AMOUNT = /(?:[$€£]\s?\d[\d,]*(?:\.\d{1,2})?|\d[\d,]*(?:\.\d{1,2})?\s?(?:dollars|bucks|usd|euros?|d[oó]lares|pesos))/i;
const STOP = String.raw`(?=\s+(?:on|via|with|using|through|from|for|by|today|tomorrow|tonight|now|please|en|por|con|hoy|ma[nñ]ana)\b|[.,;!?)]|$)`;
const TO = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:to|a)\s+(?:my\s+|mi\s+)?((?:[\p{L}\d'&.-]+\s+){0,3}?[\p{L}\d'&.-]+)${STOP}`, 'iu');
const PAY_OBJECT = new RegExp(String.raw`\b(?:pay(?:\s+off)?|paga|pagar)\s+(?:my\s+|the\s+|mi\s+|el\s+|la\s+)?((?:[\p{L}\d'&.-]+\s+){0,3}?[\p{L}\d'&.-]+)${STOP}`, 'iu');

const clip = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 60);

/** The amount and destination, when the request states them ("send $20 to Alex" → $20, Alex). */
export function moneyDetails(text: string): MoneyDetails {
  const t = text.normalize('NFKC');
  const amount = AMOUNT.exec(t)?.[0] ?? null;
  const to = TO.exec(t)?.[1] ?? null;
  const paid = PAY_OBJECT.exec(t)?.[1] ?? null;
  const destination = to && !AMOUNT.test(to) ? to : paid && !AMOUNT.test(paid) ? paid : null;
  return { amount: amount ? clip(amount) : null, destination: destination ? clip(destination) : null };
}

/** "Money action, always asks. Amount: $20. To: Alex." — the approval card's first line. */
export function moneyCardLine(d: MoneyDetails): string {
  return ['Money action, always asks.', d.amount ? `Amount: ${d.amount}.` : null, d.destination ? `To: ${d.destination}.` : null].filter(Boolean).join(' ');
}

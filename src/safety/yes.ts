// Whether a typed or spoken answer is a clear yes. Anything doubtful counts as no: a no costs a retry, a wrong yes can't be undone.
const NO = /\b(no|nope|nah|not|don'?t|do not|stop|wait|cancel|never|hold on|later|why|what)\b/;
const YES = /^(y|yes|yeah|yep|yup|ya|sure|ok|okay|k|go|go ahead|do it|please do|approve|approved|allow|confirm|confirmed|proceed|sounds good|yes please|absolutely|of course)\b/;

export function isYes(answer: unknown): boolean {
  const a = String(answer ?? '').toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return !!a && YES.test(a) && !NO.test(a);
}

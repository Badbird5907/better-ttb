export const FEEDBACK_INBOX = "contact@evanyu.dev";
export const FEEDBACK_MAX_LENGTH = 4000;
export const FEEDBACK_TYPES = { feedback: "Feedback", bug: "Bug report" } as const;
export type FeedbackType = keyof typeof FEEDBACK_TYPES;

// Only the domain is guaranteed to be case-insensitive.
export function normalizeEmailDomain(address: string) {
  const at = address.lastIndexOf("@");
  return at < 0 ? address : address.slice(0, at) + address.slice(at).toLowerCase();
}

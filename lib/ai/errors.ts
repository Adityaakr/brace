/** Model and network failures as the browser sees them: a code and one plain sentence, never the upstream message. */
import Anthropic from "@anthropic-ai/sdk";
import type { ErrorCode } from "./types";

export function errorFor(err: unknown): { code: ErrorCode; message: string } {
  if (err instanceof Anthropic.RateLimitError) return { code: "busy", message: "Brace AI is busy right now. Try again in a minute." };
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return { code: "unavailable", message: "Brace AI is unavailable right now." };
  }
  if (err instanceof Anthropic.APIConnectionError) return { code: "network", message: "Brace AI could not reach the model. Try again." };
  if (err instanceof Anthropic.APIError) {
    return (err.status ?? 0) >= 500 ? { code: "busy", message: "Brace AI is busy right now. Try again in a minute." } : { code: "unavailable", message: "Brace AI could not answer that. Try rephrasing." };
  }
  return { code: "internal", message: "Something went wrong. Try again." };
}

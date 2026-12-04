/** A build or relay failure with an HTTP status and a stable code; the message is shown to the trader. */
export class TradeError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly code = "bad_request",
  ) {
    super(message);
    this.name = "TradeError";
  }
}

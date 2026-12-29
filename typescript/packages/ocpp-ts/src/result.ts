import type { TraceRecord } from "@open-ocpp-trace/core";

export interface TraceOptions {
  /**
   * What a record holds of the message, when the source has it:
   *
   * - `"metadata"`, the default: no `raw`, `payload`, `connectorId`, error
   *   description or details, even if the source carries them;
   * - `"raw"`: all of them, unredacted. OCPP content holds personal data,
   *   such as badge ids.
   */
  readonly content?: "metadata" | "raw";
}

/**
 * Why a message has no v1.1 record:
 *
 * - `not-a-message`: the event is not `message-observed`. Transport and
 *   session events have no place in the format;
 * - `unknown-message-type`: the text could not be read as an OCPP message;
 * - `unsupported-message-type`: a SEND or a CALLRESULTERROR of OCPP 2.1;
 * - `unknown-action`: a CALL whose action is absent, or was cut by ocpp-ts;
 * - `signed-call`, `malformed-frame`: with `content: "raw"` only, a record
 *   could not both hold the text and match it.
 */
export type UntraceableReason =
  | "not-a-message"
  | "unknown-message-type"
  | "unsupported-message-type"
  | "unknown-action"
  | "signed-call"
  | "malformed-frame";

export type TraceResult =
  | { readonly ok: true; readonly record: TraceRecord }
  | { readonly ok: false; readonly reason: UntraceableReason };

export function untraceable(reason: UntraceableReason): TraceResult {
  return { ok: false, reason };
}

/** Checked on every call: a misspelt `content` must not pass for either value. */
export function wantsRaw({ content = "metadata" }: TraceOptions): boolean {
  if (content !== "metadata" && content !== "raw") {
    throw new TypeError(`content must be "metadata" or "raw", got ${JSON.stringify(content)}`);
  }
  return content === "raw";
}

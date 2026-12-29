// Builds a record from the parts of a message, whichever source they came from.

import { SCHEMA_VERSION, type TraceError, type TraceRecord } from "@open-ocpp-trace/core";

import { untraceable, type TraceResult } from "./result.ts";

/** The fields that every message has, and those that do not depend on its type. */
export type Envelope = Pick<TraceRecord, "timestamp" | "transport" | "direction" | "meta"> & {
  readonly ocppVersion?: string | undefined;
  readonly chargePointId?: string | undefined;
};

/** What a message says of itself. An absent part is unknown, never empty. */
export interface Parts {
  readonly messageType?: number | undefined;
  readonly messageId?: string | undefined;
  readonly action?: string | undefined;
  /** A property of its own when the message has a payload: it may be `null`. */
  readonly payload?: unknown;
  readonly error?: TraceError | undefined;
  readonly raw?: string | undefined;
}

export function toRecord(envelope: Envelope, parts: Parts): TraceResult {
  const { messageType, messageId, action, error = {}, raw } = parts;
  const { ocppVersion, chargePointId, meta, ...required } = envelope;
  const connectorId = messageType === 2 ? connectorIdOf(parts.payload) : undefined;
  const before = {
    schemaVersion: SCHEMA_VERSION,
    ...required,
    ...(ocppVersion !== undefined && { ocppVersion }),
    ...(chargePointId !== undefined && { chargePointId }),
    ...(connectorId !== undefined && { connectorId }),
  };
  const id = messageId !== undefined && { messageId };
  const reply = { ...id, ...(action !== undefined && { action }) };
  const after = {
    ...("payload" in parts && { payload: parts.payload }),
    ...(raw !== undefined && { raw }),
    ...(meta !== undefined && { meta }),
  };
  switch (messageType) {
    case 2:
      if (action === undefined) return untraceable("unknown-action");
      return { ok: true, record: { ...before, messageType: "CALL", ...id, action, ...after } };
    case 3:
      return { ok: true, record: { ...before, messageType: "CALLRESULT", ...reply, ...after } };
    case 4:
      return {
        ok: true,
        record: { ...before, messageType: "CALLERROR", ...reply, error, ...after },
      };
    default:
      return untraceable(
        messageType === undefined ? "unknown-message-type" : "unsupported-message-type",
      );
  }
}

/**
 * Reads the parts of an OCPP-J frame, for a record that holds its text.
 * Stricter than `readFrameParts` of ocpp-ts: a frame that the record could
 * not match in full, such as one with an element in excess or a message
 * type written as text, has no parts here.
 */
export function framePartsOf(value: unknown): Parts | TraceResult {
  if (!Array.isArray(value)) return untraceable("malformed-frame");
  const frame: readonly unknown[] = value;
  const [messageType, messageId] = frame;
  if (!Number.isInteger(messageType)) return untraceable("malformed-frame");
  if (messageType !== 2 && messageType !== 3 && messageType !== 4) {
    return untraceable("unsupported-message-type");
  }
  if (typeof messageId !== "string") return untraceable("malformed-frame");
  if (messageType === 3) {
    if (frame.length !== 3) return untraceable("malformed-frame");
    return { messageType, messageId, payload: frame[2] };
  }
  if (messageType === 2) {
    const [, , action, payload] = frame;
    // OCPP-J part 4 §7.1: the extension takes the place of the action.
    if (frame.length === 5 && isObject(action) && typeof payload === "string") {
      return untraceable("signed-call");
    }
    if (frame.length !== 4 || typeof action !== "string") return untraceable("malformed-frame");
    return { messageType, messageId, action, payload };
  }
  // Details are often left out by peers: the record then says so.
  const [, , code, description, details] = frame;
  if (frame.length < 4 || frame.length > 5) return untraceable("malformed-frame");
  if (typeof code !== "string" || typeof description !== "string") {
    return untraceable("malformed-frame");
  }
  const error = { code, description, ...(frame.length === 5 && { details }) };
  return { messageType, messageId, error };
}

/** The value of `raw`, or `undefined` when it is not JSON. */
export function parse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** The mark of ocpp-ts at the end of a string of the peer that it cut. */
const CUT = "…";

/**
 * A string that ocpp-ts bounds, or `undefined` if it may have been cut after
 * `limit` UTF-16 code units, one fewer when it would split a surrogate pair:
 * a cut value is not the one on the wire, and two of them may be equal.
 */
export function whole(text: string | undefined, limit: number): string | undefined {
  return text !== undefined && text.endsWith(CUT) && text.length >= limit ? undefined : text;
}

/** The bounds of ocpp-ts, in UTF-16 code units. */
const MESSAGE_ID_LIMIT = 36;
const NAME_LIMIT = 64;
export const ADDRESSING_LIMIT = 512;

/** The parts that ocpp-ts tells of a message without its text. */
export function metadataParts(told: {
  readonly messageType?: number;
  readonly messageId?: string;
  readonly action?: string;
  readonly errorCode?: string;
}): Parts {
  const code = whole(told.errorCode, NAME_LIMIT);
  return {
    messageType: told.messageType,
    messageId: whole(told.messageId, MESSAGE_ID_LIMIT),
    action: whole(told.action, NAME_LIMIT),
    error: code === undefined ? undefined : { code },
  };
}

/** The connector that a CALL names: OCPP 1.x at the top level, 2.x there or in `evse`. */
function connectorIdOf(payload: unknown): number | undefined {
  if (!isObject(payload)) return undefined;
  const { evse } = payload;
  const id = payload.connectorId ?? (isObject(evse) ? evse.connectorId : undefined);
  return Number.isInteger(id) && (id as number) >= 0 ? (id as number) : undefined;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

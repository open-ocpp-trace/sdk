import type { Binding, Role, Version } from "@open-ocpp-stack/ocpp-ts/model";
import type { SessionEvent } from "@open-ocpp-stack/ocpp-ts/rpc";

import {
  ADDRESSING_LIMIT,
  framePartsOf,
  MESSAGE_ID_LIMIT,
  NAME_LIMIT,
  parse,
  toRecord,
  whole,
  type Envelope,
  type Parts,
} from "./record.ts";
import { untraceable, wantsRaw, type TraceOptions, type TraceResult } from "./result.ts";

type MessageObserved = Extract<SessionEvent, { readonly type: "message-observed" }>;

/**
 * A `message-observed` event of ocpp-ts, from a session or from an endpoint.
 * Only an endpoint tells the connection and the station.
 */
export type ObservedMessage = MessageObserved & {
  readonly identity?: string;
  readonly connectionId?: string;
  readonly endpointSequence?: number;
};

/**
 * Where an event was observed, which the event does not say. A session of
 * ocpp-ts is one: `traceMessage(event, session)`.
 */
export interface TraceSource {
  /** The side that observed the message. */
  readonly role: Role;
  readonly binding: Binding;
  /** Left out of the record when it is not given. */
  readonly version?: Version;
  /** The station, for the event of a session: that of an endpoint has it. */
  readonly identity?: string;
}

/**
 * The record of a message that an endpoint or a session of ocpp-ts observed.
 *
 * Never throws for an event of ocpp-ts. A message that format v1.1 cannot
 * represent gives a reason, never an approximate record.
 *
 * @throws TypeError when `options.content` or `source` is not valid.
 */
export function traceMessage(
  event: ObservedMessage,
  source: TraceSource,
  options: TraceOptions = {},
): TraceResult {
  const raw = wantsRaw(options);
  const { role, binding, version } = source;
  if (role !== "station" && role !== "csms") throw new TypeError("source.role is not a role");
  if (binding !== "json" && binding !== "soap") {
    throw new TypeError("source.binding is not a binding");
  }
  // For an untyped caller that gives every event of an endpoint.
  if (event.type !== "message-observed") return untraceable("not-a-message");

  const parts = binding === "soap" ? soapParts(event, raw) : jsonParts(event, raw);
  if ("ok" in parts) return parts;
  const envelope: Envelope = {
    timestamp: event.at,
    transport: binding,
    direction:
      (role === "station") === (event.direction === "outgoing") ? "cp-to-csms" : "csms-to-cp",
    ocppVersion: version,
    chargePointId: event.identity ?? source.identity,
    meta: { ocppTs: metaOf(event, source, raw) },
  };
  return toRecord(envelope, parts);
}

/** What the event tells without the text. */
function metadataOf(event: ObservedMessage): Parts {
  const code = whole(event.errorCode, NAME_LIMIT);
  return {
    messageType: event.messageType,
    messageId: whole(event.messageId, MESSAGE_ID_LIMIT),
    action: whole(event.action, NAME_LIMIT),
    error: code === undefined ? {} : { code },
  };
}

function jsonParts(event: ObservedMessage, raw: boolean): Parts | TraceResult {
  const metadata = metadataOf(event);
  if (!raw || event.raw === undefined) return metadata;
  // No type was read: the text is no OCPP message at all.
  if (event.messageType === undefined) return untraceable("unknown-message-type");
  const parts = framePartsOf(parse(event.raw));
  if ("ok" in parts) return parts;
  // Only the session knows the action of a reply.
  return { action: metadata.action, ...parts, raw: event.raw };
}

/**
 * The id of a SOAP message is that of its envelopes, which `raw` and the logs
 * of the peer have, and not the one that the session gives to the exchange.
 */
function soapParts(event: ObservedMessage, raw: boolean): Parts {
  const { messageId, relatesTo } = event.addressing ?? {};
  return {
    ...metadataOf(event),
    messageId: whole(event.messageType === 2 ? messageId : relatesTo, ADDRESSING_LIMIT),
    ...(raw && event.payload !== undefined && { payload: event.payload }),
    ...(raw && event.raw !== undefined && { raw: event.raw }),
  };
}

function metaOf(
  event: ObservedMessage,
  { role, binding }: TraceSource,
  raw: boolean,
): Record<string, unknown> {
  const { direction, verdict, sequence, endpointSequence, connectionId } = event;
  return {
    observer: role,
    // `outgoing` says that the transport took the text, not that the peer has it.
    direction,
    verdict: verdictOf(verdict, raw),
    sequence,
    ...(endpointSequence !== undefined && { endpointSequence }),
    ...(connectionId !== undefined && { connectionId }),
    ...(binding === "soap" && event.messageId !== undefined && { exchangeId: event.messageId }),
  };
}

const NO_REFUSAL: { readonly reason?: undefined; readonly code?: undefined } = {};

/** The keys of the peer's payload make the paths of a failure: it goes with the content. */
function verdictOf(verdict: MessageObserved["verdict"], raw: boolean): Record<string, unknown> {
  const { kind } = verdict;
  const { reason, code } = verdict.kind === "refused" ? verdict : NO_REFUSAL;
  const failure = "failure" in verdict ? verdict.failure : undefined;
  return {
    kind,
    ...(reason !== undefined && { reason }),
    ...(code !== undefined && { code }),
    ...(raw && failure !== undefined && { failure }),
  };
}

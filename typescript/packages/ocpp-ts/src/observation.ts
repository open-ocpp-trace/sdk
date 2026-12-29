import type { WireObservation } from "@open-ocpp-stack/ocpp-ts/wire";

import {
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

/**
 * The record of an OCPP-J frame that the wire inspector of ocpp-ts observed.
 *
 * `chargePointId` is the string of that name in the `connection` of the
 * observation; the rest of `connection` is the application's and is not
 * copied. The action of a reply is left out: the inspector does not
 * correlate. A `raw` that is not the whole text received, truncated or of the
 * encoding `lossy-binary`, is left out too, with what is read from it.
 *
 * Never throws for an observation of ocpp-ts.
 *
 * @throws TypeError when `options.content` is not valid.
 */
export function traceObservation(
  observation: WireObservation,
  options: TraceOptions = {},
): TraceResult {
  const raw = wantsRaw(options);
  const { direction, version, timestamp, encoding, connection, size, metadata } = observation;
  const parts = partsOf(observation, raw);
  if ("ok" in parts) return parts;
  const chargePointId = connection?.chargePointId;
  const envelope: Envelope = {
    timestamp,
    transport: "json",
    direction: direction === "station-to-csms" ? "cp-to-csms" : "csms-to-cp",
    ocppVersion: version,
    chargePointId: typeof chargePointId === "string" ? chargePointId : undefined,
    meta: {
      ocppTs: {
        observer: "relay",
        size,
        ...(encoding !== undefined && { encoding }),
        ...(observation.truncated && { truncated: true }),
        ...(metadata.diagnostic !== undefined && { diagnostic: metadata.diagnostic }),
      },
    },
  };
  return toRecord(envelope, parts);
}

function partsOf(observation: WireObservation, raw: boolean): Parts | TraceResult {
  const { metadata, decoded, truncated, encoding } = observation;
  const verbatim = !truncated && encoding !== "lossy-binary";
  const text = verbatim ? (decoded?.raw ?? observation.raw) : undefined;
  if (raw && text !== undefined) {
    if (metadata.messageType === undefined) return untraceable("unknown-message-type");
    const value = decoded === undefined ? parse(text) : decoded.ok ? decoded.frame : decoded.value;
    const parts = framePartsOf(value);
    return "ok" in parts ? parts : { ...parts, raw: text };
  }
  const code = whole(metadata.errorCode, NAME_LIMIT);
  return {
    messageType: metadata.messageType,
    messageId: whole(metadata.messageId, MESSAGE_ID_LIMIT),
    action: whole(metadata.action, NAME_LIMIT),
    error: code === undefined ? {} : { code },
  };
}

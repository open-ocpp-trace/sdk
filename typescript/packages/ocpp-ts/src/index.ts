/**
 * Open OCPP Trace records from the messages that `@open-ocpp-stack/ocpp-ts`
 * observes.
 *
 * Two functions, one per source: `traceMessage` for the `message-observed`
 * events of an endpoint or a session, OCPP-J or SOAP, and
 * `traceObservation` for the wire inspector of a passive relay. Both are
 * pure: no I/O, no state, and only types of the ocpp-ts SDK. Subscribing,
 * buffering and writing belong to the application.
 */

export { traceMessage } from "./message.ts";
export type { ObservedMessage, TraceSource } from "./message.ts";
export { traceObservation } from "./observation.ts";
export type { TraceOptions, TraceResult, UntraceableReason } from "./result.ts";

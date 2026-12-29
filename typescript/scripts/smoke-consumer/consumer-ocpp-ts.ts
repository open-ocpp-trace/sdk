// Type-checked like consumer.ts, apart from it: the declarations of the
// ocpp-ts SDK need `AbortSignal`, which core and jsonl do not.

import {
  traceMessage,
  type ObservedMessage,
  type TraceResult,
  type TraceSource,
} from "@open-ocpp-trace/ocpp-ts";
import { onEvent, type SessionEvent, type Session } from "@open-ocpp-stack/ocpp-ts/rpc";

/** A session of ocpp-ts is the source of its own events. */
export function traceSession(session: Session<"1.6", "json", "csms">): TraceResult[] {
  const source: TraceSource = session;
  const results: TraceResult[] = [];
  onEvent(session, "message-observed", (event: ObservedMessage) => {
    results.push(traceMessage(event, source, { content: "raw" }));
  });
  return results;
}

export function lifecycle(event: Extract<SessionEvent, { type: "frame" }>): void {
  // @ts-expect-error Only an observed message has a record.
  traceMessage(event, { role: "csms", binding: "json" });
}

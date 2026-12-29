# @open-ocpp-trace/ocpp-ts

[Open OCPP Trace](https://github.com/open-ocpp-trace/specification) records
from the messages that the
[ocpp-ts](https://github.com/open-ocpp-stack/ocpp-ts) SDK observes, over
OCPP-J and SOAP.

The package is a mapping and nothing else: two pure functions, with no I/O and
no state. It takes only types from ocpp-ts, which is a peer dependency. The
ocpp-ts SDK does not depend on it.

## Install

The package is published to
[GitHub Packages](https://github.com/orgs/open-ocpp-trace/packages), whose
npm registry needs a GitHub token with `read:packages`, even for a public
package. Map the scope in the project's `.npmrc`:

```ini
@open-ocpp-trace:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

then, with `GITHUB_TOKEN` set:

```sh
npm install @open-ocpp-trace/ocpp-ts @open-ocpp-stack/ocpp-ts
```

It needs `@open-ocpp-stack/ocpp-ts` 0.0.1-alpha.9 or later, below 0.1.0. It is
ESM only and runs where ocpp-ts does. The types of ocpp-ts need `AbortSignal`:
the `DOM` library of TypeScript, or `@types/node`.

## Supported format versions

Supported format versions: it writes `schemaVersion` **1.1**.

## Messages of an endpoint

Create the endpoint with the `observation` option, and give each
`message-observed` event to `traceMessage`:

```ts
import { createCsms, defineOffer, onEvent } from "@open-ocpp-stack/ocpp-ts";
import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v16";
import { traceMessage } from "@open-ocpp-trace/ocpp-ts";

const csms = createCsms({
  offers: [defineOffer({ version: "1.6", binding: "json", schemas })],
  observation: "metadata",
});

onEvent(csms, "message-observed", (event) => {
  const traced = traceMessage(event, { role: "csms", binding: "json", version: "1.6" });
  if (traced.ok) store(traced.record);
  else console.warn(`not traced: ${traced.reason}`);
});
```

The second argument is what the event does not say: the side that observes,
the binding and the version. An endpoint that offers several versions does not
tell which one a connection has: listen to each session instead, which is a
source of its own, and name the station.

```ts
onEvent(session, "message-observed", (event) => {
  const { role, binding, version } = session;
  const traced = traceMessage(event, { role, binding, version, identity });
  // …
});
```

[`examples/`](https://github.com/open-ocpp-trace/sdk/tree/main/typescript/packages/ocpp-ts/examples)
has two applications that write a JSONL trace: a CSMS over OCPP-J, through a
bounded event stream, and a CSMS over SOAP.

## Frames of a relay

A proxy that uses `createWireInspector` has no session. `traceObservation`
takes its observations, OCPP-J only:

```ts
import { createWireInspector } from "@open-ocpp-stack/ocpp-ts/wire";
import { traceObservation } from "@open-ocpp-trace/ocpp-ts";

const inspector = createWireInspector({
  onObservation: (observation) => {
    const traced = traceObservation(observation);
    if (traced.ok) store(traced.record);
  },
});
inspector.observe(text, {
  direction: "station-to-csms",
  version: "1.6",
  connection: { chargePointId: "CP-001" },
});
```

`connection.chargePointId` is the only part of `connection` that is copied. The
inspector does not correlate, so a reply has no `action`: consumers derive it.

## Content is opt-in

By default a record has no `raw`, `payload`, `connectorId`, error description
or error details, even when ocpp-ts was asked to keep the text. To keep them,
ask on both sides:

- ocpp-ts: `observation: "raw"` on the endpoint, or `capture: "raw"` or
  `"decoded"` on the inspector. Prefer `"decoded"`, which parses each frame
  once; it has no size bound;
- here: `traceMessage(event, source, { content: "raw" })`.

**Such records hold personal data**, badge ids for instance. Nothing is
redacted: that is for the application, before it stores the record.

## What has no record

Format v1.1 cannot represent everything that a connection carries. The result
is then `{ ok: false, reason }`, never an approximate record:

| `reason`                   | Meaning                                                                                |
| -------------------------- | -------------------------------------------------------------------------------------- |
| `not-a-message`            | another event than `message-observed`: a connection that opens or ends is no message   |
| `unknown-message-type`     | the text is not an OCPP message                                                        |
| `unsupported-message-type` | a SEND or a CALLRESULTERROR of OCPP 2.1                                                |
| `unknown-action`           | a CALL whose action is absent, or was cut by ocpp-ts after 64 characters               |
| `signed-call`              | with `content: "raw"`: a signed CALL of OCPP 2.x                                       |
| `malformed-frame`          | with `content: "raw"`: a frame that the record could not match, such as `[3,"a",{},1]` |

For the last two, the same call without `content: "raw"` gives a record of
what ocpp-ts read, without the text. For the others, keep the event itself in a
channel of its own.

## Fields

| Field           | Source                                                                                                                |
| --------------- | --------------------------------------------------------------------------------------------------------------------- |
| `timestamp`     | the clock of the endpoint or of the inspector                                                                         |
| `direction`     | the side that observes and the direction it saw                                                                       |
| `chargePointId` | the `identity` of the event, else that of the source                                                                  |
| `messageId`     | OCPP-J: that of the frame. SOAP: the `MessageID` of the request, which its response has as `RelatesTo`. Absent if cut |
| `action`        | that of the CALL, on its reply too when the session knows it                                                          |
| `connectorId`   | with `content: "raw"`, on a CALL: `connectorId` or `evse.connectorId` of the payload                                  |
| `payload`       | with `content: "raw"`; a SOAP Fault has none                                                                          |
| `error`         | `code`; `description` and `details` with `content: "raw"` over OCPP-J. For a SOAP Fault they are in `raw` only        |
| `raw`           | with `content: "raw"`: the frame or the envelope, verbatim                                                            |
| `meta.ocppTs`   | see below                                                                                                             |

`meta.ocppTs` holds, for `traceMessage`:

- `observer` (`"station"` or `"csms"`) and `direction`. `"outgoing"` says that
  the transport took the text, not that the peer received it;
- `verdict`: its `kind`, with the `reason` and the `code` of a refusal, and the
  `failure` of the validation with `content: "raw"`;
- `sequence`, and `endpointSequence` and `connectionId` when the event has them;
- `exchangeId`, over SOAP: the id that every other event of the session has.

For `traceObservation`: `observer` (`"relay"`), `size`, and `encoding`,
`truncated` and `diagnostic` when they apply. A text that is truncated, or whose
encoding is `lossy-binary`, is not the one received: `raw` is left out.

The correlation rule of the format matches ids and directions only. A trace of
several stations is best split by `chargePointId` before it is analysed.

## License

Apache-2.0

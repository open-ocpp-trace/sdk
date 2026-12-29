# Changelog

All notable changes to `@open-ocpp-trace/ocpp-ts` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this package adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `traceMessage`: the record of a message that an endpoint or a session of
  `@open-ocpp-stack/ocpp-ts` observed, over OCPP-J or SOAP.
- `traceObservation`: the record of a frame that the wire inspector of
  `@open-ocpp-stack/ocpp-ts` observed.
- Texts, payloads and error descriptions are left out unless
  `content: "raw"` asks for them.

[unreleased]: https://github.com/open-ocpp-trace/sdk/commits/main/typescript/packages/ocpp-ts

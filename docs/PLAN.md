# Improvement plan

This plan comes from a full code review of v0.2.0. Items marked ✅ ship in v0.3.0. Items marked ⏳ are still open.

## Phase 1: correctness and reliability (v0.3.0)

### Bridge and server

- ✅ **Multiple MCP clients.** Before, a second client (two Codex windows, or Codex plus Claude Code) crashed with `EADDRINUSE`. Now the first process owns port 3055 and later processes proxy their tool calls to it. When the owner exits, a proxy takes over the port on its next call.
- ✅ **Persistent pairing token.** The token is stored in `~/.open-figma-bridge/token` (mode 0600, re-chmodded on start), so restarting the MCP client no longer forces a re-pair. The plugin remembers the token in `figma.clientStorage` and connects automatically.
- ✅ **Long polling and auto-reconnect.** The server holds `/poll` for up to 20 s. The UI reconnects with backoff instead of dropping to "Disconnected" forever, so it survives background-tab timer throttling and transient errors.
- ✅ **No 120 s hangs.** Pending calls are rejected as soon as the plugin heartbeat goes stale. `notifications/cancelled` cancels queued or dispatched jobs. Result delivery retries, and oversized results return a clear error.
- ✅ **JSON-RPC compliance.**
  - Responses from the client are ignored instead of answered with -32600.
  - Batches are accepted.
  - In-flight replies are flushed before exiting on stdin EOF.
  - `/connect` validates its input before touching pending calls.
- ✅ **One version source.** The version comes from `package.json`.

### Plugin

- ✅ **Down-levelled bundle.** The bundle is lowered to ES2017 with the TypeScript compiler. Optional chaining, nullish coalescing and object spread can break the Figma main-thread sandbox, and a test now guards against them.
- ✅ **`fileKey`.**
  - The manifest sets `enablePrivatePluginApi`.
  - A key that cannot be verified is accepted with a warning instead of failing every call.
  - A mismatching key is still rejected.
- ✅ **Compact `get_design_context`.**
  - Hidden nodes are skipped (`includeHidden` to opt in).
  - Default values are stripped.
  - Defaults are now `maxNodes` 200 and `maxDepth` 8.
  - Variable and style names are resolved into dictionaries.
  - The HTML scaffold is returned as its own content block.
- ✅ **`get_variable_defs`.** It returns an official-style `{ "token/name": resolvedValue }` map, resolved for the target node's modes through `resolveForConsumer`, with colors as hex.
- ✅ **Faster searches.** Searches use `findAllWithCriteria` with `skipInvisibleInstanceChildren`.
- ✅ **Screenshots.** They default to a 2048 px maximum dimension (`maxDimension` up to 4096). Page and board bounds are computed correctly.
- ✅ **Shared code mappings.** Mappings use `setSharedPluginData`, so they are visible to teammates and survive a change of plugin ID. Legacy private data is still read.
- ✅ **Smaller fixes.**
  - Instance IDs from URLs (`I1-2;3-4`) are normalised.
  - `use_figma` validates required fields per operation.
  - In `download_assets`, one bad ID no longer aborts the batch, and raw images are opt-in.
  - `get_metadata` without `nodeId` uses the selection.
  - `destructiveHint` is set only on destructive tools.
  - Prop order is safe: `layoutMode` is applied before sizing.
- ✅ **`download_assets` output folder.** A new `outputDir` option writes the files straight into the project.

### Codegen (HTML/CSS scaffold)

- ✅ **FILL sizing.** It is resolved per axis: main axis → `flex: 1 1 0`, cross axis → `align-self: stretch`.
- ✅ **Group children.** They are positioned relative to the group (no double offset).
- ✅ **Rotation.** Uses `transform-origin: top left`.
- ✅ **Paints.** The top paint wins, and all visible paints are stacked. Linear and radial gradients are supported, and so is paint opacity.
- ✅ **Text.**
  - `JUSTIFIED` maps to `justify`.
  - Percentage line heights and letter spacing are kept.
  - Text with mixed styles is rendered as one span per segment.
- ✅ **Other properties.**
  - Per-corner radii.
  - Shadows, blur and background blur.
  - `OUTSIDE` strokes map to `outline`.
  - `WRAP` uses `row-gap`.

### Security

- ✅ **Token file permissions.** The state directory and token file are re-chmodded on every start.

### Build, CI and release

- ✅ **CI.**
  - Uses `bun install --frozen-lockfile`.
  - Type-checks tests and scripts.
  - Runs on Linux, macOS and Windows.
- ✅ **Release.**
  - Builds only after tests pass.
  - Publishes SHA-256 checksums.
  - Creates a GitHub Release with the binaries and the zipped plugin.
- ✅ **More tests.**
  - Second instance in proxy mode.
  - Token persistence.
  - Ignoring JSON-RPC responses.
  - Cancellation.
  - Codegen layout.
  - ID normalisation.
  - Down-levelled bundle.

### Tooling

- ✅ **Bun canary everywhere.** The runtime, bundler, tests, `bun lint` (type-aware, `.oxlintrc.json`) and `bun fmt` (`.oxfmtrc.json`) all run on Bun canary, pinned through `mise.toml` and used in CI.
- ✅ **TypeScript 7.** Used for type checking, and its `tsc` CLI lowers the plugin bundle to ES2017.
- ✅ **One gate.** `bun run check` runs format, lint (zero warnings), types and tests.

### Docs

- ✅ **README rewritten.**
  - Claude Code, Codex and generic setup.
  - Linux notes.
  - The stale "Verification of this ZIP" section is removed.
  - This plan is linked.

## Phase 2: parity and developer experience (open)

- ⏳ **Live smoke test in Figma Desktop.** Follow `docs/SMOKE-TEST.md`. This checks manifest `networkAccess` with an IP and port, sandbox syntax, and the motion and shader beta APIs.
- ⏳ **Framework-aware codegen.** React + Tailwind output that honours `clientFrameworks`, with variables mapped to CSS custom properties or Tailwind theme keys.
- ⏳ **Assets tied to codegen.** Automatically export nodes flagged `data-asset-needed` and rewrite the scaffold to reference them.
- ⏳ **Dev Mode data.** Surface annotations, measurements and Dev Resources in `get_design_context`.
- ⏳ **Pagination.** Cursor-based pagination for huge frames in `get_metadata` and `get_design_context`.
- ⏳ **WebSocket transport.** Optional, as an alternative to long polling. This would need `ws://` entries in the manifest.
- ⏳ **Distribution.**
  - Publish the plugin to the Figma Community, so browser and Linux users can install it without the development-plugin flow.
  - Publish the server as an npm package (`bunx open-figma-bridge`).
- ⏳ **Write toggle that expires.** Edits would switch off automatically after N minutes of inactivity.
- ⏳ **Configurable plugin port.** Settable from the plugin UI, with matching manifest domains.

# Open Figma Bridge

Independent, MIT-licensed local MCP for Figma Design and FigJam. Not affiliated with Figma. No Figma REST token, paid MCP quota, external service, telemetry, runtime npm dependencies. Figma's own permissions and feature availability still apply.

## Quick start (Codex + Figma Desktop)

Requirements: Bun 1.3+ for development (no runtime required for compiled binaries), Codex or another MCP client, access to a Figma document where plugins can run. This is source code and a development plugin, not a published Community plugin or npm package.

1. Extract the ZIP to a permanent folder. In that folder run `bun install`, `bun run check`, `bun run test` and `bun run build`.
2. Register the local server with Codex using an absolute path:
   ```sh
   codex mcp add figma-local -- /absolute/path/open-figma-bridge/dist/open-figma-bridge
   ```
   Restart Codex if necessary. The MCP process starts automatically when the client connects. Do not also start it in a separate terminal, since port 3055 is exclusive.
3. In Figma Desktop, create a new development plugin (Plugins → Development → New plugin). Use the ID Figma generates: replace the placeholder `id` in `plugin/manifest.json` with that generated ID. Import this project's `plugin/manifest.json` via Plugins → Development → Import plugin from manifest. Alternatively copy this project's plugin files into the generated plugin folder, preserving its generated ID. The manifest points to `plugin/dist/main.js` and `plugin/dist/ui.html`; rebuild with `bun run build:plugin`. Open the target Figma Design or FigJam document and run Open Figma Bridge from Development.
4. Read the pairing token created by the running server:
   ```sh
   cat ~/.open-figma-bridge/pairing-3055.txt
   ```
   On Windows PowerShell: `Get-Content "$HOME\.open-figma-bridge\pairing-3055.txt"`.
   Paste it in the plugin and press Connect. Keep the plugin running. The token rotates on every new server process; reconnect with the new token as needed.
5. Select a frame. Ask Codex to use `figma-local` to call `get_bridge_status`, `get_design_context`, `get_screenshot`, and `download_assets` for the selected frame. For editing, explicitly enable Allow edits in the plugin.

### Linux

The Bun server is intended to run on Linux, macOS and Windows. Figma Desktop's development plugin import is officially supported on macOS/Windows, not Linux. A Community-published plugin could make browser installation easier, but this project is not yet published. Local-network access from Figma's web iframe may be blocked by browser policies, including local-network permission prompts and CSP. No live browser or desktop verification was performed. Test with a desktop editor on the same machine as the server first. The project does not provide a public relay or remote forwarding.

### Generic MCP configuration

```json
{
  "mcpServers": {
    "figma-local": {
      "command": "/absolute/path/open-figma-bridge/dist/open-figma-bridge",
      "args": []
    }
  }
}
```

`bun run start` is useful for diagnostics only: the server expects newline-delimited JSON-RPC on stdin. Keep stdin open. All diagnostics are written to stderr. A separate `FIGMA_BRIDGE_PORT` is supported by the server for testing; to change the actual plugin port edit `plugin/ui.ts` and the manifest and run `bun run build:plugin`. Do not expose the bridge to the network.

## Workflows

- `get_metadata {}` lists pages; call again with `nodeId` for the outline.
- `get_design_context {"nodeId":"123:456","maxDepth":8,"maxNodes":500,"includeCSS":true}` provides a flat, bounded tree with native properties and an approximate HTML/CSS scaffold. The default target is the first selected node. IDs like `123-456` from Figma URLs are accepted. **Omit `fileKey`**: the public Plugin API normally cannot read it, so the bridge refuses to accept an unverifiable key. Open the intended file yourself.
- `get_screenshot {"nodeId":"123:456"}` returns an inline PNG image. Compare the generated implementation against the original.
- `download_assets {"nodeIds":["123:456"],"defaultFormat":"SVG"}` returns local paths (not Figma URLs) to exports and original image fills. Copy the required files into your project. They live under OS temp folders named `open-figma-bridge-*` and remain there after the process exits; delete them when no longer needed. Max 20 MiB per asset batch; up to 20 nodes and 20 raw images.
- `get_variable_defs`, `get_design_tokens`, `get_styles`, `get_components` help reuse your existing design system.
- `use_figma` is a structured, allowlisted alternative to arbitrary JS. Example (enable edits first):
  ```json
  {"operations":[{"op":"create","type":"FRAME","ref":"card","props":{"name":"Card","width":320,"height":160,"layoutMode":"VERTICAL","itemSpacing":12,"paddingTop":16,"paddingLeft":16}},{"op":"create","type":"TEXT","parentId":"$card","props":{"characters":"Hello Figma","fontSize":20,"fontName":{"family":"Inter","style":"Regular"}}}]}
  ```
  `ref` is a batch-local ID; use `$ref` for subsequent node/parent IDs. Batches are **not atomic**: on an error the already-applied prefix stays in the document, and the response includes `failedAt`. A single update can also partially apply if Figma rejects a later property. Check results before retrying, and use Figma Undo carefully.
- `generate_diagram` takes explicit graph nodes and edges (FigJam only), not Mermaid or a natural-language AI service.
- `upload_assets` accepts SVG markup or base64 raster image bytes, never URLs or arbitrary local file paths.
- `create_design_system_rules` is an MCP prompt to guide design-system analysis.

## Architecture

```
MCP client -- stdio JSON-RPC --> Bun server -- authenticated loopback HTTP --> plugin UI iframe -- postMessage --> Figma sandbox -- Plugin API --> open document
```

One active plugin per server process. The iframe polls locally (250 ms idle, 800 ms during operations); jobs run sequentially. Server uses a cryptographically random pairing token stored in a user-only file and binds only to 127.0.0.1. CORS is permissive to support sandboxed iframe origins, but all non-preflight requests require the bearer token and matching session. Editing must be enabled explicitly in the UI and is enforced on both sides. Do not share the pairing secret. Local users/processes with access to your account are trusted; this is not a multi-tenant security boundary. Disconnection is detected by heartbeat and timeouts; an already dispatched operation may still finish. Plugin document changes can be synced by Figma itself; this is not an offline editor.

This implementation uses a small dependency-free MCP stdio subset (initialize, ping, tools/list, tools/call, prompts/list and prompts/get), negotiates supported protocol versions through 2025-11-25, and does not claim support for every MCP extension or the newer 2026 protocol. No official SDK dependency. Compatible client behavior requires live validation. The included tests simulate the client and plugin; they do not launch Figma.

## Compatibility and verification

See [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) for the official tools matrix and [docs/SMOKE-TEST.md](docs/SMOKE-TEST.md) for the real-editor checklist. Native Figma access (including motion, shaders, version history, libraries) may fail depending on document type, permissions or editor version. The scaffold does not fully reproduce gradients, vectors, effects, component instances, rich text, responsive behavior or Figma's proprietary code generation. No paid-only capability is unlocked.

## Development and distribution (v0.2.0)

```sh
bun install
bun run check        # TypeScript server and plugin checks
bun run test         # build plugin and run bun:test
bun run build        # plugin JS/HTML + standalone server executable
bun run test:binary  # repeat MCP integration test against compiled executable
```

For development, register `codex mcp add figma-local -- bun /absolute/path/open-figma-bridge/server/index.ts`.
For distribution, run `bun build --compile server/index.ts --outfile dist/open-figma-bridge`.
Cross-compile, for example, with `bun build --compile --target=bun-linux-arm64 server/index.ts --outfile dist/open-figma-bridge-linux-arm64`. Windows binaries use `.exe`. Compiled binaries embed Bun; users do not need Bun or Node installed. The Figma plugin remains a separate installation because it runs inside Figma.

The GitHub Actions CI checks types, tests source and tests the compiled binary on Linux. The tag/manual build workflow produces downloadable workflow artifacts for Linux x64/ARM64, macOS x64/ARM64, and Windows x64, plus the plugin. It does not automatically publish a GitHub Release or a Community plugin.

All authored server, plugin, build scripts and tests use TypeScript. The server uses Bun's Node-compatible standard library (no runtime package dependencies). Plugin APIs with dynamic node properties and optional beta methods use an explicitly dynamic adapter; full native API typing remains a future refinement. TypeScript and Figma/Node declarations are development-only dependencies.

### Verification of this ZIP

Bun is not available in the packaging environment, and npm registry DNS resolution failed. The strict server TypeScript check passed using installed Node declarations. The plugin check passed with a temporary minimal host declaration, not the official installed Figma declarations. The included plugin build was transpiled with TypeScript and all four regression tests passed in Node 22 with a temporary `node:test` adapter and TypeScript stripping; the actual project uses `bun:test`. No native Bun executable was produced or executed, and no lockfile was fabricated. Run the commands above or CI to validate the Bun toolchain and generate `bun.lock`. Real Figma and Codex integration remains unverified.

# Live smoke test (not yet performed)

Use a disposable Starter-plan Figma Design file with edit access and a frame containing text, image fill, variable binding, instance and nested auto layout. Install with `install.sh` and import `~/.local/share/open-figma-bridge/plugin/manifest.json` as described in the README.

- [ ] Run `install.sh`: binary in `~/.local/bin`, plugin files written, `figma-local` registered in Claude Code and Codex.
- [ ] Start the MCP client; verify `~/.open-figma-bridge/token` exists (mode 0600) and `get_bridge_status` reports disconnected.
- [ ] Import the manifest: confirm Figma accepts `networkAccess` (IP with port, `devAllowedDomains`) and `enablePrivatePluginApi`.
- [ ] Launch the plugin, pair with the token and verify connected status and file/selection display. Close and reopen the plugin: it must reconnect without asking for the token.
- [ ] Verify wrong token and second simultaneous session are rejected.
- [ ] `get_metadata` lists pages; node outline returns correct IDs and bounds.
- [ ] Select frame; `get_design_context` returns geometry, layout, text segments, component references and HTML scaffold; `get_screenshot` produces valid PNG rendered by client.
- [ ] `download_assets` returns readable local SVG, PNG and source image files; copy them into project.
- [ ] `get_variable_defs` returns expected aliases and styles; `get_design_tokens` returns collections and modes.
- [ ] Attempt write while unchecked; confirm rejection. Enable edits and create a frame and text via `use_figma`. Update text, reparent and delete a test node. Undo carefully and compare the document.
- [ ] Test version history only if permitted. Test library and shader APIs only with available assets. Test native Motion with animated top-level frame.
- [ ] In FigJam, test explicit graph creation and metadata/screenshot.
- [ ] Restart the MCP client: the plugin must reconnect by itself with the same token.
- [ ] Start a second MCP client: `get_bridge_status` reports `role: "proxy"` and tools work from both.
- [ ] Leave Figma in the background for several minutes, then call a tool: the bridge must still answer.
- [ ] Pass `fileKey` from a Figma URL: verify it is either matched or accepted with a warning.
- [ ] Test browser (including Linux) after Community distribution; verify local-network permission and CSP. No cloud relay is provided.

## Automated tests

`bun run check`, `bun run test` (16 tests) and `bun run test:binary` pass on Bun 1.4 and run in CI on Linux, macOS and Windows. They simulate the MCP client and the plugin protocol (including a vm-sandboxed run of the built plugin bundle); they do not launch Figma.

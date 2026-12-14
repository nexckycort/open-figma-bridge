# Live smoke test (not yet performed)

Use a disposable Starter-plan Figma Design file with edit access and a frame containing text, image fill, variable binding, instance and nested auto layout. Use a generated development plugin ID as described in README.

- [ ] Start Codex MCP; verify token file and `get_bridge_status` disconnected.
- [ ] Import and launch plugin. Pair with token. Verify connected status and file/selection display.
- [ ] Verify wrong token and second simultaneous session are rejected.
- [ ] `get_metadata` lists pages; node outline returns correct IDs and bounds.
- [ ] Select frame; `get_design_context` returns geometry, layout, text segments, component references and HTML scaffold; `get_screenshot` produces valid PNG rendered by client.
- [ ] `download_assets` returns readable local SVG, PNG and source image files; copy them into project.
- [ ] `get_variable_defs` returns expected aliases and styles; `get_design_tokens` returns collections and modes.
- [ ] Attempt write while unchecked; confirm rejection. Enable edits and create a frame and text via `use_figma`. Update text, reparent and delete a test node. Undo carefully and compare the document.
- [ ] Test version history only if permitted. Test library and shader APIs only with available assets. Test native Motion with animated top-level frame.
- [ ] In FigJam, test explicit graph creation and metadata/screenshot.
- [ ] Disconnect and restart client; old token must fail and new token must pair.
- [ ] Test browser (including Linux) after Community distribution; verify local-network permission and CSP. No cloud relay is provided.

## Automated tests actually run (v0.2.0)

All four regression cases passed under Node 22 with TypeScript stripping, a temporary node:test import adapter and TypeScript-transpiled plugin bundles. The strict server type check passed; the plugin check used a temporary minimal host declaration. Bun and the official Figma declarations were unavailable in the packaging environment. Run `bun install`, `bun run check`, `bun run test` and `bun run test:binary` in a Bun environment. No compiled executable or real Figma runtime was tested here.

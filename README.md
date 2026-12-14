# Open Figma Bridge

A free, open-source (MIT) local [MCP](https://modelcontextprotocol.io) server for Figma Design and FigJam. Coding agents such as Claude Code, Codex, Cursor and others can use it to read designs, export assets, read variables and edit files.

It works through a small Figma plugin that you run in the file. Everything stays on your machine:

- **No Figma API token.** It does not use the Figma REST API.
- **No rate limits and no paid seat.** It does not depend on the official MCP quota.
- **No cloud service and no telemetry.**
- **No runtime dependencies.** The server is a single executable.

Figma's own permissions still apply. This project is not affiliated with Figma.

```
MCP client ──stdio──▶ open-figma-bridge ──HTTP (127.0.0.1:3055, token)──▶ plugin UI ──postMessage──▶ plugin sandbox ──Plugin API──▶ open file
```

## Quick start

### 1. Install

Linux and macOS:

```sh
curl -fsSL https://raw.githubusercontent.com/nexckycort/open-figma-bridge/main/install.sh | bash
```

[`install.sh`](install.sh) does the following:

1. Downloads the latest release binary for your platform (x64 or arm64).
2. Verifies it against `checksums.txt`.
3. Installs it to `~/.local/bin/ofb`.
4. Runs `ofb install`, which:
   - writes the Figma plugin files to `~/.local/share/open-figma-bridge/plugin`,
   - creates the pairing token,
   - registers the `figma-local` MCP server in **Claude Code** and **Codex** if they are installed.

It never uses sudo.

Installer options (environment variables):

| Variable              | Effect                                                     |
| --------------------- | ---------------------------------------------------------- |
| `OFB_VERSION=v0.4.0`  | Installs that release instead of the latest.               |
| `OFB_INSTALL_DIR=DIR` | Uses another binary directory.                             |
| `OFB_NO_CLIENTS=1`    | Skips registering the MCP server in Claude Code and Codex. |
| `OFB_NO_SETUP=1`      | Installs only the binary.                                  |

Everyday commands:

```sh
ofb token       # print the pairing token
ofb upgrade     # update to the latest release (verified with checksums.txt)
ofb install     # rewrite plugin files and client registrations
ofb uninstall   # remove registrations and plugin files
```

**Windows:** download `open-figma-bridge-windows-x64.exe` from [Releases](https://github.com/nexckycort/open-figma-bridge/releases) and run `open-figma-bridge-windows-x64.exe install`.

**Other MCP clients:** use the installed binary as the command:

```json
{
  "mcpServers": {
    "figma-local": {
      "command": "/home/you/.local/bin/ofb",
      "args": []
    }
  }
}
```

You can run several clients or sessions at once. The first process owns port 3055, and later processes forward their calls to it. If the owner exits, another process takes over automatically.

### 2. Load the plugin in Figma

In Figma Desktop, go to **Plugins → Development → Import plugin from manifest…** and pick `~/.local/share/open-figma-bridge/plugin/manifest.json`. The installer prints the exact path. Then open your Design or FigJam file and run **Open Figma Bridge** from **Plugins → Development**.

**No Figma Desktop?** Figma only lets you import development plugins in the desktop app (macOS and Windows). Your options:

- **Linux:** the unofficial [figma-linux](https://flathub.org/apps/io.github.Figma_Linux.figma_linux) client (`flatpak install flathub io.github.Figma_Linux.figma_linux`, or `figma-linux-bin` on the AUR) has a **Plugins → Development** menu.
- **Browser:** the plugin has to be published to Figma Community first. Chrome then asks once to allow figma.com to reach the local network (`127.0.0.1:3055`). Accept that prompt.

### 3. Pair once

Paste the token printed by the installer (or by `ofb token`) into the plugin and press **Connect**. Pairing is a one-time step:

- The token persists across server restarts.
- The plugin remembers it.
- The plugin reconnects on its own when the MCP client restarts.

To rotate the token, delete `~/.open-figma-bridge/token` and restart your MCP client.

### From source

You need [Bun](https://bun.sh) canary (`bun upgrade --canary`, or `mise install` with the included `mise.toml`).

```sh
git clone https://github.com/nexckycort/open-figma-bridge.git
cd open-figma-bridge
bun install
bun run build                       # plugin/dist/* and dist/open-figma-bridge
./dist/open-figma-bridge install    # plugin files + client registration
```

### 4. Use it

Select a frame and ask your agent, for example: _"Use figma-local to implement the selected frame: call get_design_context, get_screenshot and download_assets."_

Editing is off by default. Turn on **Allow edits to this file** in the plugin only when you want the agent to change the document.

## Tools

The bridge offers tools in two groups:

- **Official names:** tools with the same names as Figma's Dev Mode MCP server (see [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md)).
- **Local tools:** additional local helpers.

| Tool                                                                                                  | What it returns                                                                                                                                                                                                                                                                                                           |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_design_context`                                                                                  | Compact tree of the visible layers: layout, sizing, typography, paints, effects and component references, with default values removed. Also returns dictionaries of variable and style names, and an HTML/CSS scaffold as a separate block. Accepts `maxNodes` (default 200), `maxDepth` (default 8) and `includeHidden`. |
| `get_metadata`                                                                                        | Sparse XML outline of the selection or of a node. With no selection, it lists the pages.                                                                                                                                                                                                                                  |
| `get_screenshot`                                                                                      | Inline PNG image (longest side clamped to `maxDimension`, default 2048 px).                                                                                                                                                                                                                                               |
| `get_variable_defs`                                                                                   | `defs` map of the form `{"color/primary": "#0D99FF", ...}`, resolved for the node's active modes, plus the full variable, collection and style records.                                                                                                                                                                   |
| `download_assets`                                                                                     | Exports nodes to SVG, PNG, JPG or PDF. Use `outputDir` to write straight into your project, and `includeRawImages` to also save the original bitmaps.                                                                                                                                                                     |
| `search_design_system`, `get_components`, `get_styles`, `get_design_tokens`, `get_libraries`          | Lets the agent reuse your existing design system.                                                                                                                                                                                                                                                                         |
| `use_figma`                                                                                           | Structured, allowlisted edits (create, update, delete, move, select, clone) with `$ref` placeholders. Not arbitrary JavaScript. Batches are **not atomic**.                                                                                                                                                               |
| `upload_assets`, `generate_diagram`, `save_file_version`, code-mapping tools, motion and shader tools | See the tool descriptions.                                                                                                                                                                                                                                                                                                |

Node IDs copied from Figma URLs work as they are (`node-id=123-456` and instance paths such as `I1-2;3-4`). `fileKey` is optional. The bridge always works on the file where the plugin runs. If the plugin can read the file key and it does not match, the call is rejected.

Example `use_figma` batch:

```json
{
  "operations": [
    {
      "op": "create",
      "type": "FRAME",
      "ref": "card",
      "props": {
        "name": "Card",
        "layoutMode": "VERTICAL",
        "itemSpacing": 12,
        "paddingTop": 16,
        "paddingLeft": 16,
        "width": 320,
        "height": 160
      }
    },
    {
      "op": "create",
      "type": "TEXT",
      "parentId": "$card",
      "props": {
        "characters": "Hello Figma",
        "fontSize": 20,
        "fontName": { "family": "Inter", "style": "Regular" }
      }
    }
  ]
}
```

## Linux and the browser

Figma Desktop is officially available only on macOS and Windows, and development plugins can only be imported from the desktop app. On Linux you have these options:

- **Unofficial desktop wrapper.** Use one, such as [figma-linux](https://github.com/Figma-Linux/figma-linux). It reportedly supports development plugins; this is not verified here.
- **Remote MCP client.** Run the plugin on a macOS or Windows machine and the MCP client there.
- **Community plugin.** Wait for the plugin to be published to the Figma Community; this is on the [plan](docs/PLAN.md).

The server itself runs on Linux, macOS and Windows. In browsers, calls to `127.0.0.1` may trigger local-network permission prompts.

## Security model

- **Network exposure.** The server binds to `127.0.0.1` only and checks the `Host` header, which blocks DNS rebinding.
- **Authentication.** Every request needs the 192-bit bearer token. The token file is `0600` inside a `0700` directory, and both modes are enforced on every start.
- **Edit permission.** Edits need explicit permission in the plugin, and both the server and the plugin enforce it.
- **Local files.** Asset filenames are sanitised and limited to an allowlist of extensions. The server never fetches URLs.
- **Trust boundary.** Local processes running as your user are trusted; this is not a multi-tenant boundary.
- **Untrusted content.** Layer names and text in a design are untrusted input for your agent.

## Development

```sh
bun install
bun run check        # bun fmt --check + bun lint + tc + test (what CI runs)
bun run fmt:fix      # bun fmt (config: .oxfmtrc.json)
bun run lint:fix     # bun lint --fix (config: .oxlintrc.json, type-aware)
bun run tc           # TypeScript 7 (tsgo): server, scripts, tests and plugin
bun run test         # builds the plugin and runs bun:test
bun run build        # plugin (lowered to ES2017 with tsc) + standalone server
bun run test:binary  # MCP integration tests against the compiled executable
```

Tooling: Bun canary for the runtime, bundler, tests, linter and formatter; TypeScript 7 for type checking and for down-levelling the plugin bundle.

- `server/`: MCP over stdio (`mcp.ts`), loopback bridge with long polling and proxy mode (`bridge.ts`), tool schemas (`tools.ts`) and the HTML/CSS scaffold (`codegen.ts`).
- `plugin/`: Figma sandbox (`main.ts`), UI iframe (`ui.ts`) and the shared protocol (`protocol.ts`).
- Environment variables:
  - `FIGMA_BRIDGE_PORT` (default 3055). The plugin and manifest use 3055; change `plugin/ui.ts` and `plugin/manifest.json` too if you change it.
  - `FIGMA_BRIDGE_STATE_DIR` (default `~/.open-figma-bridge`).

CI (Bun canary) runs format, lint, type checks and tests on Linux, macOS and Windows. Pushing a `v*` tag builds the release binaries and the plugin zip with SHA-256 checksums and publishes a GitHub Release.

## Status

The automated tests simulate the MCP client and the plugin. They do not launch Figma. Run the live checklist in [docs/SMOKE-TEST.md](docs/SMOKE-TEST.md) before relying on a feature, and see [docs/PLAN.md](docs/PLAN.md) for the roadmap.

## License

MIT

# Official tool coverage (documentation checked 2026-12-13)

Source: https://developers.figma.com/docs/figma-mcp-server/tools-and-prompts/

The names are based on the published index. This is a clean-room independent implementation against the Plugin API, not a copy of Figma's internal code or a drop-in replacement of exact argument/response schemas. Status indicates code implemented, **not verified in a live Figma editor**. Open-file scope applies throughout; `fileKey` is optional and verified only when the plugin can read it.

| Official name                | Coverage in this project                                                                                                                                                                                                            |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| download_assets              | Implemented: local files (optional `outputDir`), optional raw source images; explicit default format, not each node's export presets.                                                                                               |
| export_video                 | Implemented: MP4 native export; compatible animated top-level frame only; size/time limits.                                                                                                                                         |
| get_code_connect_map         | Partial: independent shared-plugin-data mappings, not the official service.                                                                                                                                                         |
| get_code_connect_suggestions | Partial: component inventory for the agent to make suggestions.                                                                                                                                                                     |
| get_comments                 | Unavailable: no file-comment access through public Plugin API.                                                                                                                                                                      |
| get_context_for_code_connect | Partial: local component metadata, no official service.                                                                                                                                                                             |
| get_design_context           | Implemented independently: compact visible-layer tree with defaults stripped, variable/style name dictionaries, optional native CSS and an approximate HTML/CSS scaffold block. No proprietary React/Tailwind generation (planned). |
| get_figjam                   | Implemented: XML and optional single target screenshot.                                                                                                                                                                             |
| get_generative_plugin        | Unavailable: no public source-management interface used.                                                                                                                                                                            |
| get_libraries                | Partial: enabled library variable collections only.                                                                                                                                                                                 |
| get_metadata                 | Implemented: XML outline of the selection or a node; page list when nothing is selected.                                                                                                                                            |
| get_motion_context           | Partial: native beta animation data, not generated CSS or Motion snippets.                                                                                                                                                          |
| get_screenshot               | Implemented: inline PNG, first selected node or explicit ID.                                                                                                                                                                        |
| get_shader                   | Partial: available metadata and exposed properties, not source.                                                                                                                                                                     |
| get_variable_defs            | Implemented: `defs` name→value map resolved for the node's modes (colors as hex), plus variables, collections and styles with alias traversal.                                                                                      |
| list_file_shaders            | Partial: applied IDs and available metadata, not source/version archives.                                                                                                                                                           |
| list_generative_plugins      | Unavailable.                                                                                                                                                                                                                        |
| list_shaders                 | Partial: available shader metadata, not full owned source library.                                                                                                                                                                  |
| search_design_system         | Partial: current file's components, variables and styles, optional enabled library variables.                                                                                                                                       |
| whoami                       | Partial: current user ID/name and editor type; no plan, seat or email.                                                                                                                                                              |
| add_code_connect_map         | Partial: independent plugin-data mappings.                                                                                                                                                                                          |
| create_branch                | Unavailable: file-management service.                                                                                                                                                                                               |
| create_generative_plugin     | Unavailable.                                                                                                                                                                                                                        |
| create_new_file              | Unavailable: plugin requires an open file.                                                                                                                                                                                          |
| create_shader                | Unavailable: source build/deploy service.                                                                                                                                                                                           |
| generate_diagram             | Partial: explicit graph of editable FigJam nodes/edges, no Mermaid parser or AI generation.                                                                                                                                         |
| generate_figma_design        | Unavailable: live website capture pipeline not implemented.                                                                                                                                                                         |
| generate_image               | Unavailable: no bundled model; use upload_assets for supplied image.                                                                                                                                                                |
| generate_vector_illustration | Unavailable: no bundled model; use upload_assets for supplied SVG.                                                                                                                                                                  |
| html_to_figma                | Not implemented: HTML/CSS layout reconstruction is a separate project.                                                                                                                                                              |
| save_file_version            | Implemented if permitted by native Figma API and account.                                                                                                                                                                           |
| send_code_to_figma           | Unavailable: Make/code-layer service.                                                                                                                                                                                               |
| send_code_connect_mappings   | Partial: independent local mappings in a non-atomic batch.                                                                                                                                                                          |
| send_feedback                | Intentionally omitted; no telemetry or official feedback integration.                                                                                                                                                               |
| set_comment_resolved_state   | Unavailable.                                                                                                                                                                                                                        |
| update_generative_plugin     | Unavailable.                                                                                                                                                                                                                        |
| update_shader                | Unavailable: no source build/deploy service.                                                                                                                                                                                        |
| upload_assets                | Partial: explicit SVG or base64 raster placement, not remote upload service.                                                                                                                                                        |
| use_figma                    | Partial: structured CRUD and selection, not arbitrary JavaScript or complete Plugin API.                                                                                                                                            |

Additional MCP prompt: `create_design_system_rules` (independent implementation). Weave tools and Figma-hosted skills/resources are not implemented; Weave uses separate paid credits.

## Additional local tools

`get_selection`, `get_document`, `get_node`, `get_node_json`, `query_nodes`, `get_styles`, `get_components`, `get_design_tokens`, `get_css`, `set_selection`, `create_node`, `update_node`, `delete_node`, `move_node`, `undo`, `get_bridge_status`.

## References

- Public plugin API: https://developers.figma.com/docs/plugins/api/figma/
- Manifest and local network permissions: https://developers.figma.com/docs/plugins/manifest/
- Export API: https://developers.figma.com/docs/plugins/api/ExportSettings/
- Enabled library scope: https://developers.figma.com/docs/plugins/api/figma-teamlibrary/
- Motion beta: https://developers.figma.com/docs/plugins/api/figma-motion/
- Shader metadata: https://developers.figma.com/docs/plugins/api/Shader/
- MCP transport: https://modelcontextprotocol.io/specification/2025-11-25/basic/transports

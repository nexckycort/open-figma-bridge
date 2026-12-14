// Messages exchanged between the plugin sandbox (main.ts) and its UI iframe (ui.ts).

/** Tools that change the document. Must match `writeTools` in server/tools.ts (enforced by tests). */
export const WRITE_TOOLS = [
  'add_code_connect_map',
  'send_code_connect_mappings',
  'save_file_version',
  'upload_assets',
  'generate_diagram',
  'use_figma',
  'set_selection',
  'create_node',
  'update_node',
  'delete_node',
  'move_node',
  'undo',
]

export interface DocumentInfo {
  name: string
  editorType: string
  page: { id: string; name: string }
  selection: { id: string; name: string; type: string }[]
  [key: string]: unknown
}

export type UiToMain =
  | { type: 'job'; id: string; tool: string; args: Record<string, any> }
  | { type: 'permissions'; write: boolean }
  | { type: 'info' }
  | { type: 'load-token' }
  | { type: 'save-token'; token: string }

export type MainToUi =
  | { type: 'info'; document: DocumentInfo }
  | { type: 'token'; token: string }
  | {
      type: 'result'
      id: string
      ok: boolean
      result?: unknown
      error?: string
    }

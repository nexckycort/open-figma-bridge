export interface Schema {
  type: 'string' | 'number' | 'boolean' | 'object' | 'array' | 'integer'
  description?: string
  enum?: string[]
  items?: Schema
  maxItems?: number
  minimum?: number
  maximum?: number
  properties?: Record<string, Schema>
  required?: string[]
  additionalProperties?: boolean
}

export interface Tool {
  name: string
  description: string
  inputSchema: Schema
  annotations: {
    readOnlyHint: boolean
    destructiveHint: boolean
    idempotentHint?: boolean
    openWorldHint: boolean
  }
}

type Kind = 'read' | 'write' | 'destructive'

const str: Schema = { type: 'string' }
const num: Schema = { type: 'number' }
const bool: Schema = { type: 'boolean' }
const obj: Schema = { type: 'object' }
const d = (schema: Schema, description: string): Schema => ({
  ...schema,
  description,
})
const en = (...values: string[]): Schema => ({ type: 'string', enum: values })
const arr = (items: Schema, maxItems = 100): Schema => ({
  type: 'array',
  items,
  maxItems,
})
const int = (minimum: number, maximum: number): Schema => ({
  type: 'integer',
  minimum,
  maximum,
})

const nodeId = d(
  str,
  'Node ID such as "123:456". IDs copied from Figma URLs ("123-456", "I1-2;3-4") are accepted. Defaults to the first selected layer.'
)
const fileKey = d(
  str,
  'Optional. Figma file key from a URL. Verified against the open file when the plugin can read it; otherwise ignored with a warning. The bridge always works on the file where the plugin is running.'
)
const target = { nodeId, fileKey }
const scope = {
  ...target,
  maxDepth: d(int(0, 30), 'Maximum depth below the target (default 8).'),
  maxNodes: d(int(1, 5000), 'Maximum nodes returned (default 200).'),
  includeHidden: d(bool, 'Include invisible layers (default false).'),
}
const nodeTypes = en(
  'FRAME',
  'RECTANGLE',
  'ELLIPSE',
  'TEXT',
  'COMPONENT',
  'SECTION',
  'STICKY'
)

export const tools: Tool[] = []
const writeTools = new Set<string>()

function add(
  name: string,
  description: string,
  properties: Record<string, Schema> = {},
  required: string[] = [],
  kind: Kind = 'read'
) {
  if (kind !== 'read') writeTools.add(name)
  tools.push({
    name,
    description,
    inputSchema: {
      type: 'object',
      properties,
      required,
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: kind === 'read',
      destructiveHint: kind === 'destructive',
      openWorldHint: false,
    },
  })
}

// Figma Dev Mode MCP-compatible names.
add(
  'get_design_context',
  'Primary tool for implementing a design. Returns a compact tree of visible layers (layout, sizing, typography, paints, effects, component references), dictionaries of the variables and styles they use, and an approximate HTML/CSS scaffold as a separate block. Pair it with get_screenshot as the visual source of truth. Uses the current selection if nodeId is omitted.',
  {
    ...scope,
    includeCSS: d(
      bool,
      "Also include Figma's native CSS per node (larger output)."
    ),
    includeCode: d(bool, 'Include the HTML/CSS scaffold (default true).'),
    clientLanguages: d(
      str,
      'Languages used by the client project, e.g. "typescript".'
    ),
    clientFrameworks: d(
      str,
      'Frameworks used by the client project, e.g. "react,tailwind". Used as a translation hint.'
    ),
  }
)
add(
  'get_metadata',
  'Sparse XML outline (IDs, names, types, positions, sizes) of the selection or of a node. Without nodeId and without a selection, it lists the pages. Good for exploring large files before calling get_design_context on a smaller node.',
  scope
)
add(
  'get_screenshot',
  'Return a PNG of a node or the first selected layer as an inline MCP image.',
  {
    ...target,
    scale: d(num, 'Export scale between 0.01 and 4 (default 1).'),
    maxDimension: d(
      int(64, 4096),
      'Clamp the longest side to this many pixels (default 2048).'
    ),
  }
)
add(
  'get_variable_defs',
  'Variables and styles used by the target subtree. Returns `defs`, a {"token/name": value} map resolved for the node\'s active modes (colors as hex), plus full variable, collection and style records.',
  scope
)
add(
  'download_assets',
  'Export nodes (and optionally their original image fills) to local files and return the paths.',
  {
    ...target,
    nodeIds: d(arr(str, 20), 'Up to 20 node IDs. Defaults to the target node.'),
    defaultFormat: en('PNG', 'JPG', 'SVG', 'PDF'),
    defaultScale: d(num, 'Raster scale 0.01–4 (default 2).'),
    includeRawImages: d(
      bool,
      'Also save the original bitmap of image fills (default false).'
    ),
    outputDir: d(
      str,
      "Absolute directory where files are written, e.g. your project's assets folder. Defaults to a private temporary folder."
    ),
  }
)
add(
  'export_video',
  'Export an animated top-level frame as MP4 if the installed Figma editor supports it.',
  target
)
add(
  'get_motion_context',
  'Read native timelines, animations and keyframes (beta API; no generated motion code).',
  { ...scope, recursive: bool }
)
add(
  'list_shaders',
  'List shaders available to the current file (metadata only).'
)
add(
  'list_file_shaders',
  'List shader IDs applied to layers in the open file, with available metadata.',
  { fileKey, maxNodes: int(1, 50000) }
)
add(
  'get_shader',
  'Read available shader metadata and exposed property definitions (not source code).',
  { id: str },
  ['id']
)
add('get_figjam', 'Read a FigJam outline and an optional PNG preview.', {
  ...scope,
  includeScreenshot: bool,
})
add(
  'get_libraries',
  'List enabled library variable collections (not a catalog of every Figma library).'
)
add(
  'search_design_system',
  'Search local components, variables and styles; optionally search enabled library variables.',
  { query: str, includeLibraries: bool, limit: int(1, 200) },
  ['query']
)
add(
  'whoami',
  'Read the current plugin user and editor type. Plan, email and seat information are not available.'
)
add(
  'get_code_connect_map',
  'Read component-to-code mappings stored in the file by this bridge (independent of official Code Connect).',
  target
)
add(
  'add_code_connect_map',
  'Store a component-to-source mapping on a component (shared with everyone who uses the bridge on this file).',
  { ...target, componentName: str, source: str, label: str },
  ['componentName', 'source'],
  'write'
)
add(
  'get_context_for_code_connect',
  'Read component properties and metadata useful for writing a code mapping.',
  target
)
add(
  'get_code_connect_suggestions',
  'List local components with their existing mapping metadata; the agent proposes the actual mappings.',
  { query: str, limit: int(1, 200) }
)
add(
  'send_code_connect_mappings',
  'Save several component mappings in one sequential, non-atomic batch.',
  {
    mappings: arr(
      {
        type: 'object',
        properties: {
          nodeId: str,
          componentName: str,
          source: str,
          label: str,
        },
        required: ['nodeId', 'componentName', 'source'],
        additionalProperties: false,
      },
      50
    ),
  },
  ['mappings'],
  'write'
)
add(
  'save_file_version',
  'Save a named version in Figma version history, if the file and account allow it.',
  { title: str, description: str, fileKey },
  ['title'],
  'write'
)
add(
  'upload_assets',
  'Place supplied SVG markup or base64 raster images on the current page. Never fetches URLs or reads local files.',
  {
    assets: arr(
      {
        type: 'object',
        properties: {
          name: str,
          svg: str,
          base64: str,
          x: num,
          y: num,
          width: num,
          height: num,
          parentId: str,
        },
        additionalProperties: false,
      },
      20
    ),
  },
  ['assets'],
  'write'
)
add(
  'generate_diagram',
  'Create editable FigJam shapes and connectors from an explicit graph of nodes and edges.',
  {
    nodes: arr(
      {
        type: 'object',
        properties: { id: str, label: str, x: num, y: num },
        required: ['id', 'label'],
        additionalProperties: false,
      },
      50
    ),
    edges: arr(
      {
        type: 'object',
        properties: { from: str, to: str, label: str },
        required: ['from', 'to'],
        additionalProperties: false,
      },
      100
    ),
  },
  ['nodes'],
  'write'
)
add(
  'use_figma',
  'Run structured node operations (create, update, delete, move, select, clone) in the open document. No arbitrary JavaScript. Use `ref` to name a created node and `$ref` to refer to it later in the same batch. The batch runs in order and is NOT atomic: on error, `failedAt` reports the index and earlier operations stay applied.',
  {
    operations: arr(
      {
        type: 'object',
        properties: {
          op: en('create', 'update', 'delete', 'move', 'select', 'clone'),
          nodeId: str,
          parentId: str,
          type: nodeTypes,
          props: obj,
          index: int(0, 100000),
          ref: str,
        },
        required: ['op'],
        additionalProperties: false,
      },
      100
    ),
  },
  ['operations'],
  'destructive'
)

// Additional local tools.
add(
  'get_selection',
  'Read the current selection on the active page, with node IDs.'
)
add('get_document', 'List pages and the active document context.')
add(
  'get_node',
  'Read one node with bounded descendants (same format as get_design_context, without the scaffold).',
  scope
)
add(
  'get_node_json',
  'Export Figma REST-shaped JSON for one node. Can be very large.',
  target
)
add(
  'query_nodes',
  'Search layer names or node types on the current page or on all pages.',
  { query: str, nodeType: str, allPages: bool, limit: int(1, 500) }
)
add('get_styles', 'List local paint, text, effect and grid styles.')
add('get_components', 'List local components and component sets.', {
  query: str,
  limit: int(1, 200),
})
add(
  'get_design_tokens',
  'List local variables and collections, including modes and aliases.'
)
add('get_css', "Get Figma's native CSS for a node.", target)
add(
  'set_selection',
  'Select nodes on the active page and optionally zoom to them.',
  { nodeIds: arr(str, 100), zoom: bool },
  ['nodeIds'],
  'write'
)
add(
  'create_node',
  'Create a node with explicit properties. See use_figma for batches.',
  { type: nodeTypes, parentId: str, props: obj },
  ['type'],
  'write'
)
add(
  'update_node',
  'Update allowlisted node properties.',
  { nodeId: str, props: obj },
  ['nodeId', 'props'],
  'write'
)
add(
  'delete_node',
  'Remove a node from the document.',
  { nodeId: str },
  ['nodeId'],
  'destructive'
)
add(
  'move_node',
  'Reparent a node, optionally at a child index.',
  { nodeId: str, parentId: str, index: int(0, 100000) },
  ['nodeId', 'parentId'],
  'write'
)
add(
  'undo',
  'Trigger Figma undo. This can also undo the last edit made by the user; use with care.',
  {},
  [],
  'destructive'
)
add(
  'get_bridge_status',
  'Report the plugin connection, write permission, active document, bridge role and version.'
)

export { writeTools }

export function validate(
  value: unknown,
  schema: Schema,
  path = 'arguments'
): void {
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw Error(`${path} must be an object`)
    for (const key of schema.required || []) {
      if (!Object.hasOwn(value, key)) throw Error(`${path}.${key} is required`)
    }
    for (const [k, v] of Object.entries(value)) {
      if (schema.properties && Object.hasOwn(schema.properties, k))
        validate(v, schema.properties[k], `${path}.${k}`)
      else if (schema.additionalProperties === false)
        throw Error(`${path}.${k} is not a known parameter`)
    }
  }
  if (schema.type === 'array') {
    if (!Array.isArray(value)) throw Error(`${path} must be an array`)
    if (value.length > (schema.maxItems ?? Infinity))
      throw Error(`${path} accepts at most ${schema.maxItems} items`)
    value.forEach((v, i) => validate(v, schema.items!, `${path}[${i}]`))
  }
  if (schema.type === 'string' && typeof value !== 'string')
    throw Error(`${path} must be a string`)
  if (schema.type === 'boolean' && typeof value !== 'boolean')
    throw Error(`${path} must be a boolean`)
  if (schema.type === 'number' || schema.type === 'integer') {
    if (typeof value !== 'number' || !Number.isFinite(value))
      throw Error(`${path} must be a number`)
    if (schema.type === 'integer' && !Number.isInteger(value))
      throw Error(`${path} must be an integer`)
    if (
      value < (schema.minimum ?? -Infinity) ||
      value > (schema.maximum ?? Infinity)
    ) {
      throw Error(
        `${path} must be between ${schema.minimum} and ${schema.maximum}`
      )
    }
  }
  if (
    schema.enum &&
    (typeof value !== 'string' || !schema.enum.includes(value))
  )
    throw Error(`${path} must be one of ${schema.enum.join(', ')}`)
}

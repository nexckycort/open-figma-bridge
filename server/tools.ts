export interface Schema {
    type: 'string' | 'number' | 'boolean' | 'object' | 'array' | 'integer';
    enum?: string[];
    items?: Schema;
    maxItems?: number;
    minimum?: number;
    maximum?: number;
    properties?: Record<string, Schema>;
    required?: string[];
    additionalProperties?: boolean;
}
export interface Tool {
    name: string;
    description: string;
    inputSchema: Schema;
    annotations: {
        readOnlyHint: boolean;
        destructiveHint: boolean;
        openWorldHint: boolean;
    };
}
const str: Schema = { type: 'string' }, num: Schema = { type: 'number' }, bool: Schema = { type: 'boolean' }, obj: Schema = { type: 'object' };
const en = (...values: string[]): Schema => ({ type: 'string', enum: values });
const arr = (items: Schema, maxItems = 100): Schema => ({ type: 'array', items, maxItems });
const int = (minimum: number, maximum: number): Schema => ({ type: 'integer', minimum, maximum });
const target = { nodeId: str, fileKey: str };
const scope = { ...target, maxDepth: int(0, 30), maxNodes: int(1, 5000) };
const tools: Tool[] = [];
const add = (name: string, description: string, properties: Record<string, Schema> = {}, required: string[] = [], write = false) => tools.push({ name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false }, annotations: { readOnlyHint: !write, destructiveHint: write, openWorldHint: false } });
add('get_design_context', 'Read a bounded design tree, layout, typography, CSS, component and image references, plus approximate HTML/CSS scaffold. Uses current selection if nodeId omitted.', { ...scope, clientLanguages: str, clientFrameworks: str, includeCSS: bool });
add('get_metadata', 'XML outline of pages or a specific node; supports bounded traversal.', scope);
add('get_screenshot', 'Return a PNG of a node or first selected layer, inline as an MCP image.', { ...target, scale: num });
add('get_variable_defs', 'Read variables and styles referenced by the target subtree, including aliases and modes.', scope);
add('download_assets', 'Export selected nodes and original image fills to local temporary files. Up to 20 nodes.', { ...target, nodeIds: arr(str, 20), defaultFormat: en('PNG', 'JPG', 'SVG', 'PDF'), defaultScale: num, includeRawImages: bool });
add('export_video', 'Export an animated top-level frame as MP4 if the installed Figma editor supports it.', target);
add('get_motion_context', 'Read native timeline, animations and keyframes (beta; no generated motion code).', { ...scope, recursive: bool });
add('list_shaders', 'List shaders available to the current file, metadata only.');
add('list_file_shaders', 'List shader IDs applied to layers in the open file and available metadata.', { fileKey: str, maxNodes: int(1, 5000) });
add('get_shader', 'Read available shader metadata and exposed property definitions, not source code.', { id: str }, ['id']);
add('get_figjam', 'Read a FigJam outline and optional PNG preview.', { ...scope, includeScreenshot: bool });
add('get_libraries', 'List enabled library variable collections; not a catalog of all Figma libraries.', {});
add('search_design_system', 'Search local components, variables and styles; optionally search enabled library variables.', { query: str, includeLibraries: bool, limit: int(1, 200) }, ['query']);
add('whoami', 'Read current plugin user and editor context; plan, email and seat information are not available.', {});
add('get_code_connect_map', 'Read independent local component mappings from plugin storage (not official Code Connect).', target);
add('add_code_connect_map', 'Store an independent component-to-source mapping on the node.', { ...target, componentName: str, source: str, label: str }, ['componentName', 'source'], true);
add('get_context_for_code_connect', 'Read component properties and metadata for mapping code.', target);
add('get_code_connect_suggestions', 'List local components with independent mapping metadata; agent supplies actual suggestions.', { query: str, limit: int(1, 200) });
add('send_code_connect_mappings', 'Save independent component mappings in a bounded batch.', { mappings: arr({ type: 'object', properties: { nodeId: str, componentName: str, source: str, label: str }, required: ['nodeId', 'componentName', 'source'], additionalProperties: false }, 50) }, ['mappings'], true);
add('save_file_version', 'Save a named Figma version if supported by current file and account.', { title: str, description: str, fileKey: str }, ['title'], true);
add('upload_assets', 'Place supplied SVG strings or base64 raster images into the current page. No remote fetch.', { assets: arr({ type: 'object', properties: { name: str, svg: str, base64: str, x: num, y: num, width: num, height: num }, additionalProperties: false }, 20) }, ['assets'], true);
add('generate_diagram', 'Create editable FigJam shapes and connectors from an explicit graph (not an AI generation service).', { nodes: arr({ type: 'object', properties: { id: str, label: str, x: num, y: num }, required: ['id', 'label'], additionalProperties: false }, 50), edges: arr({ type: 'object', properties: { from: str, to: str }, required: ['from', 'to'], additionalProperties: false }, 100) }, ['nodes'], true);
add('use_figma', 'Execute bounded structured node operations in the open document. No arbitrary JavaScript. Batch is sequential, not atomic.', { operations: arr({ type: 'object', properties: { op: en('create', 'update', 'delete', 'move', 'select', 'clone'), nodeId: str, parentId: str, type: en('FRAME', 'RECTANGLE', 'ELLIPSE', 'TEXT', 'COMPONENT', 'SECTION', 'STICKY'), props: obj, index: int(0, 100000), ref: str }, required: ['op'], additionalProperties: false }, 100) }, ['operations'], true);
add('get_selection', 'Read active page selection, with node IDs.');
add('get_document', 'List pages and active document context.');
add('get_node', 'Read one node with bounded descendants.', scope);
add('get_node_json', 'Export Figma REST-shaped JSON for one node; may be large.', target);
add('query_nodes', 'Search names or node types on current page or all pages.', { query: str, nodeType: str, allPages: bool, limit: int(1, 500) });
add('get_styles', 'List local styles.', {});
add('get_components', 'List local components and component sets.', { query: str, limit: int(1, 200) });
add('get_design_tokens', 'List local variables and collections, including modes and aliases.');
add('get_css', 'Get native Figma CSS for a node.', target);
add('set_selection', 'Select nodes and optionally zoom to them.', { nodeIds: arr(str, 100), zoom: bool }, ['nodeIds'], true);
add('create_node', 'Create a node with explicit properties. See use_figma.', { type: en('FRAME', 'RECTANGLE', 'ELLIPSE', 'TEXT', 'COMPONENT', 'SECTION', 'STICKY'), parentId: str, props: obj }, ['type'], true);
add('update_node', 'Update allowlisted node properties.', { nodeId: str, props: obj }, ['nodeId', 'props'], true);
add('delete_node', 'Remove a node from current document.', { nodeId: str }, ['nodeId'], true);
add('move_node', 'Reparent a node, optionally at a child index.', { nodeId: str, parentId: str, index: int(0, 100000) }, ['nodeId', 'parentId'], true);
add('undo', 'Trigger Figma undo, which can affect the last user edit; use with care.', {}, [], true);
add('get_bridge_status', 'Report plugin connection, permissions and supported local capabilities.');
export { tools };
export function validate(value: unknown, schema: Schema, path = 'arguments') {
    if (schema.type === 'object') {
        if (!value || typeof value !== 'object' || Array.isArray(value))
            throw Error(path + ' must be object');
        for (const key of schema.required || [])
            if (!Object.hasOwn(value, key))
                throw Error(path + '.' + key + ' is required');
        for (const [k, v] of Object.entries(value)) {
            if (schema.properties && Object.hasOwn(schema.properties, k))
                validate(v, schema.properties[k], path + '.' + k);
            else if (schema.additionalProperties === false)
                throw Error(path + '.' + k + ' is unknown');
        }
    }
    if (schema.type === 'array') {
        if (!Array.isArray(value) || value.length > (schema.maxItems ?? Infinity))
            throw Error(path + ' invalid array');
        value.forEach((v, i) => validate(v, schema.items!, path + '[' + i + ']'));
    }
    if (schema.type === 'string' && typeof value !== 'string')
        throw Error(path + ' must be string');
    if (schema.type === 'boolean' && typeof value !== 'boolean')
        throw Error(path + ' must be boolean');
    if (['number', 'integer'].includes(schema.type) && (typeof value !== 'number' || !Number.isFinite(value) || (schema.type === 'integer' && !Number.isInteger(value)) || value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity)))
        throw Error(path + ' invalid number');
    if (schema.enum && !schema.enum.includes(value as string))
        throw Error(path + ' invalid choice');
}

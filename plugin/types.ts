// Dynamic Figma properties vary by node and editor version. Keep that boundary
// explicit while typing the messages and traversal structures we own.
export interface NodeRecord {
    id: string;
    name: string;
    type: string;
    parent?: NodeRecord | null;
    children?: readonly NodeRecord[];
    [key: string]: any;
}
export interface Scope {
    nodeId?: string;
    fileKey?: string;
    maxNodes?: number;
    maxDepth?: number;
    includeCSS?: boolean;
    clientFrameworks?: string;
    clientLanguages?: string;
    [key: string]: any;
}
export interface Job {
    type: 'job';
    id: string;
    tool: string;
    args: Record<string, any>;
}
export type PluginMessage = Job | {
    type: 'permissions';
    write: boolean;
} | {
    type: 'info';
};
export interface DocumentInfo {
    name: string;
    selection: {
        name: string;
    }[];
    [key: string]: unknown;
}
export type PluginResponse = {
    type: 'info';
    document: DocumentInfo;
} | {
    type: 'result';
    id: string;
    ok: boolean;
    result?: unknown;
    error?: string;
};

// Figma exposes heterogeneous properties depending on node type.
export interface DesignNode {
    id: string;
    name: string;
    type: string;
    parentId?: string;
    [key: string]: any;
}
type CSS = Record<string, string | number | undefined>;
// Deterministic starting point; screenshot remains the visual source of truth.
const html = (s: unknown) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const px = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? `${Math.round(v * 100) / 100}px` : undefined;
const rgba = (c: any) => c && Number.isFinite(c.r) ? `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, ${c.a ?? 1})` : undefined;
const paint = (p: any) => p?.type === 'SOLID' && p.visible !== false ? rgba({ ...p.color, a: p.opacity ?? 1 }) : undefined;
const align: Record<string, string> = { MIN: 'flex-start', MAX: 'flex-end', CENTER: 'center', SPACE_BETWEEN: 'space-between', BASELINE: 'baseline' };
export function generateHTML(tree: DesignNode[]): string { if (!tree?.length)
    return ''; const byParent = new Map<string | undefined, DesignNode[]>(); for (const n of tree) {
    if (!byParent.has(n.parentId))
        byParent.set(n.parentId, []);
    byParent.get(n.parentId)!.push(n);
} function render(n: DesignNode, parent: DesignNode | null, depth: number): string { if (n.visible === false)
    return ''; const kids = byParent.get(n.id) || []; const styles: CSS = { 'box-sizing': 'border-box', position: parent && (!['HORIZONTAL', 'VERTICAL'].includes(parent.layoutMode) || n.layoutPositioning === 'ABSOLUTE') ? 'absolute' : 'relative', width: px(n.width), height: px(n.height), opacity: Number.isFinite(n.opacity) ? n.opacity : undefined, 'border-radius': px(n.cornerRadius), overflow: n.clipsContent ? 'hidden' : undefined }; if (styles.position === 'absolute') {
    styles.left = px(n.x);
    styles.top = px(n.y);
} if (n.rotation)
    styles.transform = `rotate(${-n.rotation}deg)`; if (['HORIZONTAL', 'VERTICAL'].includes(n.layoutMode)) {
    styles.display = 'flex';
    styles['flex-direction'] = n.layoutMode === 'HORIZONTAL' ? 'row' : 'column';
    styles.gap = px(n.itemSpacing);
    styles['justify-content'] = align[n.primaryAxisAlignItems];
    styles['align-items'] = align[n.counterAxisAlignItems];
    styles['flex-wrap'] = n.layoutWrap === 'WRAP' ? 'wrap' : undefined;
    styles.padding = [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft].map(v => px(v) || '0px').join(' ');
} if (parent && styles.position !== 'absolute') {
    if (n.layoutSizingHorizontal === 'FILL' || n.layoutSizingVertical === 'FILL')
        styles.flex = '1 1 0';
    if (n.layoutSizingHorizontal === 'HUG')
        styles.width = 'fit-content';
    if (n.layoutSizingVertical === 'HUG')
        styles.height = 'fit-content';
} const fill = Array.isArray(n.fills) ? n.fills.find((p: any) => p.visible !== false) : null; const stroke = Array.isArray(n.strokes) ? n.strokes.find((p: any) => p.visible !== false) : null; if (n.type === 'TEXT') {
    styles.color = paint(fill);
    styles['font-family'] = n.fontName?.family ? `"${String(n.fontName.family).replace(/[";\\]/g, '')}"` : undefined;
    styles['font-size'] = px(n.fontSize);
    styles['font-weight'] = Number.isFinite(n.fontWeight) ? n.fontWeight : undefined;
    styles['text-align'] = n.textAlignHorizontal?.toLowerCase();
    styles['white-space'] = 'pre-wrap';
    if (n.lineHeight?.unit === 'PIXELS')
        styles['line-height'] = px(n.lineHeight.value);
}
else
    styles.background = paint(fill); if (paint(stroke) && Number.isFinite(n.strokeWeight))
    styles.border = `${px(n.strokeWeight)} solid ${paint(stroke)}`; if (n.type === 'ELLIPSE')
    styles['border-radius'] = '50%'; const css = Object.entries(styles).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}:${v}`).join(';'); const indent = '  '.repeat(depth), tag = n.type === 'TEXT' ? 'span' : 'div'; const asset = fill?.type === 'IMAGE' || ['VECTOR', 'BOOLEAN_OPERATION', 'STAR', 'POLYGON', 'LINE'].includes(n.type); const attr = `data-figma-id="${html(n.id)}" data-name="${html(n.name)}" style="${html(css)}"${asset ? ' data-asset-needed="true"' : ''}`; if (n.type === 'TEXT')
    return `${indent}<${tag} ${attr}>${html(n.characters || '')}</${tag}>`; return `${indent}<${tag} ${attr}>${kids.length ? '\n' + kids.map(k => render(k, n, depth + 1)).filter(Boolean).join('\n') + '\n' + indent : ''}</${tag}>`; } return render(tree[0], null, 0); }

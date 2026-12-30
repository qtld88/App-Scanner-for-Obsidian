import type { AppMetadata } from './llm-providers';

export interface NoteContentExtra {
    bundleId?: string;
    version?: string;
    omitIcon?: boolean;
    updatedAt?: string;
}

export function buildNoteContent(
    metadata: AppMetadata,
    iconFile: string,
    cleanName: string,
    extra: NoteContentExtra = {},
): string {
    const tagsBlock = metadata.tags.length > 0
        ? `tags:\n${metadata.tags.map(tag => `  - ${JSON.stringify(tag)}`).join('\n')}`
        : 'tags: []';
    const url = metadata.url.trim();
    const escapedUrl = url.replace(/"/g, '\\"');
    const linkLine = url ? `link: "[🔗](${escapedUrl})"\n` : '';
    const icon = iconFile || `${cleanName}_icon.png`;
    const iconLine = extra.omitIcon ? '' : `icon: "[[${icon}]]"\n`;
    const bundleLine = extra.bundleId ? `bundleId: ${JSON.stringify(extra.bundleId)}\n` : '';
    const versionLine = extra.version ? `version: ${JSON.stringify(extra.version)}\n` : '';
    const updatedAt = extra.updatedAt || new Date().toISOString().slice(0, 10);

    return `---
${tagsBlock}
type: application
${linkLine}FOSS: ${metadata.foss}
${iconLine}${bundleLine}${versionLine}source: app-inventory
updatedAt: ${updatedAt}
---
${metadata.description}
`;
}

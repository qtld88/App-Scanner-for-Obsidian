import type { AppMetadata } from './llm-providers';

export function buildNoteContent(metadata: AppMetadata, iconFile: string, cleanName: string): string {
    const tags = metadata.tags.map(tag => `  - ${tag}`).join('\n');
    const url = metadata.url.trim();
    const linkLine = url ? `link: "[🔗](${url})"\n` : '';
    const icon = iconFile || `${cleanName}_icon.png`;

    return `---
tags:
${tags}
type: application
${linkLine}FOSS: ${metadata.foss}
icon: "[[${icon}]]"
---
${metadata.description}
`;
}

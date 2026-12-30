import type { AppMetadata } from './llm-providers';

export function buildNoteContent(metadata: AppMetadata, iconFile: string, cleanName: string): string {
    const tagsBlock = metadata.tags.length > 0
        ? `tags:\n${metadata.tags.map(tag => `  - ${JSON.stringify(tag)}`).join('\n')}`
        : 'tags: []';
    const url = metadata.url.trim();
    const linkLine = url ? `link: "[🔗](${url})"\n` : '';
    const icon = iconFile || `${cleanName}_icon.png`;

    return `---
${tagsBlock}
type: application
${linkLine}FOSS: ${metadata.foss}
icon: "[[${icon}]]"
---
${metadata.description}
`;
}

export function isNoteInFolder(filePath: string, folder: string): boolean {
    const cleanFolder = (folder || '').trim().replace(/^\/+|\/+$/g, '');
    if (!cleanFolder) {
        return false;
    }
    const cleanPath = (filePath || '').replace(/^\/+/, '');
    return cleanPath.startsWith(`${cleanFolder}/`);
}

export function normalizeAppName(name: string): string {
    return (name || '')
        .replace(/:/g, '')
        .toLowerCase()
        .replace(/[\s_.-]/g, '_')
        .replace(/^_+|_+$/g, '');
}

export function cleanAppName(name: string): string {
    return (name || '').replace(/\s/g, '_').replace(/:/g, '');
}

export function matchNotesToApps(
    appNames: string[],
    noteBasenames: string[],
): { matched: [string, string][]; unmatchedApps: string[] } {
    const noteByNormalized = new Map<string, string>();
    for (const basename of noteBasenames) {
        const key = normalizeAppName(basename);
        if (!noteByNormalized.has(key)) {
            noteByNormalized.set(key, basename);
        }
    }
    const matched: [string, string][] = [];
    const unmatchedApps: string[] = [];
    for (const appName of appNames) {
        const note = noteByNormalized.get(normalizeAppName(appName));
        if (note !== undefined) {
            matched.push([appName, note]);
        } else {
            unmatchedApps.push(appName);
        }
    }
    return { matched, unmatchedApps };
}

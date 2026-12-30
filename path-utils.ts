export function isNoteInFolder(filePath: string, folder: string): boolean {
    const cleanFolder = (folder || '').trim().replace(/^\/+|\/+$/g, '');
    if (!cleanFolder) {
        return false;
    }
    const cleanPath = (filePath || '').replace(/^\/+/, '');
    return cleanPath.startsWith(`${cleanFolder}/`);
}

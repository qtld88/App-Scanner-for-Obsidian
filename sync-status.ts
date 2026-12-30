export function formatSyncStatus(processed: number, total: number, appName: string): string {
    return `App inventory: syncing ${appName} (${processed}/${total})`;
}

export function formatSyncSummary(added: number, skipped: number): string {
    return `App inventory: +${added} added, ${skipped} skipped`;
}

export function shouldBlockQuit(syncing: boolean, allowQuit: boolean): boolean {
    return syncing && !allowQuit;
}

export function formatRefreshStatus(processed: number, total: number, appName: string): string {
    return `Refreshing ${appName} (${processed}/${total})`;
}

export function formatRefreshSummary(refreshed: number, created: number, skipped: number): string {
    return `App inventory: ${refreshed} refreshed, ${created} created, ${skipped} skipped`;
}

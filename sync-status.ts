export function formatSyncStatus(processed: number, total: number, appName: string): string {
    return `App inventory: syncing ${appName} (${processed}/${total})`;
}

export function formatSyncSummary(added: number, skipped: number): string {
    return `App inventory: +${added} added, ${skipped} skipped`;
}

export function quitWarningMessage(): string {
    return 'App inventory: a sync is still running. Quitting now will interrupt it.';
}

export function shouldWarnOnQuit(syncing: boolean): boolean {
    return syncing;
}

export function shouldBlockQuit(syncing: boolean, allowQuit: boolean): boolean {
    return syncing && !allowQuit;
}

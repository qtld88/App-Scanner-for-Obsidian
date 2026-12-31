import { App, Plugin, PluginSettingTab, Setting, Notice, TFile, normalizePath } from 'obsidian';
import { LLMService } from './llm-service';
import {
    AppInventorySettings,
    AppMetadata,
    DEFAULT_MODELS,
    PROVIDERS,
    Provider,
    decideMetadataOutcome,
    defaultSettings,
    describeReviewReasons,
    mergeSettings,
} from './llm-providers';
import { AppScanner, Application } from './app-scanner';
import { BatchReviewModal, OrphanNotesModal, QuitDuringSyncModal } from './modals';
import type { BatchReviewItem } from './modals';
import { AppHints, emptyHints } from './app-hints';
import { clearHintsCache, collectAppHints } from './app-enricher';
import { buildNoteContent } from './note-content';
import { formatRefreshStatus, formatRefreshSummary, formatSyncStatus, formatSyncSummary, shouldBlockQuit } from './sync-status';
import { cleanAppName, isNoteInFolder, matchNotesToApps } from './path-utils';
import { shouldSkipDismissed } from './review-batch';
import { errorMessage } from './errors';

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

interface WindowWithRequire extends Window {
    require?: (id: string) => unknown;
}

interface ObsidianAppExtras {
    setting?: { open(): void; openTabById(id: string): void };
    quit?: () => void;
}

interface MenuTemplateEntry {
    type?: string;
    label?: string;
    role?: string;
    accelerator?: string;
    id?: string;
    enabled?: boolean;
    visible?: boolean;
    checked?: boolean;
    click?: () => void;
    submenu?: MenuTemplateEntry[];
}

interface ElectronRemote {
    Menu?: {
        getApplicationMenu?: () => unknown;
        buildFromTemplate?: (template: MenuTemplateEntry[]) => unknown;
        setApplicationMenu?: (menu: unknown) => void;
    };
    app?: { quit?: () => void };
}

export default class AppInventoryPlugin extends Plugin {
    settings: AppInventorySettings;
    private llmService: LLMService;
    private appScanner: AppScanner;
    private syncIntervalId: number | null = null;
    private syncing = false;
    private allowQuit = false;
    private quitModalOpen = false;
    private electronRemote: ElectronRemote | null = null;
    private originalAppMenu: unknown = null;
    private lastNoteError = '';
    private cancelRequested = false;
    private statusBarEl: HTMLElement;
    private statusHideTimeout: number | null = null;

    async onload() {
        await this.loadSettings();

        this.llmService = new LLMService(this.settings);
        this.appScanner = new AppScanner(
            this.app,
            this.settings.applicationsPath,
            this.settings.blacklist
        );

        this.addCommand({
            id: 'sync-applications',
            name: 'Sync installed applications',
            callback: async () => {
                await this.syncApplications();
            }
        });

        this.addCommand({
            id: 'refresh-applications',
            name: 'Refresh all application notes (LLM)',
            callback: async () => {
                await this.refreshApplications();
            }
        });

        this.addCommand({
            id: 'cancel-sync',
            name: 'Cancel application sync',
            checkCallback: (checking: boolean) => {
                if (!this.syncing) {
                    return false;
                }
                if (!checking) {
                    this.cancelRequested = true;
                    this.showProgress('App inventory: cancelling…');
                }
                return true;
            }
        });

        this.addSettingTab(new AppInventorySettingTab(this.app, this));

        this.statusBarEl = this.addStatusBarItem();
        this.statusBarEl.addClass('mod-clickable');
        this.statusBarEl.addClass('app-inventory-status-hidden');
        this.statusBarEl.addEventListener('click', () => {
            try {
                const setting = (this.app as unknown as ObsidianAppExtras).setting;
                if (!setting) {
                    return;
                }
                setting.open();
                setting.openTabById('app-inventory');
            } catch (error: unknown) {
                console.error('Failed to open plugin settings:', error);
            }
        });

        this.registerDomEvent(window, 'beforeunload', (event: BeforeUnloadEvent) => {
            if (!shouldBlockQuit(this.syncing, this.allowQuit)) {
                return;
            }
            event.preventDefault();
            this.openQuitModal();
        });

        this.registerDomEvent(window, 'keydown', (event: KeyboardEvent) => {
            if (
                (event.metaKey || event.ctrlKey) &&
                event.key &&
                event.key.toLowerCase() === 'q' &&
                shouldBlockQuit(this.syncing, this.allowQuit)
            ) {
                event.preventDefault();
                event.stopPropagation();
                this.openQuitModal();
            }
        }, true);

        this.setupElectronQuitGuard();

        if (this.settings.autoSync) {
            this.startAutoSync();
        }
    }

    private openQuitModal(): void {
        if (this.quitModalOpen) {
            return;
        }
        this.quitModalOpen = true;
        new QuitDuringSyncModal(
            this.app,
            () => {
                this.quitModalOpen = false;
                this.allowQuit = false;
            },
            () => {
                this.quitModalOpen = false;
                this.allowQuit = true;
                this.cancelRequested = true;
                this.quitApplication();
            },
            () => {
                this.quitModalOpen = false;
                this.allowQuit = true;
                this.quitApplication();
            }
        ).open();
    }

    private readMenuItemProp(item: unknown, name: string, fallback: unknown): unknown {
        if (!isRecord(item)) {
            return fallback;
        }
        try {
            const value = item[name];
            return value === undefined || value === null ? fallback : value;
        } catch {
            return fallback;
        }
    }

    private isQuitMenuItemValues(role: unknown, accelerator: unknown, label: unknown): boolean {
        if (role === 'quit') {
            return true;
        }
        const accel = typeof accelerator === 'string' ? accelerator.replace(/\s+/g, '') : '';
        if (accel === 'Cmd+Q' || accel === 'Command+Q') {
            return true;
        }
        return typeof label === 'string' && /quit/i.test(label);
    }

    private buildMenuTemplate(
        items: unknown[],
        quitHandler: () => void,
        state: { rebuiltQuit: boolean }
    ): MenuTemplateEntry[] {
        const template: MenuTemplateEntry[] = [];
        for (const item of items) {
            try {
                const entry = this.menuItemToTemplate(item, quitHandler, state);
                if (entry) {
                    template.push(entry);
                }
            } catch (error: unknown) {
                console.error('Menu item skipped:', errorMessage(error));
            }
        }
        return template;
    }

    private menuItemToTemplate(
        item: unknown,
        quitHandler: () => void,
        state: { rebuiltQuit: boolean }
    ): MenuTemplateEntry | null {
        if (!isRecord(item)) {
            return null;
        }
        const type = this.readMenuItemProp(item, 'type', '');
        if (type === 'separator') {
            return { type: 'separator' };
        }

        const label = this.readMenuItemProp(item, 'label', '');
        const accelerator = this.readMenuItemProp(item, 'accelerator', '');
        const role = this.readMenuItemProp(item, 'role', '');

        if (this.isQuitMenuItemValues(role, accelerator, label)) {
            state.rebuiltQuit = true;
            return {
                label: typeof label === 'string' && label ? label : 'Quit Obsidian',
                accelerator: typeof accelerator === 'string' && accelerator ? accelerator : 'CmdOrCtrl+Q',
                click: quitHandler,
            };
        }

        const entry: MenuTemplateEntry = {};
        if (typeof label === 'string' && label) entry.label = label;
        if (typeof role === 'string' && role) entry.role = role;
        if (typeof accelerator === 'string' && accelerator) entry.accelerator = accelerator;
        if (typeof type === 'string' && type) entry.type = type;

        const id = this.readMenuItemProp(item, 'id', '');
        if (typeof id === 'string' && id) entry.id = id;
        const enabled = this.readMenuItemProp(item, 'enabled', undefined);
        if (typeof enabled === 'boolean') entry.enabled = enabled;
        const visible = this.readMenuItemProp(item, 'visible', undefined);
        if (typeof visible === 'boolean') entry.visible = visible;
        const checked = this.readMenuItemProp(item, 'checked', undefined);
        if (typeof checked === 'boolean') entry.checked = checked;

        let submenu: unknown = null;
        try {
            submenu = item.submenu;
        } catch {
            submenu = null;
        }
        if (isRecord(submenu)) {
            let subItems: unknown;
            try {
                subItems = submenu.items;
            } catch {
                subItems = [];
            }
            entry.submenu = this.buildMenuTemplate(Array.isArray(subItems) ? subItems : [], quitHandler, state);
        } else if (!entry.role) {
            let click: unknown = null;
            try {
                click = item.click;
            } catch {
                click = null;
            }
            if (typeof click === 'function') {
                entry.click = click as () => void;
            }
        }

        return entry;
    }

    private rebuildQuitMenu(remote: ElectronRemote): void {
        try {
            const menuApi = remote.Menu;
            if (
                !menuApi ||
                typeof menuApi.getApplicationMenu !== 'function' ||
                typeof menuApi.buildFromTemplate !== 'function' ||
                typeof menuApi.setApplicationMenu !== 'function'
            ) {
                console.warn('Quit menu unavailable; quit is blocked by beforeunload only.');
                return;
            }
            const appMenu = menuApi.getApplicationMenu();
            let topItems: unknown = null;
            try {
                topItems = isRecord(appMenu) ? appMenu.items : null;
            } catch {
                topItems = null;
            }
            if (!Array.isArray(topItems)) {
                console.warn('Quit menu items unavailable; quit is blocked by beforeunload only.');
                return;
            }

            const quitHandler = () => {
                if (shouldBlockQuit(this.syncing, this.allowQuit)) {
                    this.openQuitModal();
                    return;
                }
                this.quitApplication();
            };

            const state = { rebuiltQuit: false };
            const template = this.buildMenuTemplate(topItems, quitHandler, state);
            if (!state.rebuiltQuit) {
                console.warn('Quit menu item not found; quit is blocked by beforeunload only.');
                return;
            }
            const newMenu = menuApi.buildFromTemplate(template);
            menuApi.setApplicationMenu(newMenu);
            this.originalAppMenu = appMenu;
        } catch (error: unknown) {
            console.warn('Failed to rebuild quit menu; quit is blocked by beforeunload only.', errorMessage(error));
        }
    }

    private restoreQuitMenu(): void {
        if (!this.originalAppMenu) {
            return;
        }
        try {
            this.electronRemote?.Menu?.setApplicationMenu?.(this.originalAppMenu);
        } catch (error: unknown) {
            console.error('Failed to restore application menu:', errorMessage(error));
        }
        this.originalAppMenu = null;
    }

    private setupElectronQuitGuard(): void {
        try {
            const nodeRequire = (window as WindowWithRequire).require;
            if (typeof nodeRequire !== 'function') {
                return;
            }
            const electron = nodeRequire('electron');
            let remoteCandidate: unknown = isRecord(electron) ? electron.remote : null;
            if (!remoteCandidate) {
                try {
                    remoteCandidate = nodeRequire('@electron/remote');
                } catch {
                    remoteCandidate = null;
                }
            }
            if (!isRecord(remoteCandidate) || !isRecord(remoteCandidate.Menu)) {
                return;
            }
            const remote = remoteCandidate as unknown as ElectronRemote;
            if (!remote.Menu) {
                return;
            }
            this.electronRemote = remote;
            this.rebuildQuitMenu(remote);
        } catch (error: unknown) {
            console.warn('Failed to set up quit guard; quit is blocked by beforeunload only.', errorMessage(error));
        }
    }

    private quitApplication(): void {
        try {
            const remote = this.electronRemote;
            if (remote?.app?.quit) {
                remote.app.quit();
                return;
            }
            const appExtras = this.app as unknown as ObsidianAppExtras;
            if (typeof appExtras.quit === 'function') {
                appExtras.quit();
                return;
            }
            window.close();
        } catch (error: unknown) {
            this.allowQuit = false;
            console.error('Failed to quit application:', errorMessage(error));
            window.close();
        }
    }

    onunload() {
        this.cancelRequested = true;
        this.stopAutoSync();
        this.hideProgress();
        this.restoreQuitMenu();
    }

    private showProgress(text: string): void {
        if (!this.statusBarEl) {
            return;
        }
        if (this.statusHideTimeout !== null) {
            window.clearTimeout(this.statusHideTimeout);
            this.statusHideTimeout = null;
        }
        this.statusBarEl.textContent = text;
        this.statusBarEl.removeClass('app-inventory-status-hidden');
    }

    private hideProgress(): void {
        if (this.statusHideTimeout !== null) {
            window.clearTimeout(this.statusHideTimeout);
            this.statusHideTimeout = null;
        }
        if (!this.statusBarEl) {
            return;
        }
        this.statusBarEl.textContent = '';
        this.statusBarEl.addClass('app-inventory-status-hidden');
    }

    private showSummary(text: string): void {
        this.showProgress(text);
        this.statusHideTimeout = window.setTimeout(() => {
            this.statusHideTimeout = null;
            this.hideProgress();
        }, 10000);
    }

    startAutoSync() {
        this.stopAutoSync();
        const intervalMs = this.settings.syncInterval * 60 * 60 * 1000;
        this.syncIntervalId = window.setInterval(() => {
            void this.syncApplications();
        }, intervalMs);
    }

    stopAutoSync() {
        if (this.syncIntervalId !== null) {
            window.clearInterval(this.syncIntervalId);
            this.syncIntervalId = null;
        }
    }

    async syncApplications() {
        await this.runSync('sync');
    }

    async refreshApplications() {
        await this.runSync('refresh');
    }

    private async runSync(mode: 'sync' | 'refresh') {
        if (this.syncing) {
            new Notice('Sync already running');
            return;
        }

        const provider = this.settings.provider;
        if (
            this.settings.useLLM &&
            provider !== 'ollama' &&
            (this.settings.apiKeys[provider] ?? '').trim().length === 0
        ) {
            new Notice(`API key missing for ${provider}. Add it in plugin settings.`);
            return;
        }

        const appsFolder = (this.settings.appsFolder || '').trim();
        if (!appsFolder) {
            new Notice('Application Inventory: set the Apps folder in plugin settings first.');
            return;
        }
        if (!(this.settings.iconsFolder || '').trim()) {
            this.settings.iconsFolder = normalizePath(`${appsFolder}/_images`);
        }

        const isRefresh = mode === 'refresh';

        this.syncing = true;
        this.allowQuit = false;
        this.cancelRequested = false;
        this.lastNoteError = '';
        clearHintsCache();
        const notice = new Notice(isRefresh ? 'Refreshing applications...' : 'Scanning applications...', 0);
        this.showProgress(isRefresh ? 'App inventory: scanning…' : 'App inventory: scanning…');

        let added = 0;
        let refreshed = 0;
        let skipped = 0;
        let orphanedNotes: TFile[] = [];
        let pendingReview: BatchReviewItem[] = [];
        const noteByAppName = new Map<string, TFile>();
        const skippedReasonCounts = new Map<string, number>();
        let loopError: unknown = null;
        let consecutiveLlmFailures = 0;
        let lastLlmError = '';

        const noteReasonCounts = (items: BatchReviewItem[]) => {
            for (const item of items) {
                for (const reason of item.reasons) {
                    skippedReasonCounts.set(reason, (skippedReasonCounts.get(reason) || 0) + 1);
                }
            }
        };

        try {
            await this.ensureFolder(this.settings.appsFolder);
            const installedApps = await this.appScanner.scanApplications();
            const existingNotes = await this.getExistingAppNotes();

            notice.setMessage(`Found ${installedApps.length} applications`);
            this.showProgress(`App inventory: found ${installedApps.length} applications`);

            let targets: Application[];
            if (isRefresh) {
                const noteByBasename = new Map(existingNotes.map(note => [note.basename, note]));
                const { matched } = matchNotesToApps(
                    installedApps.map(app => app.name),
                    existingNotes.map(note => note.basename),
                );
                for (const [appName, basename] of matched) {
                    const note = noteByBasename.get(basename);
                    if (note) {
                        noteByAppName.set(this.appScanner.normalizeAppName(appName), note);
                    }
                }
                targets = installedApps;
            } else {
                targets = await this.findMissingApps(installedApps, existingNotes);
                orphanedNotes = await this.findOrphanedNotes(installedApps, existingNotes);
            }

            const total = targets.length;
            let processed = 0;

            try {
                for (const app of targets) {
                    if (this.cancelRequested) {
                        break;
                    }
                    processed++;
                    const progress = isRefresh
                        ? formatRefreshStatus(processed, total, app.name)
                        : formatSyncStatus(processed, total, app.name);
                    notice.setMessage(progress);
                    this.showProgress(progress);

                    let hints: AppHints = emptyHints();
                    try {
                        hints = await collectAppHints(app, this.settings.githubToken);
                    } catch (error: unknown) {
                        console.error('Failed to collect app hints:', error);
                    }

                    if (!isRefresh) {
                        const normalizedAppName = this.appScanner.normalizeAppName(app.name);
                        const storedVersion = this.settings.skippedApps[normalizedAppName];
                        if (storedVersion !== undefined) {
                            if (shouldSkipDismissed(storedVersion, hints.version)) {
                                skipped++;
                                continue;
                            }
                            delete this.settings.skippedApps[normalizedAppName];
                            await this.saveData(this.settings);
                        }
                    }

                    let metadata: AppMetadata | null = null;
                    if (this.settings.useLLM) {
                        if (consecutiveLlmFailures >= 3) {
                            metadata = {
                                tags: [],
                                url: hints.website ?? '',
                                foss: false,
                                description: '',
                                uncertain: true,
                            };
                        } else {
                            metadata = await this.llmService.queryAppInfo(app.name, hints);
                            if (metadata) {
                                consecutiveLlmFailures = 0;
                            } else {
                                consecutiveLlmFailures++;
                                if (this.llmService.lastError) {
                                    lastLlmError = this.llmService.lastError;
                                }
                            }
                        }
                    }

                    const outcome = decideMetadataOutcome(metadata, this.settings.useLLM, this.settings.reviewBeforeSaving);
                    if (outcome === 'auto' && metadata) {
                        const existingNote = noteByAppName.get(this.appScanner.normalizeAppName(app.name)) ?? null;
                        try {
                            const result = await this.writeAppNote(app, metadata, hints, existingNote);
                            if (result === 'created') {
                                added++;
                            } else if (result === 'refreshed') {
                                refreshed++;
                            } else {
                                skipped++;
                            }
                        } catch (error: unknown) {
                            this.handleNoteError(app, error);
                            skipped++;
                        }
                        continue;
                    }

                    const reasons = describeReviewReasons(
                        metadata,
                        this.settings.useLLM,
                        this.settings.reviewBeforeSaving,
                        hints,
                    );
                    if (!metadata) {
                        metadata = hints.website
                            ? {
                                tags: [],
                                url: hints.website,
                                foss: false,
                                description: '',
                                uncertain: true,
                            }
                            : {
                                tags: [],
                                url: '',
                                foss: false,
                                description: '',
                                uncertain: false,
                            };
                    }
                    pendingReview.push({ app, metadata, hints, reasons });
                }
            } catch (error: unknown) {
                loopError = error;
                console.error('Sync loop error:', error);
            }

            if (!isRefresh && orphanedNotes.length > 0) {
                notice.setMessage(`Found ${orphanedNotes.length} orphaned notes`);
            }
        } catch (error: unknown) {
            loopError = error;
            console.error('Sync error:', error);
        }

        try {
            if (pendingReview.length > 0) {
                const waitingText = `App inventory: ${pendingReview.length} app(s) waiting for review`;
                notice.setMessage(waitingText);
                this.showProgress(waitingText);
                const outcome = await this.openBatchReview(pendingReview);
                if (outcome.confirmed) {
                    const validSet = new Set(outcome.valid);
                    for (const item of outcome.valid) {
                        const existingNote = noteByAppName.get(this.appScanner.normalizeAppName(item.app.name)) ?? null;
                        try {
                            const result = await this.writeAppNote(item.app, item.metadata, item.hints, existingNote);
                            if (result === 'created') {
                                added++;
                            } else if (result === 'refreshed') {
                                refreshed++;
                            } else {
                                skipped++;
                            }
                        } catch (error: unknown) {
                            this.handleNoteError(item.app, error);
                            skipped++;
                        }
                    }
                    const dismissed = pendingReview.filter(item => !validSet.has(item));
                    if (dismissed.length > 0) {
                        noteReasonCounts(dismissed);
                        for (const item of dismissed) {
                            const key = this.appScanner.normalizeAppName(item.app.name);
                            this.settings.skippedApps[key] = item.hints.version || '';
                        }
                        await this.saveData(this.settings);
                    }
                    skipped += dismissed.length;
                } else {
                    noteReasonCounts(pendingReview);
                    skipped += pendingReview.length;
                }
            }

            if (!isRefresh && orphanedNotes.length > 0) {
                await this.openOrphansModal(orphanedNotes);
            }

            notice.hide();
            const errorParts: string[] = [];
            if (loopError) {
                errorParts.push(errorMessage(loopError));
            }
            if (this.lastNoteError) {
                errorParts.push(this.lastNoteError);
            }
            if (lastLlmError) {
                errorParts.push(lastLlmError);
            }
            if (skippedReasonCounts.size > 0) {
                const parts = Array.from(skippedReasonCounts.entries())
                    .map(([reason, count]) => `${reason}: ${count}`);
                errorParts.push(`skipped reasons — ${parts.join(', ')}`);
            }
            const orphanSuffix = !isRefresh && orphanedNotes.length > 0 ? `, ${orphanedNotes.length} orphan(s)` : '';
            const countsText = isRefresh
                ? `Refreshed: ${refreshed}, Created: ${added}, Skipped: ${skipped}${orphanSuffix}`
                : `Added: ${added}, Skipped: ${skipped}${orphanSuffix}`;
            if (this.cancelRequested) {
                new Notice(`Sync cancelled! ${countsText}`, 10000);
            } else if (errorParts.length > 0) {
                new Notice(`Sync finished with errors: ${countsText} (${errorParts.join('; ')})`, 10000);
            } else if (isRefresh) {
                new Notice(`Refresh complete! ${countsText}`, 10000);
            } else {
                new Notice(`Sync complete! ${countsText}`, 10000);
            }
            const summaryText = isRefresh
                ? `${formatRefreshSummary(refreshed, added, skipped)}${orphanSuffix}`
                : `${formatSyncSummary(added, skipped)}${orphanSuffix}`;
            this.showSummary(summaryText);
        } catch (error: unknown) {
            notice.hide();
            new Notice(`Sync failed: ${errorMessage(error)}`, 10000);
            console.error('Sync error:', error);
            this.showSummary('App inventory: sync failed');
        } finally {
            this.syncing = false;
        }
    }

    private openOrphansModal(notes: TFile[]): Promise<void> {
        return new Promise((resolve) => {
            new OrphanNotesModal(this.app, notes, () => resolve()).open();
        });
    }

    private async getExistingAppNotes(): Promise<TFile[]> {
        const folder = normalizePath(this.settings.appsFolder);
        const files = this.app.vault.getMarkdownFiles();
        return files.filter(file => isNoteInFolder(file.path, folder));
    }

    private async findMissingApps(
        installedApps: Application[],
        existingNotes: TFile[]
    ): Promise<Application[]> {
        const existingNames = new Set(
            existingNotes.map(note => 
                this.appScanner.normalizeAppName(note.basename)
            )
        );

        return installedApps.filter(app => {
            const normalized = this.appScanner.normalizeAppName(app.name);
            return !existingNames.has(normalized);
        });
    }

    private async findOrphanedNotes(
        installedApps: Application[],
        existingNotes: TFile[]
    ): Promise<TFile[]> {
        const installedNames = new Set(
            installedApps.map(app => 
                this.appScanner.normalizeAppName(app.name)
            )
        );

        return existingNotes.filter(note => {
            const normalized = this.appScanner.normalizeAppName(note.basename);
            return !installedNames.has(normalized);
        });
    }

    private openBatchReview(items: BatchReviewItem[]): Promise<{ confirmed: boolean; valid: BatchReviewItem[] }> {
        return new Promise((resolve) => {
            new BatchReviewModal(
                this.app,
                items,
                (valid) => resolve({ confirmed: true, valid }),
                () => resolve({ confirmed: false, valid: [] })
            ).open();
        });
    }

    private handleNoteError(app: Application, error: unknown): void {
        const message = errorMessage(error);
        this.lastNoteError = message;
        console.error('Failed to create note:', error);
        new Notice(`Failed to create note for ${app.name}: ${message}`);
    }

    private async ensureFolder(folder: string): Promise<void> {
        const normalized = normalizePath(folder);
        if (!normalized) {
            return;
        }
        const adapter = this.app.vault.adapter;
        const parts = normalized.split('/').filter(Boolean);
        let current = '';
        for (const part of parts) {
            current = current ? `${current}/${part}` : part;
            if (await adapter.exists(current)) {
                continue;
            }
            try {
                await adapter.mkdir(current);
            } catch (error: unknown) {
                if (!(await adapter.exists(current))) {
                    throw error;
                }
            }
        }
    }

    private async writeAppNote(
        app: Application,
        metadata: AppMetadata,
        hints: AppHints,
        existingNote: TFile | null,
    ): Promise<'created' | 'refreshed' | 'skipped'> {
        const folder = (this.settings.appsFolder || '').trim();
        if (!folder) {
            throw new Error('Apps folder is not set in plugin settings');
        }
        const cleanName = cleanAppName(app.name);
        const iconFile = await this.appScanner.extractIcon(
            app.name,
            app.path,
            this.settings.iconsFolder,
            hints.iconFile || '',
        );
        const iconPath = normalizePath(`${this.settings.iconsFolder}/${cleanName}_icon.png`);
        const iconAvailable = Boolean(iconFile) || await this.app.vault.adapter.exists(iconPath);
        const content = buildNoteContent(metadata, iconFile || '', cleanName, {
            bundleId: hints.bundleId || undefined,
            version: hints.version || undefined,
            omitIcon: !iconAvailable,
        });

        if (existingNote) {
            await this.app.vault.modify(existingNote, content);
            return 'refreshed';
        }

        const notePath = normalizePath(`${folder}/${cleanName}.md`);
        if (this.app.vault.getAbstractFileByPath(notePath)) {
            new Notice(`Note already exists: ${notePath}`);
            return 'skipped';
        }
        await this.ensureFolder(folder);
        await this.app.vault.create(notePath, content);
        return 'created';
    }

    async testConnection(): Promise<{ ok: boolean; message: string }> {
        return this.llmService.ping();
    }

    async loadSettings() {
        const data = (await this.loadData()) ?? {};
        this.settings = mergeSettings(defaultSettings(), data);
    }

    async saveSettings() {
        await this.saveData(this.settings);
        this.llmService = new LLMService(this.settings);
        this.appScanner = new AppScanner(
            this.app,
            this.settings.applicationsPath,
            this.settings.blacklist
        );
        
        if (this.settings.autoSync) {
            this.startAutoSync();
        } else {
            this.stopAutoSync();
        }
    }
}

const PROVIDER_LABELS: Record<Provider, string> = {
    ollama: 'Ollama (local)',
    opencode: 'OpenCode Zen',
    'opencode-go': 'OpenCode Go',
    gemini: 'Google Gemini',
    claude: 'Anthropic Claude',
    openai: 'OpenAI ChatGPT',
};

class AppInventorySettingTab extends PluginSettingTab {
    plugin: AppInventoryPlugin;

    constructor(app: App, plugin: AppInventoryPlugin) {
        super(app, plugin);
        this.plugin = plugin;
    }

    display(): void {
        const {containerEl} = this;
        containerEl.empty();

        new Setting(containerEl)
            .setName('Application Inventory Settings')
            .setHeading();

        new Setting(containerEl)
            .setName('Run application sync')
            .setDesc("Run 'Application Inventory: Sync installed applications' from the command palette (Cmd+P) to add missing apps, or 'Refresh all application notes (LLM)' to re-run hints and the LLM for every installed app that already has a note.");

        new Setting(containerEl)
            .setName('Paths')
            .setHeading();

        new Setting(containerEl)
            .setName('Applications folder')
            .setDesc('Vault folder where app notes will be created')
            .addText(text => text
                .setValue(this.plugin.settings.appsFolder)
                .onChange(async (value) => {
                    this.plugin.settings.appsFolder = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName('Icons folder')
            .setDesc('Vault folder where app icons will be stored')
            .addText(text => text
                .setValue(this.plugin.settings.iconsFolder)
                .onChange(async (value) => {
                    this.plugin.settings.iconsFolder = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName('Applications path')
            .setDesc('System path to scan for applications')
            .addText(text => text
                .setValue(this.plugin.settings.applicationsPath)
                .onChange(async (value) => {
                    this.plugin.settings.applicationsPath = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName('Filters')
            .setHeading();

        new Setting(containerEl)
            .setName('Blacklist')
            .setDesc('Apps containing these terms will be ignored (comma-separated)')
            .addTextArea(text => {
                text.setValue(this.plugin.settings.blacklist.join(', '))
                    .onChange(async (value) => {
                        this.plugin.settings.blacklist = value
                            .split(',')
                            .map(s => s.trim())
                            .filter(Boolean);
                        await this.plugin.saveSettings();
                    });
                text.inputEl.rows = 3;
            });

        new Setting(containerEl)
            .setName('LLM Settings')
            .setHeading();

        new Setting(containerEl)
            .setName('Use LLM for metadata')
            .setDesc(`Use ${PROVIDER_LABELS[this.plugin.settings.provider]} to auto-fill app information`)
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.useLLM)
                .onChange(async (value) => {
                    this.plugin.settings.useLLM = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName('Provider')
            .setDesc('LLM provider used for metadata generation')
            .addDropdown(dropdown => {
                for (const provider of PROVIDERS) {
                    dropdown.addOption(provider, PROVIDER_LABELS[provider]);
                }
                dropdown
                    .setValue(this.plugin.settings.provider)
                    .onChange(async (value) => {
                        this.plugin.settings.provider = value as Provider;
                        await this.plugin.saveSettings();
                        this.display();
                    });
            });

        if (this.plugin.settings.provider === 'ollama') {
            new Setting(containerEl)
                .setName('Ollama URL')
                .setDesc('URL of your Ollama instance')
                .addText(text => text
                    .setValue(this.plugin.settings.ollamaUrl)
                    .onChange(async (value) => {
                        this.plugin.settings.ollamaUrl = value;
                        await this.plugin.saveSettings();
                    }));

            new Setting(containerEl)
                .setName('Model')
                .setDesc('Model to use for metadata generation')
                .addText(text => text
                    .setValue(this.plugin.settings.models.ollama ?? DEFAULT_MODELS.ollama)
                    .onChange(async (value) => {
                        this.plugin.settings.models.ollama = value;
                        await this.plugin.saveSettings();
                    }));
        } else {
            const provider = this.plugin.settings.provider;

            new Setting(containerEl)
                .setName('API key')
                .setDesc(`API key for ${PROVIDER_LABELS[provider]}, stored in plaintext in data.json`)
                .addText(text => {
                    text.inputEl.type = 'password';
                    text
                        .setPlaceholder(provider === 'claude' ? 'sk-ant-...' : 'sk-...')
                        .setValue(this.plugin.settings.apiKeys[provider] ?? '')
                        .onChange(async (value) => {
                            this.plugin.settings.apiKeys[provider] = value;
                            await this.plugin.saveSettings();
                        });
                })
                .addButton(button => button
                    .setButtonText('Clear key')
                    .setTooltip('Remove the stored API key for this provider')
                    .onClick(async () => {
                        this.plugin.settings.apiKeys[provider] = '';
                        await this.plugin.saveSettings();
                        this.display();
                    }));

            new Setting(containerEl)
                .setName('Model')
                .setDesc('Model to use for metadata generation')
                .addText(text => text
                    .setValue(this.plugin.settings.models[provider] ?? DEFAULT_MODELS[provider])
                    .onChange(async (value) => {
                        this.plugin.settings.models[provider] = value;
                        await this.plugin.saveSettings();
                    }));
        }

        new Setting(containerEl)
            .setName('Test connection')
            .setDesc(`Send a lightweight request to ${PROVIDER_LABELS[this.plugin.settings.provider]} and show the result`)
            .addButton(button => button
                .setButtonText('Test connection')
                .onClick(async () => {
                    button.setDisabled(true);
                    button.setButtonText('Testing…');
                    try {
                        const result = await this.plugin.testConnection();
                        new Notice(result.message, 5000);
                    } finally {
                        button.setDisabled(false);
                        button.setButtonText('Test connection');
                    }
                }));

        new Setting(containerEl)
            .setName('GitHub token (optional, raises search rate limit)')
            .setDesc('Personal access token sent to GitHub search during hint collection; stored in the plugin settings')
            .addText(text => {
                text.inputEl.type = 'password';
                text
                    .setPlaceholder('ghp_...')
                    .setValue(this.plugin.settings.githubToken ?? '')
                    .onChange(async (value) => {
                        this.plugin.settings.githubToken = value;
                        await this.plugin.saveSettings();
                    });
            });

        new Setting(containerEl)
            .setName('Review before saving')
            .setDesc('Queue every new app in the review window instead of creating notes automatically. When off (default), confident complete apps are created automatically and only uncertain or incomplete apps go to the batch review window at the end of the sync')
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.reviewBeforeSaving)
                .onChange(async (value) => {
                    this.plugin.settings.reviewBeforeSaving = value;
                    await this.plugin.saveSettings();
                }));

        const skippedCount = Object.keys(this.plugin.settings.skippedApps || {}).length;
        new Setting(containerEl)
            .setName('Skipped apps')
            .setDesc(`${skippedCount} skipped app(s) remembered; forgotten automatically when their version changes.`)
            .addButton(button => button
                .setButtonText('Forget skipped apps')
                .onClick(async () => {
                    this.plugin.settings.skippedApps = {};
                    await this.plugin.saveSettings();
                    this.display();
                }));

        new Setting(containerEl)
            .setName('Automatic Sync')
            .setHeading();

        new Setting(containerEl)
            .setName('Enable automatic sync')
            .setDesc('Automatically sync applications at regular intervals')
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.autoSync)
                .onChange(async (value) => {
                    this.plugin.settings.autoSync = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName('Sync interval (hours)')
            .setDesc('How often to automatically sync applications')
            .addText(text => text
                .setPlaceholder('24')
                .setValue(String(this.plugin.settings.syncInterval))
                .onChange(async (value) => {
                    const num = parseInt(value);
                    if (!isNaN(num) && num > 0) {
                        this.plugin.settings.syncInterval = num;
                        await this.plugin.saveSettings();
                    }
                }));
    }
}

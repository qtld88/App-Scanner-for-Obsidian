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
import { BatchReviewModal, QuitDuringSyncModal } from './modals';
import type { BatchReviewItem } from './modals';
import { AppHints, emptyHints } from './app-hints';
import { clearHintsCache, collectAppHints } from './app-enricher';
import { buildNoteContent } from './note-content';
import { formatSyncStatus, formatSyncSummary, shouldBlockQuit } from './sync-status';
import { isNoteInFolder } from './path-utils';
import { shouldSkipDismissed } from './review-batch';

export default class AppInventoryPlugin extends Plugin {
    settings: AppInventorySettings;
    private llmService: LLMService;
    private appScanner: AppScanner;
    private syncIntervalId: number | null = null;
    private syncing = false;
    private allowQuit = false;
    private quitModalOpen = false;
    private electronRemote: any = null;
    private originalAppMenu: any = null;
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
        this.statusBarEl.style.display = 'none';
        this.statusBarEl.addClass('mod-clickable');
        this.statusBarEl.addEventListener('click', () => {
            try {
                const setting = (this.app as any).setting;
                if (!setting) {
                    return;
                }
                setting.open();
                setting.openTabById('app-inventory');
            } catch (error) {
                console.error('Failed to open plugin settings:', error);
            }
        });

        this.registerDomEvent(window, 'beforeunload', (event: BeforeUnloadEvent) => {
            if (!shouldBlockQuit(this.syncing, this.allowQuit)) {
                return;
            }
            event.preventDefault();
            event.returnValue = 'Sync in progress';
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

    private readMenuItemProp(item: any, name: string, fallback: any): any {
        try {
            const value = item[name];
            return value === undefined || value === null ? fallback : value;
        } catch {
            return fallback;
        }
    }

    private isQuitMenuItemValues(role: any, accelerator: any, label: any): boolean {
        if (role === 'quit') {
            return true;
        }
        const accel = typeof accelerator === 'string' ? accelerator.replace(/\s+/g, '') : '';
        if (accel === 'Cmd+Q' || accel === 'Command+Q') {
            return true;
        }
        return typeof label === 'string' && /quit/i.test(label);
    }

    private isQuitMenuItem(item: any): boolean {
        if (!item) {
            return false;
        }
        return this.isQuitMenuItemValues(
            this.readMenuItemProp(item, 'role', ''),
            this.readMenuItemProp(item, 'accelerator', ''),
            this.readMenuItemProp(item, 'label', '')
        );
    }

    private findQuitMenuItem(menu: any): any {
        let items: any[];
        try {
            items = menu?.items;
        } catch {
            return null;
        }
        if (!Array.isArray(items)) {
            return null;
        }
        for (const item of items) {
            if (this.isQuitMenuItem(item)) {
                return item;
            }
            let submenu: any = null;
            try {
                submenu = item.submenu;
            } catch {
                submenu = null;
            }
            if (submenu) {
                const nested = this.findQuitMenuItem(submenu);
                if (nested) {
                    return nested;
                }
            }
        }
        return null;
    }

    private buildMenuTemplate(
        items: any[],
        quitHandler: () => void,
        state: { rebuiltQuit: boolean }
    ): any[] {
        const template: any[] = [];
        for (const item of items) {
            try {
                const entry = this.menuItemToTemplate(item, quitHandler, state);
                if (entry) {
                    template.push(entry);
                }
            } catch (error) {
                console.error('Menu item skipped:', error);
            }
        }
        return template;
    }

    private menuItemToTemplate(
        item: any,
        quitHandler: () => void,
        state: { rebuiltQuit: boolean }
    ): any {
        if (!item) {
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

        const entry: any = {};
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

        let submenu: any = null;
        try {
            submenu = item.submenu;
        } catch {
            submenu = null;
        }
        if (submenu) {
            let subItems: any[];
            try {
                subItems = submenu.items;
            } catch {
                subItems = [];
            }
            entry.submenu = this.buildMenuTemplate(Array.isArray(subItems) ? subItems : [], quitHandler, state);
        } else if (!entry.role) {
            let click: any = null;
            try {
                click = item.click;
            } catch {
                click = null;
            }
            if (typeof click === 'function') {
                entry.click = click;
            }
        }

        return entry;
    }

    private rebuildQuitMenu(remote: any): void {
        try {
            const appMenu = remote.Menu?.getApplicationMenu?.();
            if (!appMenu) {
                console.warn('Quit menu unavailable; quit is blocked by beforeunload only.');
                return;
            }
            const topItems: any[] = appMenu.items;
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
            const newMenu = remote.Menu.buildFromTemplate(template);
            remote.Menu.setApplicationMenu(newMenu);
            this.originalAppMenu = appMenu;
        } catch (error) {
            console.warn('Failed to rebuild quit menu; quit is blocked by beforeunload only.', error);
        }
    }

    private restoreQuitMenu(): void {
        if (!this.originalAppMenu) {
            return;
        }
        try {
            this.electronRemote.Menu.setApplicationMenu(this.originalAppMenu);
        } catch (error) {
            console.error('Failed to restore application menu:', error);
        }
        this.originalAppMenu = null;
    }

    private setupElectronQuitGuard(): void {
        try {
            const nodeRequire: any = (window as any).require || (globalThis as any).require;
            if (typeof nodeRequire !== 'function') {
                return;
            }
            const electron = nodeRequire('electron');
            let remote = electron?.remote ?? null;
            if (!remote) {
                try {
                    remote = nodeRequire('@electron/remote');
                } catch {
                    remote = null;
                }
            }
            if (!remote) {
                return;
            }
            this.electronRemote = remote;
            this.rebuildQuitMenu(remote);
        } catch (error) {
            console.warn('Failed to set up quit guard; quit is blocked by beforeunload only.', error);
        }
    }

    private quitApplication(): void {
        try {
            if (this.electronRemote?.app?.quit) {
                this.electronRemote.app.quit();
                return;
            }
            const appAny = this.app as any;
            if (typeof appAny.quit === 'function') {
                appAny.quit();
                return;
            }
            window.close();
        } catch (error) {
            this.allowQuit = false;
            console.error('Failed to quit application:', error);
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
        this.statusBarEl.style.display = '';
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
        this.statusBarEl.style.display = 'none';
    }

    private showSummary(text: string): void {
        this.showProgress(text);
        this.statusHideTimeout = window.setTimeout(() => {
            this.statusHideTimeout = null;
            this.hideProgress();
        }, 6000);
    }

    startAutoSync() {
        this.stopAutoSync();
        const intervalMs = this.settings.syncInterval * 60 * 60 * 1000;
        this.syncIntervalId = window.setInterval(() => {
            this.syncApplications();
        }, intervalMs);
    }

    stopAutoSync() {
        if (this.syncIntervalId !== null) {
            window.clearInterval(this.syncIntervalId);
            this.syncIntervalId = null;
        }
    }

    async syncApplications() {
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

        this.syncing = true;
        this.allowQuit = false;
        this.cancelRequested = false;
        this.lastNoteError = '';
        clearHintsCache();
        const notice = new Notice('Scanning applications...', 0);
        this.showProgress('App inventory: scanning…');
        
        let added = 0;
        let skipped = 0;
        let pendingReview: BatchReviewItem[] = [];
        let loopError: any = null;
        let consecutiveLlmFailures = 0;
        let lastLlmError = '';

        try {
            await this.ensureFolder(this.settings.appsFolder);
            const installedApps = await this.appScanner.scanApplications();
            const existingNotes = await this.getExistingAppNotes();
            
            notice.setMessage(`Found ${installedApps.length} applications`);
            this.showProgress(`App inventory: found ${installedApps.length} applications`);

            const missing = await this.findMissingApps(installedApps, existingNotes);
            const orphaned = await this.findOrphanedNotes(installedApps, existingNotes);

            let processed = 0;

            try {
            for (const app of missing) {
                if (this.cancelRequested) {
                    break;
                }
                processed++;
                const progress = formatSyncStatus(processed, missing.length, app.name);
                notice.setMessage(progress);
                this.showProgress(progress);

                let hints: AppHints = emptyHints();
                try {
                    hints = await collectAppHints(app, this.settings.githubToken);
                } catch (error) {
                    console.error('Failed to collect app hints:', error);
                }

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
                    try {
                        if (await this.createAppNote(app, metadata)) {
                            added++;
                        } else {
                            skipped++;
                        }
                    } catch (error) {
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
            } catch (error) {
                loopError = error;
                console.error('Sync loop error:', error);
            }

            if (orphaned.length > 0) {
                notice.setMessage(`Found ${orphaned.length} orphaned notes`);
                // Could add option to delete these
            }
        } catch (error) {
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
                    for (const item of outcome.valid) {
                        try {
                            if (await this.createAppNote(item.app, item.metadata)) {
                                added++;
                            } else {
                                skipped++;
                            }
                        } catch (error) {
                            this.handleNoteError(item.app, error);
                            skipped++;
                        }
                    }
                    const validSet = new Set(outcome.valid);
                    const dismissed = pendingReview.filter(item => !validSet.has(item));
                    if (dismissed.length > 0) {
                        for (const item of dismissed) {
                            const key = this.appScanner.normalizeAppName(item.app.name);
                            this.settings.skippedApps[key] = item.hints.version || '';
                        }
                        await this.saveData(this.settings);
                    }
                    skipped += pendingReview.length - outcome.valid.length;
                } else {
                    skipped += pendingReview.length;
                }
            }

            notice.hide();
            const errorParts: string[] = [];
            if (loopError) {
                errorParts.push(loopError?.message ?? String(loopError));
            }
            if (this.lastNoteError) {
                errorParts.push(this.lastNoteError);
            }
            if (lastLlmError) {
                errorParts.push(lastLlmError);
            }
            if (this.cancelRequested) {
                new Notice(`Sync cancelled! Added: ${added}, Skipped: ${skipped}`, 5000);
            } else if (errorParts.length > 0) {
                new Notice(`Sync finished with errors: Added: ${added}, Skipped: ${skipped} (${errorParts.join('; ')})`, 7000);
            } else {
                new Notice(`Sync complete! Added: ${added}, Skipped: ${skipped}`, 5000);
            }
            this.showSummary(formatSyncSummary(added, skipped));
        } catch (error) {
            notice.hide();
            new Notice(`Sync failed: ${error.message}`, 5000);
            console.error('Sync error:', error);
            this.showSummary('App inventory: sync failed');
        } finally {
            this.syncing = false;
        }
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

    private handleNoteError(app: Application, error: any): void {
        const message = error?.message ?? String(error);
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
            } catch (error) {
                if (!(await adapter.exists(current))) {
                    throw error;
                }
            }
        }
    }

    private async createAppNote(app: Application, metadata: AppMetadata): Promise<boolean> {
        const folder = (this.settings.appsFolder || '').trim();
        if (!folder) {
            throw new Error('Apps folder is not set in plugin settings');
        }
        const cleanName = app.name.replace(/\s/g, '_').replace(/:/g, '');
        const notePath = normalizePath(`${folder}/${cleanName}.md`);

        if (this.app.vault.getAbstractFileByPath(notePath)) {
            new Notice(`Note already exists: ${notePath}`);
            return false;
        }

        // Extract icon
        const iconFile = await this.appScanner.extractIcon(
            app.name,
            app.path,
            this.settings.iconsFolder
        );

        const content = buildNoteContent(metadata, iconFile || '', cleanName);

        await this.ensureFolder(folder);
        await this.app.vault.create(notePath, content);
        return true;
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

        containerEl.createEl('h2', { text: 'Application Inventory Settings' });

        new Setting(containerEl)
            .setName('Sync installed applications')
            .setDesc("Run the command 'Application Inventory: Sync installed applications' from the command palette (Cmd+P).");

        containerEl.createEl('h3', { text: 'Paths' });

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

        containerEl.createEl('h3', { text: 'Filters' });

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

        containerEl.createEl('h3', { text: 'LLM Settings' });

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
                .setDesc(`API key for ${PROVIDER_LABELS[provider]}, stored in the plugin settings`)
                .addText(text => {
                    text.inputEl.type = 'password';
                    text
                        .setPlaceholder(provider === 'claude' ? 'sk-ant-...' : 'sk-...')
                        .setValue(this.plugin.settings.apiKeys[provider] ?? '')
                        .onChange(async (value) => {
                            this.plugin.settings.apiKeys[provider] = value;
                            await this.plugin.saveSettings();
                        });
                });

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

        containerEl.createEl('h3', { text: 'Automatic Sync' });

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

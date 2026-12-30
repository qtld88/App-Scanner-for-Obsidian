import { App, Plugin, PluginSettingTab, Setting, Notice, TFile, normalizePath } from 'obsidian';
import { LLMService } from './llm-service';
import {
    AppInventorySettings,
    AppMetadata,
    DEFAULT_MODELS,
    PROVIDERS,
    Provider,
    defaultSettings,
    mergeSettings,
    needsReview,
} from './llm-providers';
import { AppScanner, Application } from './app-scanner';
import { AppMetadataModal, QuitDuringSyncModal, RetryModal } from './modals';
import { AppHints, emptyHints } from './app-hints';
import { collectAppHints } from './app-enricher';
import { buildNoteContent } from './note-content';
import { formatSyncStatus, formatSyncSummary, shouldBlockQuit } from './sync-status';

export default class AppInventoryPlugin extends Plugin {
    settings: AppInventorySettings;
    private llmService: LLMService;
    private appScanner: AppScanner;
    private syncIntervalId: number | null = null;
    private syncing = false;
    private allowQuit = false;
    private quitModalOpen = false;
    private electronRemote: any = null;
    private beforeQuitHandler: ((event: any) => void) | null = null;
    private quitMenuPatch: { item: any; originalClick: any } | null = null;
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
            },
            () => {
                this.quitModalOpen = false;
                this.allowQuit = true;
                this.quitApplication();
            }
        ).open();
    }

    private isQuitMenuItem(item: any): boolean {
        if (!item) {
            return false;
        }
        if (item.role === 'quit') {
            return true;
        }
        const accelerator = typeof item.accelerator === 'string'
            ? item.accelerator.replace(/\s+/g, '')
            : '';
        if (accelerator === 'Cmd+Q' || accelerator === 'Command+Q') {
            return true;
        }
        const label = typeof item.label === 'string' ? item.label : '';
        return /quit/i.test(label);
    }

    private findQuitMenuItem(menu: any): any {
        if (!menu || !Array.isArray(menu.items)) {
            return null;
        }
        for (const item of menu.items) {
            if (this.isQuitMenuItem(item)) {
                return item;
            }
            if (item && item.submenu) {
                const nested = this.findQuitMenuItem(item.submenu);
                if (nested) {
                    return nested;
                }
            }
        }
        return null;
    }

    private patchQuitMenu(remote: any): void {
        try {
            const appMenu = remote.Menu?.getApplicationMenu?.();
            const quitItem = this.findQuitMenuItem(appMenu);
            if (!quitItem) {
                return;
            }
            const originalClick = quitItem.click;
            quitItem.click = () => {
                if (shouldBlockQuit(this.syncing, this.allowQuit)) {
                    this.openQuitModal();
                    return;
                }
                try {
                    if (typeof originalClick === 'function') {
                        originalClick();
                    } else {
                        this.quitApplication();
                    }
                } catch (error) {
                    console.error('Failed to run original quit handler:', error);
                    this.quitApplication();
                }
            };
            this.quitMenuPatch = { item: quitItem, originalClick };
        } catch (error) {
            console.error('Failed to patch quit menu item:', error);
        }
    }

    private restoreQuitMenu(): void {
        if (!this.quitMenuPatch) {
            return;
        }
        try {
            this.quitMenuPatch.item.click = this.quitMenuPatch.originalClick;
        } catch (error) {
            console.error('Failed to restore quit menu item:', error);
        }
        this.quitMenuPatch = null;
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
            this.patchQuitMenu(remote);
            if (remote.app?.on) {
                // @electron/remote invokes renderer listeners asynchronously, so
                // event.preventDefault() here arrives too late to block a quit.
                // Keep it only to show the modal; blocking happens in the menu
                // handler and in beforeunload.
                this.beforeQuitHandler = () => {
                    if (shouldBlockQuit(this.syncing, this.allowQuit)) {
                        this.openQuitModal();
                    }
                };
                remote.app.on('before-quit', this.beforeQuitHandler);
            }
        } catch (error) {
            console.error('Failed to register quit guard:', error);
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
            console.error('Failed to quit application:', error);
            window.close();
        }
    }

    onunload() {
        this.stopAutoSync();
        this.hideProgress();
        if (this.beforeQuitHandler && this.electronRemote?.app?.removeListener) {
            try {
                this.electronRemote.app.removeListener('before-quit', this.beforeQuitHandler);
            } catch (error) {
                console.error('Failed to remove before-quit guard:', error);
            }
        }
        this.beforeQuitHandler = null;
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

        this.syncing = true;
        this.allowQuit = false;
        const notice = new Notice('Scanning applications...', 0);
        this.showProgress('App inventory: scanning…');
        
        try {
            const installedApps = await this.appScanner.scanApplications();
            const existingNotes = await this.getExistingAppNotes();
            
            notice.setMessage(`Found ${installedApps.length} applications`);
            this.showProgress(`App inventory: found ${installedApps.length} applications`);

            const missing = await this.findMissingApps(installedApps, existingNotes);
            const orphaned = await this.findOrphanedNotes(installedApps, existingNotes);

            let added = 0;
            let skipped = 0;
            let processed = 0;

            for (const app of missing) {
                processed++;
                const progress = formatSyncStatus(processed, missing.length, app.name);
                notice.setMessage(progress);
                this.showProgress(progress);
                
                const result = await this.processNewApp(app);
                if (result) {
                    added++;
                } else {
                    skipped++;
                }
            }

            if (orphaned.length > 0) {
                notice.setMessage(`Found ${orphaned.length} orphaned notes`);
                // Could add option to delete these
            }

            notice.hide();
            new Notice(`Sync complete! Added: ${added}, Skipped: ${skipped}`, 5000);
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
        return files.filter(file => file.path.startsWith(folder));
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

    private async processNewApp(app: Application): Promise<boolean> {
        return new Promise(async (resolve) => {
            try {
                let metadata: AppMetadata | null = null;
                let hints: AppHints = emptyHints();
                try {
                    hints = await collectAppHints(app);
                } catch (error) {
                    console.error('Failed to collect app hints:', error);
                }

                if (this.settings.useLLM) {
                    metadata = await this.llmService.queryAppInfo(app.name, hints);
                    
                    if (metadata && !this.settings.reviewBeforeSaving && !needsReview(metadata)) {
                        return resolve(await this.createAppNote(app, metadata));
                    }
                    
                    if (!metadata) {
                        const retry = await this.showRetryDialog();
                        if (retry === 'retry') {
                            return resolve(await this.processNewApp(app));
                        } else if (retry === 'skip') {
                            return resolve(false);
                        }
                        // If 'manual', continue with null metadata
                    }
                } else if (hints.website) {
                    metadata = {
                        tags: [],
                        url: hints.website,
                        foss: false,
                        description: '',
                        uncertain: false,
                    };
                }

                new AppMetadataModal(
                    this.app,
                    app.name,
                    metadata,
                    async (finalMetadata) => {
                        try {
                            resolve(await this.createAppNote(app, finalMetadata));
                        } catch (error) {
                            this.handleNoteError(app, error);
                            resolve(false);
                        }
                    },
                    () => resolve(false)
                ).open();
            } catch (error) {
                this.handleNoteError(app, error);
                resolve(false);
            }
        });
    }

    private handleNoteError(app: Application, error: any): void {
        console.error('Failed to create note:', error);
        new Notice(`Failed to create note for ${app.name}: ${error.message}`);
    }

    private async showRetryDialog(): Promise<'retry' | 'manual' | 'skip'> {
        return new Promise((resolve) => {
            new RetryModal(
                this.app,
                () => resolve('retry'),
                () => resolve('manual'),
                () => resolve('skip')
            ).open();
        });
    }

    private async createAppNote(app: Application, metadata: AppMetadata): Promise<boolean> {
        const cleanName = app.name.replace(/\s/g, '_').replace(/:/g, '');
        const notePath = normalizePath(`${this.settings.appsFolder}/${cleanName}.md`);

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

        // Sync button
        new Setting(containerEl)
            .setName('Sync applications now')
            .setDesc('Manually trigger application synchronization')
            .addButton(button => button
                .setButtonText('Sync Now')
                .setCta()
                .onClick(async () => {
                    button.setDisabled(true);
                    button.setButtonText('Syncing...');
                    await this.plugin.syncApplications();
                    button.setDisabled(false);
                    button.setButtonText('Sync Now');
                }));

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
            .setName('Review before saving')
            .setDesc('Always show the review modal before creating a note. When off, notes are created automatically unless the LLM is uncertain or a field is missing')
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.reviewBeforeSaving)
                .onChange(async (value) => {
                    this.plugin.settings.reviewBeforeSaving = value;
                    await this.plugin.saveSettings();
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

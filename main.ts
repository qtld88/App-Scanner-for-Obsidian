import { App, Plugin, PluginSettingTab, Setting, Notice, TFile, normalizePath } from 'obsidian';
import { OllamaService, AppMetadata } from './ollama-service';
import { AppScanner, Application } from './app-scanner';
import { AppMetadataModal, RetryModal } from './modals';

interface AppInventorySettings {
    appsFolder: string;
    iconsFolder: string;
    applicationsPath: string;
    blacklist: string[];
    useLLM: boolean;
    ollamaModel: string;
    ollamaUrl: string;
    autoSync: boolean;
    syncInterval: number; // in hours
}

const DEFAULT_SETTINGS: AppInventorySettings = {
    appsFolder: '',
    iconsFolder: '',
    applicationsPath: '',
    blacklist: ['uninstall'],
    useLLM: true,
    ollamaModel: 'llama3.2:3b',
    ollamaUrl: 'http://localhost:11434',
    autoSync: false,
    syncInterval: 24
}

export default class AppInventoryPlugin extends Plugin {
    settings: AppInventorySettings;
    private ollamaService: OllamaService;
    private appScanner: AppScanner;
    private syncIntervalId: number | null = null;

    async onload() {
        await this.loadSettings();

        this.ollamaService = new OllamaService(this.settings.ollamaModel, this.settings.ollamaUrl);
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

        if (this.settings.autoSync) {
            this.startAutoSync();
        }
    }

    onunload() {
        this.stopAutoSync();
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
        const notice = new Notice('Scanning applications...', 0);
        
        try {
            const installedApps = await this.appScanner.scanApplications();
            const existingNotes = await this.getExistingAppNotes();
            
            notice.setMessage(`Found ${installedApps.length} applications`);

            const missing = await this.findMissingApps(installedApps, existingNotes);
            const orphaned = await this.findOrphanedNotes(installedApps, existingNotes);

            let added = 0;
            let skipped = 0;

            for (const app of missing) {
                notice.setMessage(`Processing: ${app.name} (${added + skipped + 1}/${missing.length})`);
                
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
        } catch (error) {
            notice.hide();
            new Notice(`Sync failed: ${error.message}`, 5000);
            console.error('Sync error:', error);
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
            let metadata: AppMetadata | null = null;

            if (this.settings.useLLM) {
                metadata = await this.ollamaService.queryAppInfo(app.name);
                
                if (!metadata) {
                    const retry = await this.showRetryDialog();
                    if (retry === 'retry') {
                        return resolve(await this.processNewApp(app));
                    } else if (retry === 'skip') {
                        return resolve(false);
                    }
                    // If 'manual', continue with null metadata
                }
            }

            new AppMetadataModal(
                this.app,
                app.name,
                metadata,
                async (finalMetadata) => {
                    await this.createAppNote(app, finalMetadata);
                    resolve(true);
                },
                () => resolve(false)
            ).open();
        });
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

    private async createAppNote(app: Application, metadata: AppMetadata) {
        const cleanName = app.name.replace(/\s/g, '_').replace(/:/g, '');
        const notePath = normalizePath(`${this.settings.appsFolder}/${cleanName}.md`);

        // Extract icon
        const iconFile = await this.appScanner.extractIcon(
            app.name,
            app.path,
            this.settings.iconsFolder
        );

        // Create note content
        const tags = metadata.tags.map(tag => `  - ${tag}`).join('\n');
        const content = `---
tags:
${tags}
type: application
link: "[🔗](${metadata.url})"
FOSS: ${metadata.foss}
icon: "[[${iconFile || `${cleanName}_icon.png`}]]"
---
${metadata.description}
`;

        await this.app.vault.create(notePath, content);
    }

    async loadSettings() {
        this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    }

    async saveSettings() {
        await this.saveData(this.settings);
        this.ollamaService = new OllamaService(this.settings.ollamaModel, this.settings.ollamaUrl);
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
            .setDesc('Use Ollama to auto-fill app information')
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.useLLM)
                .onChange(async (value) => {
                    this.plugin.settings.useLLM = value;
                    await this.plugin.saveSettings();
                }));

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
            .setName('Ollama model')
            .setDesc('Model to use for metadata generation')
            .addText(text => text
                .setValue(this.plugin.settings.ollamaModel)
                .onChange(async (value) => {
                    this.plugin.settings.ollamaModel = value;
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

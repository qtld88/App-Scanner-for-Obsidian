import { App, Modal, Setting } from 'obsidian';
import { AppMetadata } from './llm-providers';

export class AppMetadataModal extends Modal {
    private metadata: AppMetadata;
    private appName: string;
    private onSubmit: (metadata: AppMetadata) => void;
    private onSkip: () => void;

    constructor(
        app: App,
        appName: string,
        suggestedMetadata: AppMetadata | null,
        onSubmit: (metadata: AppMetadata) => void,
        onSkip: () => void
    ) {
        super(app);
        this.appName = appName;
        this.onSubmit = onSubmit;
        this.onSkip = onSkip;
        
        if (suggestedMetadata) {
            this.metadata = { ...suggestedMetadata };
        } else {
            this.metadata = {
                tags: [],
                url: 'https://',
                foss: false,
                description: '',
                uncertain: false
            };
        }
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();

        contentEl.createEl('h2', { text: `Application: ${this.appName}` });

        if (this.metadata.tags.length > 0) {
            contentEl.createEl('p', { 
                text: 'LLM suggestions are pre-filled. Modify as needed.',
                cls: 'mod-warning'
            });
        }

        // Tags input
        new Setting(contentEl)
            .setName('Tags')
            .setDesc('Comma-separated tags')
            .addText(text => text
                .setValue(this.metadata.tags.join(', '))
                .onChange(value => {
                    this.metadata.tags = value.split(',').map(t => t.trim()).filter(Boolean);
                }));

        // URL input
        new Setting(contentEl)
            .setName('Official URL')
            .addText(text => text
                .setValue(this.metadata.url)
                .onChange(value => {
                    this.metadata.url = value;
                }));

        // FOSS toggle
        new Setting(contentEl)
            .setName('FOSS/Open Source')
            .addToggle(toggle => toggle
                .setValue(this.metadata.foss)
                .onChange(value => {
                    this.metadata.foss = value;
                }));

        // Description textarea
        new Setting(contentEl)
            .setName('Description')
            .setDesc('Brief description of the application')
            .addTextArea(text => {
                text.setValue(this.metadata.description)
                    .onChange(value => {
                        this.metadata.description = value;
                    });
                text.inputEl.rows = 4;
                text.inputEl.style.width = '100%';
            });

        // Buttons
        const buttonContainer = contentEl.createDiv({ cls: 'modal-button-container' });
        
        buttonContainer.createEl('button', { text: 'Skip' })
            .addEventListener('click', () => {
                this.close();
                this.onSkip();
            });

        buttonContainer.createEl('button', { 
            text: 'Save',
            cls: 'mod-cta'
        }).addEventListener('click', () => {
            if (this.validateMetadata()) {
                this.close();
                this.onSubmit(this.metadata);
            }
        });
    }

    private validateMetadata(): boolean {
        if (this.metadata.tags.length === 0) {
            alert('Please provide at least one tag');
            return false;
        }
        if (!this.metadata.url || this.metadata.url === 'https://') {
            alert('Please provide a valid URL');
            return false;
        }
        if (!this.metadata.description) {
            alert('Please provide a description');
            return false;
        }
        return true;
    }

    onClose() {
        const { contentEl } = this;
        contentEl.empty();
    }
}

export class RetryModal extends Modal {
    private onRetry: () => void;
    private onManual: () => void;
    private onSkip: () => void;

    constructor(
        app: App,
        onRetry: () => void,
        onManual: () => void,
        onSkip: () => void
    ) {
        super(app);
        this.onRetry = onRetry;
        this.onManual = onManual;
        this.onSkip = onSkip;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();

        contentEl.createEl('h2', { text: 'LLM Query Failed' });
        contentEl.createEl('p', { text: 'The LLM query failed. What would you like to do?' });

        const buttonContainer = contentEl.createDiv({ cls: 'modal-button-container' });
        
        buttonContainer.createEl('button', { text: 'Retry' })
            .addEventListener('click', () => {
                this.close();
                this.onRetry();
            });

        buttonContainer.createEl('button', { text: 'Manual Entry' })
            .addEventListener('click', () => {
                this.close();
                this.onManual();
            });

        buttonContainer.createEl('button', { text: 'Skip' })
            .addEventListener('click', () => {
                this.close();
                this.onSkip();
            });
    }

    onClose() {
        const { contentEl } = this;
        contentEl.empty();
    }
}

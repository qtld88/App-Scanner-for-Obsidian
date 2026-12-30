import { App, Modal, Notice } from 'obsidian';
import type { AppMetadata } from './llm-providers';
import type { Application } from './app-scanner';
import {
    ReviewDecision,
    bulkDecisions,
    canConfirm,
    normalizeUrlInput,
    summarizeDecisions,
} from './review-batch';

export interface BatchReviewItem {
    app: Application;
    metadata: AppMetadata;
}

export class BatchReviewModal extends Modal {
    private items: BatchReviewItem[];
    private decisions: ReviewDecision[];
    private onDone: (valid: BatchReviewItem[]) => void;
    private onCancel: () => void;
    private resolved = false;
    private summaryEl: HTMLElement;
    private confirmButton: HTMLButtonElement;
    private validInputs: HTMLInputElement[] = [];
    private skipInputs: HTMLInputElement[] = [];
    private cardEls: HTMLElement[] = [];

    constructor(
        app: App,
        items: BatchReviewItem[],
        onDone: (valid: BatchReviewItem[]) => void,
        onCancel: () => void
    ) {
        super(app);
        this.items = items;
        this.decisions = items.map(() => null);
        this.onDone = onDone;
        this.onCancel = onCancel;
    }

    onOpen() {
        const { contentEl, modalEl } = this;
        contentEl.empty();
        modalEl.addClass('app-inventory-review-modal');
        modalEl.style.maxWidth = '720px';
        contentEl.style.maxHeight = '70vh';
        contentEl.style.overflowY = 'auto';

        contentEl.createEl('h2', { text: `Review ${this.items.length} applications` });
        this.summaryEl = contentEl.createEl('p');

        const topRow = contentEl.createDiv({ cls: 'modal-button-container' });
        topRow.createEl('button', { text: 'Validate all' })
            .addEventListener('click', () => this.applyBulk('valid'));
        topRow.createEl('button', { text: 'Skip all' })
            .addEventListener('click', () => this.applyBulk('skip'));

        this.items.forEach((item, index) => this.renderCard(contentEl, item, index));

        const footer = contentEl.createDiv({ cls: 'modal-button-container' });
        footer.style.position = 'sticky';
        footer.style.bottom = '0';
        footer.style.background = 'var(--background-primary)';
        footer.style.paddingTop = '8px';
        footer.style.zIndex = '1';
        this.confirmButton = footer.createEl('button', { text: 'Confirm', cls: 'mod-cta' });
        this.confirmButton.addEventListener('click', () => this.handleConfirm());

        this.updateSummary();
    }

    private renderCard(parent: HTMLElement, item: BatchReviewItem, index: number): void {
        const card = parent.createDiv({ cls: 'app-inventory-review-card' });
        this.cardEls[index] = card;
        card.style.background = 'var(--background-secondary)';
        card.style.border = '1px solid var(--background-modifier-border)';
        card.style.borderRadius = '8px';
        card.style.padding = '12px';
        card.style.marginBottom = '12px';

        const header = card.createDiv();
        header.style.display = 'flex';
        header.style.justifyContent = 'space-between';
        header.style.alignItems = 'center';
        header.style.gap = '8px';

        const nameEl = header.createDiv();
        nameEl.style.fontWeight = 'bold';
        nameEl.textContent = item.app.name;

        const decisionsEl = header.createDiv();
        decisionsEl.style.display = 'flex';
        decisionsEl.style.gap = '12px';

        const validLabel = decisionsEl.createEl('label');
        const validInput = validLabel.createEl('input', { type: 'checkbox' });
        validLabel.appendText(' Valid');
        const skipLabel = decisionsEl.createEl('label');
        const skipInput = skipLabel.createEl('input', { type: 'checkbox' });
        skipLabel.appendText(' Skip');

        this.validInputs[index] = validInput;
        this.skipInputs[index] = skipInput;

        validInput.addEventListener('change', () => {
            if (validInput.checked) {
                skipInput.checked = false;
                this.decisions[index] = 'valid';
            } else {
                this.decisions[index] = null;
            }
            this.updateSummary();
        });

        skipInput.addEventListener('change', () => {
            if (skipInput.checked) {
                validInput.checked = false;
                this.decisions[index] = 'skip';
            } else {
                this.decisions[index] = null;
            }
            this.updateSummary();
        });

        const urlField = card.createDiv();
        urlField.style.marginTop = '8px';
        const urlLabel = urlField.createEl('label', { text: 'URL' });
        urlLabel.style.display = 'block';
        urlLabel.style.fontSize = '0.85em';
        const urlInput = urlField.createEl('input', {
            type: 'text',
            placeholder: 'https://',
            value: item.metadata.url,
        });
        urlInput.style.width = '100%';
        urlInput.addEventListener('input', () => {
            item.metadata.url = urlInput.value;
        });

        const tagsField = card.createDiv();
        tagsField.style.marginTop = '8px';
        const tagsLabel = tagsField.createEl('label', { text: 'Tags (comma-separated)' });
        tagsLabel.style.display = 'block';
        tagsLabel.style.fontSize = '0.85em';
        const tagsInput = tagsField.createEl('input', {
            type: 'text',
            value: item.metadata.tags.join(', '),
        });
        tagsInput.style.width = '100%';
        tagsInput.addEventListener('input', () => {
            item.metadata.tags = tagsInput.value
                .split(',')
                .map(tag => tag.trim())
                .filter(Boolean);
        });

        const descriptionField = card.createDiv();
        descriptionField.style.marginTop = '8px';
        const descriptionLabel = descriptionField.createEl('label', { text: 'Description' });
        descriptionLabel.style.display = 'block';
        descriptionLabel.style.fontSize = '0.85em';
        const descriptionInput = descriptionField.createEl('textarea', {
            value: item.metadata.description,
        });
        descriptionInput.rows = 2;
        descriptionInput.style.width = '100%';
        descriptionInput.addEventListener('input', () => {
            item.metadata.description = descriptionInput.value;
        });

        const fossField = card.createDiv();
        fossField.style.marginTop = '8px';
        const fossLabel = fossField.createEl('label');
        const fossInput = fossLabel.createEl('input', { type: 'checkbox' });
        fossInput.checked = item.metadata.foss;
        fossLabel.appendText(' FOSS / Open Source');
        fossInput.addEventListener('change', () => {
            item.metadata.foss = fossInput.checked;
        });
    }

    private applyBulk(choice: 'valid' | 'skip'): void {
        this.decisions = bulkDecisions(this.items.length, choice);
        this.syncDecisionCheckboxes();
        this.updateSummary();
    }

    private syncDecisionCheckboxes(): void {
        for (let i = 0; i < this.decisions.length; i++) {
            if (this.validInputs[i]) {
                this.validInputs[i].checked = this.decisions[i] === 'valid';
            }
            if (this.skipInputs[i]) {
                this.skipInputs[i].checked = this.decisions[i] === 'skip';
            }
        }
    }

    private updateSummary(): void {
        const { valid, skip, undecided } = summarizeDecisions(this.decisions);
        this.summaryEl.textContent = `${valid} valid · ${skip} skip · ${undecided} undecided`;
        if (this.confirmButton) {
            this.confirmButton.disabled = !canConfirm(this.decisions);
        }
    }

    private handleConfirm(): void {
        if (!canConfirm(this.decisions)) {
            return;
        }
        const toCreate: { item: BatchReviewItem; url: string }[] = [];
        for (let i = 0; i < this.items.length; i++) {
            if (this.decisions[i] !== 'valid') {
                continue;
            }
            const item = this.items[i];
            const normalized = normalizeUrlInput(item.metadata.url);
            if (!normalized.valid) {
                new Notice(`Invalid URL for ${item.app.name}: must start with http:// or https://`);
                const card = this.cardEls[i];
                if (card) {
                    if (typeof card.scrollIntoView === 'function') {
                        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }
                    card.style.outline = '2px solid var(--text-error, red)';
                    card.style.outlineOffset = '2px';
                    setTimeout(() => {
                        card.style.outline = '';
                        card.style.outlineOffset = '';
                    }, 2500);
                }
                return;
            }
            toCreate.push({ item, url: normalized.url });
        }
        for (const entry of toCreate) {
            entry.item.metadata.url = entry.url;
        }
        this.resolved = true;
        this.close();
        this.onDone(toCreate.map(entry => entry.item));
    }

    onClose() {
        const { contentEl } = this;
        contentEl.empty();
        if (!this.resolved) {
            this.resolved = true;
            this.onCancel();
        }
    }
}

export class QuitDuringSyncModal extends Modal {
    private onKeepSyncing: () => void;
    private onQuitAnyway: () => void;
    private resolved = false;

    constructor(
        app: App,
        onKeepSyncing: () => void,
        onQuitAnyway: () => void
    ) {
        super(app);
        this.onKeepSyncing = onKeepSyncing;
        this.onQuitAnyway = onQuitAnyway;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();

        contentEl.createEl('h2', { text: 'Sync in progress' });
        contentEl.createEl('p', { text: 'A sync is still running. Quitting now will interrupt it.' });

        const buttonContainer = contentEl.createDiv({ cls: 'modal-button-container' });

        const keepButton = buttonContainer.createEl('button', {
            text: 'Keep syncing',
            cls: 'mod-cta'
        });
        keepButton.addEventListener('click', () => {
            this.resolved = true;
            this.close();
            this.onKeepSyncing();
        });
        setTimeout(() => keepButton.focus(), 0);

        buttonContainer.createEl('button', { text: 'Quit anyway' })
            .addEventListener('click', () => {
                this.resolved = true;
                this.close();
                this.onQuitAnyway();
            });
    }

    onClose() {
        const { contentEl } = this;
        contentEl.empty();
        if (!this.resolved) {
            this.resolved = true;
            this.onKeepSyncing();
        }
    }
}

import { App, Modal, Notice } from 'obsidian';
import type { AppMetadata } from './llm-providers';
import type { AppHints } from './app-hints';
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
    hints: AppHints;
    reasons: string[];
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
    private dirty = false;
    private discardModalOpen = false;
    private keydownHandler: ((event: KeyboardEvent) => void) | null = null;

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

        this.keydownHandler = (event: KeyboardEvent) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && this.confirmButton && !this.confirmButton.disabled) {
                event.preventDefault();
                this.handleConfirm();
            }
        };
        this.modalEl.addEventListener('keydown', this.keydownHandler);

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
            this.dirty = true;
            if (validInput.checked) {
                skipInput.checked = false;
                this.decisions[index] = 'valid';
            } else {
                this.decisions[index] = null;
            }
            this.updateSummary();
        });

        skipInput.addEventListener('change', () => {
            this.dirty = true;
            if (skipInput.checked) {
                validInput.checked = false;
                this.decisions[index] = 'skip';
            } else {
                this.decisions[index] = null;
            }
            this.updateSummary();
        });

        if (item.reasons && item.reasons.length > 0) {
            const reasonsEl = card.createDiv({ cls: 'app-inventory-review-reasons' });
            reasonsEl.style.fontSize = '0.85em';
            reasonsEl.style.opacity = '0.75';
            reasonsEl.style.marginTop = '4px';
            reasonsEl.textContent = item.reasons.join(' · ');
        }
        const hintParts: string[] = [];
        if (item.hints) {
            if (item.hints.bundleId) hintParts.push(item.hints.bundleId);
            if (item.hints.signer) hintParts.push(item.hints.signer);
            if (item.hints.websiteTitle) hintParts.push(item.hints.websiteTitle);
            if (item.hints.githubUrl) hintParts.push(item.hints.githubUrl.replace(/^https?:\/\/github\.com\//i, ''));
            if (item.hints.storeDescription) hintParts.push(item.hints.storeDescription);
        }
        if (hintParts.length > 0) {
            const hintsEl = card.createDiv({ cls: 'app-inventory-review-hints' });
            hintsEl.style.fontSize = '0.8em';
            hintsEl.style.opacity = '0.65';
            hintsEl.style.marginTop = '2px';
            hintsEl.textContent = hintParts.join(' · ');
        }

        const urlField = card.createDiv();
        urlField.style.marginTop = '8px';
        const urlLabelRow = urlField.createDiv();
        const urlLabel = urlLabelRow.createEl('label', { text: 'URL' });
        urlLabel.style.display = 'inline-block';
        urlLabel.style.fontSize = '0.85em';
        const openLink = urlLabelRow.createEl('a', { text: 'open' });
        openLink.style.marginLeft = '8px';
        openLink.style.fontSize = '0.85em';
        openLink.target = '_blank';
        openLink.rel = 'noopener noreferrer';
        const updateOpenLink = () => {
            const raw = (item.metadata.url || '').trim();
            if (/^https?:\/\//i.test(raw)) {
                openLink.href = raw;
                openLink.style.display = '';
            } else {
                openLink.removeAttribute('href');
                openLink.style.display = 'none';
            }
        };
        const urlInput = urlField.createEl('input', {
            type: 'text',
            placeholder: 'https://',
            value: item.metadata.url,
        });
        urlInput.style.width = '100%';
        urlInput.addEventListener('input', () => {
            this.dirty = true;
            item.metadata.url = urlInput.value;
            updateOpenLink();
        });
        updateOpenLink();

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
            this.dirty = true;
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
            this.dirty = true;
            item.metadata.description = descriptionInput.value;
        });

        const fossField = card.createDiv();
        fossField.style.marginTop = '8px';
        const fossLabel = fossField.createEl('label');
        const fossInput = fossLabel.createEl('input', { type: 'checkbox' });
        fossInput.checked = item.metadata.foss;
        fossLabel.appendText(' FOSS / Open Source');
        fossInput.addEventListener('change', () => {
            this.dirty = true;
            item.metadata.foss = fossInput.checked;
        });
    }

    private applyBulk(choice: 'valid' | 'skip'): void {
        this.dirty = true;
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

    private requestClose(): void {
        if (this.discardModalOpen) {
            return;
        }
        this.discardModalOpen = true;
        new DiscardReviewModal(
            this.app,
            () => {
                this.discardModalOpen = false;
            },
            () => {
                this.discardModalOpen = false;
                this.resolved = true;
                super.close();
                this.onCancel();
            }
        ).open();
    }

    close(): void {
        if (!this.resolved && this.dirty) {
            this.requestClose();
            return;
        }
        super.close();
    }

    onClose() {
        if (this.keydownHandler) {
            this.modalEl.removeEventListener('keydown', this.keydownHandler);
            this.keydownHandler = null;
        }
        const { contentEl } = this;
        contentEl.empty();
        if (!this.resolved) {
            this.resolved = true;
            this.onCancel();
        }
    }
}

export class DiscardReviewModal extends Modal {
    private onContinue: () => void;
    private onDiscard: () => void;
    private resolved = false;

    constructor(app: App, onContinue: () => void, onDiscard: () => void) {
        super(app);
        this.onContinue = onContinue;
        this.onDiscard = onDiscard;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.createEl('h2', { text: 'Discard your review choices?' });
        const buttonContainer = contentEl.createDiv({ cls: 'modal-button-container' });
        const continueButton = buttonContainer.createEl('button', {
            text: 'Continue review',
            cls: 'mod-cta',
        });
        continueButton.addEventListener('click', () => {
            this.resolved = true;
            this.close();
            this.onContinue();
        });
        setTimeout(() => continueButton.focus(), 0);
        buttonContainer.createEl('button', { text: 'Discard and close' })
            .addEventListener('click', () => {
                this.resolved = true;
                this.close();
                this.onDiscard();
            });
    }

    onClose() {
        const { contentEl } = this;
        contentEl.empty();
        if (!this.resolved) {
            this.resolved = true;
            this.onContinue();
        }
    }
}

export class QuitDuringSyncModal extends Modal {
    private onKeepSyncing: () => void;
    private onCancelSyncAndQuit: () => void;
    private onQuitAnyway: () => void;
    private resolved = false;

    constructor(
        app: App,
        onKeepSyncing: () => void,
        onCancelSyncAndQuit: () => void,
        onQuitAnyway: () => void
    ) {
        super(app);
        this.onKeepSyncing = onKeepSyncing;
        this.onCancelSyncAndQuit = onCancelSyncAndQuit;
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

        buttonContainer.createEl('button', { text: 'Cancel sync and quit' })
            .addEventListener('click', () => {
                this.resolved = true;
                this.close();
                this.onCancelSyncAndQuit();
            });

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

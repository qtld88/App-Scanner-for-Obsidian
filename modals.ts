import { App, Modal, Notice, TFile } from 'obsidian';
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
    private undecidedEl: HTMLElement;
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
        contentEl.addClass('app-inventory-review-content');

        contentEl.createEl('h2', { text: `Review ${this.items.length} applications` });
        this.summaryEl = contentEl.createEl('p', { cls: 'app-inventory-counter' });

        const topRow = contentEl.createDiv({ cls: 'modal-button-container app-inventory-bulk' });
        topRow.createEl('button', { text: 'Validate all' })
            .addEventListener('click', () => this.applyBulk('valid'));
        topRow.createEl('button', { text: 'Skip all' })
            .addEventListener('click', () => this.applyBulk('skip'));

        this.items.forEach((item, index) => this.renderCard(contentEl, item, index));

        const footer = contentEl.createDiv({ cls: 'modal-button-container app-inventory-footer' });
        this.confirmButton = footer.createEl('button', { text: 'Confirm', cls: 'mod-cta' });
        this.confirmButton.addEventListener('click', () => this.handleConfirm());
        this.undecidedEl = footer.createSpan({ cls: 'app-inventory-undecided' });
        this.undecidedEl.setAttribute('aria-live', 'polite');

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

        const header = card.createDiv({ cls: 'app-inventory-card-header' });

        const nameEl = header.createDiv({ cls: 'app-inventory-card-title' });
        nameEl.textContent = item.app.name;

        const decisionsEl = header.createDiv({ cls: 'app-inventory-decisions' });

        const validLabel = decisionsEl.createEl('label');
        const validInput = validLabel.createEl('input', { type: 'checkbox' });
        validInput.id = `app-inventory-valid-${index}`;
        validInput.setAttribute('aria-label', `Mark ${item.app.name} as valid`);
        validLabel.setAttribute('for', validInput.id);
        validLabel.appendText(' Valid');
        const skipLabel = decisionsEl.createEl('label');
        const skipInput = skipLabel.createEl('input', { type: 'checkbox' });
        skipInput.id = `app-inventory-skip-${index}`;
        skipInput.setAttribute('aria-label', `Skip ${item.app.name}`);
        skipLabel.setAttribute('for', skipInput.id);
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
            const reasonsEl = card.createDiv({ cls: 'app-inventory-card-meta app-inventory-badge app-inventory-review-reasons' });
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
            const hintsEl = card.createDiv({ cls: 'app-inventory-card-meta app-inventory-review-hints' });
            hintsEl.textContent = hintParts.join(' · ');
        }

        const urlField = card.createDiv({ cls: 'app-inventory-field' });
        const urlLabelRow = urlField.createDiv({ cls: 'app-inventory-url-row' });
        const urlLabel = urlLabelRow.createEl('label', { text: 'URL', cls: 'app-inventory-field-label-inline' });
        const openLink = urlLabelRow.createEl('a', { text: 'open', cls: 'app-inventory-open-link' });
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
            cls: 'app-inventory-input',
        });
        urlInput.id = `app-inventory-url-${index}`;
        urlInput.setAttribute('aria-label', `URL for ${item.app.name}`);
        urlLabel.setAttribute('for', urlInput.id);
        urlInput.addEventListener('input', () => {
            this.dirty = true;
            item.metadata.url = urlInput.value;
            updateOpenLink();
        });
        updateOpenLink();

        const tagsField = card.createDiv({ cls: 'app-inventory-field' });
        const tagsLabel = tagsField.createEl('label', { text: 'Tags (comma-separated)', cls: 'app-inventory-field-label' });
        const tagsInput = tagsField.createEl('input', {
            type: 'text',
            value: item.metadata.tags.join(', '),
            cls: 'app-inventory-input',
        });
        tagsInput.id = `app-inventory-tags-${index}`;
        tagsInput.setAttribute('aria-label', `Tags for ${item.app.name}`);
        tagsLabel.setAttribute('for', tagsInput.id);
        tagsInput.addEventListener('input', () => {
            this.dirty = true;
            item.metadata.tags = tagsInput.value
                .split(',')
                .map(tag => tag.trim())
                .filter(Boolean);
        });

        const descriptionField = card.createDiv({ cls: 'app-inventory-field' });
        const descriptionLabel = descriptionField.createEl('label', { text: 'Description', cls: 'app-inventory-field-label' });
        const descriptionInput = descriptionField.createEl('textarea', {
            value: item.metadata.description,
            cls: 'app-inventory-input',
        });
        descriptionInput.id = `app-inventory-description-${index}`;
        descriptionInput.setAttribute('aria-label', `Description for ${item.app.name}`);
        descriptionLabel.setAttribute('for', descriptionInput.id);
        descriptionInput.rows = 2;
        descriptionInput.addEventListener('input', () => {
            this.dirty = true;
            item.metadata.description = descriptionInput.value;
        });

        const fossField = card.createDiv({ cls: 'app-inventory-field app-inventory-foss-row' });
        const fossLabel = fossField.createEl('label');
        const fossInput = fossLabel.createEl('input', { type: 'checkbox' });
        fossInput.id = `app-inventory-foss-${index}`;
        fossInput.setAttribute('aria-label', `FOSS / Open Source for ${item.app.name}`);
        fossLabel.setAttribute('for', fossInput.id);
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
        if (this.undecidedEl) {
            this.undecidedEl.textContent = `${undecided} undecided`;
        }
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
                    card.addClass('app-inventory-card-error');
                    setTimeout(() => {
                        card.removeClass('app-inventory-card-error');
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

export class OrphanNotesModal extends Modal {
    private notes: TFile[];
    private resolved = false;
    private onDone: () => void;

    constructor(app: App, notes: TFile[], onDone: () => void = () => {}) {
        super(app);
        this.notes = notes;
        this.onDone = onDone;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.createEl('h2', { text: 'Orphaned application notes' });
        contentEl.createEl('p', {
            text: `${this.notes.length} note(s) in the apps folder have no matching installed application:`,
        });
        const list = contentEl.createEl('ul');
        for (const note of this.notes.slice(0, 50)) {
            list.createEl('li', { text: note.basename });
        }
        if (this.notes.length > 50) {
            list.createEl('li', { text: `… and ${this.notes.length - 50} more` });
        }
        const buttonContainer = contentEl.createDiv({ cls: 'modal-button-container' });
        const keepButton = buttonContainer.createEl('button', {
            text: 'Keep',
            cls: 'mod-cta',
        });
        keepButton.addEventListener('click', () => {
            this.resolved = true;
            this.close();
        });
        setTimeout(() => keepButton.focus(), 0);
        buttonContainer.createEl('button', { text: `Delete ${this.notes.length} notes` })
            .addEventListener('click', async () => {
                let deleted = 0;
                for (const note of this.notes) {
                    try {
                        const trash = (this.app.vault as any).trash;
                        if (typeof trash === 'function') {
                            try {
                                await trash.call(this.app.vault, note, true);
                            } catch {
                                await this.app.vault.delete(note);
                            }
                        } else {
                            await this.app.vault.delete(note);
                        }
                        deleted++;
                    } catch (error) {
                        console.error('Failed to delete orphan note:', error);
                    }
                }
                new Notice(`Deleted ${deleted} orphaned note(s)`);
                this.resolved = true;
                this.close();
            });
    }

    onClose() {
        const { contentEl } = this;
        contentEl.empty();
        if (!this.resolved) {
            this.resolved = true;
        }
        this.onDone();
    }
}

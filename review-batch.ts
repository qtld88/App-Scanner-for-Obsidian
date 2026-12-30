export type ReviewDecision = 'valid' | 'skip' | null;

export function canConfirm(decisions: ReviewDecision[]): boolean {
    return decisions.length > 0 && decisions.every(decision => decision !== null);
}

export function summarizeDecisions(decisions: ReviewDecision[]): { valid: number; skip: number; undecided: number } {
    let valid = 0;
    let skip = 0;
    let undecided = 0;
    for (const decision of decisions) {
        if (decision === 'valid') {
            valid++;
        } else if (decision === 'skip') {
            skip++;
        } else {
            undecided++;
        }
    }
    return { valid, skip, undecided };
}

export function bulkDecisions(count: number, choice: 'valid' | 'skip'): ReviewDecision[] {
    const decisions: ReviewDecision[] = [];
    for (let i = 0; i < Math.max(0, count); i++) {
        decisions.push(choice);
    }
    return decisions;
}

export function normalizeUrlInput(raw: string): { url: string; valid: boolean } {
    const trimmed = (raw || '').trim();
    const lower = trimmed.toLowerCase();
    if (trimmed === '' || lower === 'https://' || lower === 'http://') {
        return { url: '', valid: true };
    }
    if (/^https?:\/\//i.test(trimmed)) {
        return { url: trimmed, valid: true };
    }
    return { url: trimmed, valid: false };
}

export function shouldSkipDismissed(stored: string | undefined, current: string): boolean {
    if (stored === undefined) {
        return false;
    }
    if (stored === '') {
        return true;
    }
    return stored === (current || '');
}

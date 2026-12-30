import type { AppHints } from './app-hints';

export type Provider = 'ollama' | 'opencode' | 'opencode-go' | 'gemini' | 'claude' | 'openai';

export const PROVIDERS: Provider[] = ['ollama', 'opencode', 'opencode-go', 'gemini', 'claude', 'openai'];

export const OPENCODE_SESSION_ID = 'opencode-app-inventory';

export const DEFAULT_MODELS: Record<Provider, string> = {
    ollama: 'llama3.2:3b',
    opencode: 'deepseek-v4.1-flash',
    'opencode-go': 'deepseek-v4.1-flash',
    gemini: 'gemini-3.8-flash',
    claude: 'claude-haiku-5-5',
    openai: 'gpt-6-luna',
};

export interface AppMetadata {
    tags: string[];
    url: string;
    foss: boolean;
    description: string;
    uncertain: boolean;
}

export interface LLMRequest {
    url: string;
    method: string;
    headers: Record<string, string>;
    body: string;
}

export interface LLMRequestOptions {
    model: string;
    apiKey: string;
    prompt: string;
    ollamaUrl: string;
}

function formatHintsContext(hints: AppHints): string {
    const lines: string[] = [];
    if (hints.bundleId) lines.push(`Bundle ID: ${hints.bundleId}`);
    if (hints.version) lines.push(`Version: ${hints.version}`);
    if (hints.copyright) lines.push(`Copyright: ${hints.copyright}`);
    if (hints.category) lines.push(`Category: ${hints.category}`);
    if (hints.signer) {
        lines.push(`Signed by: ${hints.signer}${hints.teamId ? ` (${hints.teamId})` : ''}`);
    }
    if (hints.feedUrl) lines.push(`Update feed: ${hints.feedUrl}`);
    if (hints.githubUrl) {
        const desc = hints.githubDescription ? ` — ${hints.githubDescription}` : '';
        lines.push(`GitHub: ${hints.githubUrl}${desc}`);
    }
    if (hints.website) lines.push(`Website: ${hints.website}`);
    if (hints.storeDescription) lines.push(`App Store description: ${hints.storeDescription}`);
    return lines.join('\n');
}

export function buildPrompt(appName: string, website: string | null, hints?: AppHints): string {
    const site = hints?.website || website;
    const context = site
        ? `Application name: ${appName}\nWebsite: ${site}`
        : `Application name: ${appName} (no website found)`;
    const hintsBlock = hints ? formatHintsContext(hints) : '';
    const contextBlock = hintsBlock ? `${context}\n${hintsBlock}` : context;

    return `${contextBlock}

Determine for this application:
1. Official website URL (use found URL or guess from name)
2. Is it FOSS/Open Source? (true/false)
3. Category tags (3-5 tags: productivity, design, development, etc.)
4. Brief description (one sentence explaining what the app does)
5. Unsure about anything above (unknown app, guessed website, unsure category)? (true/false)

Reply ONLY with JSON:
{"url":"https://example.com","foss":false,"tags":"tag1,tag2,tag3","description":"Brief description here","uncertain":false}`;
}

function chatBody(model: string, prompt: string): Record<string, unknown> {
    return {
        model,
        messages: [{ role: 'user', content: prompt }],
    };
}

export function buildLLMRequest(provider: Provider, opts: LLMRequestOptions): LLMRequest {
    const { model, apiKey, prompt, ollamaUrl } = opts;

    switch (provider) {
        case 'ollama':
            return {
                url: `${ollamaUrl}/api/generate`,
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ model, prompt, stream: false }),
            };
        case 'opencode':
            return {
                url: 'https://opencode.ai/zen/v1/chat/completions',
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${apiKey}`,
                },
                body: JSON.stringify(chatBody(model, prompt)),
            };
        case 'opencode-go':
            return {
                url: 'https://opencode.ai/inference/go/openai/v1/chat/completions',
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${apiKey}`,
                    'x-opencode-session': OPENCODE_SESSION_ID,
                },
                body: JSON.stringify(chatBody(model, prompt)),
            };
        case 'gemini':
            return {
                url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-goog-api-key': apiKey,
                },
                body: JSON.stringify({
                    contents: [{ parts: [{ text: prompt }] }],
                    generationConfig: { responseMimeType: 'application/json' },
                }),
            };
        case 'claude':
            return {
                url: 'https://api.anthropic.com/v1/messages',
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-api-key': apiKey,
                    'anthropic-version': '2023-06-01',
                },
                body: JSON.stringify({ ...chatBody(model, prompt), max_tokens: 1024 }),
            };
        case 'openai':
            return {
                url: 'https://api.openai.com/v1/chat/completions',
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${apiKey}`,
                },
                body: JSON.stringify({
                    ...chatBody(model, prompt),
                    response_format: { type: 'json_object' },
                }),
            };
    }
}

function asText(value: unknown): string | null {
    return typeof value === 'string' ? value : null;
}

export function extractLLMText(provider: Provider, json: any): string | null {
    if (!json || typeof json !== 'object') {
        return null;
    }

    switch (provider) {
        case 'ollama':
            return asText(json.response);
        case 'opencode':
        case 'opencode-go':
        case 'openai':
            return asText(json.choices?.[0]?.message?.content);
        case 'claude':
            return asText(json.content?.[0]?.text);
        case 'gemini':
            return asText(json.candidates?.[0]?.content?.parts?.[0]?.text);
    }
}

function parseTags(raw: unknown): string[] {
    if (Array.isArray(raw)) {
        return raw.map(t => String(t).trim()).filter(t => t.length > 0);
    }
    if (typeof raw === 'string') {
        return raw.split(',').map(t => t.trim()).filter(t => t.length > 0);
    }
    return [];
}

const TRUTHY_BOOL_VALUES = new Set(['true', 'yes', '1']);

export function coerceBool(value: unknown): boolean {
    if (typeof value === 'boolean') {
        return value;
    }
    if (typeof value === 'number') {
        return value === 1;
    }
    if (typeof value === 'string') {
        return TRUTHY_BOOL_VALUES.has(value.trim().toLowerCase());
    }
    return false;
}

function toMetadata(value: unknown): AppMetadata | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return null;
    }
    const parsed = value as Record<string, unknown>;
    return {
        tags: parseTags(parsed.tags),
        url: typeof parsed.url === 'string' ? parsed.url : '',
        foss: coerceBool(parsed.foss),
        description: typeof parsed.description === 'string' ? parsed.description : '',
        uncertain: coerceBool(parsed.uncertain),
    };
}

function balancedObjectEnd(text: string, start: number): number {
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = start; i < text.length; i++) {
        const ch = text[i];
        if (inString) {
            if (escaped) {
                escaped = false;
            } else if (ch === '\\') {
                escaped = true;
            } else if (ch === '"') {
                inString = false;
            }
            continue;
        }
        if (ch === '"') {
            inString = true;
        } else if (ch === '{') {
            depth++;
        } else if (ch === '}') {
            depth--;
            if (depth === 0) {
                return i;
            }
        }
    }
    return -1;
}

function findMetadataIn(text: string): AppMetadata | null {
    for (let i = 0; i < text.length; i++) {
        if (text[i] !== '{') {
            continue;
        }
        const end = balancedObjectEnd(text, i);
        if (end === -1) {
            continue;
        }
        try {
            const metadata = toMetadata(JSON.parse(text.slice(i, end + 1)));
            if (metadata) {
                return metadata;
            }
        } catch {
            // not valid JSON, try the next opening brace
        }
    }
    return null;
}

export function parseAppMetadata(text: string): AppMetadata | null {
    if (typeof text !== 'string') {
        return null;
    }

    const fence = /```(?:json)?\s*([\s\S]*?)```/gi;
    let match: RegExpExecArray | null;
    while ((match = fence.exec(text)) !== null) {
        const metadata = findMetadataIn(match[1]);
        if (metadata) {
            return metadata;
        }
        if (match[0].length === 0) {
            fence.lastIndex++;
        }
    }

    return findMetadataIn(text);
}


export function isMetadataComplete(metadata: AppMetadata): boolean {
    const url = metadata.url.trim();
    const hasUrl = /^https?:\/\/\S+/.test(url);
    const hasTags = metadata.tags.length >= 1;
    const hasDescription = metadata.description.trim().length > 0;
    return hasUrl && hasTags && hasDescription;
}

export function needsReview(metadata: AppMetadata | null): boolean {
    return !metadata || metadata.uncertain || !isMetadataComplete(metadata);
}


export interface AppInventorySettings {
    appsFolder: string;
    iconsFolder: string;
    applicationsPath: string;
    blacklist: string[];
    useLLM: boolean;
    provider: Provider;
    apiKeys: Record<string, string>;
    models: Record<string, string>;
    ollamaUrl: string;
    autoSync: boolean;
    syncInterval: number;
    reviewBeforeSaving: boolean;
}

export function defaultSettings(): AppInventorySettings {
    return {
        appsFolder: '',
        iconsFolder: '',
        applicationsPath: '',
        blacklist: ['uninstall'],
        useLLM: true,
        provider: 'ollama',
        apiKeys: {},
        models: { ...DEFAULT_MODELS },
        ollamaUrl: 'http://localhost:11434',
        autoSync: false,
        syncInterval: 24,
        reviewBeforeSaving: false,
    };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringRecord(value: unknown): Record<string, string> {
    const out: Record<string, string> = {};
    if (!isRecord(value)) {
        return out;
    }
    for (const key of Object.keys(value)) {
        const entry = value[key];
        if (typeof entry === 'string') {
            out[key] = entry;
        }
    }
    return out;
}

function asProvider(value: unknown, fallback: Provider): Provider {
    if (typeof value === 'string' && (PROVIDERS as string[]).indexOf(value) !== -1) {
        return value as Provider;
    }
    return fallback;
}

export function mergeSettings(defaults: AppInventorySettings, raw: unknown): AppInventorySettings {
    const data = isRecord(raw) ? raw : {};

    const storedModels = stringRecord(data.models);
    const models: Record<string, string> = { ...DEFAULT_MODELS, ...storedModels };
    const legacyOllamaModel = typeof data.ollamaModel === 'string' ? data.ollamaModel : '';
    if (legacyOllamaModel.length > 0 && !storedModels.ollama) {
        models.ollama = legacyOllamaModel;
    }

    const blacklist = Array.isArray(data.blacklist)
        ? data.blacklist.filter((item): item is string => typeof item === 'string')
        : [...defaults.blacklist];

    const syncInterval = typeof data.syncInterval === 'number' && data.syncInterval > 0
        ? data.syncInterval
        : defaults.syncInterval;

    return {
        appsFolder: typeof data.appsFolder === 'string' ? data.appsFolder : defaults.appsFolder,
        iconsFolder: typeof data.iconsFolder === 'string' ? data.iconsFolder : defaults.iconsFolder,
        applicationsPath: typeof data.applicationsPath === 'string' ? data.applicationsPath : defaults.applicationsPath,
        blacklist,
        useLLM: typeof data.useLLM === 'boolean' ? data.useLLM : defaults.useLLM,
        provider: asProvider(data.provider, defaults.provider),
        apiKeys: stringRecord(data.apiKeys),
        models,
        ollamaUrl: typeof data.ollamaUrl === 'string' ? data.ollamaUrl : defaults.ollamaUrl,
        autoSync: typeof data.autoSync === 'boolean' ? data.autoSync : defaults.autoSync,
        syncInterval,
        reviewBeforeSaving: data.reviewBeforeSaving === true,
    };
}

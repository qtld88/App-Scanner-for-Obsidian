import { Notice, requestUrl } from 'obsidian';
import { exec } from 'child_process';
import { promisify } from 'util';
import {
    DEFAULT_MODELS,
    Provider,
    buildLLMRequest,
    buildPingRequest,
    applyVerifiedUrl,
    buildPrompt,
    extractLLMText,
    normalizeMetadata,
    parseAppMetadata,
} from './llm-providers';
import { AppHints, buildHintsContext, emptyHints, parseItunesLookup } from './app-hints';
import { fetchWebsiteSummary, searchWebsite } from './app-enricher';

export type { AppMetadata } from './llm-providers';
import type { AppMetadata } from './llm-providers';

const execAsync = promisify(exec);

export interface LLMServiceConfig {
    provider: Provider;
    apiKeys: Record<string, string>;
    models: Record<string, string>;
    ollamaUrl: string;
}

const PROVIDER_NAMES: Record<Provider, string> = {
    ollama: 'Ollama',
    opencode: 'OpenCode Zen',
    'opencode-go': 'OpenCode Go',
    gemini: 'Gemini',
    claude: 'Claude',
    openai: 'OpenAI',
};

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => window.setTimeout(resolve, ms));
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function retryAfterMs(headers: Record<string, string>, fallbackMs: number): number {
    if (!headers) {
        return fallbackMs;
    }
    const key = Object.keys(headers).find(name => name.toLowerCase() === 'retry-after');
    if (!key) {
        return fallbackMs;
    }
    const seconds = parseInt(String(headers[key]), 10);
    if (!Number.isFinite(seconds) || seconds < 0) {
        return fallbackMs;
    }
    return Math.min(seconds, 5) * 1000;
}

export class LLMService {
    private provider: Provider;
    private apiKeys: Record<string, string>;
    private models: Record<string, string>;
    private ollamaUrl: string;
    lastError = '';

    constructor(cfg: LLMServiceConfig) {
        this.provider = cfg.provider;
        this.apiKeys = cfg.apiKeys;
        this.models = cfg.models;
        this.ollamaUrl = cfg.ollamaUrl;
    }

    async isRunning(): Promise<boolean> {
        try {
            const response = await requestUrl({
                url: `${this.ollamaUrl}/api/tags`,
                method: 'GET',
            });
            return response.status === 200;
        } catch {
            return false;
        }
    }

    async startOllama(): Promise<void> {
        try {
            await execAsync('ollama serve > /dev/null 2>&1 &');
            await new Promise(resolve => window.setTimeout(resolve, 2000));
        } catch (error: unknown) {
            console.error('Failed to start Ollama:', errorMessage(error));
        }
    }

    async findWebsite(appName: string): Promise<string | null> {
        const appLower = appName.toLowerCase().replace(/\s/g, '');
        const domains = [
            `https://${appLower}.com`,
            `https://${appLower}.org`,
            `https://${appLower}.net`,
            `https://www.${appLower}.com`,
            `https://www.${appLower}.org`,
        ];

        for (const domain of domains) {
            if (await this.headOk(domain)) {
                return domain;
            }
        }
        return null;
    }

    private async headOk(url: string): Promise<boolean> {
        const request = requestUrl({ url, method: 'HEAD', throw: false })
            .then(response => response.status >= 200 && response.status < 300)
            .catch(() => false);
        let timeoutId: number | undefined;
        const timeout = new Promise<boolean>(resolve => {
            timeoutId = window.setTimeout(() => resolve(false), 3000);
        });
        const result = await Promise.race([request, timeout]);
        if (timeoutId !== undefined) {
            window.clearTimeout(timeoutId);
        }
        return result;
    }

    private async postLLM(req: { url: string; method: string; headers: Record<string, string>; body: string }, provider: Provider): Promise<{ ok: boolean; json?: unknown; error?: string }> {
        const label = PROVIDER_NAMES[provider];
        let attempt = 0;
        while (true) {
            try {
                const response = await requestUrl({
                    url: req.url,
                    method: req.method,
                    headers: req.headers,
                    body: req.body,
                    throw: false,
                });
                if (response.status < 400) {
                    const json: unknown = response.json;
                    return { ok: true, json };
                }
                const excerpt = (response.text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
                const error = `${label} HTTP ${response.status}: ${excerpt}`;
                const retryable = response.status === 429 || response.status >= 500;
                if (retryable && attempt < 2) {
                    const fallback = attempt === 0 ? 1000 : 2000;
                    await sleep(retryAfterMs(response.headers, fallback));
                    attempt++;
                    continue;
                }
                console.error(error);
                return { ok: false, error };
            } catch (error: unknown) {
                const message = errorMessage(error);
                if (attempt < 2) {
                    await sleep(attempt === 0 ? 1000 : 2000);
                    attempt++;
                    continue;
                }
                const formatted = `${label} network error: ${message}`;
                console.error(formatted);
                return { ok: false, error: formatted };
            }
        }
    }

    async ping(): Promise<{ ok: boolean; message: string }> {
        const provider = this.provider;
        const label = PROVIDER_NAMES[provider];
        const apiKey = this.apiKeys[provider] ?? '';
        if (provider !== 'ollama' && !apiKey) {
            return { ok: false, message: `Connection failed: missing API key for ${label}` };
        }
        const requestCheck = async (req: { url: string; method: string; headers: Record<string, string> }): Promise<{ status: number; text: string }> => {
            const request = requestUrl({
                url: req.url,
                method: req.method,
                headers: req.headers,
                throw: false,
            })
                .then(response => ({ status: response.status, text: response.text || '' }))
                .catch(() => ({ status: 0, text: '' }));
            let timeoutId: number | undefined;
            const timeout = new Promise<{ status: number; text: string }>(resolve => {
                timeoutId = window.setTimeout(() => resolve({ status: -1, text: '' }), 5000);
            });
            const result = await Promise.race([request, timeout]);
            if (timeoutId !== undefined) {
                window.clearTimeout(timeoutId);
            }
            return result;
        };

        try {
            let result = await requestCheck(buildPingRequest(provider, { apiKey, ollamaUrl: this.ollamaUrl }));
            if (provider === 'opencode-go' && result.status === 404) {
                result = await requestCheck(buildPingRequest('opencode', { apiKey, ollamaUrl: this.ollamaUrl }));
            }
            if (result.status >= 200 && result.status < 300) {
                return { ok: true, message: `Connection OK: ${label}` };
            }
            if (result.status === -1) {
                return { ok: false, message: `Connection failed: ${label} timeout` };
            }
            const excerpt = result.text.replace(/\s+/g, ' ').trim().slice(0, 120);
            return { ok: false, message: `Connection failed: HTTP ${result.status} ${excerpt}`.trim() };
        } catch (error: unknown) {
            return { ok: false, message: `Connection failed: ${errorMessage(error)}` };
        }
    }

    async queryAppInfo(appName: string, hints?: AppHints): Promise<AppMetadata | null> {
        const provider = this.provider;
        const apiKey = this.apiKeys[provider] ?? '';
        this.lastError = '';

        if (provider !== 'ollama' && apiKey.length === 0) {
            this.lastError = `Missing API key for ${provider}`;
            new Notice(`Application Inventory: missing API key for ${provider}`);
            return null;
        }

        try {
            if (provider === 'ollama') {
                const running = await this.isRunning();
                if (!running) {
                    await this.startOllama();
                }
            }

            const effective: AppHints = hints ? { ...hints } : emptyHints();
            if (!effective.website && effective.githubUrl) {
                effective.website = effective.githubUrl;
            }
            if (effective.bundleId && !effective.website) {
                try {
                    const lookup = await requestUrl({
                        url: `https://itunes.apple.com/lookup?bundleId=${encodeURIComponent(effective.bundleId)}&entity=macSoftware`,
                        method: 'GET',
                        throw: false,
                    });
                    const info = lookup.status < 400 ? parseItunesLookup(lookup.json) : null;
                    if (info) {
                        if (info.sellerUrl || info.trackViewUrl) {
                            effective.website = info.sellerUrl || info.trackViewUrl;
                        }
                        if (info.description) {
                            effective.storeDescription = info.description;
                        }
                    }
                } catch (error: unknown) {
                    console.error('iTunes lookup failed:', errorMessage(error));
                }
            }

            if (!effective.website) {
                const found = await searchWebsite(appName, effective.signer);
                if (found) {
                    effective.website = found;
                }
            }

            const website = effective.website || await this.findWebsite(appName);
            if (effective.website) {
                try {
                    const summary = await fetchWebsiteSummary(effective.website);
                    if (summary.title) {
                        effective.websiteTitle = summary.title;
                    }
                    if (summary.description) {
                        effective.websiteDescription = summary.description;
                    }
                } catch (error: unknown) {
                    console.error('Website summary failed:', errorMessage(error));
                }
            }
            const prompt = buildPrompt(appName, website, buildHintsContext(effective));
            const model = this.models[provider] || DEFAULT_MODELS[provider];
            const req = buildLLMRequest(provider, {
                model,
                apiKey,
                prompt,
                ollamaUrl: this.ollamaUrl,
            });

            const result = await this.postLLM(req, provider);
            if (!result.ok) {
                this.lastError = result.error || 'Unknown LLM error';
                return null;
            }

            const text = extractLLMText(provider, result.json);
            if (text === null) {
                this.lastError = `${PROVIDER_NAMES[provider]} returned no text`;
                console.error(this.lastError);
                return null;
            }
            const metadata = parseAppMetadata(text);
            if (!metadata) {
                this.lastError = `${PROVIDER_NAMES[provider]} returned invalid JSON`;
                console.error(this.lastError);
                return null;
            }
            return applyVerifiedUrl(normalizeMetadata(metadata), effective);
        } catch (error: unknown) {
            this.lastError = errorMessage(error);
            console.error(`LLM query failed (${provider}):`, error);
            return null;
        }
    }
}

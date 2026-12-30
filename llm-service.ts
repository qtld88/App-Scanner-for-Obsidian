import { Notice, requestUrl } from 'obsidian';
import { exec } from 'child_process';
import { promisify } from 'util';
import {
    DEFAULT_MODELS,
    Provider,
    buildLLMRequest,
    applyVerifiedUrl,
    buildPrompt,
    extractLLMText,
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

export class LLMService {
    private provider: Provider;
    private apiKeys: Record<string, string>;
    private models: Record<string, string>;
    private ollamaUrl: string;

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
            await new Promise(resolve => setTimeout(resolve, 2000));
        } catch (error) {
            console.error('Failed to start Ollama:', error);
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
            try {
                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), 3000);

                const response = await fetch(domain, {
                    method: 'HEAD',
                    signal: controller.signal,
                });

                clearTimeout(timeoutId);

                if (response.ok) {
                    return domain;
                }
            } catch {
                continue;
            }
        }
        return null;
    }

    async queryAppInfo(appName: string, hints?: AppHints): Promise<AppMetadata | null> {
        const provider = this.provider;
        const apiKey = this.apiKeys[provider] ?? '';

        if (provider !== 'ollama' && apiKey.length === 0) {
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
                    });
                    const info = parseItunesLookup(lookup.json);
                    if (info) {
                        if (info.sellerUrl || info.trackViewUrl) {
                            effective.website = info.sellerUrl || info.trackViewUrl;
                        }
                        if (info.description) {
                            effective.storeDescription = info.description;
                        }
                    }
                } catch (error) {
                    console.error('iTunes lookup failed:', error);
                }
            }

            if (!effective.website) {
                const found = await searchWebsite(appName, effective.signer);
                if (found) {
                    effective.website = found;
                    effective.webSearchUsed = true;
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
                } catch (error) {
                    console.error('Website summary failed:', error);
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

            const response = await requestUrl({
                url: req.url,
                method: req.method,
                headers: req.headers,
                body: req.body,
            });

            const text = extractLLMText(provider, response.json);
            if (text === null) {
                return null;
            }
            const metadata = parseAppMetadata(text);
            if (metadata) {
                return applyVerifiedUrl(metadata, effective);
            }
            return metadata;
        } catch (error) {
            console.error(`LLM query failed (${provider}):`, error);
            return null;
        }
    }
}

import { Notice, requestUrl } from 'obsidian';
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

export interface AppMetadata {
    tags: string[];
    url: string;
    foss: boolean;
    description: string;
}

export class OllamaService {
    private model: string;
    private baseUrl: string;

    constructor(model: string, baseUrl: string) {
        this.model = model;
        this.baseUrl = baseUrl;
    }

    async isRunning(): Promise<boolean> {
        try {
            const response = await requestUrl({
                url: `${this.baseUrl}/api/tags`,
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
                    signal: controller.signal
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

    async queryAppInfo(appName: string): Promise<AppMetadata | null> {
        const running = await this.isRunning();
        if (!running) {
            await this.startOllama();
        }

        const website = await this.findWebsite(appName);
        
        const context = website
            ? `Application name: ${appName}\nWebsite: ${website}`
            : `Application name: ${appName} (no website found)`;

        const prompt = `${context}

Determine for this application:
1. Official website URL (use found URL or guess from name)
2. Is it FOSS/Open Source? (true/false)
3. Category tags (3-5 tags: productivity, design, development, etc.)
4. Brief description (one sentence explaining what the app does)

Reply ONLY with JSON:
{"url":"https://example.com","foss":false,"tags":"tag1,tag2,tag3","description":"Brief description here"}`;

        try {
            const response = await requestUrl({
                url: `${this.baseUrl}/api/generate`,
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    model: this.model,
                    prompt: prompt,
                    stream: false,
                }),
            });

            const data = response.json;
            const jsonMatch = data.response.match(/\{.*?\}/);
            
            if (!jsonMatch) {
                return null;
            }

            const parsed = JSON.parse(jsonMatch[0]);
            
            return {
                tags: typeof parsed.tags === 'string' 
                    ? parsed.tags.split(',').map((t: string) => t.trim())
                    : parsed.tags,
                url: parsed.url,
                foss: parsed.foss,
                description: parsed.description || '',
            };
        } catch (error) {
            console.error('Ollama query failed:', error);
            return null;
        }
    }
}

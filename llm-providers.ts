export type Provider = 'ollama' | 'opencode' | 'gemini' | 'claude' | 'openai';

export const PROVIDERS: Provider[] = ['ollama', 'opencode', 'gemini', 'claude', 'openai'];

export const DEFAULT_MODELS: Record<Provider, string> = {
    ollama: 'llama3.2:3b',
    opencode: 'deepseek-v4.1-flash',
    gemini: 'gemini-3.8-flash',
    claude: 'claude-haiku-5-5',
    openai: 'gpt-6-luna',
};

export interface AppMetadata {
    tags: string[];
    url: string;
    foss: boolean;
    description: string;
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

export function buildPrompt(appName: string, website: string | null): string {
    const context = website
        ? `Application name: ${appName}\nWebsite: ${website}`
        : `Application name: ${appName} (no website found)`;

    return `${context}

Determine for this application:
1. Official website URL (use found URL or guess from name)
2. Is it FOSS/Open Source? (true/false)
3. Category tags (3-5 tags: productivity, design, development, etc.)
4. Brief description (one sentence explaining what the app does)

Reply ONLY with JSON:
{"url":"https://example.com","foss":false,"tags":"tag1,tag2,tag3","description":"Brief description here"}`;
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

export function parseAppMetadata(text: string): AppMetadata | null {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start === -1 || end < start) {
        return null;
    }

    let parsed: any;
    try {
        parsed = JSON.parse(text.slice(start, end + 1));
    } catch {
        return null;
    }
    if (!parsed || typeof parsed !== 'object') {
        return null;
    }

    return {
        tags: parseTags(parsed.tags),
        url: typeof parsed.url === 'string' ? parsed.url : '',
        foss: parsed.foss === true || parsed.foss === 'true',
        description: typeof parsed.description === 'string' ? parsed.description : '',
    };
}

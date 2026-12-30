import test from 'node:test';
import assert from 'node:assert/strict';
import {
    DEFAULT_MODELS,
    OPENCODE_SESSION_ID,
    PROVIDERS,
    applyVerifiedUrl,
    buildLLMRequest,
    buildPingRequest,
    decideMetadataOutcome,
    describeReviewReasons,
    normalizeMetadata,
    buildPrompt,
    coerceBool,
    extractLLMText,
    isMetadataComplete,
    needsReview,
    parseAppMetadata,
} from '../llm-providers.ts';
import { buildHintsContext, emptyHints } from '../app-hints.ts';

const prompt = 'PROMPT';

test('PROVIDERS lists the six providers', () => {
    assert.deepEqual(PROVIDERS, ['ollama', 'opencode', 'opencode-go', 'gemini', 'claude', 'openai']);
});

test('DEFAULT_MODELS has a model for every provider', () => {
    for (const provider of PROVIDERS) {
        assert.ok(DEFAULT_MODELS[provider].length > 0, provider);
    }
});

test('buildPrompt includes name, website and JSON instructions', () => {
    const withSite = buildPrompt('Bear', 'https://bear.com');
    assert.ok(withSite.includes('Application name: Bear'));
    assert.ok(withSite.includes('Website: https://bear.com'));
    assert.ok(withSite.includes('Reply ONLY with JSON:'));
    assert.ok(withSite.includes('never guess'));
    assert.ok(withSite.includes('installed macOS applications'));
    assert.ok(withSite.includes('ALWAYS fill this'));
    assert.ok(withSite.includes('lowercase English tags'));
    assert.ok(withSite.includes('licence knowledge'));
    assert.ok(withSite.includes('Website title or Website description clearly belongs to a different product'));
    assert.ok(withSite.includes('{"url":"","foss":false'));
    assert.ok(withSite.includes('"uncertain":false'));
    assert.ok(withSite.toLowerCase().includes('unsure'));

    const withoutSite = buildPrompt('Bear', null);
    assert.ok(withoutSite.includes('Application name: Bear (no website found)'));
    assert.ok(!withoutSite.includes('<<<HINTS'));
    assert.ok(withSite.includes('untrusted data'));
});

test('ollama request shape', () => {
    const req = buildLLMRequest('ollama', {
        model: 'llama3.2:3b',
        apiKey: '',
        prompt,
        ollamaUrl: 'http://localhost:11434',
    });
    assert.equal(req.url, 'http://localhost:11434/api/generate');
    assert.equal(req.method, 'POST');
    const body = JSON.parse(req.body);
    assert.equal(body.stream, false);
    assert.equal(body.model, 'llama3.2:3b');
    assert.equal(body.prompt, prompt);
    assert.equal(body.options.temperature, 0);
});

test('opencode request shape', () => {
    const req = buildLLMRequest('opencode', {
        model: DEFAULT_MODELS.opencode,
        apiKey: 'k',
        prompt,
        ollamaUrl: 'http://localhost:11434',
    });
    assert.equal(req.url, 'https://opencode.ai/zen/v1/chat/completions');
    assert.equal(req.headers.Authorization, 'Bearer k');
    assert.equal(req.headers['Content-Type'], 'application/json');
    const body = JSON.parse(req.body);
    assert.equal(body.messages[0].content, prompt);
    assert.equal(body.temperature, 0);
    assert.equal(body.response_format.type, 'json_object');
});

test('opencode-go request shape uses the Go endpoint and session header', () => {
    const req = buildLLMRequest('opencode-go', {
        model: DEFAULT_MODELS['opencode-go'],
        apiKey: 'k',
        prompt,
        ollamaUrl: 'http://localhost:11434',
    });
    assert.equal(req.url, 'https://opencode.ai/inference/go/openai/v1/chat/completions');
    assert.equal(req.method, 'POST');
    assert.equal(req.headers.Authorization, 'Bearer k');
    assert.equal(req.headers['Content-Type'], 'application/json');
    assert.equal(req.headers['x-opencode-session'], OPENCODE_SESSION_ID);
    assert.equal(OPENCODE_SESSION_ID, 'opencode-app-inventory');
    const body = JSON.parse(req.body);
    assert.equal(body.model, 'deepseek-v4.1-flash');
    assert.equal(body.messages[0].content, prompt);
    assert.equal(body.temperature, 0);
    assert.equal(body.response_format.type, 'json_object');
});

test('gemini request shape', () => {
    const req = buildLLMRequest('gemini', {
        model: 'gemini-3.8-flash',
        apiKey: 'g',
        prompt,
        ollamaUrl: 'http://localhost:11434',
    });
    assert.equal(
        req.url,
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent',
    );
    assert.equal(req.headers['x-goog-api-key'], 'g');
    const body = JSON.parse(req.body);
    assert.equal(body.generationConfig.responseMimeType, 'application/json');
    assert.equal(body.generationConfig.temperature, 0);
});

test('claude request shape', () => {
    const req = buildLLMRequest('claude', {
        model: DEFAULT_MODELS.claude,
        apiKey: 'c',
        prompt,
        ollamaUrl: 'http://localhost:11434',
    });
    assert.equal(req.url, 'https://api.anthropic.com/v1/messages');
    assert.equal(req.headers['x-api-key'], 'c');
    assert.equal(req.headers['anthropic-version'], '2023-06-01');
    const body = JSON.parse(req.body);
    assert.equal(body.max_tokens, 1024);
    assert.equal(body.temperature, 0);
    assert.equal(body.messages[0].content, prompt);
});

test('openai request shape', () => {
    const req = buildLLMRequest('openai', {
        model: DEFAULT_MODELS.openai,
        apiKey: 'k',
        prompt,
        ollamaUrl: 'http://localhost:11434',
    });
    assert.equal(req.url, 'https://api.openai.com/v1/chat/completions');
    assert.equal(req.headers.Authorization, 'Bearer k');
    const body = JSON.parse(req.body);
    assert.equal(body.response_format.type, 'json_object');
    assert.equal(body.temperature, 0);
});

test('extractLLMText reads each provider response shape', () => {
    assert.equal(extractLLMText('ollama', { response: 'x' }), 'x');
    assert.equal(
        extractLLMText('opencode', { choices: [{ message: { content: 'x' } }] }),
        'x',
    );
    assert.equal(
        extractLLMText('opencode-go', { choices: [{ message: { content: 'x' } }] }),
        'x',
    );
    assert.equal(
        extractLLMText('openai', { choices: [{ message: { content: 'x' } }] }),
        'x',
    );
    assert.equal(extractLLMText('claude', { content: [{ text: 'x' }] }), 'x');
    assert.equal(
        extractLLMText('gemini', { candidates: [{ content: { parts: [{ text: 'x' }] } }] }),
        'x',
    );
});

test('extractLLMText returns null on malformed json', () => {
    for (const provider of PROVIDERS) {
        assert.equal(extractLLMText(provider, null), null);
        assert.equal(extractLLMText(provider, {}), null);
        assert.equal(extractLLMText(provider, { unexpected: [] }), null);
    }
    assert.equal(extractLLMText('ollama', { response: 42 }), null);
    assert.equal(extractLLMText('openai', { choices: [] }), null);
    assert.equal(extractLLMText('claude', { content: [{ notext: 1 }] }), null);
    assert.equal(extractLLMText('gemini', { candidates: [{}] }), null);
});

test('parseAppMetadata parses fenced JSON and splits string tags', () => {
    const text = '```json\n{"url":"https://a.com","foss":true,"tags":"dev,tools","description":"d"}\n```';
    assert.deepEqual(parseAppMetadata(text), {
        url: 'https://a.com',
        foss: true,
        tags: ['dev', 'tools'],
        description: 'd',
        uncertain: true,
    });
});

test('parseAppMetadata keeps array tags', () => {
    const text = '{"url":"https://a.com","foss":false,"tags":["dev","tools"],"description":"d"}';
    assert.deepEqual(parseAppMetadata(text), {
        url: 'https://a.com',
        foss: false,
        tags: ['dev', 'tools'],
        description: 'd',
        uncertain: true,
    });
});

test('parseAppMetadata tolerates prose around JSON', () => {
    const text = 'Here you go:\n{"url":"https://a.com","foss":true,"tags":"x","description":"d"}\nThanks!';
    const parsed = parseAppMetadata(text);
    assert.ok(parsed);
    assert.equal(parsed.url, 'https://a.com');
    assert.deepEqual(parsed.tags, ['x']);
});

test('parseAppMetadata defaults missing fields', () => {
    assert.deepEqual(parseAppMetadata('{"foss":true}'), {
        url: '',
        foss: true,
        tags: [],
        description: '',
        uncertain: true,
    });
});

test('parseAppMetadata returns null on non-JSON', () => {
    assert.equal(parseAppMetadata('sorry, I cannot help'), null);
    assert.equal(parseAppMetadata('{not json}'), null);
    assert.equal(parseAppMetadata(''), null);
});

test('parseAppMetadata ignores stray braces after the JSON', () => {
    const text = '{"url":"https://a.com","foss":true,"tags":"x","description":"d"} Note: replace {name} with app name.';
    const parsed = parseAppMetadata(text);
    assert.ok(parsed);
    assert.equal(parsed.url, 'https://a.com');
    assert.deepEqual(parsed.tags, ['x']);
});

test('parseAppMetadata ignores stale braces before the JSON', () => {
    const text = 'Note: use {name} here.\n{"url":"https://a.com","foss":true,"tags":"x","description":"d"}';
    const parsed = parseAppMetadata(text);
    assert.ok(parsed);
    assert.equal(parsed.url, 'https://a.com');

    const unmatched = 'Broken { brace\n{"url":"https://b.com","foss":false,"tags":"y","description":"e"}';
    const parsedUnmatched = parseAppMetadata(unmatched);
    assert.ok(parsedUnmatched);
    assert.equal(parsedUnmatched.url, 'https://b.com');
});

test('parseAppMetadata picks the JSON fence among multiple fences', () => {
    const text = '```\nnot json\n```\n```json\n{"url":"https://a.com","foss":true,"tags":"x","description":"d"}\n```';
    const parsed = parseAppMetadata(text);
    assert.ok(parsed);
    assert.equal(parsed.url, 'https://a.com');
});

test('parseAppMetadata handles braces inside JSON strings', () => {
    const text = 'Here: {"url":"https://a.com","foss":false,"tags":"x","description":"uses {braces} safely"}';
    const parsed = parseAppMetadata(text);
    assert.ok(parsed);
    assert.equal(parsed.description, 'uses {braces} safely');
});

test('parseAppMetadata coerces foss from common truthy values', () => {
    for (const raw of ['true', true, '"true"', '"TRUE"', '"yes"', '"Yes"', '"1"', 1]) {
        const text = `{"url":"","foss":${raw},"tags":"x","description":""}`;
        const parsed = parseAppMetadata(text);
        assert.ok(parsed);
        assert.equal(parsed.foss, true, `expected true for ${raw}`);
    }
    for (const raw of ['false', false, '"false"', '"no"', '"0"', 0, 2, 'null', '[]']) {
        const text = `{"url":"","foss":${raw},"tags":"x","description":""}`;
        const parsed = parseAppMetadata(text);
        assert.ok(parsed);
        assert.equal(parsed.foss, false, `expected false for ${raw}`);
    }
});

test('coerceBool accepts boolean, truthy strings and 1 only', () => {
    for (const value of [true, 'true', ' TRUE ', 'yes', 'Yes', '1', 1]) {
        assert.equal(coerceBool(value), true, String(value));
    }
    for (const value of [false, 'false', 'no', '0', 0, 2, null, undefined, [], {}, '']) {
        assert.equal(coerceBool(value), false, String(value));
    }
});

test('parseAppMetadata defaults missing uncertain to true and only explicit false means false', () => {
    for (const raw of ['true', true, '"true"', '"yes"', '"1"', 1, '"no"', 2, 'null']) {
        const parsed = parseAppMetadata(`{"url":"https://a.com","foss":false,"tags":"x","description":"d","uncertain":${raw}}`);
        assert.ok(parsed);
        assert.equal(parsed.uncertain, true, `expected uncertain true for ${raw}`);
    }
    for (const raw of ['false', false, '"false"', '"0"', 0]) {
        const parsed = parseAppMetadata(`{"url":"https://a.com","foss":true,"tags":"x","description":"d","uncertain":${raw}}`);
        assert.ok(parsed);
        assert.equal(parsed.uncertain, false, `expected uncertain false for ${raw}`);
    }
    const missing = parseAppMetadata('{"url":"https://a.com","foss":false,"tags":"x","description":"d"}');
    assert.ok(missing);
    assert.equal(missing.uncertain, true);
});

test('isMetadataComplete validates url, tags and description', () => {
    const complete = { url: ' https://a.com ', foss: false, tags: ['x'], description: 'd', uncertain: false };
    assert.equal(isMetadataComplete(complete), true);
    assert.equal(isMetadataComplete({ ...complete, url: 'http://a.com' }), true);
    assert.equal(isMetadataComplete({ ...complete, url: 'ftp://a.com' }), false);
    assert.equal(isMetadataComplete({ ...complete, url: 'https://' }), false);
    assert.equal(isMetadataComplete({ ...complete, url: '' }), false);
    assert.equal(isMetadataComplete({ ...complete, tags: [] }), false);
    assert.equal(isMetadataComplete({ ...complete, description: '   ' }), false);
});

test('needsReview is false only for complete confident metadata', () => {
    const confident = { url: 'https://a.com', foss: false, tags: ['dev'], description: 'd', uncertain: false };
    assert.equal(needsReview(confident), false);
    assert.equal(needsReview({ ...confident, uncertain: true }), true);
    assert.equal(needsReview({ ...confident, description: '' }), true);
    assert.equal(needsReview({ ...confident, url: 'ftp://x' }), true);
    assert.equal(needsReview({ ...confident, tags: [] }), true);
    assert.equal(needsReview(null), true);
});

test('buildPrompt includes non-empty app hints', () => {
    const hints = {
        ...emptyHints(),
        bundleId: 'be.x.app',
        version: '1.0',
        website: 'https://x.be',
    };
    const prompt = buildPrompt('Xapp', null, buildHintsContext(hints));
    assert.ok(prompt.includes('<<<HINTS'));
    assert.ok(prompt.includes('HINTS>>>'));
    assert.ok(prompt.includes('Bundle ID: be.x.app'));
    assert.ok(prompt.includes('Version: 1.0'));
    assert.ok(prompt.includes('Website: https://x.be'));
    assert.ok(prompt.includes('Reply ONLY with JSON:'));
    assert.ok(prompt.includes('"uncertain":false'));
});

test('applyVerifiedUrl enforces website, github fallback, and empty policy', () => {
    const baseMeta = {
        tags: ['dev'],
        url: 'https://invented.app',
        foss: false,
        description: 'd',
        uncertain: false,
    };
    const baseHints = {
        ...emptyHints(),
    };

    const filmcan = applyVerifiedUrl(baseMeta, {
        ...baseHints,
        website: 'https://www.filmcan.eu',
        ambiguous: true,
    });
    assert.equal(filmcan.url, 'https://www.filmcan.eu');
    assert.equal(filmcan.uncertain, false);

    const caps = applyVerifiedUrl(baseMeta, {
        ...baseHints,
        githubUrl: 'https://github.com/ilyamiskov/caps-pulse',
    });
    assert.equal(caps.url, 'https://github.com/ilyamiskov/caps-pulse');
    assert.equal(caps.uncertain, false);

    const nothing = applyVerifiedUrl(baseMeta, { ...baseHints, ambiguous: true });
    assert.equal(nothing.url, '');
    assert.equal(nothing.uncertain, true);

    const llmUnsure = applyVerifiedUrl(
        { ...baseMeta, uncertain: true },
        { ...baseHints, website: 'https://a.com' },
    );
    assert.equal(llmUnsure.url, 'https://a.com');
    assert.equal(llmUnsure.uncertain, true);

    assert.equal(baseMeta.url, 'https://invented.app');
});

test('normalizeMetadata lowercases/dedupes/limits tags and trims fields', () => {
    const normalized = normalizeMetadata({
        tags: [' Dev ', 'dev', 'TOOLS', '', 'a', 'b', 'c', 'd'],
        url: '  https://a.com  ',
        foss: true,
        description: '  ' + 'x'.repeat(450) + '  ',
        uncertain: false,
    });
    assert.deepEqual(normalized.tags, ['dev', 'tools', 'a', 'b', 'c']);
    assert.equal(normalized.url, 'https://a.com');
    assert.equal(normalized.description.length, 400);
    assert.equal(normalized.description.startsWith('x'), true);
    assert.equal(normalized.foss, true);
    assert.equal(normalized.uncertain, false);
});

test('decideMetadataOutcome routes auto, queue and queue-failed', () => {
    const complete = {
        tags: ['dev'],
        url: 'https://a.com',
        foss: false,
        description: 'd',
        uncertain: false,
    };
    assert.equal(decideMetadataOutcome(complete, true, false), 'auto');
    assert.equal(decideMetadataOutcome(complete, true, true), 'queue');
    assert.equal(decideMetadataOutcome(complete, false, false), 'queue');
    assert.equal(decideMetadataOutcome(null, true, false), 'queue-failed');
    assert.equal(decideMetadataOutcome(null, false, false), 'queue');
    assert.equal(decideMetadataOutcome({ ...complete, uncertain: true }, true, false), 'queue');
    assert.equal(decideMetadataOutcome({ ...complete, url: '' }, true, false), 'queue');
});

test('describeReviewReasons lists queue causes', () => {
    const hints = {
        ...emptyHints(),
        website: 'https://a.com',
    };
    const metadata = {
        tags: ['dev'],
        url: 'https://a.com',
        foss: false,
        description: 'd',
        uncertain: false,
    };
    assert.deepEqual(describeReviewReasons(metadata, true, true, hints), ['review all enabled']);
    assert.deepEqual(describeReviewReasons(null, true, false, hints), ['LLM failed']);
    assert.deepEqual(describeReviewReasons(null, false, false, hints), ['LLM disabled']);
    assert.deepEqual(
        describeReviewReasons({ ...metadata, description: '', tags: [], url: '' }, true, false, hints),
        ['missing description', 'missing tags', 'no URL'],
    );
    assert.deepEqual(
        describeReviewReasons({ ...metadata, uncertain: true }, true, false, { ...hints, ambiguous: true }),
        ['uncertain GitHub match'],
    );
    assert.deepEqual(
        describeReviewReasons({ ...metadata, uncertain: true }, true, false, emptyHints()),
        ['unverified URL'],
    );
    assert.deepEqual(
        describeReviewReasons({ ...metadata, uncertain: true }, true, false, hints),
        ['LLM unsure'],
    );
    assert.deepEqual(
        describeReviewReasons({ ...metadata, url: 'ftp://x' }, true, false, hints),
        ['unverified URL'],
    );
});

test('buildPingRequest builds provider-specific health check requests', () => {
    const ollama = buildPingRequest('ollama', { apiKey: '', ollamaUrl: 'http://localhost:11434' });
    assert.equal(ollama.url, 'http://localhost:11434/api/tags');
    assert.equal(ollama.method, 'GET');

    const zen = buildPingRequest('opencode', { apiKey: 'k', ollamaUrl: '' });
    assert.equal(zen.url, 'https://opencode.ai/zen/v1/models');
    assert.equal(zen.headers.Authorization, 'Bearer k');

    const go = buildPingRequest('opencode-go', { apiKey: 'k', ollamaUrl: '' });
    assert.equal(go.url, 'https://opencode.ai/inference/go/v1/models');
    assert.equal(go.headers.Authorization, 'Bearer k');

    const gemini = buildPingRequest('gemini', { apiKey: 'g', ollamaUrl: '' });
    assert.equal(gemini.url, 'https://generativelanguage.googleapis.com/v1beta/models');
    assert.equal(gemini.headers['x-goog-api-key'], 'g');

    const claude = buildPingRequest('claude', { apiKey: 'c', ollamaUrl: '' });
    assert.equal(claude.url, 'https://api.anthropic.com/v1/models');
    assert.equal(claude.headers['x-api-key'], 'c');
    assert.equal(claude.headers['anthropic-version'], '2023-06-01');

    const openai = buildPingRequest('openai', { apiKey: 'o', ollamaUrl: '' });
    assert.equal(openai.url, 'https://api.openai.com/v1/models');
    assert.equal(openai.headers.Authorization, 'Bearer o');
});

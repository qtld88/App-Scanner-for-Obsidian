import test from 'node:test';
import assert from 'node:assert/strict';
import {
    DEFAULT_MODELS,
    PROVIDERS,
    defaultSettings,
    mergeSettings,
} from '../llm-providers.ts';

test('mergeSettings migrates legacy ollamaModel when models is absent', () => {
    const settings = mergeSettings(defaultSettings(), { ollamaModel: 'mistral' });
    assert.equal(settings.models.ollama, 'mistral');
    assert.equal(settings.models.openai, DEFAULT_MODELS.openai);
    assert.equal('ollamaModel' in settings, false);
});

test('stored models win over the legacy ollamaModel', () => {
    const settings = mergeSettings(defaultSettings(), {
        ollamaModel: 'old',
        models: { ollama: 'new' },
    });
    assert.equal(settings.models.ollama, 'new');
});

test('legacy ollamaModel fills ollama even when other models are stored', () => {
    const settings = mergeSettings(defaultSettings(), {
        ollamaModel: 'old',
        models: { openai: 'custom-openai' },
    });
    assert.equal(settings.models.ollama, 'old');
    assert.equal(settings.models.openai, 'custom-openai');
});

test('mergeSettings tolerates null collections and unknown fields', () => {
    const settings = mergeSettings(defaultSettings(), {
        models: null,
        apiKeys: null,
        provider: 'not-a-provider',
        ollamaModel: 'legacy',
        ollamaUrl: 'http://ollama.local:11434',
    });
    assert.equal(settings.models.ollama, 'legacy');
    assert.deepEqual(settings.models.gemini, DEFAULT_MODELS.gemini);
    assert.deepEqual(settings.apiKeys, {});
    assert.equal(settings.provider, 'ollama');
    assert.equal(settings.ollamaUrl, 'http://ollama.local:11434');
    assert.equal('ollamaModel' in settings, false);
});

test('mergeSettings keeps valid provider and api keys', () => {
    const settings = mergeSettings(defaultSettings(), {
        provider: 'gemini',
        apiKeys: { gemini: 'g-key' },
        useLLM: false,
    });
    assert.equal(settings.provider, 'gemini');
    assert.equal(settings.apiKeys.gemini, 'g-key');
    assert.equal(settings.useLLM, false);
});

test('mergeSettings handles non-object input', () => {
    const settings = mergeSettings(defaultSettings(), null);
    assert.equal(settings.provider, 'ollama');
    assert.deepEqual(settings.models, DEFAULT_MODELS);
});

test('defaultSettings does not share mutable objects between calls', () => {
    const a = defaultSettings();
    const b = defaultSettings();
    a.models.ollama = 'mutated';
    a.apiKeys.openai = 'mutated';
    a.blacklist.push('mutated');
    assert.equal(DEFAULT_MODELS.ollama, 'llama3.2:3b');
    assert.equal(b.models.ollama, 'llama3.2:3b');
    assert.deepEqual(b.apiKeys, {});
    assert.deepEqual(b.blacklist, ['uninstall']);
});

test('mergeSettings returns fresh objects detached from defaults and DEFAULT_MODELS', () => {
    const defaults = defaultSettings();
    const merged = mergeSettings(defaults, {});
    merged.models.ollama = 'mutated';
    merged.apiKeys.openai = 'mutated';
    merged.blacklist.push('mutated');
    assert.equal(defaults.models.ollama, DEFAULT_MODELS.ollama);
    assert.equal(DEFAULT_MODELS.ollama, 'llama3.2:3b');
    assert.deepEqual(defaults.apiKeys, {});
    assert.deepEqual(defaults.blacklist, ['uninstall']);
});

test('every provider survives a round-trip through mergeSettings', () => {
    for (const provider of PROVIDERS) {
        const settings = mergeSettings(defaultSettings(), { provider });
        assert.equal(settings.provider, provider);
    }
});

test('mergeSettings keeps reviewBeforeSaving only when true', () => {
    assert.equal(defaultSettings().reviewBeforeSaving, false);
    assert.equal(mergeSettings(defaultSettings(), { reviewBeforeSaving: true }).reviewBeforeSaving, true);
    assert.equal(mergeSettings(defaultSettings(), { reviewBeforeSaving: false }).reviewBeforeSaving, false);
    assert.equal(mergeSettings(defaultSettings(), {}).reviewBeforeSaving, false);
    assert.equal(mergeSettings(defaultSettings(), { reviewBeforeSaving: 'true' }).reviewBeforeSaving, false);
});

test('mergeSettings defaults empty applicationsPath to /Applications', () => {
    assert.equal(defaultSettings().applicationsPath, '/Applications');
    assert.equal(mergeSettings(defaultSettings(), { applicationsPath: '' }).applicationsPath, '/Applications');
    assert.equal(mergeSettings(defaultSettings(), { applicationsPath: '/Volumes/Apps' }).applicationsPath, '/Volumes/Apps');
});

test('mergeSettings preserves githubToken with empty default', () => {
    assert.equal(defaultSettings().githubToken, '');
    assert.equal(mergeSettings(defaultSettings(), { githubToken: 'ghp_abc' }).githubToken, 'ghp_abc');
    assert.equal(mergeSettings(defaultSettings(), {}).githubToken, '');
    assert.equal(mergeSettings(defaultSettings(), { githubToken: null }).githubToken, '');
});

test('mergeSettings handles skippedApps object and null', () => {
    assert.deepEqual(defaultSettings().skippedApps, {});
    assert.deepEqual(
        mergeSettings(defaultSettings(), { skippedApps: { Foo: '1.0', bar: '' } }).skippedApps,
        { Foo: '1.0', bar: '' },
    );
    assert.deepEqual(mergeSettings(defaultSettings(), { skippedApps: null }).skippedApps, {});
    assert.deepEqual(mergeSettings(defaultSettings(), {}).skippedApps, {});
    assert.deepEqual(mergeSettings(defaultSettings(), { skippedApps: { a: 2 } as unknown as Record<string, string> }).skippedApps, {});
});

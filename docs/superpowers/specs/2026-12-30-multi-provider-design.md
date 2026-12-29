# Multi-provider LLM support — design

Date: 2026-12-30

## Intent

The plugin only talks to Ollama (`ollama-service.ts`). Make the metadata LLM selectable between Ollama (local), OpenCode Zen, Google Gemini, Anthropic Claude and OpenAI ChatGPT, and publish the plugin (GitHub release + Obsidian community plugin).

## Approaches considered

- A. One HTTP client with a per-provider request builder in a pure, testable module (`llm-providers.ts`) + a thin `LLMService`. Chosen.
- B. One class per provider behind an interface. More files for five 15-line HTTP calls; rejected.
- C. Route everything through an OpenAI-compatible gateway. Not all providers/models are reachable that way (Anthropic and Gemini have native shapes); rejected.

## Goals

- Settings: provider dropdown, per-provider API key (password field), per-provider model, editable Ollama URL.
- Same prompt, same JSON parsing for all providers.
- Old `data.json` with `ollamaModel` keeps working (migrated to `models.ollama`).

## Non-goals

- Windows/Linux support, streaming, model-list fetching from APIs, per-app provider choice.

## Design

- `llm-providers.ts` (pure, no `obsidian` import): `Provider` type, `PROVIDERS`, `DEFAULT_MODELS`, `AppMetadata`, `LLMRequest`, `buildPrompt(appName, website)`, `buildLLMRequest(provider, {model, apiKey, prompt, ollamaUrl})`, `extractLLMText(provider, json)`, `parseAppMetadata(text)`.
- `llm-service.ts`: `LLMService` replacing `OllamaService`. Keeps `findWebsite` and Ollama start logic. Shows a Notice when the selected provider has no API key.
- `main.ts`: settings `provider`, `apiKeys`, `models`; Settings tab renders provider-specific fields; `saveSettings` rebuilds the service.
- Endpoints: Ollama `{ollamaUrl}/api/generate`; OpenCode `https://opencode.ai/zen/v1/chat/completions` (Bearer, OpenAI chat shape); Gemini `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` (`x-goog-api-key`, `generationConfig.responseMimeType: application/json`); Claude `https://api.anthropic.com/v1/messages` (`x-api-key`, `anthropic-version: 2023-06-01`, `max_tokens: 1024`); OpenAI `https://api.openai.com/v1/chat/completions` (Bearer, `response_format: {type: "json_object"}`).
- Defaults: ollama `llama3.2:3b`, opencode `deepseek-v4.1-flash`, gemini `gemini-3.8-flash`, claude `claude-haiku-5-5`, openai `gpt-6-luna`.
- API keys are stored in the plugin's `data.json` in plain text (Obsidian convention).

## Publishing

- Bump manifest.json and package.json to 1.1.0; add versions.json `{"1.1.0": "0.15.0"}`; README rewritten for 5 providers and real URLs; LICENSE copyright `qtld`.
- GitHub release tag `1.1.0` with assets `main.js` and `manifest.json` (`main.js` stays gitignored).
- PR to obsidianmd/obsidian-releases appending `{"id":"app-inventory","name":"Application Inventory","author":"qtld","description":"Sync your installed applications to Obsidian notes with AI-powered metadata","repo":"qtld88/App-Scanner-for-Obsidian"}` to community-plugins.json.

## Tests

Node's built-in runner on `tests/llm-providers.test.ts` (`node --test tests/`), tsconfig excludes `tests` so `tsc -noEmit` is unaffected; test imports use the `.ts` extension (Node 25 type stripping).

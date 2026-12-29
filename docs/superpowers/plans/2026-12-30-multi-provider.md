# Multi-provider LLM Support Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Obsidian Application Inventory plugin's metadata LLM selectable between Ollama, OpenCode Zen, Gemini, Claude and ChatGPT, then release 1.1.0 and submit to the Obsidian community plugin list.

**Architecture:** Pure provider helpers in `llm-providers.ts` (request shape, text extraction, JSON parsing) tested with `node --test`; a thin `LLMService` in `llm-service.ts` does network I/O via Obsidian's `requestUrl`; `main.ts` adds provider settings and UI.

**Tech Stack:** TypeScript 4.7, esbuild, obsidian API (`requestUrl`, `Setting`, `Notice`), Node 25 built-in test runner.

**Spec:** docs/superpowers/specs/2026-12-30-multi-provider-design.md

## Global Constraints

- Work in worktree `/Users/qtld/Public/app-scanner-multi-provider`, branch `feat/multi-provider`.
- No new npm dependencies.
- `npm run build` must pass (`tsc -noEmit -skipLibCheck && node esbuild.config.mjs production`).
- `main.js` stays gitignored; it is only a release asset.
- Commit messages and code in English; plugin UI strings stay English as today.
- Do not touch `app-scanner.ts` or `modals.ts`.

## Review Focus

- Missing API key for the selected provider → one visible Notice, query returns null (no crash, no silent hang).
- LLM replies wrapped in prose or ```json fences → parsed; invalid JSON → null.
- Old settings file containing `ollamaModel` and no `models` → ollama model preserved.
- HTTP error (401/429/timeout) → logged, query returns null, Retry modal still appears.
- Switching provider in the settings tab shows the right fields immediately and keeps each provider's model/key.

---

### Task 1: Pure provider helpers with tests

**Files:**
- Create: `llm-providers.ts`
- Create: `tests/llm-providers.test.ts`
- Modify: `tsconfig.json` (add `"exclude": ["tests"]`)

**Interfaces:**
- Produces:
  - `type Provider = 'ollama' | 'opencode' | 'gemini' | 'claude' | 'openai'`
  - `const PROVIDERS: Provider[]`
  - `const DEFAULT_MODELS: Record<Provider, string>` = `{ ollama: 'llama3.2:3b', opencode: 'deepseek-v4.1-flash', gemini: 'gemini-3.8-flash', claude: 'claude-haiku-5-5', openai: 'gpt-6-luna' }`
  - `interface AppMetadata { tags: string[]; url: string; foss: boolean; description: string }`
  - `interface LLMRequest { url: string; method: string; headers: Record<string, string>; body: string }`
  - `buildPrompt(appName: string, website: string | null): string`
  - `buildLLMRequest(provider: Provider, opts: { model: string; apiKey: string; prompt: string; ollamaUrl: string }): LLMRequest`
  - `extractLLMText(provider: Provider, json: any): string | null`
  - `parseAppMetadata(text: string): AppMetadata | null`

- [ ] **Step 1: Write failing tests** in `tests/llm-providers.test.ts` using `node:test` and `node:assert/strict`, importing from `../llm-providers.ts`. Cover:
  - `buildLLMRequest('ollama', ...)` → url `${ollamaUrl}/api/generate`, body JSON has `stream: false` and `model`.
  - `buildLLMRequest('opencode', ...)` → url `https://opencode.ai/zen/v1/chat/completions`, header `Authorization: Bearer k`, body has `messages[0].content === prompt`.
  - `buildLLMRequest('gemini', ...)` → url `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent`, header `x-goog-api-key`, body `generationConfig.responseMimeType === 'application/json'`.
  - `buildLLMRequest('claude', ...)` → url `https://api.anthropic.com/v1/messages`, headers `x-api-key` and `anthropic-version: 2023-06-01`, body `max_tokens === 1024` and no `temperature`.
  - `buildLLMRequest('openai', ...)` → url `https://api.openai.com/v1/chat/completions`, header `Authorization: Bearer k`, body `response_format.type === 'json_object'`.
  - `extractLLMText` for each of the 5 shapes (ollama `{response}`, opencode/openai `{choices:[{message:{content}}]}`, claude `{content:[{text}]}`, gemini `{candidates:[{content:{parts:[{text}]}}]}`) and `null` on malformed json.
  - `parseAppMetadata('```json\n{"url":"https://a.com","foss":true,"tags":"dev,tools","description":"d"}\n```')` → `{url:'https://a.com', foss:true, tags:['dev','tools'], description:'d'}`; array tags kept; prose around JSON tolerated; non-JSON → null.

- [ ] **Step 2: Run tests, expect failure** (`node --test tests/`).

- [ ] **Step 3: Implement `llm-providers.ts`** with the signatures above. `parseAppMetadata` extracts from first `{` to last `}`; `tags` string split on `,` trimmed; `foss` coerced to boolean; `url`/`description` default to `''`. Prompt text identical to the current one in `ollama-service.ts` (the `Determine for this application: ... Reply ONLY with JSON:` block), website line as today.

- [ ] **Step 4: Run `node --test tests/` → all pass; run `npm run build` → passes.**

- [ ] **Step 5: Commit** `git add llm-providers.ts tests/llm-providers.test.ts tsconfig.json && git commit -m "add pure multi-provider LLM helpers with tests"`

### Task 2: LLMService, settings and settings UI

**Files:**
- Create: `llm-service.ts`
- Delete: `ollama-service.ts`
- Modify: `main.ts`

**Interfaces:**
- Consumes: everything Task 1 produces.
- Produces: `class LLMService` with `constructor(cfg: { provider: Provider; apiKeys: Record<string, string>; models: Record<string, string>; ollamaUrl: string })` and `queryAppInfo(appName: string): Promise<AppMetadata | null>`; settings fields `provider: Provider`, `apiKeys: Record<string, string>`, `models: Record<string, string>` (keep existing fields, drop `ollamaModel`).

- [ ] **Step 1:** `llm-service.ts`: move `isRunning`, `startOllama`, `findWebsite`, `queryAppInfo` from `ollama-service.ts`. `queryAppInfo`: if provider !== 'ollama' and key empty → `new Notice(\`Application Inventory: missing API key for ${provider}\`)`, return null. If ollama: `isRunning`/`startOllama` as before. Then `findWebsite`, `buildPrompt`, `buildLLMRequest`, `requestUrl(req)` (method POST, headers, body), `extractLLMText(provider, response.json)`, `parseAppMetadata`. Catch → `console.error(\`LLM query failed (${provider}):\`, error)` → null. Re-export `AppMetadata`.
- [ ] **Step 2:** `main.ts`: remove `ollama-service` import, use `LLMService`. Settings: add `provider`, `apiKeys`, `models`; defaults `provider: 'ollama'`, `apiKeys: {}`, `models: { ...DEFAULT_MODELS }`. In `loadSettings`, merge: `models = { ...DEFAULT_MODELS, ...(data.models ?? {}) }`; if old `data.ollamaModel` present and no `data.models?.ollama`, set `models.ollama = data.ollamaModel`. `saveSettings` rebuilds `this.llmService = new LLMService(this.settings)`.
- [ ] **Step 3:** Settings tab LLM section: toggle `Use LLM` (desc mentions selected provider), then `Provider` dropdown (`addDropdown`) with options Ollama (local), OpenCode Zen, Google Gemini, Anthropic Claude, OpenAI ChatGPT; onChange saves and calls `this.display()`. If provider === 'ollama': Ollama URL setting and `Model` text setting (`settings.models.ollama`) as today. Else: `API key` text setting with `text.inputEl.type = 'password'`, placeholder `sk-...` (claude: `sk-ant-...`), value `settings.apiKeys[provider] ?? ''`; and `Model` setting bound to `settings.models[provider]`.
- [ ] **Step 4:** Delete `ollama-service.ts`. Run `npm run build` → passes. Run `node --test tests/` → passes.
- [ ] **Step 5: Commit** `git add -A && git commit -m "add multi-provider LLM service and provider settings"`

### Task 3: Build, sync to vault, repo docs and version bump

**Files:**
- Modify: `manifest.json`, `package.json`, `README.md`, `LICENSE`
- Create: `versions.json`

- [ ] **Step 1:** Bump version to `1.1.0` in `manifest.json` and `package.json`. Create `versions.json` = `{"1.1.0": "0.15.0"}`.
- [ ] **Step 2:** `LICENSE`: replace `[Your Name]` with `qtld`. `README.md`: rewrite features/config sections for the 5 providers (table: provider, default model, where to get API key), update install URLs to `qtld88/App-Scanner-for-Obsidian`, remove Ollama-only requirement text, mention API keys stored in plugin settings, fix "yourusername" links. Mention the plugin id `app-inventory`.
- [ ] **Step 3:** `npm run build`, copy `main.js` and `manifest.json` to `/Users/Shared/SHELF/RESSOURCES/NOTES/.obsidian/plugins/app-inventory/` (leave `data.json` untouched). Verify `grep -c "opencode" main.js` > 0 in the vault copy.
- [ ] **Step 4: Commit** `git add -A && git commit -m "release 1.1.0: multi-provider docs, versions.json"`

### Task 4: Publish (GitHub release + Obsidian community PR)

- [ ] **Step 1:** Merge `feat/multi-provider` into `main`, push `main`. Verify `gh repo view qtld88/App-Scanner-for-Obsidian --json visibility` is PUBLIC.
- [ ] **Step 2:** `gh release create 1.1.0 main.js manifest.json -R qtld88/App-Scanner-for-Obsidian -t "1.1.0" -n "Multi-provider LLM support: Ollama, OpenCode Zen, Gemini, Claude, ChatGPT"` (build `main.js` fresh first if missing).
- [ ] **Step 3:** Fork `obsidianmd/obsidian-releases` as qtld88 (or use existing fork), clone, append to end of `community-plugins.json`: `{"id":"app-inventory","name":"Application Inventory","author":"qtld","description":"Sync your installed applications to Obsidian notes with AI-powered metadata","repo":"qtld88/App-Scanner-for-Obsidian"}`, validate JSON parses, commit, push, `gh pr create` to obsidianmd/obsidian-releases:main. Report PR URL.

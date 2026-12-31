# Obsidian Application Inventory

<img src="assets/icon.png" width="128" align="right" alt="Application Inventory icon">

An Obsidian plugin that automatically syncs your installed applications into organized notes with AI-powered metadata.

Plugin id: `app-inventory`

## Features

- 🔍 **Automatic Application Scanning**: Scans your system's Applications folder and creates notes for each app
- 🤖 **AI-Powered Metadata**: Uses your chosen LLM provider to automatically generate:
  - Tags (3-5 lowercase English tags)
  - Official website URLs only when known (verified hints win, never guessed)
  - FOSS/Open Source status from licence knowledge
  - A one-sentence description, always filled
- 💾 **Auto-save + batch review**: Notes are created automatically when the LLM is confident; apps that are uncertain or missing fields are collected and shown in one batch review window at the end of the sync
- 🗂️ **Persistent dismissals**: Apps marked Skip in the review window are remembered (by normalized app name + version) and not shown again until their version changes; a **Forget skipped apps** button in settings clears the list
- 🧾 **Review context**: each review card shows why the app was queued (reasons) plus bundle id, signer, website title, GitHub repo and App Store description hints
- 🔗 **No invented URLs**: the plugin never keeps an unverified LLM-guessed URL — it uses the verified site (Info.plist/feed/domain/iTunes) if known, else the GitHub repo link, else leaves the URL empty and asks for review
- 🔎 **Bundle inspection and online lookups**: Reads each app's `Info.plist` (bundle id, version, category, update feed), its `codesign` signer, and enriches the prompt with App Store (iTunes lookup), GitHub search (`fork:false`, scored against bundle id, homepage, codesign signer and copyright owner, star-count tie-break), bundle-id and app-name domain guesses (parked pages rejected; bundle domains need a non-shop page, name domains must mention the app in the title/meta and show software signals like download/macOS/open source, with any shop/ecommerce words rejected; raw.githubusercontent.com feeds map to their GitHub repo), and a Bing web-search fallback when no website is verified yet; the verified site's title and description are passed to the prompt; unverified sites (title/description mismatch, shop pages, parked pages, canonical host mismatch) are quarantined (no website, falls back to GitHub repo or empty URL); ambiguous GitHub matches are flagged in the review reasons when the app is queued
- 🎨 **Icon Extraction**: Automatically extracts and stores application icons (reads `CFBundleIconFile` from Info.plist first, falls back to searching for `.icns`)
- 📅 **Scheduled Sync**: Optional automatic synchronization at configurable intervals
- 🚫 **Blacklist Support**: Filter out unwanted applications (e.g., uninstallers)
- ✏️ **Manual Override**: Review and edit AI suggestions before saving
- 🔄 **Orphan Detection**: After a sync, lists notes in the apps folder with no installed application in an **Orphaned application notes** window to review, with **Keep** (default) or **Delete N notes**
- 📊 **Live progress in the status bar**: Sync progress and the final summary stay visible in the main window even when the settings tab is closed; click the status bar item to reopen plugin settings
- ⚠️ **Quit warning during sync**: Quitting Obsidian (Cmd+Q) or closing the window while a sync is running is intercepted at the Quit menu item and at `beforeunload`, and blocked by a confirmation modal ("Keep syncing" default / "Cancel sync and quit" / "Quit anyway"). The guard is best effort: it relies on an Electron menu rebuild plus a `beforeunload`/keydown fallback and may not fire on a force-kill. There is no resume: quitting mid-sync leaves the remaining apps for the next sync.
- ♻️ **Refresh all notes**: the `Refresh all application notes (LLM)` command re-runs hints and the LLM for every installed app that already has a note in the apps folder, updating confident notes in place and queueing the rest; installed apps with no note are processed like a normal sync

## Requirements

- **Obsidian** v0.15.0 or higher
- **macOS** (currently macOS-only due to system-specific commands)
- **An LLM provider** (optional, for AI-powered metadata): Ollama, OpenCode Zen, OpenCode Go, Google Gemini, Anthropic Claude or OpenAI ChatGPT

## LLM Providers

| Provider | Default model | Where to get an API key |
|----------|---------------|-------------------------|
| Ollama (local) | `llama3.2:3b` | None needed, runs locally ([ollama.com](https://ollama.com)) |
| OpenCode Zen | `deepseek-v4.1-flash` | [opencode.ai/zen](https://opencode.ai/zen) |
| OpenCode Go | `deepseek-v4.1-flash` | OpenCode Go subscription, key from the [opencode.ai](https://opencode.ai) console |
| Google Gemini | `gemini-3.8-flash` | [Google AI Studio](https://aistudio.google.com/apikey) |
| Anthropic Claude | `claude-haiku-5-5` | [console.anthropic.com](https://console.anthropic.com/settings/keys) |
| OpenAI ChatGPT | `gpt-6-luna` | [platform.openai.com](https://platform.openai.com/api-keys) |

API keys are stored in plain text in the plugin's `data.json` inside your vault, the usual Obsidian plugin convention. If Obsidian Sync (or another vault sync tool) is enabled, `data.json` is synced too, so the key leaves the machine — use a dedicated key and revoke it if the vault is shared. Each provider keeps its own key and model, so you can switch providers without losing your settings. The settings tab has a **Test connection** button and a **Clear key** button.

## Installation

### From GitHub (Manual)

1. Download the latest release from the [Releases](https://github.com/qtld88/App-Scanner-for-Obsidian/releases) page
2. Extract the files into your vault's plugins folder: `<vault>/.obsidian/plugins/app-inventory/`
3. Reload Obsidian
4. Enable the plugin in Settings → Community Plugins

### From Source

```bash
git clone https://github.com/qtld88/App-Scanner-for-Obsidian.git
cd App-Scanner-for-Obsidian
npm install
npm run build
```

Then copy `main.js`, `manifest.json` and `styles.css` to your vault's plugin folder.

## Configuration

Navigate to **Settings → Community Plugins → Application Inventory** to configure:

### Paths
- **Applications Folder**: Vault folder for app notes (e.g., `GEEK/APPS`)
- **Icons Folder**: Vault folder for app icons (e.g., `RESSOURCES/APPS_ICONS`)
- **Applications Path**: System path to scan (default: `/Applications`)

### Filters
- **Blacklist**: Comma-separated terms to ignore (e.g., `uninstall, helper`)

### LLM Settings
- **Use LLM**: Enable/disable AI-powered metadata
- **Provider**: Choose Ollama (local), OpenCode Zen, OpenCode Go, Google Gemini, Anthropic Claude or OpenAI ChatGPT
- **Ollama URL**: Your Ollama instance URL (default: `http://localhost:11434`)
- **API key**: Required for every provider except Ollama, hidden input, stored in plaintext in `data.json`, with a **Clear key** button
- **Model**: Model to use for metadata generation (defaults per provider in the table above)
- **Review before saving**: Queue every new app in the review window instead of creating it automatically. When off (default), confident complete apps are created automatically and only uncertain or incomplete apps go to the batch review window at the end of the sync
- **Test connection**: sends a lightweight request to the selected provider and reports `Connection OK: <provider>` or the HTTP error
- **GitHub token (optional, raises search rate limit)**: personal access token sent with GitHub search requests; stored in plaintext in `data.json`
- **Skipped apps**: count of remembered dismissals with a **Forget skipped apps** button

### Automatic Sync
- **Enable Automatic Sync**: Schedule regular syncs
- **Sync Interval**: Hours between syncs (default: 24)

## Usage

### Manual Sync
1. Open Command Palette (`Cmd/Ctrl + P`)
2. Run "Sync installed applications" to add missing apps, or "Refresh all application notes (LLM)" to re-run hints and the LLM for every installed app that already has a note in the apps folder
3. A sync or refresh in progress can be stopped with "Cancel application sync" (it stops between apps; an open review window still finishes)

### Workflow
1. Plugin scans for new applications
2. For each new app:
   - AI generates metadata (if enabled)
   - If the LLM is confident and the metadata is complete, the note is saved automatically
   - Otherwise the app is queued for review (no per-app dialog during the scan)
   - Apps previously marked Skip are skipped silently until their version changes
3. If apps were queued, one **batch review window** opens at the end of the sync, listing every queued app with its reasons, hint line (bundle id, signer, website title, GitHub repo, store description), suggested URL (with an open link), tags, description and FOSS flag. Mark each app as Valid or Skip (or use Validate all / Skip all), edit the fields if needed, then click Confirm (or Cmd/Ctrl+Enter) to create the Valid notes and remember the Skip choices; closing the window (X/Esc) creates nothing and asks before discarding edits/decisions. Confirm stays disabled while any app is undecided.
   - The official URL is optional in the review window: leave it empty (or a bare `https://` placeholder) and the note is created without a link line
4. Application note is created with:
   - YAML frontmatter (tags, type, FOSS status, quoted `link`, `icon` when available, `bundleId` and `version` when known, `source: app-inventory`, `updatedAt: <YYYY-MM-DD>`)
   - Link to official website
   - Embedded icon (omitted when no icon could be extracted or found)
   - Description
5. In a normal sync (not refresh), notes in the apps folder with no matching installed app open the **Orphaned application notes** window

### Example Generated Note

```markdown
---
tags:
  - productivity
  - design
  - collaboration
type: application
link: "[🔗](https://www.figma.com)"
FOSS: false
icon: "[[Figma_icon.png]]"
bundleId: "com.figma.Desktop"
version: "124.0"
source: app-inventory
updatedAt: 2026-12-30
---
A collaborative interface design tool for building modern user interfaces and prototypes.
```

## Troubleshooting

### LLM queries fail
- A notice reports a missing API key when the selected provider has none: add it in the plugin settings
- For Ollama, ensure it is running: `ollama serve`
- Check the Ollama URL in settings
- Verify the model is downloaded: `ollama list`
- Check the developer console for the provider error (HTTP 401, 429 or timeout)

### No applications found
- Check the Applications Path setting
- Ensure you have read permissions for `/Applications`

### Icons not extracting
- The plugin uses `sips` (built into macOS)
- Fallback to generic icon if app icon not found

### Automatic sync not working
- Check that "Enable automatic sync" is toggled on
- Restart Obsidian after changing sync settings

## Development

```bash
# Clone the repository
git clone https://github.com/qtld88/App-Scanner-for-Obsidian.git
cd App-Scanner-for-Obsidian

# Install dependencies
npm install

# Build for development (with watch mode)
npm run dev

# Build for production
npm run build

# Run the unit tests
npm test
# CI (.github/workflows/test.yml) runs npm ci, npm test and npm run build on push and pull requests
```

### Project Structure
```
.
├── main.ts              # Main plugin entry point and settings tab
├── llm-providers.ts     # Pure provider request/response helpers
├── llm-service.ts       # LLM network calls via Obsidian requestUrl
├── app-hints.ts         # Pure bundle/GitHub/iTunes hint helpers
├── app-enricher.ts      # plutil, codesign, feed and GitHub lookups
├── note-content.ts      # Pure note frontmatter builder
├── review-batch.ts      # Pure batch review helpers (decisions, URL normalization)
├── path-utils.ts        # Pure folder/name matching helpers
├── sync-status.ts       # Pure progress/summary/quit-guard helpers
├── app-scanner.ts       # Application scanning logic
├── modals.ts            # UI modals (review, discard, quit, orphans)
├── styles.css           # Batch review modal and card styles (ship with main.js + manifest.json)
├── manifest.json        # Plugin metadata
└── package.json         # NPM configuration
```

## Roadmap

- [ ] Windows support
- [ ] Linux support
- [ ] Custom templates for app notes
- [ ] Export/import of app inventory
- [ ] Integration with package managers (Homebrew, etc.)
- [ ] Update detection for existing apps

## Contributing

Contributions are welcome! Please:

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## License

MIT License - see [LICENSE](LICENSE) for details

## Support

- **Issues**: [GitHub Issues](https://github.com/qtld88/App-Scanner-for-Obsidian/issues)
- **Discussions**: [GitHub Discussions](https://github.com/qtld88/App-Scanner-for-Obsidian/discussions)

## Acknowledgments

- Built with [Obsidian Plugin API](https://github.com/obsidianmd/obsidian-api)
- Inspired by the need to document my digital workspace

---

**Note**: This plugin is not affiliated with or endorsed by Obsidian or any of the LLM providers listed above.

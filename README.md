# Obsidian Application Inventory

<img src="assets/icon.png" width="128" align="right" alt="Application Inventory icon">

An Obsidian plugin that automatically syncs your installed applications into organized notes with AI-powered metadata.

Plugin id: `app-inventory`

## Features

- Scans `/Applications` and extracts each app's icon.
- Fills metadata with your chosen LLM provider (Ollama, OpenCode Zen/Go, Gemini, Claude, ChatGPT), grounded in verified hints from Info.plist, codesign, GitHub, the App Store and a web fallback; URLs are never invented.
- Creates notes automatically when the result is confident.
- Queues uncertain or incomplete apps in one batch review window: editable fields, Validate/Skip, and Skip is remembered per app version.
- Shows progress and the summary in the status bar, and guards against quitting mid-sync.
- `Refresh all application notes (LLM)` re-enriches every installed app that already has a note.

## Requirements

- **Obsidian** v1.6.6 or higher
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
# Release (.github/workflows/release.yml) runs on *.*.* tags: build, attest main.js/manifest.json/styles.css and create the GitHub release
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

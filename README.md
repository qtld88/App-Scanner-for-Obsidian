# Obsidian Application Inventory

An Obsidian plugin that automatically syncs your installed applications into organized notes with AI-powered metadata.

## Features

- 🔍 **Automatic Application Scanning**: Scans your system's Applications folder and creates notes for each app
- 🤖 **AI-Powered Metadata**: Uses Ollama (local LLM) to automatically generate:
  - Tags (productivity, design, development, etc.)
  - Official website URLs
  - FOSS/Open Source status
  - Brief descriptions
- 🎨 **Icon Extraction**: Automatically extracts and stores application icons
- 📅 **Scheduled Sync**: Optional automatic synchronization at configurable intervals
- 🚫 **Blacklist Support**: Filter out unwanted applications (e.g., uninstallers)
- ✏️ **Manual Override**: Review and edit AI suggestions before saving
- 🔄 **Orphan Detection**: Identifies notes for uninstalled applications

## Requirements

- **Obsidian** v0.15.0 or higher
- **macOS** (currently macOS-only due to system-specific commands)
- **Ollama** (optional, for AI-powered metadata)
  - Install from [ollama.com](https://ollama.com)
  - Pull a model: `ollama pull llama3.2:3b`

## Installation

### From GitHub (Manual)

1. Download the latest release from the [Releases](https://github.com/yourusername/obsidian-app-inventory/releases) page
2. Extract the files into your vault's plugins folder: `<vault>/.obsidian/plugins/app-inventory/`
3. Reload Obsidian
4. Enable the plugin in Settings → Community Plugins

### From Source

```bash
git clone https://github.com/yourusername/obsidian-app-inventory.git
cd obsidian-app-inventory
npm install
npm run build
```

Then copy `main.js` and `manifest.json` to your vault's plugin folder.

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
- **Ollama URL**: Your Ollama instance URL (default: `http://localhost:11434`)
- **Ollama Model**: Model to use (default: `llama3.2:3b`)

### Automatic Sync
- **Enable Automatic Sync**: Schedule regular syncs
- **Sync Interval**: Hours between syncs (default: 24)

## Usage

### Manual Sync
1. Open Command Palette (`Cmd/Ctrl + P`)
2. Run "Sync installed applications"
3. Or click **Sync Now** in plugin settings

### Workflow
1. Plugin scans for new applications
2. For each new app:
   - AI generates metadata (if enabled)
   - Modal appears with suggestions
   - Review/edit the information
   - Click Save or Skip
3. Application note is created with:
   - YAML frontmatter (tags, type, FOSS status)
   - Link to official website
   - Embedded icon
   - Description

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
---
A collaborative interface design tool for building modern user interfaces and prototypes.
```

## Troubleshooting

### LLM queries fail
- Ensure Ollama is running: `ollama serve`
- Check the Ollama URL in settings
- Verify the model is downloaded: `ollama list`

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
git clone https://github.com/yourusername/obsidian-app-inventory.git
cd obsidian-app-inventory

# Install dependencies
npm install

# Build for development (with watch mode)
npm run dev

# Build for production
npm run build
```

### Project Structure
```
.
├── main.ts              # Main plugin entry point
├── ollama-service.ts    # Ollama API integration
├── app-scanner.ts       # Application scanning logic
├── modals.ts           # UI modals for user input
├── manifest.json       # Plugin metadata
└── package.json        # NPM configuration
```

## Roadmap

- [ ] Windows support
- [ ] Linux support
- [ ] Custom templates for app notes
- [ ] Batch editing of multiple apps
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

- **Issues**: [GitHub Issues](https://github.com/yourusername/obsidian-app-inventory/issues)
- **Discussions**: [GitHub Discussions](https://github.com/yourusername/obsidian-app-inventory/discussions)

## Acknowledgments

- Built with [Obsidian Plugin API](https://github.com/obsidianmd/obsidian-api)
- AI powered by [Ollama](https://ollama.com)
- Inspired by the need to document my digital workspace

---

**Note**: This plugin is not affiliated with or endorsed by Obsidian or Ollama.

# Obsidian Inline Link Indicator

![GitHub Downloads"](https://img.shields.io/github/downloads/vertis/obsidian-inline-link-indicator/total?color=573E7A&logo=github)
[![GitHub release](https://img.shields.io/github/release/vertis/obsidian-inline-link-indicator.svg)](https://GitHub.com/vertis/obsidian-inline-link-indicator/releases/)
[![GitHub license](https://img.shields.io/github/license/vertis/obsidian-inline-link-indicator.svg)](https://github.com/vertis/obsidian-inline-link-indicator/blob/main/LICENSE)
[![Known Vulnerabilities](https://snyk.io/test/github/vertis/obsidian-inline-link-indicator/badge.svg?targetFile=package.json&style=flat-square)](https://snyk.io/test/github/vertis/obsidian-inline-link-indicator?targetFile=package.json)
[![GitHub Issues](https://img.shields.io/github/issues/vertis/obsidian-inline-link-indicator.svg)](https://github.com/vertis/obsidian-inline-link-indicator/issues)
![Contributions welcome](https://img.shields.io/badge/contributions-welcome-orange.svg)

A minimalist Obsidian plugin that displays visual word count indicators next to internal links. See at a glance how substantial your linked notes are with unobtrusive circular progress indicators.

**Note: This plugin is very new and still under active development. Expect rough edges and potential bugs.**

## Features

- Visual word count indicators appear inline next to `[[wikilinks]]`
- Circular progress indicators that fill based on word count
- Configurable word count target (default: 1000 words)
- Logarithmic scaling option for better visualization of varied note sizes
- Hover tooltips showing exact word counts
- Works in both Reading View and Live Preview
- Automatically excludes YAML frontmatter from word counts

## Usage

Once installed, the plugin automatically adds small circular indicators next to your internal links. The circle fills up based on the word count of the linked note:

- Empty circle = Empty or very short note
- Quarter filled = ~100 words
- Half filled = ~300-400 words  
- Three quarters = ~500-700 words
- Full circle = 1000+ words (configurable)

## Settings

- **Full word target**: Number of words that corresponds to a completely filled circle (default: 1000)
- **Use logarithmic scale**: Prevents very long notes from instantly saturating the indicator (default: true)
- **Show tooltip**: Display exact word count on hover (default: true)

## Installation

### From Obsidian Community Plugins (Coming Soon)
This plugin will be available in the Obsidian Community Plugins directory once approved.

### Manual Installation
1. Download the latest release from the [Releases](https://github.com/vertis/obsidian-inline-link-indicator/releases) page
2. Extract the files to your vault's `.obsidian/plugins/obsidian-inline-link-indicator/` folder
3. Reload Obsidian
4. Enable the plugin in Settings → Community Plugins

## Roadmap

- [ ] Customizable indicator styles and colors
- [ ] Different visualization modes (bar, numeric, etc.)
- [ ] Performance optimizations for large vaults
- [ ] Support for external markdown links
- [ ] Configurable word count calculation (include/exclude code blocks, etc.)

## Contributing

Contributions are welcome! Please feel free to submit issues and pull requests.

## License

[MIT](https://github.com/vertis/obsidian-inline-link-indicator/blob/main/LICENSE)
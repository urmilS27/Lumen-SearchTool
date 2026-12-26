# Lumen

A keyboard launcher for GNOME Shell 46. Press Ctrl+Space, type a few letters, press Enter.

![Lumen showing results for "sett"](docs/images/search.png)

## What it is for

GNOME's search lives in the Activities overview, so finding one app means leaving what is on screen. Lumen puts that search in a small window on top of your work, similar to Spotlight on macOS. It opens, does one thing and closes.

One search covers:

- **Applications**, with names that start with your text first
- **System actions**: lock, log out, suspend, restart, power off
- **Open windows**, by title or app name
- **Calculations**, such as `15% of 240`; Enter copies the answer
- **GNOME search providers**, such as Files, Settings, Characters and Clocks

It follows the system light or dark style.

![Lumen in the light style with a calculation](docs/images/light.png)

## Requirements

- GNOME Shell 46 (the version in Ubuntu 24.04). Other versions are untested, and GNOME will not load it on them.
- `gnome-extensions`, which comes with GNOME Shell.
- Node.js 22 or later, only to run the calculator tests.

There is nothing to build and there are no packages to install.

## Install

From this folder:

```bash
./install.sh
```

Restart GNOME Shell so it finds the new extension:

- X11: press Alt+F2, type `r`, press Enter. Windows stay open.
- Wayland: log out and back in.

Then turn it on:

```bash
gnome-extensions enable lumen@local
```

This is needed once. After that Lumen starts at every login.

If Ctrl+Space does nothing, another program probably holds that shortcut. Choose a different one in the preferences.

### Update

Run `./install.sh` again and restart GNOME Shell.

### Remove

```bash
gnome-extensions uninstall lumen@local
dconf reset -f /org/gnome/shell/extensions/lumen/
```

## Use

| Key | Action |
| --- | --- |
| Ctrl+Space | Open or close |
| Down / Up, Tab / Shift+Tab | Move the selection |
| Enter | Open the result, or copy a calculation |
| Ctrl+Enter | Open a new window of the app |
| Escape, or a click outside | Close |

### Calculations

| Supported | Example |
| --- | --- |
| `+ - * / ^` and brackets | `(2 + 3) * 4` |
| Percentages | `15% of 240`, `200 + 10%` |
| `sqrt abs round sin cos tan ln log` | `sqrt(144)` |
| `pi`, `e` | `2 * pi` |

Angles are in radians and `log` is base 10.

## Preferences

```bash
gnome-extensions prefs lumen@local
```

| Preference | Default |
| --- | --- |
| Shortcut | Ctrl+Space |
| Width | 680 |
| Results per source | 4 |
| Open windows | On |
| GNOME search providers | On |

To choose individual providers, use Settings > Search. Lumen follows that list.

## Privacy

Lumen makes no network requests and stores no search history. When search providers are on, it sends what you type to them, as the GNOME overview does. What a provider does with it is up to that app.

## Develop

```bash
npm test              # calculator tests
npm run test:shell    # presses real keys in a separate headless GNOME Shell, about 40 seconds
```

[docs/architecture.md](docs/architecture.md) explains how the parts fit together and how to add a search source.

## Background

Lumen was written after reading [Search Light](https://github.com/icedman/search-light) by icedman. No code was copied. Search Light moves the overview's own search box into a popup; Lumen has its own window and never changes the overview.

## License

[GPL-2.0-or-later](LICENSE).

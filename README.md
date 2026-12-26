# Lumen

A keyboard launcher, clipboard history and touchpad gestures for GNOME Shell 46. Press Ctrl+Space, type a few letters, press Enter. Press Super+V to paste something you copied earlier. Swipe to switch workspace or show the desktop.

![Lumen showing results for "sett"](docs/images/search.png)

## What it is for

GNOME's search lives in the Activities overview, so finding one app means leaving what is on screen. Lumen puts that search in a small window on top of your work, similar to Spotlight on macOS. It opens, does one thing and closes.

One search covers:

- **Applications**, with names that start with your text first
- **System actions**: lock, log out, suspend, restart, power off
- **Open windows**, by title or app name
- **Calculations**, such as `15% of 240`; Enter copies the answer
- **GNOME search providers**, such as Files, Settings, Characters and Clocks

Super+V opens the clipboard history: your last 50 copies, text and images, newest first. Choose one and press Enter to paste it into the app you were using. Pin the ones you use often.

![Lumen showing the clipboard history](docs/images/clipboard.png)

It follows the system light or dark style.

![Lumen in the light style with a calculation](docs/images/light.png)

## Requirements

- GNOME Shell 46 (the version in Ubuntu 24.04). Other versions are untested, and GNOME will not load it on them.
- `gnome-extensions`, which comes with GNOME Shell.
- Python 3, only for touchpad gestures on X11. Ubuntu includes it.
- Node.js 22 or later, only to run the unit tests.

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

GNOME uses Super+V for the notification list. To give it to Lumen, leave the list on Super+M only:

```bash
gsettings set org.gnome.shell.keybindings toggle-message-tray "['<Super>m']"
```

Or choose another clipboard shortcut in the preferences.

If Ctrl+Space does nothing, another program probably holds that shortcut. Choose a different one in the preferences.

### Update

Run `./install.sh` again and restart GNOME Shell.

### Remove

```bash
gnome-extensions uninstall lumen@local
dconf reset -f /org/gnome/shell/extensions/lumen/
rm -r ~/.local/share/lumen                                        # pinned items, if any
gsettings reset org.gnome.shell.keybindings toggle-message-tray   # Super+V back to GNOME
```

## Use

| Key | Action |
| --- | --- |
| Ctrl+Space | Open or close |
| Down / Up, Tab / Shift+Tab | Move the selection |
| Enter | Open the result, or copy a calculation |
| Ctrl+Enter | Open a new window of the app |
| Escape, or a click outside | Close |

### Clipboard history

| Key | Action |
| --- | --- |
| Super+V | Open or close |
| Type | Filter |
| Enter | Paste into the app you came from |
| Ctrl+P | Pin or unpin |
| Delete, at the end of the text | Remove |

The list ends with two actions, **Clear all** (pinned items stay) and **Pause clipboard history**.

| Kept | Limit |
| --- | --- |
| Copies in total | 50 |
| Images among them | 10 |
| Size of one text | 256 KB |
| Size of one image | 8 MB and 50 megapixels |

Pinned items do not count towards the first two. Larger copies are skipped, but still paste normally. Find images by typing `image` or their size, such as `1920`. A file copied in Files is kept as its path, not its content. Clipboard entries do not appear in the normal search.

To paste, Lumen presses Ctrl+V, or Ctrl+Shift+V for text in a terminal. If an app uses another shortcut, such as the terminal inside a code editor, paste by hand: the item is already on the clipboard.

### Touchpad gestures

| Gesture | Action | X11 | Wayland |
| --- | --- | --- | --- |
| Three fingers up | Show all windows; again for the app grid | Lumen | GNOME |
| Three fingers left or right | Switch workspace | Lumen | GNOME |
| Three fingers down | Show the desktop; again to bring the windows back | Lumen | Lumen |
| Four fingers down | Open Lumen | Lumen | Lumen |
| Four fingers up | Open the clipboard history | Lumen | Lumen |
| Four fingers left or right | Next or previous window, in the order they were opened | Lumen | Lumen |
| Four-finger pinch | Open Lumen | Not available | Lumen |

Each gesture leads to its own place, whatever is open, and repeating it leaves:

| Gesture | Search open | Clipboard open | All windows showing | Desktop shown |
| --- | --- | --- | --- | --- |
| Four fingers down | Close | Search | Search | Search |
| Four fingers up | Clipboard | Close | Clipboard | Clipboard |
| Three fingers up | All windows | All windows | App grid | Windows back |
| Three fingers down | Desktop | Desktop | Close | Windows back |
| Three fingers left or right | Workspace | Workspace | Workspace | Workspace |
| Four fingers left or right | Window | Window | Window | Windows back |

A gesture can also be set to "Show this app's windows", which places the windows of the current app side by side. Click one, or use the arrow keys and Enter. Escape or a click outside closes it. It shows the windows of the current workspace, minimized ones too.

Short flicks count.

Three fingers up and down assume natural scrolling, as GNOME does. With it off, they swap. If another gesture program is running on X11, Lumen's gestures may not start.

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
| Keep a clipboard history | On |
| Include images | On |
| Pause recording | Off |
| Clipboard shortcut | Super+V |
| Three-finger swipes on X11 | On |
| Three fingers down | Show the desktop |
| Four fingers up | Open the clipboard history |
| Four fingers down | Open Lumen |
| Four fingers left | Next window |
| Four fingers right | Previous window |
| Four-finger pinch | Open Lumen |

To choose individual providers, use Settings > Search. Lumen follows that list.

## Privacy

Lumen makes no network requests and keeps no record of searches. When search providers are on, it sends what you type to them, as the GNOME overview does. What a provider does with it is up to that app.

The clipboard history records the text and images you copy, including screenshots copied to the clipboard:

- It stays in memory and is gone when you log out, restart GNOME Shell or turn Lumen off. Locking the screen keeps it.
- **Pinned** items are saved, unencrypted, in `~/.local/share/lumen/`, which only your account can read. Do not pin passwords. Unpinning an item deletes its saved copy.
- Copies that a password manager marks as secret, as KeePassXC does, are skipped. Many browser password extensions do not mark theirs, so **those passwords are recorded**. Pause the history first, or remove the entry afterwards.
- Turning off "Keep a history" stops the recording and forgets everything except pinned items.

## Develop

```bash
npm test                        # calculator, history, swipe and grid tests
npm run test:shell              # real key presses in a separate GNOME Shell (Wayland)
npm run test:shell -- --x11     # the same on X11, needs Xvfb
```

[docs/architecture.md](docs/architecture.md) explains how the parts fit together and how to add a search source.

## Background

Lumen was written after reading [Search Light](https://github.com/icedman/search-light) by icedman. No code was copied. Search Light moves the overview's own search box into a popup; Lumen has its own window and never changes the overview.

## License

[GPL-2.0-or-later](LICENSE).

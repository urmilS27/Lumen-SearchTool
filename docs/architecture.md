# Architecture

Lumen is a GNOME Shell extension: JavaScript modules that GNOME Shell loads into its own process. An error or a leftover handler can therefore affect the whole desktop, which is why `disable()` must undo everything `enable()` does.

## Files

| File | Role |
| --- | --- |
| `extension.js` | Creates the launcher and clipboard and registers their shortcuts; undoes all of it |
| `src/launcher.js` | The window: entry, rows, keys, selection |
| `src/engine.js` | The search sources, and running them |
| `src/calc.js` | The calculator; imports nothing, so Node can test it |
| `src/clipboard.js` | Records copies, pastes, saves pins, and lists the history in the launcher |
| `src/history.js` | The list of copies: order, limit, pins; imports nothing, so Node can test it |
| `prefs.js` | The preferences window, which runs in a separate process |
| `schemas/` | Settings and their defaults |
| `stylesheet.css` | Dark and light styles |
| `test/calc.test.js`, `test/history.test.js` | Unit tests |
| `test/shell.sh`, `test/driver/` | Headless shell test and the extension that drives it |

## From key press to result

1. The shortcut calls `Launcher.toggle()`. It opens only in the normal desktop, not over the overview or another dialog.
2. `open()` takes the keyboard with `Main.pushModal()`. If another program holds the keyboard, it gives up instead of staying open without input.
3. Each text change calls `Engine.search()`, which cancels the previous search and starts a new one.
4. Applications, windows and the calculator are asked at once. Search providers are asked after a 120 ms pause, and only for two characters or more.
5. Each source that answers fills its own section through `_showSection()`. A slow source does not hold up the others.
6. Enter closes the launcher first, returning the keyboard, and then activates the result.

## Clipboard history

The launcher has two modes, `search` and `clipboard`. Each has an engine with the same methods (`Engine` and `ClipboardSearch`), so the window code is shared.

1. `Clipboard` listens for `owner-changed` on the shell's clipboard, which works on X11 and Wayland.
2. It skips copies marked with `x-kde-passwordManagerHint` and copies that are too large, then adds the text or PNG image to `History`. When a copy has both, the text is kept.
3. Enter puts the chosen text on the clipboard and closes the launcher. `Paster` waits until the window that was active before has the focus again, then presses its paste shortcut. If the focus goes elsewhere, it does not paste.

GNOME turns extensions off while the screen is locked. `extension.js` keeps the history in a module variable during that time only.

## Behaviour to keep

- **One key press counts once.** X11 can deliver the same shortcut press twice. `extension.js` ignores a press with the same time as the last one.
- **Enter pastes the newest copy**, even though pinned items are listed above it.
- **Only pinned items reach the disk**, in files with mode 600: texts in `pinned.json`, images in `images/`, named by their SHA-256.
- **Images are never decoded in Lumen's code.** It reads the size from the PNG header and rejects huge ones; GNOME Shell makes the thumbnail in the background.
- **Old rows are never opened by Enter.** Rows from the previous query stay visible until their source answers, so the list does not flash. Each row records the query it belongs to (`generation`). If Enter is pressed too early, the launcher waits for a current row.
- **Late results do not move the selection.** Once a current row is selected, it stays selected.
- **A still pointer does not select.** Rows react to pointer motion, not to rows moving under the pointer.
- **The overview is not touched.** Lumen creates its own provider objects and replaces no GNOME Shell functions.

## Add a search source

In `src/engine.js`, write a class with an `id`, a `title` and `search()`:

```js
class ExampleSource {
    id = 'example';
    title = 'Example';

    async search({text, terms}, limit, cancellable) {
        return [{
            id: 'unique-within-this-source',
            title: 'Shown in large text',
            subtitle: 'Shown below it, or empty',
            createIcon: size => new St.Icon({icon_name: 'starred-symbolic', icon_size: size}),
            activate: newWindow => {},
        }];
    }
}
```

Create it in the `Engine` constructor, add it to `order` (its position in the list) and add it to `local` in `search()`. Return an empty array when nothing matches. Do not block: this code runs in the desktop's own process.

## Tests

`npm run test:shell` starts GNOME Shell without a screen, with its own D-Bus, settings and home folder, so it does not affect the running desktop. The search and clipboard suites run at the same time, each in its own shell. The driver extension presses keys and clicks through virtual devices, then writes `results.txt`, screenshots and the shell log. Pass a folder to choose where they go:

```bash
bash test/shell.sh /path/to/output
```

Add `--x11` as the first argument to use an X11 session on a virtual display. Run both: the double key press above happens only on X11.

## Support a new GNOME version

Lumen uses GNOME Shell's internal modules, which can change between versions. The ones to check are `AppSearchProvider` in `appDisplay.js`, `loadRemoteSearchProviders` in `remoteSearch.js`, `pushModal` in `main.js`, `systemActions.js` and `Meta.Selection`. Run the shell test on the new version, then add it to `shell-version` in `metadata.json`.

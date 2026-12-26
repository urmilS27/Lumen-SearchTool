# Architecture

Lumen is a GNOME Shell extension: JavaScript modules that GNOME Shell loads into its own process. An error or a leftover handler can therefore affect the whole desktop, which is why `disable()` must undo everything `enable()` does.

## Files

| File | Role |
| --- | --- |
| `extension.js` | Creates the launcher and registers its shortcut; undoes both |
| `src/launcher.js` | The window: entry, rows, keys, selection |
| `src/engine.js` | The search sources, and running them |
| `src/calc.js` | The calculator; imports nothing, so Node can test it |
| `prefs.js` | The preferences window, which runs in a separate process |
| `schemas/` | Settings and their defaults |
| `stylesheet.css` | Dark and light styles |
| `test/calc.test.js` | Calculator tests |
| `test/shell.sh`, `test/driver/` | Headless shell test and the extension that drives it |

## From key press to result

1. The shortcut calls `Launcher.toggle()`. It opens only in the normal desktop, not over the overview or another dialog.
2. `open()` takes the keyboard with `Main.pushModal()`. If another program holds the keyboard, it gives up instead of staying open without input.
3. Each text change calls `Engine.search()`, which cancels the previous search and starts a new one.
4. Applications, windows and the calculator are asked at once. Search providers are asked after a 120 ms pause, and only for two characters or more.
5. Each source that answers fills its own section through `_showSection()`. A slow source does not hold up the others.
6. Enter closes the launcher first, returning the keyboard, and then activates the result.

## Behaviour to keep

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

`npm run test:shell` starts GNOME Shell without a screen, with its own D-Bus, settings and home folder, so it does not affect the running desktop. The driver extension presses keys and clicks through virtual devices, then writes `results.txt`, screenshots and the shell log. Pass a folder to choose where they go:

```bash
bash test/shell.sh /path/to/output
```

It runs on Wayland. The X11 session has only been checked by hand.

## Support a new GNOME version

Lumen uses GNOME Shell's internal modules, which can change between versions. The ones to check are `AppSearchProvider` in `appDisplay.js`, `loadRemoteSearchProviders` in `remoteSearch.js`, `pushModal` in `main.js` and `systemActions.js`. Run the shell test on the new version, then add it to `shell-version` in `metadata.json`.

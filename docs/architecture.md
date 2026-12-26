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
| `src/gestures.js` | Touchpad gestures and what they do |
| `src/appWindows.js` | The view of one app's windows |
| `src/grid.js` | Places those windows; imports nothing, so Node can test it |
| `src/swipe.js` | Recognizes four-finger gestures; imports nothing, so Node can test it |
| `src/helper/x11-gestures.py` | Reads swipes on X11 and prints them; a separate process |
| `prefs.js` | The preferences window, which runs in a separate process |
| `schemas/` | Settings and their defaults |
| `stylesheet.css` | Dark and light styles |
| `test/*.test.js` | Unit tests |
| `test/shell.sh`, `test/driver/` | Headless shell test and the extension that drives it |
| `test/live.py` | Checks gestures from a virtual touchpad to the running desktop, on X11 |
| `test/touchpad.py` | A virtual touchpad that swipes on the running desktop |

## From key press to result

1. The shortcut calls `Launcher.toggle()`. It opens only in the normal desktop, not over the overview or another dialog.
2. `open()` takes the keyboard with `Main.pushModal()`. If another program holds the keyboard, it gives up instead of staying open without input.
3. Each text change calls `Engine.search()`, which cancels the previous search and starts a new one.
4. Applications, windows and the calculator are asked at once. Search providers are asked after a 120 ms pause, and only for two characters or more.
5. Each source that answers fills its own section through `_showSection()`. A slow source does not hold up the others, and after two seconds the search counts as finished without it.
6. Enter closes the launcher first, returning the keyboard, and then activates the result.

## Clipboard history

The launcher has two modes, `search` and `clipboard`. Each has an engine with the same methods (`Engine` and `ClipboardSearch`), so the window code is shared.

1. `Clipboard` listens for `owner-changed` on the shell's clipboard, which works on X11 and Wayland.
2. It skips copies marked with `x-kde-passwordManagerHint` and copies that are too large, then adds the text or PNG image to `History`. When a copy has both, the text is kept.
3. Enter puts the chosen text on the clipboard and closes the launcher. `Paster` waits until the window that was active before has the focus again, then presses its paste shortcut. If the focus goes elsewhere, it does not paste.

GNOME turns extensions off while the screen is locked. `extension.js` keeps the history in a module variable during that time only.

## Touchpad gestures

GNOME Shell 46 asks an X11 server for XInput 2.3, and touchpad gestures came with 2.4, so on X11 it receives none. `Gestures` fills that gap:

1. On X11 it starts `x11-gestures.py`, which grabs swipes on the root window and prints one line per event. It needs no extra rights, and exits when its input closes, so it cannot outlive the shell.
2. Three-finger events go to the shell's own swipe trackers, wrapped in an object with the methods of `Clutter.Event` that they call. The overview and workspaces then follow the fingers, as on Wayland.
3. Four-finger events go to `Recognizer`, which names the gesture once. On Wayland the events come from the stage instead, and there is no helper.
4. Three fingers down is read from the overview's tracker on both, because the shell takes every vertical three-finger swipe.

Things to keep in mind:

- **The helper lets go of the pointer when a swipe begins.** Otherwise the shell cannot take it, and closes the overview again.
- **The helper grabs the touchpad itself** (`XIAllDevices`), not only the shared pointer. The shell holds that pointer while the overview or Lumen is open, and swipes would not arrive then. The headless suites cannot show this; `test/live.py` can.
- **Pinches are not available on X11.** Grabbing them would also take the two-finger pinch apps use to zoom, and without a grab most apps receive them first.
- **The overview's tracker is off while the desktop is shown**, so that swiping up brings the windows back. `destroy()` turns it on again.
- **Every gesture works from every place.** `_perform()` closes the launcher, the app's windows or the overview first, and waits for the overview's `hidden` signal before it goes on. A three-finger swipe closes Lumen after a few millimetres, and the shell takes the rest of it.
- **A swipe just after a gesture is ignored.** Fingers rarely lift together, and the last ones look like a new swipe.
- **The trackers are private parts of the shell.** Each access uses `?.`, so if one is renamed, its gesture stops working and nothing else does.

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

`npm run test:shell` starts GNOME Shell without a screen, with its own D-Bus, settings and home folder, so it does not affect the running desktop. The search, clipboard, gestures, moves and windows suites run at the same time, each in its own shell. The driver extension presses keys and clicks through virtual devices, then writes `results.txt`, screenshots and the shell log. Pass a folder to choose where they go:

```bash
bash test/shell.sh /path/to/output
```

Add `--x11` as the first argument to use an X11 session on a virtual display. Run both: the double key press above happens only on X11.

The gestures, moves and windows suites feed `Gestures` the lines the helper prints, because a virtual display has no touchpad. To test the helper itself, run it in one terminal on X11 and swipe from another. This acts on your real desktop:

```bash
python3 src/helper/x11-gestures.py
python3 test/touchpad.py up-3 left-3 down-4
```

Turn Lumen off first, or both will compete for the swipes. With Lumen on, `python3 test/live.py` checks the whole way from touchpad to desktop. The virtual touchpad needs write access to `/dev/uinput`.

## Support a new GNOME version

Lumen uses GNOME Shell's internal modules, which can change between versions. The ones to check are `AppSearchProvider` in `appDisplay.js`, `loadRemoteSearchProviders` in `remoteSearch.js`, `pushModal` in `main.js`, `systemActions.js`, `Meta.Selection`, and the `_swipeTracker` and `_touchpadGesture` fields that `src/gestures.js` uses. Run the shell test on the new version, then add it to `shell-version` in `metadata.json`.

// SPDX-License-Identifier: GPL-2.0-or-later
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const OUT = GLib.getenv('LUMEN_TEST_OUT');
const SUITE = GLib.getenv('LUMEN_TEST_SUITE');

const sleep = ms => new Promise(resolve => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    });
});

export default class Driver extends Extension {
    enable() {
        // GNOME cycles later extensions when Lumen is disabled; do not start twice.
        if (this._lines)
            return;
        this._lines = [];
        this._run()
            .catch(error => this._lines.push(`not ok - driver crashed: ${error}\n${error.stack}`))
            .finally(() => {
                GLib.file_set_contents(`${OUT}/results.txt`, `${this._lines.join('\n')}\n`);
                global.context.terminate();
            });
    }

    disable() {}

    _check(name, passed, detail = '') {
        this._lines.push(`${passed ? 'ok' : 'not ok'} - ${name}${passed ? '' : ` (${detail})`}`);
    }

    async _press(...keys) {
        const now = () => GLib.get_monotonic_time();
        for (const key of keys)
            this._keyboard.notify_keyval(now(), key, Clutter.KeyState.PRESSED);
        for (const key of keys.reverse())
            this._keyboard.notify_keyval(now(), key, Clutter.KeyState.RELEASED);
        await sleep(40);
    }

    async _type(text) {
        for (const character of text)
            await this._press(Clutter.unicode_to_keysym(character.codePointAt(0)));
    }

    async _click(x, y) {
        const now = () => GLib.get_monotonic_time();
        this._pointer.notify_absolute_motion(now(), x, y);
        await sleep(100);
        this._pointer.notify_button(now(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
        this._pointer.notify_button(now(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
        await sleep(300);
    }

    async _screenshot(name) {
        const stream = Gio.File.new_for_path(`${OUT}/${name}.png`)
            .replace(null, false, Gio.FileCreateFlags.NONE, null);
        await new Promise((resolve, reject) => {
            const shot = new Shell.Screenshot();
            shot.screenshot(false, stream, (_source, result) => {
                try {
                    shot.screenshot_finish(result);
                    resolve();
                } catch (error) {
                    reject(error);
                }
            });
        });
        stream.close(null);
    }

    async _clipboardText() {
        return new Promise(resolve => St.Clipboard.get_default().get_text(
            St.ClipboardType.CLIPBOARD, (_clipboard, text) => resolve(text)));
    }

    async _waitFor(condition, tries = 40) {
        for (let i = 0; i < tries && !condition(); i++)
            await sleep(100);
        return Boolean(condition());
    }

    async _run() {
        const seat = Clutter.get_default_backend().get_default_seat();
        this._keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        this._pointer = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
        await this._waitFor(() => !Main.layoutManager._startingUp, 150);
        // The keyboard is set up again when the input method starts.
        await sleep(5000);
        if (Main.overview.visible) {
            Main.overview.hide();
            await sleep(1000);
        }

        const extension = Main.extensionManager.lookup('lumen@local');
        this._check('extension is active', extension?.state === 1,
            `state ${extension?.state} ${extension?.error}`);
        if (SUITE === 'clipboard')
            await this._runClipboard(extension);
        else if (SUITE === 'gestures')
            await this._runGestures(extension);
        else if (SUITE === 'moves')
            await this._runMoves(extension);
        else if (SUITE === 'windows')
            await this._runWindows(extension);
        else
            await this._runSearch(extension);
    }

    async _runSearch(extension) {
        const {KEY_Control_L: Control_L, KEY_space: space, KEY_Escape: Escape,
            KEY_Down: Down, KEY_Up: Up, KEY_Return: Return} = Clutter;
        const launcher = extension.stateObj._launcher;
        const titles = () => launcher._rows().map(row => row.item.title);
        const selected = () => launcher._selected?.item.title;

        await this._press(Control_L, space);
        await sleep(300);
        this._check('shortcut opens it', launcher.isOpen, `mode ${Main.actionMode}, ` +
            `overview ${Main.overview.visible}, starting ${Main.layoutManager._startingUp}`);
        await this._screenshot('1-empty');

        await this._type('sett');
        await sleep(1500);
        this._check('best name match is first and selected',
            titles()[0] === 'Settings' && selected() === 'Settings', titles().join(', '));
        await this._screenshot('2-apps');

        const second = launcher._rows()[1]?.key;
        await this._press(Down);
        this._check('Down moves the selection', launcher._selected?.key === second,
            `${selected()}; ${titles().join(', ')}`);
        await this._press(Up);
        await this._press(Up);
        this._check('Up wraps to the last row', selected() === titles().at(-1), selected());
        await this._screenshot('3-last');

        await this._press(Escape);
        await sleep(300);
        this._check('Escape closes it', !launcher.isOpen && !launcher._overlay.visible);
        this._check('keyboard is released', Main.actionMode === Shell.ActionMode.NORMAL,
            `mode ${Main.actionMode}`);

        await this._press(Control_L, space);
        await sleep(200);
        this._check('reopens empty', launcher.isOpen && launcher._entry.get_text() === '');
        await this._type('15% of 240');
        await sleep(900);
        this._check('calculates', titles()[0] === '36', titles().join(', '));
        await this._screenshot('4-calculator');
        await this._press(Return);
        await sleep(300);
        const clipboard = await this._clipboardText();
        this._check('Enter copies the answer and closes', clipboard === '36' && !launcher.isOpen,
            clipboard);

        await this._press(Control_L, space);
        await sleep(200);
        // A provider that hangs must not hold back the message.
        let answer;
        launcher._engine._providers.push({
            id: 'slow', title: 'Slow', search: () => new Promise(resolve => (answer = resolve)),
        });
        await this._type('zzqqxx');
        this._check('says when nothing matches',
            await this._waitFor(() => launcher._empty.visible), titles().join(', '));
        await this._screenshot('5-none');
        answer([{id: 'late', title: 'Late', createIcon: () => null, activate() {}}]);
        await sleep(100);
        this._check('a late answer still appears', selected() === 'Late' &&
            !launcher._empty.visible, titles().join(', '));
        launcher._engine._providers.pop();
        await this._press(Control_L, space);
        await sleep(200);
        this._check('shortcut closes it', !launcher.isOpen);

        let wrong = 0;
        for (let i = 0; i < 20; i++) {
            await this._press(Control_L, space);
            await sleep(80);
            if (launcher.isOpen !== (i % 2 === 0))
                wrong++;
        }
        this._check('each press of the shortcut counts once', wrong === 0, `${wrong} of 20 wrong`);
        launcher.close();
        await sleep(200);

        // Enter straight after typing: the calculator answer must win over old rows.
        await this._press(Control_L, space);
        await sleep(200);
        await this._type('settings');
        let opened = null;
        const activate = launcher._activate.bind(launcher);
        launcher._activate = row => {
            opened = row.item.title;
            launcher.close();
        };
        launcher._entry.set_text('7*6');
        launcher._onKeyPress({get_state: () => 0, get_key_symbol: () => Return});
        await sleep(300);
        this._check('fast Enter uses the current query', opened === '42', opened);
        launcher._activate = activate;

        const desktop = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        desktop.set_string('color-scheme', 'default');
        await this._press(Control_L, space);
        await sleep(200);
        await this._type('9*9');
        await sleep(800);
        await this._screenshot('7-light');
        const [x, y] = launcher._rows()[0].actor.get_transformed_position();
        await this._click(x + 60, y + 20);
        const clicked = await this._clipboardText();
        this._check('clicking a row activates it', clicked === '81' && !launcher.isOpen, clicked);
        await this._press(Control_L, space);
        await sleep(200);
        await this._click(1500, 850);
        this._check('clicking outside closes it', !launcher.isOpen);
        desktop.set_string('color-scheme', 'prefer-dark');

        await this._press(Control_L, space);
        await sleep(200);
        await this._type('term');
        await sleep(800);
        const windowsBefore = global.get_window_actors().length;
        this._check('finds Terminal', selected() === 'Terminal', titles().join(', '));
        await this._press(Return);
        await sleep(4000);
        this._check('Enter launches an app', global.get_window_actors().length > windowsBefore);
        await this._press(Control_L, space);
        await sleep(200);
        await this._type('term');
        await sleep(1200);
        this._check('lists the open window', launcher._sections.has('windows'),
            [...launcher._sections.keys()].join(', '));
        await this._screenshot('6-window');

        launcher.close();
        const windows = global.get_window_actors().length;
        Main.extensionManager.openExtensionPrefs('lumen@local', '', {});
        for (let i = 0; i < 20 && global.get_window_actors().length === windows; i++)
            await sleep(500);
        await sleep(1500);
        this._check('preferences open', global.get_window_actors().length > windows);
        await this._screenshot('8-preferences');
        await this._press(Control_L, space);
        await sleep(200);
        await this._type('term');

        // Turning the extension off mid-search must leave nothing behind.
        const children = Main.layoutManager.modalDialogGroup.get_n_children();
        Main.extensionManager.disableExtension('lumen@local');
        await sleep(500);
        this._check('disabling while open cleans up',
            Main.layoutManager.modalDialogGroup.get_n_children() === children - 2 &&
            Main.actionMode === Shell.ActionMode.NORMAL, `mode ${Main.actionMode}`);
        Main.extensionManager.enableExtension('lumen@local');
        await this._waitFor(() => extension.state === 1 && extension.stateObj._launcher);
        await sleep(500);
        await this._press(Control_L, space);
        await sleep(300);
        this._check('works again after re-enabling',
            Main.extensionManager.lookup('lumen@local').stateObj._launcher.isOpen,
            `state ${extension.state}, mode ${Main.actionMode}, focus ${global.display.focus_window?.get_title()}`);
    }

    /**
     * Returns a function that sends the lines the helper prints for a swipe of a real touchpad.
     * Their times are those of the touchpad, which a busy shell does not delay.
     */
    _swiper(lumen) {
        let time = 1000;
        return async (fingers, dx, dy, {end = true, steps = 25, wait = 700} = {}) => {
            const send = (phase, rest = '') =>
                lumen._gestures._onLine(`${phase} ${fingers} ${time} 800 450${rest}`);
            send('begin');
            for (let i = 0; i < steps; i++) {
                time += 12;
                send('update', ` ${dx} ${dy}`);
                await sleep(12);
            }
            if (end)
                send('end');
            await sleep(wait);
            time += wait;
            if (end && wait > 100)
                await this._waitFor(() => !Main.overview.animationInProgress);
        };
    }

    async _openEntry() {
        const before = global.display.focus_window;
        GLib.spawn_async(null, ['gjs', '-m', `${this.path}/entry.js`], null,
            GLib.SpawnFlags.SEARCH_PATH, null);
        await this._waitFor(() => global.display.focus_window &&
            global.display.focus_window !== before, 80);
        await sleep(800);
        return global.display.focus_window;
    }

    /** The view of one app's windows, which no gesture opens by default. */
    async _runWindows(extension) {
        const {KEY_Control_L: Control_L, KEY_space: space, KEY_Escape: Escape,
            KEY_Left: Left, KEY_Right: Right, KEY_Return: Return} = Clutter;
        const lumen = extension.stateObj;
        const launcher = lumen._launcher;
        const view = lumen._appWindows;
        lumen._settings.set_string('gesture-swipe-down-3', 'app-windows');
        lumen._settings.set_string('gesture-swipe-right-4', 'desktop');
        const swipe = this._swiper(lumen);
        const focused = () => global.display.focus_window;
        const inDesktop = () => !view.isOpen && !launcher.isOpen && !Main.overview.visible &&
            Main.actionMode === Shell.ActionMode.NORMAL;

        await swipe(3, 0, 9);
        this._check('without windows, three fingers down does nothing', inDesktop());

        const first = await this._openEntry();
        const second = await this._openEntry();
        GLib.spawn_command_line_async('gnome-terminal --title=LumenTerminal');
        await this._waitFor(() =>
            focused()?.get_wm_class()?.toLowerCase().includes('terminal'), 100);
        await sleep(1000);
        const terminal = focused();
        await swipe(3, 0, 9);
        this._check("three fingers down shows only the current app's windows", view.isOpen &&
            view._items.length === 1 && view._items[0].window === terminal,
            view._items.map(item => item.window.get_title()).join(', '));
        await swipe(3, 0, 9);
        this._check('again closes it', inDesktop() && focused() === terminal);

        first.minimize();
        second.activate(global.get_current_time());
        await sleep(600);
        await swipe(3, 0, 9);
        const shown = () => view._items.map(item => item.window);
        this._check('it includes minimized windows, and starts at the current one',
            shown().join() === [first, second].join() &&
            shown()[view._selected] === second, `${shown().length}`);
        await this._screenshot('windows');
        await this._press(Left);
        await this._press(Return);
        await sleep(600);
        this._check('Left and Enter open the other window', inDesktop() &&
            focused() === first && !first.minimized, focused()?.get_title());

        await swipe(3, 0, 9);
        await this._press(Right);
        await this._press(Escape);
        await sleep(300);
        this._check('Escape changes nothing', inDesktop() && focused() === first);

        await swipe(3, 0, 9);
        const target = view._items[1].button;
        const [x, y] = target.get_transformed_position();
        await this._click(x + target.width / 2, y + target.height / 2);
        await sleep(300);
        this._check('a click opens a window', inDesktop() && focused() === second);
        await swipe(3, 0, 9);
        await this._click(1590, 890);
        this._check('a click outside closes it', inDesktop() && focused() === second);

        await swipe(3, 0, 9);
        await swipe(4, 0, -9);
        this._check('from there, four fingers up opens the clipboard', !view.isOpen &&
            launcher.isOpen && launcher.mode === 'clipboard');
        await swipe(3, 0, 9);
        this._check('and three fingers down comes back', view.isOpen && !launcher.isOpen);
        await this._press(Control_L, space);
        await sleep(300);
        this._check('Ctrl+Space goes to search', !view.isOpen && launcher.isOpen);
        launcher.close();
        await sleep(300);
        await swipe(3, 0, 9);
        await swipe(3, 0, -9);
        this._check('three fingers up goes to all windows', !view.isOpen && Main.overview.visible);
        await swipe(3, 0, 9);
        this._check('then three fingers down only closes them', inDesktop());

        await swipe(3, 0, 9);
        await swipe(4, 9, 0);
        this._check('four fingers right shows the desktop', inDesktop() &&
            [first, second, terminal].every(window => window.minimized));
        await swipe(4, 9, 0);
        this._check('again brings the windows back',
            [first, second, terminal].every(window => !window.minimized));

        second.activate(global.get_current_time());
        await sleep(300);
        await swipe(3, 0, 9);
        first.delete(global.get_current_time());
        await sleep(800);
        this._check('it closes when one of its windows does', inDesktop());
        await swipe(3, 0, 9);
        const children = Main.layoutManager.modalDialogGroup.get_n_children();
        Main.extensionManager.disableExtension('lumen@local');
        await sleep(500);
        this._check('turning Lumen off while it is open cleans up',
            Main.actionMode === Shell.ActionMode.NORMAL &&
            Main.layoutManager.modalDialogGroup.get_n_children() === children - 2,
            `mode ${Main.actionMode}`);
    }

    /** Going from any place to any other with one gesture. */
    async _runMoves(extension) {
        const lumen = extension.stateObj;
        const launcher = lumen._launcher;
        const swipe = this._swiper(lumen);
        const inDesktop = () => !Main.overview.visible &&
            Main.actionMode === Shell.ActionMode.NORMAL;
        const workspace = () => global.workspace_manager.get_active_workspace_index();
        const settings = lumen._settings;
        const window = await this._openEntry();
        const shows = mode => launcher.isOpen && launcher._engine === launcher._engines[mode];
        await swipe(4, 0, -9);
        this._check('four fingers up opens the clipboard', shows('clipboard'));
        await swipe(4, 0, -9);
        this._check('again closes it', !launcher.isOpen && inDesktop());
        await swipe(4, 0, 9);
        this._check('four fingers down opens search', shows('search'));
        await swipe(4, 0, -9);
        this._check('then four fingers up switches to the clipboard', shows('clipboard'));
        await swipe(4, 0, 9);
        this._check('and four fingers down back to search', shows('search'));
        await swipe(3, 0, -9);
        this._check('from search, three fingers up shows all windows', !launcher.isOpen &&
            Main.overview.visible && Main.actionMode === Shell.ActionMode.OVERVIEW);
        await swipe(4, 0, -9);
        await this._waitFor(() => launcher.isOpen);
        this._check('from there, four fingers up opens the clipboard', shows('clipboard') &&
            !Main.overview.visible);
        await swipe(3, 0, -9);
        await swipe(4, 0, 9);
        await this._waitFor(() => launcher.isOpen);
        this._check('and four fingers down opens search', shows('search') &&
            !Main.overview.visible);
        await swipe(3, 0, 9);
        this._check('from search, three fingers down shows the desktop', !launcher.isOpen &&
            window.minimized && inDesktop());
        await swipe(4, 0, 9);
        this._check('from the desktop, four fingers down opens search', shows('search'));
        await swipe(3, 0, -9);
        this._check('then three fingers up brings the window back', !launcher.isOpen &&
            !window.minimized && inDesktop());
        await swipe(4, 0, 9);
        await swipe(3, -12, 0);
        this._check('from search, three fingers left switches workspace', !launcher.isOpen &&
            workspace() === 1, `${workspace()}`);
        await swipe(3, 12, 0);

        const other = await this._openEntry();
        const focused = () => global.display.focus_window;
        await swipe(4, -9, 0);
        this._check('four fingers left goes to another window', other !== window &&
            focused() === window, focused()?.get_title());
        await swipe(4, 9, 0);
        this._check('four fingers right goes back', focused() === other);
        await swipe(4, 0, 9);
        await swipe(4, 9, 0);
        this._check('also from search', !launcher.isOpen && focused() === window);
        await swipe(3, 0, -9);
        await swipe(4, -9, 0);
        await sleep(500);
        this._check('and from all windows', inDesktop() && focused() === other);
        other.delete(global.get_current_time());
        await sleep(800);
    }

    async _runGestures(extension) {
        const lumen = extension.stateObj;
        const settings = lumen._settings;
        const launcher = lumen._launcher;
        const x11 = GLib.getenv('LUMEN_TEST_BACKEND') === 'x11';
        const helperRuns = () => {
            const [, output] = GLib.spawn_command_line_sync(`ps --ppid ${new Gio.Credentials()
                .get_unix_pid()} -o args`);
            return new TextDecoder().decode(output).includes('x11-gestures.py');
        };
        this._check(x11 ? 'the helper runs' : 'no helper on Wayland',
            await this._waitFor(() => helperRuns() === x11));

        const swipe = this._swiper(lumen);
        const inDesktop = () => !Main.overview.visible &&
            Main.actionMode === Shell.ActionMode.NORMAL;

        await swipe(3, 0, -9);
        this._check('three fingers up shows all windows', Main.overview.visible &&
            Main.actionMode === Shell.ActionMode.OVERVIEW);
        await swipe(3, 0, 9);
        this._check('three fingers down closes them', inDesktop());

        GLib.spawn_async(null, ['gjs', '-m', `${this.path}/entry.js`], null,
            GLib.SpawnFlags.SEARCH_PATH, null);
        await this._waitFor(() => global.display.focus_window, 80);
        await sleep(800);
        const window = global.display.focus_window;
        await swipe(3, 0, 9);
        this._check('three fingers down shows the desktop', window?.minimized && inDesktop(),
            `minimized ${window?.minimized}, mode ${Main.actionMode}`);
        await swipe(3, 0, 9);
        this._check('again brings the window back', !window.minimized &&
            global.display.focus_window === window, global.display.focus_window?.get_title());

        await swipe(3, 0, 9, {steps: 5});
        this._check('a short flick shows the desktop', window.minimized && inDesktop());
        await swipe(3, 0, -9);
        this._check('three fingers up brings the window back', !window.minimized && inDesktop());
        await swipe(3, 0, -9);
        this._check('and then shows all windows again', Main.overview.visible);
        await swipe(3, 0, 20);
        this._check('a long swipe down closes them and hides nothing', inDesktop() &&
            !window.minimized);

        await swipe(3, 0, 9);
        GLib.spawn_async(null, ['gjs', '-m', `${this.path}/entry.js`], null,
            GLib.SpawnFlags.SEARCH_PATH, null);
        await this._waitFor(() => global.display.focus_window &&
            global.display.focus_window !== window, 80);
        await sleep(800);
        const second = global.display.focus_window;
        await swipe(3, 0, 9);
        this._check('a window opened on the desktop is hidden too', second !== window &&
            second?.minimized && window.minimized);
        await swipe(3, 0, 9);
        this._check('and both come back', !second?.minimized && !window.minimized);
        await swipe(3, 0, 9);
        second?.delete(global.get_current_time());
        window.unminimize();
        window.activate(global.get_current_time());
        await sleep(800);
        await swipe(3, 0, -9);
        this._check('all windows show after opening one by hand', Main.overview.visible);
        await swipe(3, 0, 9);

        settings.set_string('gesture-swipe-up-4', 'desktop');
        await swipe(4, 0, -9, {wait: 60});
        await swipe(3, 0, -9, {steps: 8});
        this._check('fingers lifted one by one count once', window.minimized && inDesktop(),
            `minimized ${window.minimized}, mode ${Main.actionMode}, overview ${Main.overview.visible}`);
        await swipe(3, 0, -9);
        settings.reset('gesture-swipe-up-4');
        await sleep(300);

        const workspace = () => global.workspace_manager.get_active_workspace_index();
        await swipe(3, -12, 0);
        this._check('three fingers left goes to the next workspace', workspace() === 1,
            `${workspace()}`);
        await swipe(3, 12, 0);
        this._check('three fingers right goes back, with the focus', workspace() === 0 &&
            global.display.focus_window === window, `${workspace()}`);

        const shows = mode => launcher.isOpen && launcher._engine === launcher._engines[mode];
        await swipe(4, 0, 9, {steps: 5});
        this._check('a short flick opens it', shows('search'));
        await swipe(4, 0, 9, {steps: 5});
        settings.set_boolean('clipboard-history', false);
        await swipe(4, 0, -9);
        this._check('without clipboard history, four fingers up does nothing', !launcher.isOpen);
        settings.set_boolean('clipboard-history', true);
        await swipe(5, 0, 9);
        this._check('other swipes do nothing', !launcher.isOpen && inDesktop());

        settings.set_string('gesture-swipe-down-4', 'none');
        await swipe(4, 0, 9);
        this._check('a gesture can be turned off', !launcher.isOpen);
        settings.set_string('gesture-swipe-down-4', 'overview');
        await swipe(4, 0, 9);
        this._check('a gesture can be changed', Main.overview.visible && !launcher.isOpen);
        await swipe(4, 0, 9);
        this._check('and repeated to undo', inDesktop());

        settings.set_boolean('gesture-three-fingers', false);
        await swipe(3, 0, -9);
        this._check('three-finger swipes can be turned off', inDesktop());
        settings.set_string('gesture-swipe-up-4', 'none');
        settings.set_string('gesture-swipe-down-4', 'none');
        settings.set_string('gesture-swipe-left-4', 'none');
        settings.set_string('gesture-swipe-right-4', 'none');
        this._check('nothing runs when all are off', await this._waitFor(() => !helperRuns()));
        settings.set_boolean('gesture-three-fingers', true);
        this._check('turning them on starts it again',
            await this._waitFor(() => helperRuns() === x11));

        await swipe(3, 0, -4, {end: false});
        const halfOpen = Main.overview.visible;
        Main.extensionManager.disableExtension('lumen@local');
        await sleep(1000);
        this._check('turning Lumen off mid-swipe leaves nothing half open', halfOpen &&
            !Main.overview.animationInProgress &&
            Main.actionMode !== Shell.ActionMode.NONE, `half open ${halfOpen}`);
        this._check('and stops the helper', !helperRuns());
        Main.overview.hide();
        await sleep(600);
        Main.extensionManager.enableExtension('lumen@local');
        this._check('works again after re-enabling',
            await this._waitFor(() => helperRuns() === x11));
        await swipe(3, 0, -9);
        this._check('swipes work again', Main.overview.visible);
        Main.overview.hide();
        await sleep(600);

        launcher.close();
        const windows = global.get_window_actors().length;
        Main.extensionManager.openExtensionPrefs('lumen@local', '', {});
        await this._waitFor(() => global.get_window_actors().length > windows, 100);
        await sleep(1500);
        global.display.focus_window?.maximize(3);
        await sleep(800);
        this._pointer.notify_absolute_motion(GLib.get_monotonic_time(), 830, 500);
        for (let i = 0; i < 20; i++) {
            this._pointer.notify_discrete_scroll(GLib.get_monotonic_time(),
                Clutter.ScrollDirection.DOWN, Clutter.ScrollSource.WHEEL);
            await sleep(30);
        }
        await sleep(500);
        await this._screenshot('preferences');
    }

    async _runClipboard(extension) {
        const {KEY_Super_L: Super_L, KEY_Control_L: Control_L, KEY_space: space,
            KEY_Escape: Escape, KEY_Down: Down, KEY_Return: Return, KEY_Delete: Delete,
            KEY_a: a, KEY_c: c, KEY_j: j, KEY_k: k, KEY_l: l, KEY_p: p, KEY_v: v} = Clutter;
        let launcher = extension.stateObj._launcher;
        const history = () => extension.stateObj._clipboard.history.entries.map(entry => entry.text);
        const titles = () => launcher._rows().filter(row => !row.item.isAction)
            .map(row => row.item.title);
        const selected = () => launcher._selected?.item.title;
        const read = path => GLib.file_test(path, GLib.FileTest.EXISTS)
            ? new TextDecoder().decode(GLib.file_get_contents(path)[1]) : null;
        const entryText = () => read(`${OUT}/entry.txt`);
        const copy = async text => {
            St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
            await sleep(150);
        };
        const open = async () => {
            await this._press(Super_L, v);
            await sleep(300);
        };
        const focused = title => this._waitFor(
            () => global.display.focus_window?.get_title()?.includes(title), 80);

        await open();
        this._check('Super+V opens the clipboard', launcher.isOpen &&
            launcher._engine === launcher._engines.clipboard);
        this._check('an empty history says so and selects nothing',
            launcher._empty.visible && launcher._selected === null, selected());
        await this._press(Control_L, space);
        await sleep(200);
        this._check('Ctrl+Space switches to search', launcher.isOpen &&
            launcher._engine === launcher._engines.search && launcher._rows().length === 0,
            `open ${launcher.isOpen}, "${launcher._entry.get_text()}", ${launcher._engine.hint}`);
        await this._press(Escape);
        await sleep(200);

        // The history as a real program sees it.
        GLib.spawn_async(null, ['gjs', '-m', `${this.path}/entry.js`], null,
            GLib.SpawnFlags.SEARCH_PATH, null);
        this._check('test window opens', await focused('Lumen test entry'));
        await sleep(500);
        await this._type('typed');
        await this._press(Control_L, a);
        await this._press(Control_L, c);
        this._check('records a copy made in an app',
            await this._waitFor(() => history()[0] === 'typed'), history().join('|'));
        await this._press(Control_L, k);
        await sleep(500);
        this._check('skips a copy marked as a password', !history().includes('hunter2'));
        this._check('that copy still reached the clipboard',
            await this._clipboardText() === 'hunter2');
        await this._press(Control_L, l);
        await sleep(700);
        this._check('skips a very large copy', history().length === 1, `${history().length}`);

        await copy('first line\nsecond line');
        await copy('https://example.org/a-long-address');
        await copy('three');
        await copy('typed');
        await open();
        this._check('newest first, without duplicates',
            titles().join('|') === 'typed|three|https://example.org/a-long-address|first line',
            titles().join('|'));

        await this._press(Down);
        await this._press(Control_L, p);
        this._check('Ctrl+P pins and keeps the selection',
            titles()[0] === 'three' && selected() === 'three', titles().join('|'));
        await this._screenshot('clipboard');
        const pinnedFile = `${GLib.get_user_data_dir()}/lumen/pinned.json`;
        const mode = Gio.File.new_for_path(pinnedFile)
            .query_info('unix::mode', Gio.FileQueryInfoFlags.NONE, null)
            .get_attribute_uint32('unix::mode') & 0o777;
        this._check('only pins are saved, in a private file',
            read(pinnedFile) === '["three"]' && mode === 0o600,
            `${read(pinnedFile)} ${mode.toString(8)}`);

        await this._press(Down);
        await this._press(Delete);
        this._check('Delete removes the entry and selects the next', !history().includes('typed') &&
            selected() === 'https://example.org/a-long-address', selected());
        await this._type('LINE sec');
        this._check('typing filters', titles().join('|') === 'first line', titles().join('|'));
        await this._press(Escape);
        await sleep(200);

        await this._press(Control_L, space);
        await sleep(200);
        await this._type('example.org');
        await sleep(1200);
        this._check('copies stay out of the normal search',
            !launcher._rows().some(row => row.item.title.includes('a-long-address')));
        await this._press(Escape);
        await sleep(300);

        this._check('focus returns to the app', await focused('Lumen test entry'));
        await this._press(Control_L, a);
        await open();
        await this._type('example');
        await this._press(Return);
        this._check('Enter pastes into the app',
            await this._waitFor(() => entryText() === 'https://example.org/a-long-address'),
            entryText());

        const images = () => extension.stateObj._clipboard.history.entries
            .filter(entry => entry.image);
        await this._press(Control_L, j);
        this._check('records an image', await this._waitFor(() => images().length === 1));
        await copy('after the image');
        await open();
        await this._type('image 320');
        await sleep(500);
        this._check('images can be searched by size', titles()[0] === 'Image 320 × 200',
            titles().join('|'));
        await this._screenshot('image');
        const imageFiles = () => {
            const folder = `${GLib.get_user_data_dir()}/lumen/images`;
            return [...Gio.File.new_for_path(folder).enumerate_children(
                'standard::name,unix::mode', Gio.FileQueryInfoFlags.NONE, null)]
                .map(info => info.get_attribute_uint32('unix::mode') & 0o777);
        };
        await this._press(Control_L, p);
        this._check('a pinned image is saved in a private file',
            imageFiles().join() === `${0o600}`, imageFiles().join());
        await this._press(Return);
        this._check('Enter pastes an image', await this._waitFor(
            () => read(`${OUT}/image.txt`) === '320x200'), read(`${OUT}/image.txt`));
        Main.extensionManager.disableExtension('lumen@local');
        await sleep(300);
        Main.extensionManager.enableExtension('lumen@local');
        await sleep(300);
        launcher = extension.stateObj._launcher;
        this._check('a pinned image is loaded again', images().length === 1 &&
            images()[0].image.width === 320, `${images().length}`);
        extension.stateObj._clipboard.togglePin(images()[0].id);
        this._check('unpinning deletes its file', imageFiles().length === 0);
        extension.stateObj._clipboard.remove(images()[0].id);
        extension.stateObj._settings.set_boolean('clipboard-images', false);
        await this._press(Control_L, j);
        await sleep(500);
        this._check('images can be turned off', images().length === 0);
        await copy('text beside it');

        // A terminal pastes with another shortcut.
        await copy(`touch '${OUT}/terminal-paste'`);
        GLib.spawn_command_line_async('gnome-terminal --title=LumenTerminal');
        const terminal = await this._waitFor(() =>
            global.display.focus_window?.get_wm_class()?.toLowerCase().includes('terminal'), 100);
        await sleep(1500);
        await open();
        await this._press(Return);
        await sleep(800);
        await this._screenshot('terminal');
        await this._press(Return);
        this._check('Enter pastes into a terminal', terminal && await this._waitFor(() =>
            GLib.file_test(`${OUT}/terminal-paste`, GLib.FileTest.EXISTS)), `opened ${terminal}`);

        await open();
        await this._type('pause');
        await this._press(Return);
        await copy('while paused');
        this._check('pausing stops recording', !history().includes('while paused'));
        extension.stateObj._clipboard.togglePaused();

        // The lock screen turns extensions off and on again.
        const before = history().join('|');
        Main.sessionMode.pushMode('unlock-dialog');
        await sleep(300);
        const offWhileLocked = !extension.stateObj._clipboard;
        Main.sessionMode.popMode('unlock-dialog');
        await this._waitFor(() => extension.stateObj._clipboard);
        launcher = extension.stateObj._launcher;
        this._check('history survives locking the screen',
            offWhileLocked && history().join('|') === before, history().join('|'));

        const early = await open().then(() => launcher.isOpen);
        launcher.close();
        await sleep(1500);
        launcher = extension.stateObj._launcher;
        await open();
        this._check('Super+V works after unlocking', launcher.isOpen,
            `early ${early}, mode ${Main.actionMode}, focus ${global.display.focus_window?.get_title()}`);
        await this._type('clear');
        await this._screenshot('clear');
        await this._press(Return);
        await sleep(200);
        this._check('Clear all keeps pins', history().join('|') === 'three', history().join('|'));

        // More pins than fit: the preselected newest copy must still be in view.
        for (let i = 0; i < 20; i++) {
            await copy(`pin ${i}`);
            extension.stateObj._clipboard.togglePin(
                extension.stateObj._clipboard.history.entries[0].id);
        }
        await copy('newest');
        await open();
        await sleep(400);
        const [, rowTop] = launcher._selected.actor.get_transformed_position();
        const [, listTop] = launcher._scroll.get_transformed_position();
        this._check('the newest copy is selected and in view', selected() === 'newest' &&
            rowTop >= listTop &&
            rowTop + launcher._selected.actor.height <= listTop + launcher._scroll.height,
            `${selected()} row ${rowTop} list ${listTop}+${launcher._scroll.height}`);
        await this._screenshot('many-pins');
        await this._press(Escape);
        extension.stateObj._clipboard.history.entries
            .filter(entry => entry.text.startsWith('pin '))
            .forEach(entry => extension.stateObj._clipboard.remove(entry.id));

        await copy('forgotten');
        Main.extensionManager.disableExtension('lumen@local');
        await sleep(400);
        Main.extensionManager.enableExtension('lumen@local');
        await sleep(400);
        launcher = extension.stateObj._launcher;
        this._check('turning Lumen off forgets all but pins',
            history().join('|') === 'three', history().join('|'));

        extension.stateObj._settings.set_boolean('clipboard-history', false);
        await sleep(200);
        await open();
        this._check('the setting turns the feature off',
            !launcher.isOpen && !extension.stateObj._clipboard);
        await this._press(Control_L, space);
        await sleep(200);
        this._check('search works without it', launcher.isOpen);
    }
}

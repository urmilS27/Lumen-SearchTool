// SPDX-License-Identifier: GPL-2.0-or-later
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const OUT = GLib.getenv('LUMEN_TEST_OUT');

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

    async _run() {
        const {Control_L, space, Escape, Down, Up, Return} = Object.fromEntries(
            ['Control_L', 'space', 'Escape', 'Down', 'Up', 'Return']
                .map(name => [name, Clutter[`KEY_${name}`]]));
        this._keyboard = Clutter.get_default_backend().get_default_seat()
            .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        this._pointer = Clutter.get_default_backend().get_default_seat()
            .create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
        await sleep(3000);
        if (Main.overview.visible) {
            Main.overview.hide();
            await sleep(1000);
        }

        const extension = Main.extensionManager.lookup('lumen@local');
        this._check('extension is active', extension?.state === 1,
            `state ${extension?.state} ${extension?.error}`);
        const launcher = extension.stateObj._launcher;
        const titles = () => launcher._rows().map(row => row.item.title);
        const selected = () => launcher._selected?.item.title;

        await this._press(Control_L, space);
        await sleep(300);
        this._check('shortcut opens it', launcher.isOpen);
        await this._screenshot('1-empty');

        await this._type('sett');
        await sleep(1500);
        this._check('best name match is first and selected',
            titles()[0] === 'Settings' && selected() === 'Settings', titles().join(', '));
        await this._screenshot('2-apps');

        const second = launcher._rows()[1]?.key;
        await this._press(Down);
        this._check('Down moves the selection', launcher._selected?.key === second);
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
        const clipboard = await new Promise(resolve =>
            St.Clipboard.get_default().get_text(St.ClipboardType.CLIPBOARD,
                (_clipboard, text) => resolve(text)));
        this._check('Enter copies the answer and closes', clipboard === '36' && !launcher.isOpen,
            clipboard);

        await this._press(Control_L, space);
        await sleep(200);
        await this._type('zzqqxx');
        await sleep(2500);
        this._check('says when nothing matches', launcher._empty.visible, titles().join(', '));
        await this._screenshot('5-none');
        await this._press(Control_L, space);
        await sleep(200);
        this._check('shortcut closes it', !launcher.isOpen);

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
        const clicked = await new Promise(resolve =>
            St.Clipboard.get_default().get_text(St.ClipboardType.CLIPBOARD,
                (_clipboard, text) => resolve(text)));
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
            Main.layoutManager.modalDialogGroup.get_n_children() === children - 1 &&
            Main.actionMode === Shell.ActionMode.NORMAL, `mode ${Main.actionMode}`);
        Main.extensionManager.enableExtension('lumen@local');
        await sleep(500);
        await this._press(Control_L, space);
        await sleep(300);
        this._check('works again after re-enabling',
            Main.extensionManager.lookup('lumen@local').stateObj._launcher.isOpen);
    }
}

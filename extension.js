// SPDX-License-Identifier: GPL-2.0-or-later
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {AppWindows} from './src/appWindows.js';
import {Clipboard} from './src/clipboard.js';
import {Gestures} from './src/gestures.js';
import {Launcher} from './src/launcher.js';

const LAUNCHER_SHORTCUT = 'toggle-launcher';
const CLIPBOARD_SHORTCUT = 'toggle-clipboard';
const CLIPBOARD_ENABLED = 'clipboard-history';

// GNOME turns extensions off while the screen is locked. The history waits here meanwhile.
let historyWhileLocked = null;

export default class LumenExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._launcher = new Launcher(this._settings);
        this._appWindows = new AppWindows();
        this._bind(LAUNCHER_SHORTCUT, () => this._toggle('search'));

        this._settings.connectObject(
            `changed::${CLIPBOARD_ENABLED}`, () => this._syncClipboard(), this);
        this._syncClipboard();
        historyWhileLocked = null;

        this._gestures = new Gestures(this._settings, this.path, this._launcher, this._appWindows);
    }

    _toggle(mode) {
        this._appWindows.close();
        this._launcher.toggle(mode);
    }

    _bind(shortcut, handler) {
        // X11 can deliver one key press twice, which would open and close the launcher at once.
        // Both deliveries carry the time of the press.
        let lastPress = 0;
        // POPUP is the mode while the launcher is open, so the same shortcut closes it.
        Main.wm.addKeybinding(shortcut, this._settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.POPUP,
            () => {
                const time = global.get_current_time();
                if (time !== 0 && time === lastPress)
                    return;
                lastPress = time;
                handler();
            });
    }

    _syncClipboard() {
        const enabled = this._settings.get_boolean(CLIPBOARD_ENABLED);
        if (enabled && !this._clipboard) {
            this._clipboard = new Clipboard(this._settings, historyWhileLocked);
            this._launcher.setClipboard(this._clipboard);
            this._bind(CLIPBOARD_SHORTCUT, () => this._toggle('clipboard'));
        } else if (!enabled && this._clipboard) {
            this._removeClipboard();
        }
    }

    _removeClipboard() {
        Main.wm.removeKeybinding(CLIPBOARD_SHORTCUT);
        this._launcher.setClipboard(null);
        this._clipboard.destroy();
        this._clipboard = null;
    }

    disable() {
        this._gestures.destroy();
        this._gestures = null;
        Main.wm.removeKeybinding(LAUNCHER_SHORTCUT);
        this._settings.disconnectObject(this);
        if (this._clipboard) {
            if (Main.sessionMode.isLocked)
                historyWhileLocked = this._clipboard.history;
            this._removeClipboard();
        }
        this._appWindows.destroy();
        this._appWindows = null;
        this._launcher.destroy();
        this._launcher = null;
        this._settings = null;
    }
}

// SPDX-License-Identifier: GPL-2.0-or-later
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {Launcher} from './src/launcher.js';

const SHORTCUT = 'toggle-launcher';

export default class LumenExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._launcher = new Launcher(this._settings);

        // POPUP is the mode while the launcher is open, so the same shortcut closes it.
        Main.wm.addKeybinding(SHORTCUT, this._settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.POPUP,
            () => this._launcher.toggle());
    }

    disable() {
        Main.wm.removeKeybinding(SHORTCUT);
        this._launcher.destroy();
        this._launcher = null;
        this._settings = null;
    }
}

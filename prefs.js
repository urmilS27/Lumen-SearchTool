// SPDX-License-Identifier: GPL-2.0-or-later
import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const GESTURE_ACTIONS = [
    ['none', 'Nothing'],
    ['launcher', 'Open Lumen'],
    ['clipboard', 'Open the clipboard history'],
    ['app-windows', "Show this app's windows"],
    ['desktop', 'Show the desktop'],
    ['overview', 'Show all windows'],
    ['next-window', 'Next window'],
    ['previous-window', 'Previous window'],
];

export default class LumenPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage();
        window.add(page);

        const general = new Adw.PreferencesGroup({title: 'Launcher'});
        page.add(general);
        general.add(this._shortcutRow(window, settings, 'toggle-launcher', 'Shortcut'));
        general.add(this._numberRow(settings, 'width', 'Width', 480, 1000, 20));
        general.add(this._numberRow(settings, 'rows-per-section', 'Results per source', 1, 10, 1));

        const sources = new Adw.PreferencesGroup({
            title: 'Sources',
            description: 'Applications and the calculator are always on. ' +
                'Choose individual providers in Settings, under Search.',
        });
        page.add(sources);
        sources.add(this._switchRow(settings, 'search-windows', 'Open windows'));
        sources.add(this._switchRow(settings, 'search-providers', 'GNOME search providers'));

        const clipboard = new Adw.PreferencesGroup({
            title: 'Clipboard history',
            description: 'Keeps your last 50 copies until you log out. ' +
                'Pinned items are saved, unencrypted, in files only your account can read. ' +
                'Passwords copied from a browser may be recorded.',
        });
        page.add(clipboard);
        clipboard.add(this._switchRow(settings, 'clipboard-history', 'Keep a history'));
        clipboard.add(this._switchRow(settings, 'clipboard-images', 'Include images'));
        clipboard.add(this._switchRow(settings, 'clipboard-paused', 'Pause recording'));
        clipboard.add(this._shortcutRow(window, settings, 'toggle-clipboard', 'Shortcut'));

        const gestures = new Adw.PreferencesGroup({
            title: 'Touchpad gestures',
            description: 'Repeat a gesture to undo it. On Wayland, GNOME always handles ' +
                'three-finger swipes up and sideways itself.',
        });
        page.add(gestures);
        const threeFingers = this._switchRow(settings, 'gesture-three-fingers',
            'Three-finger swipes on X11');
        threeFingers.subtitle = 'Up shows all windows, left and right switch workspace. ' +
            'Three fingers down needs this too.';
        gestures.add(threeFingers);
        gestures.add(this._gestureRow(settings, 'gesture-swipe-down-3', 'Three fingers down'));
        gestures.add(this._gestureRow(settings, 'gesture-swipe-up-4', 'Four fingers up'));
        gestures.add(this._gestureRow(settings, 'gesture-swipe-down-4', 'Four fingers down'));
        gestures.add(this._gestureRow(settings, 'gesture-swipe-left-4', 'Four fingers left'));
        gestures.add(this._gestureRow(settings, 'gesture-swipe-right-4', 'Four fingers right'));
        gestures.add(this._gestureRow(settings, 'gesture-pinch-in-4',
            'Four-finger pinch (Wayland only)'));
    }

    _gestureRow(settings, key, title) {
        const row = new Adw.ComboRow({
            title,
            model: Gtk.StringList.new(GESTURE_ACTIONS.map(([, label]) => label)),
        });
        const refresh = () => {
            row.selected = GESTURE_ACTIONS.findIndex(([id]) => id === settings.get_string(key));
        };
        refresh();
        settings.connect(`changed::${key}`, refresh);
        row.connect('notify::selected', () => {
            const [id] = GESTURE_ACTIONS[row.selected];
            if (id !== settings.get_string(key))
                settings.set_string(key, id);
        });
        return row;
    }

    _numberRow(settings, key, title, lower, upper, step) {
        const row = new Adw.SpinRow({
            title,
            adjustment: new Gtk.Adjustment({lower, upper, step_increment: step}),
        });
        settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
        return row;
    }

    _switchRow(settings, key, title) {
        const row = new Adw.SwitchRow({title});
        settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
        return row;
    }

    _shortcutRow(window, settings, key, title) {
        const row = new Adw.ActionRow({title, activatable: true});
        const label = new Gtk.ShortcutLabel({valign: Gtk.Align.CENTER, disabled_text: 'Not set'});
        row.add_suffix(label);

        const refresh = () => {
            label.accelerator = settings.get_strv(key)[0] ?? '';
        };
        settings.connect(`changed::${key}`, refresh);
        refresh();

        row.connect('activated', () => this._captureShortcut(window, settings, key));
        return row;
    }

    _captureShortcut(parent, settings, key) {
        const dialog = new Adw.Window({
            transient_for: parent,
            modal: true,
            default_width: 380,
            default_height: 200,
            title: 'Set shortcut',
            content: new Adw.StatusPage({
                title: 'Press the new shortcut',
                description: 'Use Ctrl, Alt or Super with another key. Escape cancels.',
            }),
        });

        const keys = new Gtk.EventControllerKey();
        keys.connect('key-pressed', (_controller, keyval, _keycode, state) => {
            const mask = state & Gtk.accelerator_get_default_mod_mask();
            if (keyval === Gdk.KEY_Escape && mask === 0) {
                dialog.close();
            } else if ((mask & ~Gdk.ModifierType.SHIFT_MASK) !== 0 &&
                       Gtk.accelerator_valid(keyval, mask)) {
                settings.set_strv(key, [Gtk.accelerator_name(keyval, mask)]);
                dialog.close();
            }
            return Gdk.EVENT_STOP;
        });
        dialog.add_controller(keys);
        dialog.present();
    }
}

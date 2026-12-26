// SPDX-License-Identifier: GPL-2.0-or-later
// A window to copy from and paste into. It writes its text to $LUMEN_TEST_OUT/entry.txt.
// Ctrl+K copies a text marked as a password, as KeePassXC does; Ctrl+L copies a very large one.
import Gdk from 'gi://Gdk?version=4.0';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

const bytes = text => new GLib.Bytes(new TextEncoder().encode(text));
const provider = (type, text) => Gdk.ContentProvider.new_for_bytes(type, bytes(text));

Gtk.init();
const entry = new Gtk.Entry({text: ''});
entry.connect('changed', () =>
    GLib.file_set_contents(`${GLib.getenv('LUMEN_TEST_OUT')}/entry.txt`, entry.text));

const window = new Gtk.Window({title: 'Lumen test entry', default_width: 500, child: entry});
const keys = new Gtk.EventControllerKey({propagation_phase: Gtk.PropagationPhase.CAPTURE});
keys.connect('key-pressed', (_controller, key, _code, state) => {
    if (!(state & Gdk.ModifierType.CONTROL_MASK))
        return false;
    const clipboard = window.get_clipboard();
    if (key === Gdk.KEY_k) {
        clipboard.set_content(Gdk.ContentProvider.new_union([
            provider('text/plain;charset=utf-8', 'hunter2'),
            provider('x-kde-passwordManagerHint', 'secret'),
        ]));
    } else if (key === Gdk.KEY_l) {
        clipboard.set_content(provider('text/plain;charset=utf-8', 'x'.repeat(300 * 1024)));
    } else {
        return false;
    }
    return true;
});
window.add_controller(keys);
window.present();
new GLib.MainLoop(null, false).run();

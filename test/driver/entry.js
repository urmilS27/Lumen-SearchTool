// SPDX-License-Identifier: GPL-2.0-or-later
// A window to copy from and paste into. It writes its text to $LUMEN_TEST_OUT/entry.txt.
// Ctrl+K copies a text marked as a password, as KeePassXC does; Ctrl+L copies a very large one.
// Ctrl+J copies an image. The size of a pasted image goes to image.txt.
import Gdk from 'gi://Gdk?version=4.0';
import GdkPixbuf from 'gi://GdkPixbuf';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

const bytes = text => new GLib.Bytes(new TextEncoder().encode(text));
const provider = (type, text) => Gdk.ContentProvider.new_for_bytes(type, bytes(text));

function createImage() {
    const pixbuf = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, false, 8, 320, 200);
    pixbuf.fill(0x3584e4ff);
    pixbuf.new_subpixbuf(40, 40, 120, 120).fill(0xf6d32dff);
    const [, data] = pixbuf.save_to_bufferv('png', [], []);
    return new GLib.Bytes(data);
}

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
    } else if (key === Gdk.KEY_j) {
        clipboard.set_content(Gdk.ContentProvider.new_for_bytes('image/png', createImage()));
    } else if (key === Gdk.KEY_v && clipboard.get_formats().contain_mime_type('image/png')) {
        clipboard.read_texture_async(null, (_clipboard, result) => {
            const texture = clipboard.read_texture_finish(result);
            GLib.file_set_contents(`${GLib.getenv('LUMEN_TEST_OUT')}/image.txt`,
                `${texture.width}x${texture.height}`);
        });
    } else {
        return false;
    }
    return true;
});
window.add_controller(keys);
window.present();
new GLib.MainLoop(null, false).run();

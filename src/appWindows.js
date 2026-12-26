// SPDX-License-Identifier: GPL-2.0-or-later
import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {arrange} from './grid.js';

const MARGIN = 48;
const GAP = 48;
const TITLE_SPACE = 10;
const OPEN_MS = 200;
const CLOSE_MS = 100;

/** The windows of the app in use, side by side. Choosing one activates it. */
export class AppWindows {
    constructor() {
        this._grab = null;
        this._items = [];
        this._selected = 0;
        this._columns = 1;

        this._overlay = new St.Widget({
            style_class: 'lumen-windows',
            reactive: true,
            can_focus: true,
            visible: false,
            clip_to_allocation: true,
        });
        this._overlay.connect('button-release-event', () => {
            this.close();
            return Clutter.EVENT_STOP;
        });
        this._overlay.connect('key-press-event', (_actor, event) => this._onKeyPress(event));
        Main.layoutManager.modalDialogGroup.add_child(this._overlay);
    }

    /** Covers the monitor while the view is open. */
    get actor() {
        return this._overlay;
    }

    get isOpen() {
        return this._grab !== null;
    }

    toggle() {
        if (this.isOpen)
            this.close();
        else
            this.open();
    }

    /** The windows of the app used last on this workspace, that one first in `recent`. */
    _findWindows() {
        const workspace = global.workspace_manager.get_active_workspace();
        const all = global.display.get_tab_list(Meta.TabList.NORMAL, workspace);
        const [recent] = all;
        if (!recent)
            return {windows: [], recent: null};
        const tracker = Shell.WindowTracker.get_default();
        const app = tracker.get_window_app(recent);
        // Without a desktop file, GNOME treats each window as its own app.
        const isSame = !app || app.is_window_backed()
            ? window => window.get_wm_class() === recent.get_wm_class()
            : window => tracker.get_window_app(window) === app;
        const windows = all.filter(window => window === recent || isSame(window))
            .sort((a, b) => a.get_stable_sequence() - b.get_stable_sequence());
        return {windows, recent};
    }

    open() {
        if (this.isOpen || Main.actionMode !== Shell.ActionMode.NORMAL)
            return;
        const {windows, recent} = this._findWindows();
        if (!windows.length)
            return;

        this._overlay.remove_all_transitions();
        this._overlay.destroy_all_children();
        const monitor = Main.layoutManager.monitors[recent.get_monitor()] ??
            Main.layoutManager.primaryMonitor;
        this._overlay.set_position(monitor.x, monitor.y);
        this._overlay.set_size(monitor.width, monitor.height);
        this._overlay.opacity = 255;
        this._overlay.show();

        const grab = Main.pushModal(this._overlay, {actionMode: Shell.ActionMode.POPUP});
        // Another program can hold the keyboard. Without it the view would be stuck open.
        if (!(grab.get_seat_state() & Clutter.GrabState.KEYBOARD)) {
            Main.popModal(grab);
            this._overlay.hide();
            return;
        }
        this._grab = grab;
        this._overlay.grab_key_focus();

        this._addWindows(windows, monitor);
        this._select(windows.indexOf(recent));
        Main.layoutManager.connectObject('monitors-changed', () => this.close(), this);
        windows.forEach(window =>
            window.connectObject('unmanaging', () => this.close(), this));
    }

    _addWindows(windows, monitor) {
        const {scaleFactor} = St.ThemeContext.get_for_stage(global.stage);
        const margin = MARGIN * scaleFactor;
        const frames = windows.map(window => window.get_frame_rect());
        const {columns, places} = arrange(frames,
            {width: monitor.width - 2 * margin, height: monitor.height - 2 * margin},
            GAP * scaleFactor);
        this._columns = columns;

        this._items = windows.map((window, index) => {
            const frame = frames[index];
            const place = places[index];
            const scale = place.width / frame.width;
            const x = margin + place.x;
            const y = margin + place.y;

            const button = new St.Button({
                style_class: 'lumen-window',
                accessible_name: window.get_title() ?? '',
                x, y, width: place.width, height: place.height,
            });
            const source = window.get_compositor_private();
            const buffer = window.get_buffer_rect();
            const content = new Clutter.Actor();
            // The buffer includes the shadow around the frame.
            content.add_child(new Clutter.Clone({
                source,
                x: (buffer.x - frame.x) * scale,
                y: (buffer.y - frame.y) * scale,
                width: buffer.width * scale,
                height: buffer.height * scale,
            }));
            button.set_child(content);
            button.connect('clicked', () => this._activate(window));
            button.connect('motion-event', () => {
                this._select(index);
                return Clutter.EVENT_PROPAGATE;
            });

            const label = new St.Label({
                style_class: 'lumen-window-title',
                text: window.get_title() ?? '',
                x_align: Clutter.ActorAlign.CENTER,
            });
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            const title = new St.Bin({
                child: label,
                x, y: y + place.height + TITLE_SPACE * scaleFactor, width: place.width,
            });
            this._overlay.add_child(button);
            this._overlay.add_child(title);

            // Each window moves from where it is, so it is clear which one is which.
            title.opacity = 0;
            title.ease({opacity: 255, duration: OPEN_MS,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD});
            if (window.minimized) {
                button.opacity = 0;
            } else {
                button.set({
                    translation_x: frame.x - monitor.x - x,
                    translation_y: frame.y - monitor.y - y,
                    scale_x: 1 / scale,
                    scale_y: 1 / scale,
                });
            }
            button.ease({
                opacity: 255, translation_x: 0, translation_y: 0, scale_x: 1, scale_y: 1,
                duration: OPEN_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
            return {window, button};
        });
    }

    _select(index) {
        this._items[this._selected]?.button.remove_style_pseudo_class('selected');
        this._selected = index;
        this._items[index]?.button.add_style_pseudo_class('selected');
    }

    _onKeyPress(event) {
        const count = this._items.length;
        const move = step => {
            const next = this._selected + step;
            if (next >= 0 && next < count)
                this._select(next);
        };
        switch (event.get_key_symbol()) {
        case Clutter.KEY_Escape:
            this.close();
            break;
        case Clutter.KEY_Return:
        case Clutter.KEY_KP_Enter:
        case Clutter.KEY_space:
            this._activate(this._items[this._selected].window);
            break;
        case Clutter.KEY_Left:
            move(-1);
            break;
        case Clutter.KEY_Right:
            move(1);
            break;
        case Clutter.KEY_Up:
            move(-this._columns);
            break;
        case Clutter.KEY_Down:
            move(this._columns);
            break;
        case Clutter.KEY_Tab:
            this._select((this._selected + 1) % count);
            break;
        case Clutter.KEY_ISO_Left_Tab:
            this._select((this._selected - 1 + count) % count);
            break;
        default:
            return Clutter.EVENT_PROPAGATE;
        }
        return Clutter.EVENT_STOP;
    }

    _activate(window) {
        this.close();
        Main.activateWindow(window, global.display.get_current_time_roundtrip());
    }

    close() {
        if (!this.isOpen)
            return;
        Main.layoutManager.disconnectObject(this);
        this._items.forEach(({window}) => window.disconnectObject(this));
        this._items = [];
        const grab = this._grab;
        this._grab = null;
        Main.popModal(grab);
        this._overlay.ease({
            opacity: 0,
            duration: CLOSE_MS,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => {
                this._overlay.hide();
                this._overlay.destroy_all_children();
            },
        });
    }

    destroy() {
        this.close();
        this._overlay.destroy();
    }
}

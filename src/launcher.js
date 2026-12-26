// SPDX-License-Identifier: GPL-2.0-or-later
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {ensureActorVisibleInScrollView} from 'resource:///org/gnome/shell/misc/animationUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {ClipboardSearch} from './clipboard.js';
import {Engine} from './engine.js';

const ICON_SIZE = 32;
const TOP_OFFSET = 0.2;
const MAX_HEIGHT = 0.6;
const OPEN_MS = 110;
const CLOSE_MS = 80;

/** The launcher window. It owns every actor it shows and changes nothing in the overview. */
export class Launcher {
    constructor(settings) {
        this._settings = settings;
        // What the launcher searches in each mode. Both have the same methods.
        this._engines = {search: this._createEngine(Engine, settings)};
        this._engine = this._engines.search;
        this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});

        this._grab = null;
        this._sections = new Map();
        this._selected = null;
        this._generation = 0;
        this._activateWhenReady = null;
        this._startWindow = null;

        this._build();
    }

    _createEngine(EngineClass, subject) {
        return new EngineClass(subject,
            (...results) => this._showSection(...results),
            () => this._onSearchFinished());
    }

    /** @param {Clipboard|null} clipboard - null when clipboard history is off */
    setClipboard(clipboard) {
        if (this._engine === this._engines.clipboard)
            this.close();
        this._engines.clipboard = clipboard && this._createEngine(ClipboardSearch, clipboard);
    }

    /** Covers the monitor while the launcher is open. */
    get actor() {
        return this._overlay;
    }

    /** The gesture action that leads to what is shown. */
    get mode() {
        return this._engine === this._engines.search ? 'launcher' : 'clipboard';
    }

    get isOpen() {
        return this._grab !== null;
    }

    _build() {
        this._overlay = new St.Widget({
            reactive: true,
            visible: false,
            layout_manager: new Clutter.BinLayout(),
        });
        this._overlay.connect('button-press-event', (_actor, event) => {
            const target = global.stage.get_event_actor(event);
            if (this._panel.contains(target))
                return Clutter.EVENT_PROPAGATE;
            this.close();
            return Clutter.EVENT_STOP;
        });

        this._panel = new St.BoxLayout({
            style_class: 'lumen-panel',
            vertical: true,
            reactive: true,
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.START,
        });
        this._overlay.add_child(this._panel);

        this._entry = new St.Entry({
            style_class: 'lumen-entry',
            can_focus: true,
            x_expand: true,
            primary_icon: new St.Icon({
                style_class: 'lumen-entry-icon', icon_name: 'edit-find-symbolic',
            }),
        });
        this._entry.clutter_text.connect('text-changed', () => this._onTextChanged());
        this._entry.clutter_text.connect('key-press-event',
            (_actor, event) => this._onKeyPress(event));
        this._panel.add_child(this._entry);

        this._empty = new St.Label({style_class: 'lumen-empty', visible: false});
        this._panel.add_child(this._empty);

        this._list = new St.BoxLayout({style_class: 'lumen-list', vertical: true, x_expand: true});
        this._scroll = new St.ScrollView({
            style_class: 'lumen-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            overlay_scrollbars: true,
            visible: false,
            child: this._list,
        });
        this._panel.add_child(this._scroll);

        this._keys = new St.Label({style_class: 'lumen-keys'});
        this._panel.add_child(this._keys);

        Main.layoutManager.modalDialogGroup.add_child(this._overlay);
    }

    /** @param {string} mode - 'search' or 'clipboard' */
    toggle(mode) {
        const engine = this._engines[mode];
        // There is no clipboard mode while the history is off.
        if (!engine)
            return;
        if (this.isOpen && this._engine === engine) {
            this.close();
        } else if (this.isOpen) {
            this._engine.cancel();
            this._engine = engine;
            this._reset();
            this._search();
        } else if (Main.actionMode === Shell.ActionMode.NORMAL) {
            this._engine = engine;
            this.open();
        }
    }

    open() {
        if (this.isOpen)
            return;

        // Taking the keyboard can clear the focus, so note where a paste should go first.
        this._startWindow = global.display.focus_window;

        this._overlay.remove_all_transitions();
        this._panel.remove_all_transitions();
        this._place();
        this._overlay.show();

        const grab = Main.pushModal(this._overlay, {actionMode: Shell.ActionMode.POPUP});
        // Another program can hold the keyboard. Without it the launcher would be stuck open.
        if (!(grab.get_seat_state() & Clutter.GrabState.KEYBOARD)) {
            Main.popModal(grab);
            this._overlay.hide();
            return;
        }
        this._grab = grab;
        this._entry.grab_key_focus();
        this._search();

        Main.layoutManager.connectObject('monitors-changed', () => this.close(), this);

        this._overlay.opacity = 0;
        this._panel.translation_y = -8;
        this._overlay.ease({
            opacity: 255, duration: OPEN_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
        this._panel.ease({
            translation_y: 0, duration: OPEN_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    close() {
        if (!this.isOpen)
            return;

        Main.layoutManager.disconnectObject(this);
        this._engine.cancel();
        this._activateWhenReady = null;

        // Give the keyboard back first, so whatever is activated next can take focus.
        const grab = this._grab;
        this._grab = null;
        Main.popModal(grab);

        this._overlay.ease({
            opacity: 0,
            duration: CLOSE_MS,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => {
                this._overlay.hide();
                this._entry.set_text('');
            },
        });
    }

    _place() {
        const monitor = Main.layoutManager.currentMonitor;
        const {scaleFactor} = St.ThemeContext.get_for_stage(global.stage);
        this._overlay.set_position(monitor.x, monitor.y);
        this._overlay.set_size(monitor.width, monitor.height);

        // CSS lengths are in logical pixels; monitor sizes are not.
        const height = Math.floor(monitor.height / scaleFactor);
        this._panel.style = `width: ${this._settings.get_int('width')}px; ` +
            `margin-top: ${Math.floor(height * TOP_OFFSET)}px;`;
        this._scroll.style = `max-height: ${Math.floor(height * MAX_HEIGHT)}px;`;

        if (this._interface.get_string('color-scheme') === 'prefer-dark')
            this._panel.remove_style_class_name('light');
        else
            this._panel.add_style_class_name('light');

        this._reset();
    }

    _reset() {
        this._entry.set_text('');
        this._entry.hint_text = this._engine.hint;
        this._entry.accessible_name = this._engine.hint;
        this._keys.text = this._engine.keys;
        this._keys.visible = this._engine.keys !== '';
        this._clear();
    }

    _onTextChanged() {
        if (this.isOpen)
            this._search();
    }

    _search() {
        this._generation++;
        this._activateWhenReady = null;
        this._empty.hide();

        const text = this._entry.get_text();
        if (text.trim() || this._engine.searchesEmpty) {
            this._engine.search(text);
        } else {
            this._engine.cancel();
            this._clear();
        }
    }

    _clear() {
        this._selected = null;
        this._sections.clear();
        this._list.destroy_all_children();
        this._scroll.hide();
        this._empty.hide();
    }

    // Sections from the previous query stay until their source answers again, so
    // the list does not flash on each key. _generation tells old rows from new.
    _showSection(id, title, items) {
        const selectedKey = this._selected?.key;
        const keepSelection = this._selected?.generation === this._generation ||
            this._selected?.chosen;

        const old = this._sections.get(id);
        if (old) {
            if (old.rows.includes(this._selected))
                this._selected = null;
            old.box.destroy();
            this._sections.delete(id);
        }

        if (items.length) {
            this._empty.hide();
            const box = new St.BoxLayout({vertical: true, x_expand: true});
            box.add_child(new St.Label({style_class: 'lumen-heading', text: title}));
            const rows = items.map(item => this._createRow(id, item));
            rows.forEach(row => box.add_child(row.actor));
            this._sections.set(id, {box, rows});

            const order = this._engine.order;
            const position = [...this._sections.keys()]
                .filter(other => order.indexOf(other) < order.indexOf(id)).length;
            this._list.insert_child_at_index(box, position);
        }

        const rows = this._rows();
        this._scroll.visible = rows.length > 0;
        const kept = keepSelection ? rows.find(row => row.key === selectedKey) : null;
        this._select(kept ?? this._defaultRow(rows));

        if (this._activateWhenReady && this._selected?.generation === this._generation)
            this._activate(this._selected, this._activateWhenReady.newWindow);
    }

    _onSearchFinished() {
        this._activateWhenReady = null;
        // A source that was not asked this time leaves its old section behind.
        for (const [id, {box, rows}] of this._sections) {
            if (rows[0].generation !== this._generation) {
                if (rows.includes(this._selected))
                    this._selected = null;
                box.destroy();
                this._sections.delete(id);
            }
        }
        const rows = this._rows();
        this._select(this._selected ?? this._defaultRow(rows));
        this._scroll.visible = rows.length > 0;
        this._scrollToSelected();

        const typed = this._entry.get_text().trim() !== '';
        this._empty.text = typed ? 'No results' : this._engine.emptyText;
        this._empty.visible = typed
            ? rows.length === 0
            : rows.every(row => row.item.isAction);
    }

    // An action such as "Clear all" is preselected only when the user typed its name.
    _defaultRow(rows) {
        const typed = this._entry.get_text().trim() !== '';
        return rows.find(row => row.item.isPreferred) ??
            rows.find(row => typed || !row.item.isAction) ?? null;
    }

    _createRow(sourceId, item) {
        const actor = new St.Button({
            style_class: 'lumen-row',
            x_expand: true,
            accessible_name: item.title,
        });
        const content = new St.BoxLayout({style_class: 'lumen-row-content', x_expand: true});
        actor.set_child(content);

        const icon = item.createIcon(ICON_SIZE);
        if (icon) {
            icon.y_align = Clutter.ActorAlign.CENTER;
            content.add_child(icon);
        }

        const labels = new St.BoxLayout({
            vertical: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER,
        });
        const title = new St.Label({style_class: 'lumen-title', text: item.title});
        title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        labels.add_child(title);
        if (item.subtitle) {
            const subtitle = new St.Label({style_class: 'lumen-subtitle', text: item.subtitle});
            subtitle.clutter_text.ellipsize = Pango.EllipsizeMode.MIDDLE;
            labels.add_child(subtitle);
        }
        content.add_child(labels);

        const row = {
            key: `${sourceId}\n${item.id}`,
            generation: this._generation,
            chosen: false,
            item,
            actor,
        };
        actor.connect('clicked', () => this._activate(row, false));
        // Motion, not enter: rows sliding under a still pointer must not take the selection.
        actor.connect('motion-event', () => {
            if (this._selected !== row)
                this._select(row, true);
            return Clutter.EVENT_PROPAGATE;
        });
        return row;
    }

    /** Rows from top to bottom. */
    _rows() {
        const order = this._engine.order;
        return [...this._sections]
            .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
            .flatMap(([, {rows}]) => rows);
    }

    _select(row, chosen = false) {
        const wasChosen = this._selected?.chosen && this._selected.key === row?.key;
        this._selected?.actor.remove_style_pseudo_class('selected');
        this._selected = row;
        if (!row)
            return;
        row.chosen = chosen || wasChosen;
        row.actor.add_style_pseudo_class('selected');
    }

    _move(step) {
        const rows = this._rows();
        if (!rows.length)
            return;
        // With nothing selected, Down starts at the first row and Up at the last.
        const index = this._selected ? rows.indexOf(this._selected) : step > 0 ? -1 : 0;
        this._select(rows[(index + step + rows.length) % rows.length], true);
        this._scrollToSelected();
    }

    _scrollToSelected() {
        const rows = this._rows();
        if (!this._selected)
            return;
        // New rows have no size yet, and scrolling needs one. Asking for it forces the layout.
        this._selected.actor.get_allocation_box();
        if (this._selected === rows[0])
            this._scroll.vadjustment.value = 0;
        else
            ensureActorVisibleInScrollView(this._scroll, this._selected.actor);
    }

    // Changes the selected clipboard entry, then shows the list again.
    _changeEntry(change, selectNext) {
        const row = this._selected;
        if (!row || row.item.isAction)
            return;
        const index = this._rows().indexOf(row);
        change(row.item);
        this._search();
        const rows = this._rows();
        const next = selectNext(rows, index, row.item.id);
        this._select(next && !next.item.isAction ? next : this._defaultRow(rows), true);
        this._scrollToSelected();
    }

    _pinSelected() {
        this._changeEntry(item => this._engine.togglePin(item),
            (rows, _index, id) => rows.find(row => row.item.id === id));
    }

    _removeSelected() {
        this._changeEntry(item => this._engine.remove(item),
            (rows, index) => rows[index]?.item.isAction ? rows[index - 1] : rows[index]);
    }

    _onKeyPress(event) {
        const inClipboard = this._engine === this._engines.clipboard;
        const control = (event.get_state() & Clutter.ModifierType.CONTROL_MASK) !== 0;
        switch (event.get_key_symbol()) {
        case Clutter.KEY_Escape:
            this.close();
            return Clutter.EVENT_STOP;
        case Clutter.KEY_Down:
        case Clutter.KEY_Tab:
            this._move(1);
            return Clutter.EVENT_STOP;
        case Clutter.KEY_Up:
        case Clutter.KEY_ISO_Left_Tab:
            this._move(-1);
            return Clutter.EVENT_STOP;
        case Clutter.KEY_p:
        case Clutter.KEY_P:
            if (!inClipboard || !control)
                return Clutter.EVENT_PROPAGATE;
            this._pinSelected();
            return Clutter.EVENT_STOP;
        case Clutter.KEY_Delete:
        case Clutter.KEY_KP_Delete:
            // In the middle of the text, Delete still edits the text.
            if (!inClipboard || this._entry.clutter_text.cursor_position !== -1 ||
                this._entry.clutter_text.get_selection())
                return Clutter.EVENT_PROPAGATE;
            this._removeSelected();
            return Clutter.EVENT_STOP;
        case Clutter.KEY_Return:
        case Clutter.KEY_KP_Enter:
            // Typing fast then pressing Enter must not open a result of the previous query.
            if (this._selected?.generation === this._generation)
                this._activate(this._selected, control);
            else if (this._entry.get_text().trim())
                this._activateWhenReady = {newWindow: control};
            return Clutter.EVENT_STOP;
        default:
            return Clutter.EVENT_PROPAGATE;
        }
    }

    _activate(row, newWindow) {
        this.close();
        try {
            row.item.activate(newWindow, this._startWindow);
        } catch (error) {
            logError(error, `Lumen: could not open ${row.key}`);
        }
    }

    destroy() {
        this.close();
        this._engines.search.destroy();
        this._overlay.remove_all_transitions();
        this._overlay.destroy();
        this._sections.clear();
        this._selected = null;
        this._startWindow = null;
    }
}

// SPDX-License-Identifier: GPL-2.0-or-later
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Graphene from 'gi://Graphene';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {History} from './history.js';

const HISTORY_LIMIT = 50;
const IMAGE_LIMIT = 10;
const MAX_TEXT_BYTES = 256 * 1024;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
// A small file can unpack to a huge picture, so the size in pixels is limited too.
const MAX_IMAGE_PIXELS = 50_000_000;
const THUMBNAIL_SIZE = 44;
const TITLE_LENGTH = 200;
const TEXT_TYPES = ['text/plain;charset=utf-8', 'UTF8_STRING', 'text/plain', 'STRING'];
// Programs that offer images offer PNG, whatever else they offer.
const IMAGE_TYPE = 'image/png';
// Password managers that follow the KDE convention offer this type beside a secret.
const SECRET_TYPE = 'x-kde-passwordManagerHint';
const TERMINAL_CLASS = /terminal|console|konsole|kitty|alacritty|ghostty|wezterm|ptyxis|tilix|terminator|^foot/i;
const FOCUS_CHECK_MS = 50;
const FOCUS_CHECKS = 20;

const DATA_FOLDER = GLib.build_filenamev([GLib.get_user_data_dir(), 'lumen']);
const PINNED_FILE = GLib.build_filenamev([DATA_FOLDER, 'pinned.json']);
const IMAGE_FOLDER = GLib.build_filenamev([DATA_FOLDER, 'images']);
const IMAGE_NAME = /^[0-9a-f]{64}\.png$/;

/** Reads the size from the start of a PNG file. Returns null when it is not one we can show. */
function parseImage(bytes) {
    const header = bytes.toArray().slice(0, 24);
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (header.length < 24 || signature.some((byte, index) => header[index] !== byte))
        return null;
    const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
    const [width, height] = [view.getUint32(16), view.getUint32(20)];
    if (!width || !height || width * height > MAX_IMAGE_PIXELS)
        return null;
    return {bytes, width, height};
}

function imageName(image) {
    // Kept on the image, because hashing a large one takes a moment.
    image.name ??= `${GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256, image.bytes)}.png`;
    return image.name;
}

function loadImage(name) {
    if (!IMAGE_NAME.test(name))
        return null;
    try {
        const [, data] = GLib.file_get_contents(GLib.build_filenamev([IMAGE_FOLDER, name]));
        return parseImage(new GLib.Bytes(data));
    } catch (error) {
        logError(error, `Lumen: could not read the pinned image ${name}`);
        return null;
    }
}

// pinned.json is a list of texts and {"image": name} objects.
function loadPinned() {
    if (!GLib.file_test(PINNED_FILE, GLib.FileTest.EXISTS))
        return [];
    try {
        const [, bytes] = GLib.file_get_contents(PINNED_FILE);
        const saved = JSON.parse(new TextDecoder().decode(bytes));
        if (!Array.isArray(saved))
            return [];
        return saved
            .map(item => typeof item === 'string' ? item : loadImage(item?.image ?? ''))
            .filter(content => content !== null);
    } catch (error) {
        logError(error, `Lumen: could not read ${PINNED_FILE}`);
        return [];
    }
}

function savePinned(entries) {
    try {
        GLib.mkdir_with_parents(IMAGE_FOLDER, 0o700);
        const names = new Set();
        for (const {image} of entries.filter(entry => entry.image)) {
            const name = imageName(image);
            const path = GLib.build_filenamev([IMAGE_FOLDER, name]);
            names.add(name);
            if (!GLib.file_test(path, GLib.FileTest.EXISTS)) {
                GLib.file_set_contents_full(path, image.bytes.toArray(),
                    GLib.FileSetContentsFlags.CONSISTENT, 0o600);
            }
        }
        const saved = entries.map(({text, image}) => image ? {image: imageName(image)} : text);
        GLib.file_set_contents_full(PINNED_FILE, JSON.stringify(saved),
            GLib.FileSetContentsFlags.CONSISTENT, 0o600);
        removeOtherImages(names);
    } catch (error) {
        logError(error, `Lumen: could not write ${PINNED_FILE}`);
    }
}

/** Deletes the files of images that are no longer pinned. */
function removeOtherImages(names) {
    const folder = Gio.File.new_for_path(IMAGE_FOLDER);
    const files = folder.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
    for (const info of files) {
        const name = info.get_name();
        if (IMAGE_NAME.test(name) && !names.has(name))
            folder.get_child(name).delete(null);
    }
}

/** Pastes into a window by pressing its paste shortcut. */
class Paster {
    constructor() {
        this._keyboard = Clutter.get_default_backend().get_default_seat()
            .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        this._timeoutId = 0;
    }

    /**
     * @param {Meta.Window|null} window - pasted into once it has the focus again
     * @param {boolean} isImage - whether the clipboard holds an image
     */
    pasteInto(window, isImage) {
        this.cancel();
        if (!window)
            return;
        let checks = 0;
        this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FOCUS_CHECK_MS, () => {
            if (global.display.focus_window !== window && ++checks < FOCUS_CHECKS)
                return GLib.SOURCE_CONTINUE;
            this._timeoutId = 0;
            // Never paste into a window the user did not start from.
            if (global.display.focus_window === window)
                this._pressPaste(window, isImage);
            return GLib.SOURCE_REMOVE;
        });
    }

    _pressPaste(window, isImage) {
        // Terminals paste only text. Programs inside them that take images use Ctrl+V.
        const keys = this._isTerminal(window) && !isImage
            ? [Clutter.KEY_Control_L, Clutter.KEY_Shift_L, Clutter.KEY_v]
            : [Clutter.KEY_Control_L, Clutter.KEY_v];
        const press = (key, state) =>
            this._keyboard.notify_keyval(GLib.get_monotonic_time(), key, state);
        keys.forEach(key => press(key, Clutter.KeyState.PRESSED));
        keys.reverse().forEach(key => press(key, Clutter.KeyState.RELEASED));
    }

    _isTerminal(window) {
        const app = Shell.WindowTracker.get_default().get_window_app(window);
        const categories = app?.get_app_info()?.get_categories()?.split(';') ?? [];
        return categories.includes('TerminalEmulator') ||
            TERMINAL_CLASS.test(window.get_wm_class() ?? '');
    }

    cancel() {
        if (this._timeoutId)
            GLib.source_remove(this._timeoutId);
        this._timeoutId = 0;
    }

    destroy() {
        this.cancel();
        this._keyboard = null;
    }
}

/** Records copied texts and images while clipboard history is on and not paused. */
export class Clipboard {
    /**
     * @param {Gio.Settings} settings - the extension's settings
     * @param {History|null} history - the history kept from before the screen was locked
     */
    constructor(settings, history) {
        this._settings = settings;
        this._paster = new Paster();
        this._cancellable = null;

        this.history = history;
        if (!this.history) {
            this.history = new History(HISTORY_LIMIT, IMAGE_LIMIT);
            this.history.restorePinned(loadPinned());
        }

        this._selection = global.display.get_selection();
        this._selection.connectObject('owner-changed',
            (_selection, type, source) => this._onOwnerChanged(type, source), this);
    }

    get paused() {
        return this._settings.get_boolean('clipboard-paused');
    }

    togglePaused() {
        this._settings.set_boolean('clipboard-paused', !this.paused);
    }

    _onOwnerChanged(type, source) {
        if (type !== Meta.SelectionType.SELECTION_CLIPBOARD)
            return;
        this._cancellable?.cancel();
        this._cancellable = null;
        if (!source || this.paused)
            return;

        const offered = this._selection.get_mimetypes(type);
        if (offered.includes(SECRET_TYPE))
            return;
        // Copied spreadsheet cells come as text and as a picture. The text is more useful.
        const textType = TEXT_TYPES.find(candidate => offered.includes(candidate));
        if (textType) {
            this._read(textType, MAX_TEXT_BYTES,
                bytes => this.history.addText(new TextDecoder().decode(bytes.toArray())));
        } else if (offered.includes(IMAGE_TYPE) && this._settings.get_boolean('clipboard-images')) {
            this._read(IMAGE_TYPE, MAX_IMAGE_BYTES, bytes => {
                const image = parseImage(bytes);
                if (image)
                    this.history.addImage(image);
            });
        }
    }

    _read(mimetype, maxBytes, onRead) {
        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;
        const output = Gio.MemoryOutputStream.new_resizable();
        // Asking for one byte too many shows that a copy is too large without reading it all.
        this._selection.transfer_async(Meta.SelectionType.SELECTION_CLIPBOARD, mimetype,
            maxBytes + 1, output, cancellable, (_selection, result) => {
            try {
                this._selection.transfer_finish(result);
                output.close(null);
            } catch (error) {
                // The program that owned the clipboard may close or copy again meanwhile.
                if (!cancellable.is_cancelled())
                    console.debug(`Lumen: could not read the clipboard: ${error.message}`);
                return;
            }
            if (cancellable.is_cancelled())
                return;
            const bytes = output.steal_as_bytes();
            if (bytes.get_size() <= maxBytes)
                onRead(bytes);
        });
    }

    paste(entry, window) {
        const clipboard = St.Clipboard.get_default();
        if (entry.image)
            clipboard.set_content(St.ClipboardType.CLIPBOARD, IMAGE_TYPE, entry.image.bytes);
        else
            clipboard.set_text(St.ClipboardType.CLIPBOARD, entry.text);
        this._paster.pasteInto(window, entry.image !== null);
    }

    togglePin(id) {
        this.history.togglePin(id);
        savePinned(this.history.pinned);
    }

    remove(id) {
        const wasPinned = this.history.entries.find(entry => entry.id === id)?.pinned;
        this.history.remove(id);
        if (wasPinned)
            savePinned(this.history.pinned);
    }

    destroy() {
        this._selection.disconnectObject(this);
        this._cancellable?.cancel();
        this._paster.destroy();
    }
}

/** Shows the history in the launcher. It has the same methods as Engine. */
export class ClipboardSearch {
    order = ['pinned', 'recent', 'actions'];
    hint = 'Search clipboard';
    keys = 'Enter to paste     Ctrl+P to pin     Delete to remove';
    searchesEmpty = true;

    constructor(clipboard, onResults, onFinished) {
        this._clipboard = clipboard;
        this._onResults = onResults;
        this._onFinished = onFinished;
    }

    get emptyText() {
        return this._clipboard.paused ? 'Clipboard history is paused' : 'Nothing copied yet';
    }

    search(text) {
        const terms = text.trim().split(/\s+/).filter(Boolean);
        const found = this._clipboard.history.filter(terms);
        const items = pinned => found.filter(entry => entry.pinned === pinned)
            .map(entry => this._createItem(entry));
        // Pinned entries are listed first, but Enter should paste the newest copy.
        const recent = items(false);
        if (recent.length)
            recent[0].isPreferred = true;
        this._onResults('recent', 'Recent', recent);
        this._onResults('pinned', 'Pinned', items(true));
        this._onResults('actions', 'Actions', this._createActions(terms));
        this._onFinished();
    }

    togglePin(item) {
        this._clipboard.togglePin(item.id);
    }

    remove(item) {
        this._clipboard.remove(item.id);
    }

    cancel() {}

    _createItem(entry) {
        if (entry.image)
            return this._createImageItem(entry);
        const lines = entry.text.trim().split('\n');
        return {
            id: entry.id,
            title: lines[0].replace(/\s+/g, ' ').slice(0, TITLE_LENGTH),
            subtitle: lines.length > 1 ? `${lines.length} lines` : '',
            createIcon: () => this._icon(entry.pinned ? 'view-pin-symbolic' : 'edit-paste-symbolic'),
            activate: (_newWindow, window) => this._clipboard.paste(entry, window),
        };
    }

    _createImageItem(entry) {
        const {bytes, width, height} = entry.image;
        const longest = Math.max(width, height);
        return {
            id: entry.id,
            title: entry.text,
            subtitle: GLib.format_size(bytes.get_size()),
            // St.Icon stretches a picture to a square. The scale restores its proportions.
            createIcon: () => new St.Icon({
                gicon: new Gio.BytesIcon({bytes}),
                icon_size: THUMBNAIL_SIZE,
                pivot_point: new Graphene.Point({x: 0.5, y: 0.5}),
                scale_x: width / longest,
                scale_y: height / longest,
            }),
            activate: (_newWindow, window) => this._clipboard.paste(entry, window),
        };
    }

    _createActions(terms) {
        const {paused, history} = this._clipboard;
        const actions = [{
            id: 'pause',
            title: paused ? 'Resume clipboard history' : 'Pause clipboard history',
            subtitle: '',
            createIcon: () => this._icon(
                paused ? 'media-playback-start-symbolic' : 'media-playback-pause-symbolic'),
            activate: () => this._clipboard.togglePaused(),
        }];
        if (history.entries.some(entry => !entry.pinned)) {
            actions.unshift({
                id: 'clear',
                title: 'Clear all',
                subtitle: 'Pinned items stay',
                createIcon: () => this._icon('edit-clear-all-symbolic'),
                activate: () => history.clearUnpinned(),
            });
        }
        return actions
            .filter(({title}) => terms.every(term => title.toLowerCase().includes(term.toLowerCase())))
            .map(action => ({...action, isAction: true}));
    }

    _icon(name) {
        return new St.Icon({icon_name: name, icon_size: 20});
    }
}

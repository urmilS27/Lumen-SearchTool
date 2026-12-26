// SPDX-License-Identifier: GPL-2.0-or-later
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {Recognizer} from './swipe.js';

const {BEGIN, UPDATE, END} = Clutter.TouchpadGesturePhase;
const PHASES = {begin: BEGIN, update: UPDATE, end: END};
const SETTING_OF = {
    'swipe-up': 'gesture-swipe-up-4',
    'swipe-down': 'gesture-swipe-down-4',
    'swipe-left': 'gesture-swipe-left-4',
    'swipe-right': 'gesture-swipe-right-4',
    'pinch-in': 'gesture-pinch-in-4',
};
const SWIPES = Object.entries(SETTING_OF)
    .filter(([gesture]) => gesture.startsWith('swipe')).map(([, key]) => key);
const THREE_FINGERS = 'gesture-three-fingers';
const DESKTOP_GESTURE = 'gesture-swipe-down-3';
// Shorter than this, a three-finger swipe towards the desktop is ignored.
const DESKTOP_DISTANCE = 30;
// A three-finger swipe leaves the launcher after this much movement.
const LEAVE_DISTANCE = 20;
// Fingers that lift a little later than the others can start another swipe.
const LIFT_MS = 250;

/** Runs the X11 helper and passes on each line it prints. */
class Helper {
    constructor(path, onLine) {
        this._cancellable = new Gio.Cancellable();
        // The helper exits when its input closes, so it cannot outlive the shell.
        this._process = Gio.Subprocess.new(['/usr/bin/python3', path],
            Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE |
            Gio.SubprocessFlags.STDERR_PIPE);
        this._output = new Gio.DataInputStream({base_stream: this._process.get_stdout_pipe()});
        this._errors = new Gio.DataInputStream({base_stream: this._process.get_stderr_pipe()});
        this._read(this._output, onLine);
        this._read(this._errors, line => console.warn(`Lumen: touchpad gestures: ${line}`));
    }

    _read(stream, onLine) {
        stream.read_line_async(GLib.PRIORITY_DEFAULT, this._cancellable, (_stream, result) => {
            let line;
            try {
                [line] = stream.read_line_finish_utf8(result);
            } catch (error) {
                if (!error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    console.warn(`Lumen: touchpad gestures: ${error.message}`);
                return;
            }
            if (line === null)
                return;
            onLine(line);
            if (!this._cancellable.is_cancelled())
                this._read(stream, onLine);
        });
    }

    destroy() {
        this._cancellable.cancel();
        this._process.force_exit();
    }
}

/** Minimizes the windows of the current workspace, and brings them back. */
class Desktop {
    constructor() {
        this._hidden = [];
    }

    _windows() {
        return global.display.sort_windows_by_stacking(
            global.workspace_manager.get_active_workspace().list_windows());
    }

    _open() {
        return this._windows().filter(window => !window.minimized && !window.skip_taskbar &&
            window.can_minimize());
    }

    _toRestore() {
        const windows = this._windows();
        return this._hidden.filter(window => windows.includes(window) && window.minimized);
    }

    /** Whether the workspace is empty because its windows were hidden here. */
    get isShown() {
        return this._open().length === 0 && this._toRestore().length > 0;
    }

    toggle() {
        const open = this._open();
        if (open.length === 0) {
            this.restore();
            return;
        }
        // Windows hidden earlier stay on the list, also those of other workspaces.
        const existing = global.get_window_actors().map(actor => actor.meta_window);
        this._hidden = this._hidden.filter(
            window => existing.includes(window) && !open.includes(window));
        this._hidden.push(...open);
        open.forEach(window => window.minimize());
    }

    restore() {
        const back = this._toRestore();
        this._hidden = this._hidden.filter(window => !back.includes(window));
        back.forEach(window => window.unminimize());
        // The X11 helper's events are unknown to the shell, so it has no current time then.
        back.at(-1)?.activate(global.display.get_current_time_roundtrip());
    }
}

/** Focuses the window after or before the current one, in the order they were opened. */
function focusNeighbour(step) {
    const workspace = global.workspace_manager.get_active_workspace();
    // The most recently used window comes first.
    const recent = global.display.get_tab_list(Meta.TabList.NORMAL, workspace)
        .filter(window => !window.minimized);
    if (!recent.length)
        return;
    const windows = [...recent].sort((a, b) => a.get_stable_sequence() - b.get_stable_sequence());
    const index = windows.indexOf(recent[0]) + step + windows.length;
    windows[index % windows.length].activate(global.display.get_current_time_roundtrip());
}

/**
 * Touchpad gestures. Each one leads to its own place, whatever is open; repeating it leaves.
 *
 * On Wayland the shell receives them, and handles three-finger swipes itself. On X11 GNOME
 * Shell 46 receives none, so a helper reads them and the shell's own swipe code is given the
 * same events as on Wayland. Windows and workspaces then follow the fingers there too.
 */
export class Gestures {
    /**
     * @param {Gio.Settings} settings
     * @param {string} folder - where the extension is installed
     * @param {Launcher} launcher
     * @param {AppWindows} appWindows
     */
    constructor(settings, folder, launcher, appWindows) {
        this._settings = settings;
        this._helperPath = `${folder}/src/helper/x11-gestures.py`;
        this._launcher = launcher;
        this._appWindows = appWindows;
        this._touchpad = new Gio.Settings({
            schema_id: 'org.gnome.desktop.peripherals.touchpad',
        });
        this._recognizer = new Recognizer(4);
        this._threeFingers = new Recognizer(3);
        this._handledTime = -LIFT_MS;
        this._ignored = false;
        this._handled = false;
        this._distance = [0, 0];
        this._nextAction = null;
        this._desktop = new Desktop();
        this._helper = null;
        this._swipe = null;

        this._watchDesktopGesture();
        if (Meta.is_wayland_compositor()) {
            // While one of these is open, events reach only its own actors.
            for (const actor of [global.stage, launcher.actor, appWindows.actor]) {
                actor.connectObject('captured-event::touchpad',
                    (_actor, event) => this._onEvent(event), this);
            }
        } else {
            for (const key of [THREE_FINGERS, ...SWIPES])
                settings.connectObject(`changed::${key}`, () => this._syncHelper(), this);
            this._syncHelper();
        }
    }

    _syncHelper() {
        const needed = this._settings.get_boolean(THREE_FINGERS) ||
            SWIPES.some(key => this._settings.get_string(key) !== 'none');
        if (needed && !this._helper) {
            try {
                this._helper = new Helper(this._helperPath, line => this._onLine(line));
            } catch (error) {
                console.warn(`Lumen: touchpad gestures: ${error.message}`);
            }
        } else if (!needed) {
            this._stopHelper();
        }
    }

    _stopHelper() {
        this._endSwipe();
        this._helper?.destroy();
        this._helper = null;
    }

    _onLine(line) {
        const [name, ...numbers] = line.split(' ');
        const phase = PHASES[name];
        if (phase === undefined)
            return;
        const [fingers, time, x, y, dx = 0, dy = 0] = numbers.map(Number);
        // The methods of Clutter.Event that the shell's swipe code and this file use.
        const event = {
            type: () => Clutter.EventType.TOUCHPAD_SWIPE,
            get_gesture_phase: () => phase,
            get_touchpad_gesture_finger_count: () => fingers,
            get_time: () => time,
            get_coords: () => [x, y],
            get_gesture_motion_delta_unaccelerated: () => [dx, dy],
        };
        if (this._onEvent(event) === Clutter.EVENT_PROPAGATE && fingers === 3 && !this._ignored)
            this._passToShell(event);
    }

    _passToShell(event) {
        const phase = event.get_gesture_phase();
        if (phase === BEGIN)
            this._swipe = this._settings.get_boolean(THREE_FINGERS) ? event : null;
        if (!this._swipe)
            return;
        this._swipe = phase === END ? null : event;
        this._sendToTrackers(event);
    }

    _sendToTrackers(event) {
        const controls = Main.overview._overview?.controls;
        const trackers = [
            Main.overview._swipeTracker,
            Main.wm._workspaceAnimation?._swipeTracker,
            controls?._workspacesDisplay?._swipeTracker,
            controls?._appDisplay?._swipeTracker,
        ];
        for (const tracker of trackers) {
            if (tracker?._touchpadGesture?._handleEvent(global.stage, event) === Clutter.EVENT_STOP)
                break;
        }
    }

    /** Finishes a swipe whose end will not arrive, so nothing stays half open. */
    _endSwipe() {
        const last = this._swipe;
        if (last) {
            this._passToShell({
                ...last,
                get_gesture_phase: () => END,
                get_gesture_motion_delta_unaccelerated: () => [0, 0],
            });
        }
    }

    _onEvent(event) {
        const type = event.type();
        const swipe = type === Clutter.EventType.TOUCHPAD_SWIPE;
        if (!swipe && type !== Clutter.EventType.TOUCHPAD_PINCH)
            return Clutter.EVENT_PROPAGATE;

        const phase = event.get_gesture_phase();
        if (phase === BEGIN) {
            const fingers = event.get_touchpad_gesture_finger_count();
            this._setHandled(false);
            this._ignored = event.get_time() - this._handledTime < LIFT_MS;
            this._recognizer.begin(this._ignored ? 0 : fingers);
            this._threeFingers.begin(this._ignored ? 0 : fingers);
            this._distance = [0, 0];
            return Clutter.EVENT_PROPAGATE;
        }

        // The rest of a swipe that was acted on must not count as another one.
        if (this._handled) {
            if (phase !== UPDATE) {
                this._setHandled(false);
                this._handledTime = event.get_time();
            }
            return Clutter.EVENT_STOP;
        }

        const recognize = recognizer => {
            if (phase !== UPDATE)
                return recognizer.end();
            return swipe
                ? recognizer.swipe(...event.get_gesture_motion_delta_unaccelerated())
                : recognizer.pinch(event.get_gesture_pinch_scale());
        };
        const gesture = recognize(this._recognizer);
        const threeFingers = recognize(this._threeFingers);
        const restores = ['swipe-up', 'swipe-down'].includes(threeFingers) &&
            this._desktop.isShown && this._inDesktop;
        if (!gesture && !restores) {
            return this._leave(event);
        }

        this._endSwipe();
        this._setHandled(phase === UPDATE);
        this._handledTime = event.get_time();
        if (gesture)
            this._perform(this._settings.get_string(SETTING_OF[gesture]));
        else
            this._desktop.restore();
        return Clutter.EVENT_STOP;
    }

    _setHandled(handled) {
        this._handled = handled;
        this._syncTracker();
    }

    /** Keeps the shell's overview gesture off while a vertical swipe means something else. */
    _syncTracker() {
        const tracker = Main.overview._swipeTracker;
        if (tracker)
            tracker.enabled = !this._handled && !this._desktop.isShown;
    }

    /** The action that opened what is open now, or null. */
    get _openAction() {
        if (this._appWindows.isOpen)
            return 'app-windows';
        return this._launcher.isOpen ? this._launcher.mode : null;
    }

    _close() {
        this._launcher.close();
        this._appWindows.close();
    }

    /** Closes Lumen when a three-finger swipe starts, so the shell can take the swipe. */
    _leave(event) {
        if (!this._openAction || this._ignored ||
            event.type() !== Clutter.EventType.TOUCHPAD_SWIPE ||
            event.get_gesture_phase() !== UPDATE ||
            event.get_touchpad_gesture_finger_count() !== 3 ||
            !(Meta.is_wayland_compositor() || this._settings.get_boolean(THREE_FINGERS)))
            return Clutter.EVENT_PROPAGATE;
        const [dx, dy] = event.get_gesture_motion_delta_unaccelerated();
        this._distance = [this._distance[0] + dx, this._distance[1] + dy];
        const [x, y] = this._distance;
        if (Math.hypot(x, y) < LEAVE_DISTANCE)
            return Clutter.EVENT_PROPAGATE;

        // The gesture that opened it closes it, and must not open it again.
        const isDown = Math.abs(y) > Math.abs(x) &&
            y > 0 === this._touchpad.get_boolean('natural-scroll');
        const repeats = isDown && this._settings.get_string(DESKTOP_GESTURE) === this._openAction;
        this._close();
        if (repeats) {
            this._setHandled(true);
            this._handledTime = event.get_time();
            return Clutter.EVENT_STOP;
        }
        // On Wayland the shell did not see this swipe begin.
        this._sendToTrackers({
            type: () => Clutter.EventType.TOUCHPAD_SWIPE,
            get_gesture_phase: () => BEGIN,
            get_touchpad_gesture_finger_count: () => 3,
            get_time: () => event.get_time(),
            get_coords: () => event.get_coords(),
            get_gesture_motion_delta_unaccelerated: () => [0, 0],
        });
        return Clutter.EVENT_PROPAGATE;
    }

    get _inDesktop() {
        return Main.actionMode === Shell.ActionMode.NORMAL && !Main.overview.visible;
    }

    _perform(action) {
        this._nextAction = null;
        const opensLauncher = action === 'launcher' || action === 'clipboard';
        if (action === 'none')
            return;
        if (action === this._openAction) {
            this._close();
            return;
        }
        // The launcher switches between its own two modes without closing.
        if (!(opensLauncher && this._launcher.isOpen))
            this._close();
        const {NORMAL, OVERVIEW, POPUP} = Shell.ActionMode;
        if (!(Main.actionMode & (NORMAL | OVERVIEW)) &&
            !(Main.actionMode === POPUP && this._launcher.isOpen))
            return;

        if (action === 'overview') {
            Main.overview.toggle();
        } else if (Main.overview.visible) {
            this._nextAction = action;
            Main.overview.hide();
        } else if (opensLauncher) {
            this._launcher.toggle(action === 'launcher' ? 'search' : 'clipboard');
        } else if (action === 'app-windows') {
            this._appWindows.open();
        } else if (action === 'desktop') {
            this._desktop.toggle();
        } else if (action === 'next-window' || action === 'previous-window') {
            if (this._desktop.isShown)
                this._desktop.restore();
            else
                focusNeighbour(action === 'next-window' ? 1 : -1);
        }
    }

    /**
     * The shell's overview gesture takes every vertical three-finger swipe. Outside the
     * overview it does nothing with one in the closing direction, so that one is free to use.
     */
    _watchDesktopGesture() {
        const gesture = Main.overview._swipeTracker?._touchpadGesture;
        // With the windows hidden, a swipe up or down brings them back; see _onEvent().
        const sync = () => this._syncTracker();
        global.display.connectObject('restacked', sync, this);
        global.workspace_manager.connectObject('active-workspace-changed', sync, this);
        global.window_manager.connectObject(
            'minimize', sync, 'unminimize', sync, 'destroy', sync, this);

        let inOverview = Main.overview.visible;
        // A swipe can close the overview before its end arrives, so what counts is the start.
        let startedInOverview = false;
        let distance = 0;
        let pending = false;
        const run = () => {
            pending = false;
            this._perform(this._settings.get_string(DESKTOP_GESTURE));
        };

        Main.overview.connectObject(
            'showing', () => {
                this._nextAction = null;
            },
            'shown', () => {
                inOverview = true;
                pending = false;
            },
            'hidden', () => {
                inOverview = false;
                // The overview returns the keyboard just after this signal.
                Promise.resolve().then(() => {
                    if (this._nextAction)
                        this._perform(this._nextAction);
                    else if (pending)
                        run();
                }).catch(logError);
            }, this);
        gesture?.connectObject(
            'begin', () => {
                startedInOverview = inOverview;
                distance = 0;
                pending = false;
            },
            'update', (_gesture, _time, delta) => {
                distance += delta;
            },
            'end', () => {
                if (startedInOverview || distance > -DESKTOP_DISTANCE)
                    return;
                // The shell may still be closing the overview it started to open.
                if (Main.overview.visible)
                    pending = true;
                else
                    run();
            }, this);
    }

    destroy() {
        this._nextAction = null;
        this._stopHelper();
        this._settings.disconnectObject(this);
        global.stage.disconnectObject(this);
        this._launcher.actor.disconnectObject(this);
        this._appWindows.actor.disconnectObject(this);
        Main.overview.disconnectObject(this);
        global.display.disconnectObject(this);
        global.workspace_manager.disconnectObject(this);
        global.window_manager.disconnectObject(this);
        const tracker = Main.overview._swipeTracker;
        tracker?._touchpadGesture?.disconnectObject(this);
        if (tracker)
            tracker.enabled = true;
    }
}

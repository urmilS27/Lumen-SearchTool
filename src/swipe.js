// SPDX-License-Identifier: GPL-2.0-or-later

// In the touchpad's units; ten are about a millimetre.
const SWIPE_DISTANCE = 80;
// A quick flick is short, so less counts once the fingers are lifted.
const FLICK_DISTANCE = 30;
const PINCH_SCALE = 0.75;

/**
 * Turns the events of one touchpad gesture into a name, once per gesture.
 * It imports nothing, so Node can test it.
 */
export class Recognizer {
    constructor(fingers) {
        this._fingers = fingers;
        this._active = false;
    }

    begin(fingers) {
        this._active = fingers === this._fingers;
        this._x = 0;
        this._y = 0;
    }

    /** @returns {string|null} 'swipe-up', 'swipe-down', 'swipe-left', 'swipe-right' or null */
    swipe(dx, dy) {
        if (!this._active)
            return null;
        this._x += dx;
        this._y += dy;
        return this._finish(SWIPE_DISTANCE);
    }

    /** @returns {string|null} as swipe() */
    end() {
        const gesture = this._active ? this._finish(FLICK_DISTANCE) : null;
        this._active = false;
        return gesture;
    }

    _finish(distance) {
        if (Math.hypot(this._x, this._y) < distance)
            return null;
        this._active = false;
        if (Math.abs(this._x) > Math.abs(this._y))
            return this._x < 0 ? 'swipe-left' : 'swipe-right';
        return this._y < 0 ? 'swipe-up' : 'swipe-down';
    }

    /** @returns {string|null} 'pinch-in' or null */
    pinch(scale) {
        if (!this._active || scale > PINCH_SCALE)
            return null;
        this._active = false;
        return 'pinch-in';
    }
}

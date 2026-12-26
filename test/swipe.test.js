// SPDX-License-Identifier: GPL-2.0-or-later
import assert from 'node:assert/strict';
import {test} from 'node:test';

import {Recognizer} from '../src/swipe.js';

function swipe(fingers, dx, dy, steps = 30) {
    const recognizer = new Recognizer(4);
    recognizer.begin(fingers);
    return Array.from({length: steps}, () => recognizer.swipe(dx, dy)).filter(Boolean);
}

test('recognizes a swipe once, by direction', () => {
    assert.deepEqual(swipe(4, 1, -9), ['swipe-up']);
    assert.deepEqual(swipe(4, 1, 9), ['swipe-down']);
    assert.deepEqual(swipe(4, -9, 1), ['swipe-left']);
    assert.deepEqual(swipe(4, 9, 1), ['swipe-right']);
});

test('a flick counts when the fingers are lifted', () => {
    const recognizer = new Recognizer(4);
    recognizer.begin(4);
    assert.equal(recognizer.swipe(0, -40), null);
    assert.equal(recognizer.end(), 'swipe-up');
    assert.equal(recognizer.end(), null);
    recognizer.begin(4);
    recognizer.swipe(0, -10);
    assert.equal(recognizer.end(), null);
});

test('ignores short and other-finger swipes', () => {
    assert.deepEqual(swipe(4, 0, 9, 5), []);
    assert.deepEqual(swipe(3, 0, 9), []);
    assert.deepEqual(swipe(5, 0, 9), []);
});

test('recognizes a pinch inwards once', () => {
    const recognizer = new Recognizer(4);
    recognizer.begin(4);
    assert.deepEqual([1, 0.9, 0.7, 0.5].map(scale => recognizer.pinch(scale)),
        [null, null, 'pinch-in', null]);
    recognizer.begin(2);
    assert.equal(recognizer.pinch(0.5), null);
});

test('a new gesture starts from zero', () => {
    const recognizer = new Recognizer(4);
    recognizer.begin(4);
    recognizer.swipe(0, 70);
    recognizer.begin(4);
    assert.equal(recognizer.swipe(0, 20), null);
});

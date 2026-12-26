// SPDX-License-Identifier: GPL-2.0-or-later
import assert from 'node:assert/strict';
import {test} from 'node:test';

import {arrange} from '../src/grid.js';

const AREA = {width: 1600, height: 900};
const GAP = 40;
const windows = count => Array.from({length: count},
    (_, i) => ({width: 800 + 100 * (i % 3), height: 600 + 50 * (i % 2)}));

test('everything fits and nothing overlaps', () => {
    for (let count = 1; count <= 30; count++) {
        const {places} = arrange(windows(count), AREA, GAP);
        assert.equal(places.length, count);
        places.forEach((a, i) => {
            assert.ok(a.width > 0 && a.height > 0);
            assert.ok(a.x >= 0 && a.x + a.width <= AREA.width, `${count}: x ${a.x}`);
            assert.ok(a.y >= 0 && a.y + a.height + GAP <= AREA.height + 1, `${count}: y ${a.y}`);
            for (const b of places.slice(i + 1)) {
                assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x ||
                    a.y + a.height <= b.y || b.y + b.height <= a.y, `${count} windows overlap`);
            }
        });
    }
});

test('a small window keeps its size, in the middle', () => {
    const {places: [place]} = arrange([{width: 400, height: 300}], AREA, GAP);
    assert.deepEqual([place.width, place.height, place.x], [400, 300, 600]);
});

test('two wide windows go side by side', () => {
    assert.equal(arrange(windows(2), AREA, GAP).columns, 2);
});

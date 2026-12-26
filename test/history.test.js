import assert from 'node:assert/strict';
import {test} from 'node:test';

import {History} from '../src/history.js';

const texts = history => history.entries.map(entry => entry.text);
const filled = (limit, ...items) => {
    const history = new History(limit, limit);
    items.forEach(text => history.addText(text));
    return history;
};
const idOf = (history, text) => history.entries.find(entry => entry.text === text).id;

test('newest copy comes first', () => {
    assert.deepEqual(texts(filled(5, 'a', 'b', 'c')), ['c', 'b', 'a']);
});

test('copying a text again moves it to the top', () => {
    assert.deepEqual(texts(filled(5, 'a', 'b', 'a')), ['a', 'b']);
});

test('blank text is ignored, other text keeps its spaces', () => {
    assert.deepEqual(texts(filled(5, '', ' \n\t', '  a ')), ['  a ']);
});

test('the oldest copy goes when the limit is reached', () => {
    assert.deepEqual(texts(filled(2, 'a', 'b', 'c')), ['c', 'b']);
});

test('pinned entries do not count towards the limit and do not move', () => {
    const history = filled(2, 'a', 'b');
    history.togglePin(idOf(history, 'a'));
    ['c', 'd', 'a'].forEach(text => history.addText(text));
    assert.deepEqual(texts(history), ['d', 'c', 'a']);
    assert.deepEqual(history.pinned.map(entry => entry.text), ['a']);
});

test('unpinning applies the limit', () => {
    const history = filled(1, 'a');
    history.togglePin(idOf(history, 'a'));
    history.addText('b');
    history.togglePin(idOf(history, 'a'));
    assert.deepEqual(texts(history), ['b']);
});

test('clearing keeps pinned entries', () => {
    const history = filled(5, 'a', 'b');
    history.togglePin(idOf(history, 'a'));
    history.clearUnpinned();
    assert.deepEqual(texts(history), ['a']);
});

test('restored entries are pinned and keep their order', () => {
    const history = new History(1, 1);
    history.restorePinned(['x', 'y']);
    assert.deepEqual(history.pinned.map(entry => entry.text), ['x', 'y']);
});

test('filter needs every term and ignores case', () => {
    const history = filled(5, 'Hello World', 'hello there');
    assert.deepEqual(history.filter(['WORLD', 'hel']).map(entry => entry.text), ['Hello World']);
    assert.equal(history.filter([]).length, 2);
});

test('remove deletes one entry', () => {
    const history = filled(5, 'a', 'b');
    history.remove(idOf(history, 'b'));
    assert.deepEqual(texts(history), ['a']);
});

const image = (name, width = 4, height = 3) =>
    ({bytes: {name, equal: other => other.name === name}, width, height});

test('images are described, searchable and not repeated', () => {
    const history = filled(5, 'Image 4 × 3');
    [image('a'), image('b'), image('a')].forEach(item => history.addImage(item));
    assert.deepEqual(history.entries.map(entry => entry.image?.bytes.name), ['a', 'b', undefined]);
    assert.equal(history.filter(['image', '4']).length, 3);
});

test('images have their own, lower limit', () => {
    const history = new History(4, 2);
    ['a', 'b', 'c'].forEach(name => {
        history.addText(name);
        history.addImage(image(name));
    });
    assert.deepEqual(history.entries.map(entry => entry.image ? `(${entry.image.bytes.name})` : entry.text),
        ['(c)', 'c', '(b)', 'b']);
});

test('pinned images are restored', () => {
    const history = new History(1, 0);
    history.restorePinned(['x', image('a', 8, 6)]);
    assert.deepEqual(texts(history), ['x', 'Image 8 × 6']);
});

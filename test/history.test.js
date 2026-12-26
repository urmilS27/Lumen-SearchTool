import assert from 'node:assert/strict';
import {test} from 'node:test';

import {History} from '../src/history.js';

const texts = history => history.entries.map(entry => entry.text);
const filled = (limit, ...items) => {
    const history = new History(limit);
    items.forEach(text => history.add(text));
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
    ['c', 'd', 'a'].forEach(text => history.add(text));
    assert.deepEqual(texts(history), ['d', 'c', 'a']);
    assert.deepEqual(history.pinnedTexts, ['a']);
});

test('unpinning applies the limit', () => {
    const history = filled(1, 'a');
    history.togglePin(idOf(history, 'a'));
    history.add('b');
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
    const history = new History(1);
    history.restorePinned(['x', 'y']);
    assert.deepEqual(history.pinnedTexts, ['x', 'y']);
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

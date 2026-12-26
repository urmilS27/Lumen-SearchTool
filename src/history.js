// SPDX-License-Identifier: GPL-2.0-or-later
// The list of copied texts. It imports nothing, so Node can test it.

export class History {
    /** @param {number} limit - most unpinned entries to keep */
    constructor(limit) {
        this._limit = limit;
        this._nextId = 1;
        this._entries = [];
    }

    /** Entries as {id, text, pinned}, newest first. */
    get entries() {
        return this._entries;
    }

    get pinnedTexts() {
        return this._entries.filter(entry => entry.pinned).map(entry => entry.text);
    }

    /** Adds a text, or moves it to the top when it is already there. Pinned entries stay put. */
    add(text) {
        if (!text.trim())
            return;
        const existing = this._entries.find(entry => entry.text === text);
        if (existing?.pinned)
            return;
        if (existing)
            this._entries.splice(this._entries.indexOf(existing), 1);
        this._entries.unshift(existing ?? this._create(text, false));
        this._trim();
    }

    /** Puts back pinned texts saved earlier, in the same order. */
    restorePinned(texts) {
        this._entries.push(...texts.map(text => this._create(text, true)));
    }

    togglePin(id) {
        const entry = this._entries.find(other => other.id === id);
        if (!entry)
            return;
        entry.pinned = !entry.pinned;
        this._trim();
    }

    remove(id) {
        this._entries = this._entries.filter(entry => entry.id !== id);
    }

    clearUnpinned() {
        this._entries = this._entries.filter(entry => entry.pinned);
    }

    /** Entries that contain every term, ignoring case. */
    filter(terms) {
        const wanted = terms.map(term => term.toLowerCase());
        return this._entries.filter(({text}) => {
            const lower = text.toLowerCase();
            return wanted.every(term => lower.includes(term));
        });
    }

    _create(text, pinned) {
        return {id: this._nextId++, text, pinned};
    }

    _trim() {
        let unpinned = 0;
        this._entries = this._entries.filter(
            entry => entry.pinned || ++unpinned <= this._limit);
    }
}

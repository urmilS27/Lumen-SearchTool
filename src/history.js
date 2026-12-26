// SPDX-License-Identifier: GPL-2.0-or-later
// The list of copied texts and images. It imports nothing, so Node can test it.

export class History {
    /**
     * @param {number} limit - most unpinned entries to keep
     * @param {number} imageLimit - most unpinned images among them
     */
    constructor(limit, imageLimit) {
        this._limit = limit;
        this._imageLimit = imageLimit;
        this._nextId = 1;
        this._entries = [];
    }

    /**
     * Entries as {id, text, image, pinned}, newest first. An image is {bytes, width, height};
     * its entry's text is a description, so that it can be searched. Copied texts have no image.
     */
    get entries() {
        return this._entries;
    }

    get pinned() {
        return this._entries.filter(entry => entry.pinned);
    }

    addText(text) {
        if (text.trim())
            this._add(text, null, entry => !entry.image && entry.text === text);
    }

    addImage(image) {
        this._add(History.describe(image), image, entry => entry.image?.bytes.equal(image.bytes));
    }

    static describe({width, height}) {
        return `Image ${width} × ${height}`;
    }

    // Adds an entry, or moves it to the top when it is already there. Pinned entries stay put.
    _add(text, image, isSame) {
        const existing = this._entries.find(isSame);
        if (existing?.pinned)
            return;
        if (existing)
            this._entries.splice(this._entries.indexOf(existing), 1);
        this._entries.unshift(existing ?? this._create(text, image, false));
        this._trim();
    }

    /** Puts back pinned contents saved earlier, each a text or an image, in the same order. */
    restorePinned(contents) {
        this._entries.push(...contents.map(content => typeof content === 'string'
            ? this._create(content, null, true)
            : this._create(History.describe(content), content, true)));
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

    _create(text, image, pinned) {
        return {id: this._nextId++, text, image, pinned};
    }

    _trim() {
        let unpinned = 0;
        let images = 0;
        this._entries = this._entries.filter(entry => entry.pinned ||
            ((!entry.image || ++images <= this._imageLimit) && ++unpinned <= this._limit));
    }
}

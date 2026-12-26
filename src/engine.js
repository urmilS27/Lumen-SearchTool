// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as SystemActions from 'resource:///org/gnome/shell/misc/systemActions.js';
import {AppSearchProvider} from 'resource:///org/gnome/shell/ui/appDisplay.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {loadRemoteSearchProviders} from 'resource:///org/gnome/shell/ui/remoteSearch.js';

import {calculate} from './calc.js';

const PROVIDER_DELAY_MS = 120;
const PROVIDER_MIN_LENGTH = 2;
// A search provider can hang. Results that come later than this are still shown.
const FINISH_MS = 2000;
const CALCULATOR_APP = 'org.gnome.Calculator.desktop';

/*
 * A source is {id, title, search(query, limit, cancellable)}, where search
 * resolves to items: {id, title, subtitle, createIcon(size), activate(newWindow)}.
 */

function copy(text) {
    St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
}

/** 0 when the name starts with the query, 1 when one of its words does, 2 otherwise. */
function nameRank(name, query) {
    const lower = name.toLowerCase();
    if (lower.startsWith(query))
        return 0;
    return lower.split(/[\s-]+/).some(word => word.startsWith(query)) ? 1 : 2;
}

class CalculatorSource {
    id = 'calculator';
    title = 'Calculator';

    async search({text}) {
        const answer = calculate(text);
        if (answer === null)
            return [];
        return [{
            id: 'answer',
            title: answer,
            subtitle: 'Enter to copy',
            createIcon: size => new St.Icon({
                icon_name: 'accessories-calculator-symbolic', icon_size: size,
            }),
            activate: () => copy(answer),
        }];
    }
}

class AppSource {
    id = 'applications';
    title = 'Applications';

    constructor() {
        this._provider = new AppSearchProvider();
        this._actions = SystemActions.getDefault();
    }

    async search({terms}, limit, cancellable) {
        const ids = await this._provider.getInitialResultSet(terms, cancellable);
        const metas = await this._provider.getResultMetas(ids);
        // The sort is stable, so GNOME's order (match, then usage) breaks ties.
        const query = terms.join(' ').toLowerCase();
        metas.sort((a, b) => nameRank(a.name, query) - nameRank(b.name, query));
        return metas.slice(0, limit).map(meta => {
            const app = Shell.AppSystem.get_default().lookup_app(meta.id);
            return {
                id: meta.id,
                title: meta.name,
                subtitle: app ? app.get_description() : 'System',
                createIcon: meta.createIcon,
                activate: newWindow => {
                    if (!app)
                        this._actions.activateAction(meta.id);
                    else if (newWindow && app.can_open_new_window())
                        app.open_new_window(-1);
                    else
                        app.activate();
                },
            };
        });
    }
}

class WindowSource {
    id = 'windows';
    title = 'Open windows';

    async search({terms}, limit) {
        const tracker = Shell.WindowTracker.get_default();
        const wanted = terms.map(term => term.toLowerCase());
        return global.display.get_tab_list(Meta.TabList.NORMAL_ALL, null)
            .map(window => ({
                window,
                app: tracker.get_window_app(window),
                title: window.get_title() ?? '',
            }))
            .filter(({app, title}) => {
                const haystack = `${title} ${app?.get_name() ?? ''}`.toLowerCase();
                return wanted.every(term => haystack.includes(term));
            })
            .slice(0, limit)
            .map(({window, app, title}) => ({
                id: `${window.get_id()}`,
                title: title || app?.get_name() || 'Untitled window',
                subtitle: app?.get_name() ?? '',
                createIcon: size => app?.create_icon_texture(size) ?? null,
                activate: () => Main.activateWindow(window),
            }));
    }
}

class ProviderSource {
    constructor(provider) {
        this._provider = provider;
        this.id = provider.id;
        this.title = provider.appInfo.get_name();
    }

    async search({terms}, limit, cancellable) {
        const provider = this._provider;
        const ids = await provider.getInitialResultSet(terms, cancellable);
        const shown = provider.filterResults(ids, limit);
        if (!shown.length || cancellable.is_cancelled())
            return [];
        const metas = await provider.getResultMetas(shown, cancellable);
        return metas.filter(meta => meta.id && meta.name).map(meta => ({
            id: meta.id,
            title: meta.name,
            subtitle: meta.description?.split('\n')[0] ?? '',
            createIcon: size => meta.createIcon(size) ??
                new St.Icon({gicon: provider.appInfo.get_icon(), icon_size: size}),
            activate: () => {
                provider.activateResult(meta.id, terms);
                if (meta.clipboardText)
                    copy(meta.clipboardText);
            },
        }));
    }
}

export class Engine {
    hint = 'Search';
    emptyText = 'No results';
    keys = '';
    searchesEmpty = false;

    /**
     * @param {Gio.Settings} settings - the extension's settings
     * @param {Function} onResults - called with (sourceId, title, items) as each source answers
     * @param {Function} onFinished - called when every source has answered, and
     *     before that if one is slow
     */
    constructor(settings, onResults, onFinished) {
        this._settings = settings;
        this._onResults = onResults;
        this._onFinished = onFinished;
        this._cancellable = null;
        this._delayId = 0;
        this._finishId = 0;

        this._calculator = new CalculatorSource();
        this._apps = new AppSource();
        this._windows = new WindowSource();

        // The user's own choices in Settings > Search decide which providers load.
        this._searchSettings = new Gio.Settings({
            schema_id: 'org.gnome.desktop.search-providers',
        });
        this._searchSettings.connectObject(
            'changed', () => this._loadProviders(), this);
        Shell.AppSystem.get_default().connectObject(
            'installed-changed', () => this._loadProviders(), this);
        this._loadProviders();
    }

    _loadProviders() {
        this._providers = loadRemoteSearchProviders(this._searchSettings)
            .map(provider => new ProviderSource(provider));
    }

    /** Source ids in display order. */
    get order() {
        return [this._calculator, this._apps, this._windows, ...this._providers]
            .map(source => source.id);
    }

    search(text) {
        this.cancel();
        const terms = text.trim().split(/\s+/).filter(Boolean);
        if (!terms.length)
            return;

        const query = {text, terms};
        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;

        const local = [this._calculator, this._apps];
        if (this._settings.get_boolean('search-windows'))
            local.push(this._windows);

        let remote = [];
        if (this._settings.get_boolean('search-providers') &&
            text.trim().length >= PROVIDER_MIN_LENGTH) {
            const calculated = calculate(text) !== null;
            remote = this._providers.filter(
                source => !(calculated && source.id === CALCULATOR_APP));
        }

        let waiting = local.length + remote.length;
        const run = async source => {
            let items = [];
            try {
                items = await source.search(
                    query, this._settings.get_int('rows-per-section'), cancellable);
            } catch (error) {
                logError(error, `Lumen: ${source.id} search failed`);
            }
            if (cancellable.is_cancelled())
                return;
            this._onResults(source.id, source.title, items);
            if (--waiting === 0) {
                this._clearFinishTimeout();
                this._onFinished();
            }
        };
        this._finishId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FINISH_MS, () => {
            this._finishId = 0;
            this._onFinished();
            return GLib.SOURCE_REMOVE;
        });

        local.forEach(run);
        if (remote.length) {
            this._delayId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, PROVIDER_DELAY_MS, () => {
                this._delayId = 0;
                remote.forEach(run);
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _clearFinishTimeout() {
        if (this._finishId) {
            GLib.source_remove(this._finishId);
            this._finishId = 0;
        }
    }

    cancel() {
        this._clearFinishTimeout();
        if (this._delayId) {
            GLib.source_remove(this._delayId);
            this._delayId = 0;
        }
        this._cancellable?.cancel();
        this._cancellable = null;
    }

    destroy() {
        this.cancel();
        this._searchSettings.disconnectObject(this);
        Shell.AppSystem.get_default().disconnectObject(this);
        this._providers = [];
    }
}

import { connect } from '@here-io/studio';
import './styles.css';

/** @typedef {{ symbol: string, price: number, currency: string, source: string }} Quote */

const app = document.querySelector('#app');
const refreshButton = document.querySelector('#refresh');
const quote = document.querySelector('#quote');

if (!(app instanceof HTMLElement) || !(refreshButton instanceof HTMLButtonElement) || !(quote instanceof HTMLElement)) {
    throw new Error('The quote widget markup is incomplete.');
}

/** @typedef {'loading' | 'empty' | 'error' | 'data' | 'stale'} WidgetState */
const states = new Set(['loading', 'empty', 'error', 'data', 'stale']);

/** @param {WidgetState} state */
function showState(state) {
    if (!states.has(state)) return;
    quote.classList.add('is-visible');
    quote.dataset.state = state;
}

/** @param {unknown} value @returns {value is number} */
function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Validate and normalize the quote response before display.
 * @param {unknown} value
 * @returns {Quote | null}
 */
function sanitizeQuote(value) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const row = /** @type {Record<string, unknown>} */ (value);
    if (typeof row.symbol !== 'string' || !row.symbol.trim()) return null;
    if (!isFiniteNumber(row.price)) return null;
    if (typeof row.currency !== 'string' || !row.currency.trim()) return null;
    if (typeof row.source !== 'string' || !row.source.trim()) return null;
    return {
        symbol: row.symbol.trim(),
        price: row.price,
        currency: row.currency.trim(),
        source: row.source.trim(),
    };
}

/** @param {unknown} error @returns {string} */
function getErrorCode(error) {
    if (typeof error === 'object' && error !== null && 'code' in error) {
        const code = /** @type {{ code?: unknown }} */ (error).code;
        if (typeof code === 'string' && code.length > 0) return code;
    }
    return 'QUOTE_REQUEST_FAILED';
}

/** @param {string} code @returns {string} */
function friendlyError(code) {
    if (code === 'ERROR_STUDIO_CONNECTORS_UNAVAILABLE') {
        return 'Open this widget in HERE Enterprise Browser to load quotes.';
    }
    if (code === 'ERROR_STUDIO_CONNECTOR_USER_NOT_AUTHORIZED') {
        return 'Connect HERE Studio Connector in Manage Connectors, then try again.';
    }
    if (code === 'ERROR_STUDIO_CONNECTOR_NOT_ASSIGNED') {
        return "You don't have access to the quote connector. Ask your administrator for access.";
    }
    return "Couldn't load the MSFT quote. Please try again.";
}

/** @param {unknown} value @returns {string | null} */
function responseMessage(value) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const message = /** @type {Record<string, unknown>} */ (value).message;
    return typeof message === 'string' && message.trim() ? message.trim() : null;
}

async function refreshQuote() {
    // Clear the prior result and error metadata at the start of every user refresh.
    quote.textContent = '';
    quote.removeAttribute('data-error-code');
    showState('loading');
    quote.textContent = 'Loading MSFT…';
    refreshButton.setAttribute('aria-busy', 'true');

    try {
        const connectors = await connect();
        const available = await connectors.list();
        const connector = available.find((item) => item.kind === 'rest' && item.name === 'HERE Studio Connector');
        if (!connector) {
            const error = new Error('The quote connector is not available.');
            /** @type {Error & { code: string }} */ (error).code = 'CONNECTOR_NOT_AVAILABLE';
            throw error;
        }

        const response = await connectors.fetch(connector.connectorId, 'quote', { query: { symbol: 'MSFT' } });
        if (!response.ok) {
            let payload;
            try {
                payload = await response.json();
            } catch {
                payload = null;
            }
            const error = new Error(responseMessage(payload) || `Quote request failed (${response.status}).`);
            const payloadCode = typeof payload === 'object' && payload !== null && 'code' in payload
                ? /** @type {{ code?: unknown }} */ (payload).code
                : undefined;
            /** @type {Error & { code: string }} */ (error).code =
                typeof payloadCode === 'string' && payloadCode ? payloadCode : `HTTP_${response.status}`;
            throw error;
        }

        const data = sanitizeQuote(await response.json());
        if (!data) {
            const error = new Error('The quote response was incomplete or invalid.');
            /** @type {Error & { code: string }} */ (error).code = 'INVALID_QUOTE_RESPONSE';
            throw error;
        }

        // Plain text only: keep the four returned fields in the requested order, with spaces and no labels.
        quote.textContent = [data.symbol, String(data.price), data.currency, data.source].join(' ');
        showState('data');
        broadcastInstrument(data.symbol);
    } catch (error) {
        const code = getErrorCode(error);
        quote.textContent = friendlyError(code);
        quote.setAttribute('data-error-code', code);
        showState('error');
    } finally {
        refreshButton.removeAttribute('aria-busy');
    }
}

refreshButton.addEventListener('click', () => {
    void refreshQuote();
});

function initFdc3() {
    if (typeof window.fdc3 === 'undefined') return;
    try {
        window.fdc3.addContextListener('fdc3.instrument', (context) => {
            try {
                // This compact widget is pinned to MSFT; acknowledge only matching instrument context.
                const ticker = context?.id?.ticker;
                if (typeof ticker === 'string' && ticker.trim().toUpperCase() === 'MSFT') {
                    app.dataset.activeInstrument = 'MSFT';
                }
            } catch {
                // Ignore malformed context; connector refresh remains available.
            }
        });
    } catch {
        // FDC3 is optional in preview and standalone contexts.
    }
}

/** @param {string} ticker */
function broadcastInstrument(ticker) {
    if (typeof window.fdc3 === 'undefined') return;
    try {
        window.fdc3.broadcast({ type: 'fdc3.instrument', id: { ticker } });
    } catch {
        // The quote is already rendered; interop failure must not disrupt the widget.
    }
}

function applyThemeToDynamicContent() {
    const state = quote.dataset.state;
    const token = state === 'error'
        ? '--color-destructive'
        : state === 'empty' || state === 'loading'
            ? '--color-text-muted'
            : '--color-text';
    const color = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
    if (color) quote.style.color = color;
}

function initThemeListeners() {
    const colorScheme = window.matchMedia('(prefers-color-scheme: dark)');
    colorScheme.addEventListener('change', applyThemeToDynamicContent);
    const observer = new MutationObserver(applyThemeToDynamicContent);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    applyThemeToDynamicContent();
}

showState('empty');
quote.textContent = 'Refresh to load the MSFT quote.';
initFdc3();
initThemeListeners();

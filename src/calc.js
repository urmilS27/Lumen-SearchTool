// SPDX-License-Identifier: GPL-2.0-or-later
// A small arithmetic parser. It imports nothing, so Node can test it, and never evaluates code.

const CONSTANTS = {pi: Math.PI, e: Math.E};
const FUNCTIONS = {
    sqrt: Math.sqrt, abs: Math.abs, round: Math.round,
    sin: Math.sin, cos: Math.cos, tan: Math.tan,
    ln: Math.log, log: Math.log10,
};
const TOKEN = /\s*(?:(\d+(?:\.\d+)?|\.\d+)|([a-z]+)|([-+*/^%()]))/y;

function tokenize(text) {
    const source = text.toLowerCase()
        .replace(/[×]/g, '*').replace(/[÷]/g, '/').replace(/[−]/g, '-')
        .replace(/(?<=\d),(?=\d{3}(?!\d))/g, '')
        .trim();
    const tokens = [];
    TOKEN.lastIndex = 0;
    while (TOKEN.lastIndex < source.length) {
        const match = TOKEN.exec(source);
        if (!match)
            return null;
        const [, number, word, symbol] = match;
        if (number !== undefined)
            tokens.push({type: 'number', value: Number(number)});
        else
            tokens.push({type: word ? 'word' : 'symbol', value: word ?? symbol});
    }
    return tokens;
}

class Parser {
    constructor(tokens) {
        this._tokens = tokens;
        this._index = 0;
        this.operations = 0;
    }

    get done() {
        return this._index === this._tokens.length;
    }

    _take(...values) {
        const token = this._tokens[this._index];
        if (!token || token.type === 'number' || !values.includes(token.value))
            return null;
        this._index++;
        return token.value;
    }

    _expect(value) {
        if (!this._take(value))
            throw new SyntaxError(`expected ${value}`);
    }

    // Each level returns {value, percent}; percent marks a bare "10%", so that
    // "200 + 10%" adds ten percent of 200.
    sum() {
        let left = this.product();
        let operator;
        while ((operator = this._take('+', '-'))) {
            this.operations++;
            const right = this.product();
            const amount = right.percent ? left.value * right.value : right.value;
            left = {value: operator === '+' ? left.value + amount : left.value - amount};
        }
        return left;
    }

    product() {
        let left = this.unary();
        let operator;
        while ((operator = this._take('*', '/', 'of', 'x'))) {
            this.operations++;
            const right = this.unary();
            left = {value: operator === '/' ? left.value / right.value : left.value * right.value};
        }
        return left;
    }

    unary() {
        if (this._take('-')) {
            const operand = this.unary();
            return {...operand, value: -operand.value};
        }
        return this.power();
    }

    power() {
        const base = this.percent();
        if (!this._take('^'))
            return base;
        this.operations++;
        return {value: base.value ** this.unary().value};
    }

    percent() {
        const operand = {value: this.primary()};
        if (this._take('%')) {
            this.operations++;
            return {value: operand.value / 100, percent: true};
        }
        return operand;
    }

    primary() {
        if (this._take('(')) {
            const {value} = this.sum();
            this._expect(')');
            return value;
        }
        const token = this._tokens[this._index++];
        if (token?.type === 'number')
            return token.value;
        if (token?.type === 'word' && Object.hasOwn(CONSTANTS, token.value))
            return CONSTANTS[token.value];
        if (token?.type === 'word' && Object.hasOwn(FUNCTIONS, token.value)) {
            this.operations++;
            this._expect('(');
            const {value} = this.sum();
            this._expect(')');
            return FUNCTIONS[token.value](value);
        }
        throw new SyntaxError('expected a number');
    }
}

/**
 * @param {string} text - what the user typed
 * @returns {string|null} the answer, or null when the text is not a calculation
 */
export function calculate(text) {
    const tokens = tokenize(text);
    if (!tokens?.length)
        return null;

    const parser = new Parser(tokens);
    let value;
    try {
        ({value} = parser.sum());
    } catch (error) {
        if (error instanceof SyntaxError)
            return null;
        throw error;
    }

    if (!parser.done || parser.operations === 0 || !Number.isFinite(value))
        return null;
    // Twelve digits hides binary noise such as 0.1 + 0.2 = 0.30000000000000004.
    // Adding zero turns -0 into 0.
    return String(Number(value.toPrecision(12)) + 0);
}

import assert from 'node:assert/strict';
import {test} from 'node:test';

import {calculate} from '../src/calc.js';

const answers = {
    '2+2': '4',
    '2 + 3 * 4': '14',
    '(2 + 3) * 4': '20',
    '2^3^2': '512',
    '-2^2': '-4',
    '2^-1': '0.5',
    '10 / 4': '2.5',
    '0.1 + 0.2': '0.3',
    '1,200 * 3': '3600',
    '15% of 240': '36',
    '200 + 10%': '220',
    '200 - 10%': '180',
    'sqrt(144)': '12',
    '2 * pi': '6.28318530718',
    '6 × 7': '42',
    '0 * -1': '0',
};

for (const [text, expected] of Object.entries(answers))
    test(`${text} = ${expected}`, () => assert.equal(calculate(text), expected));

for (const text of ['', ' ', '42', 'firefox', 'pi', 'e', '2 +', '(2', '2 2', '1/0', '1 + 1,2',
    'constructor(1)', 'sqrt 4', '2 + $'])
    test(`"${text}" is not a calculation`, () => assert.equal(calculate(text), null));

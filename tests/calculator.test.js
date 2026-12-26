import './setup-env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateExpression } from '../src/services/calculator.js';

test('basic arithmetic', () => {
    assert.equal(evaluateExpression('2 + 2'), 4);
    assert.equal(evaluateExpression('2 + 2 * 3'), 8);
    assert.equal(evaluateExpression('(2 + 2) * 3'), 12);
    assert.equal(evaluateExpression('10 / 4'), 2.5);
    assert.equal(evaluateExpression('10 % 3'), 1);
    assert.equal(evaluateExpression('2 ^ 3 ^ 2'), 512);
    assert.equal(evaluateExpression('-5 + 3'), -2);
    assert.equal(evaluateExpression('2 x 4'), 8);
    assert.equal(evaluateExpression('1.5 * 2'), 3);
});

test('division by zero and malformed input are rejected', () => {
    assert.throws(() => evaluateExpression('1 / 0'), /Division by zero/);
    assert.throws(() => evaluateExpression('1 +'), /Invalid expression/);
    assert.throws(() => evaluateExpression('(1 + 2'), /Mismatched parentheses/);
    assert.throws(() => evaluateExpression('process.exit(1)'), /Unexpected character/);
    assert.throws(() => evaluateExpression(''), /Empty expression/);
    assert.throws(() => evaluateExpression('9'.repeat(201)), /too long/);
});

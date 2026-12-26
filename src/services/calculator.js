/**
 * Safe arithmetic evaluator.
 *
 * Supports + - * / % ^, parentheses and unary minus. No eval, no function
 * calls, no identifiers — a command input can never execute code.
 */

const PRECEDENCE = new Map([
    ['+', 2],
    ['-', 2],
    ['*', 3],
    ['/', 3],
    ['%', 3],
    ['^', 4],
    ['u-', 5]
]);

const RIGHT_ASSOCIATIVE = new Set(['^', 'u-']);

function tokenize(input) {
    const source = String(input ?? '').replace(/\s+/g, '');
    if (source.length === 0) throw new Error('Empty expression');
    if (source.length > 200) throw new Error('Expression is too long');
    const tokens = [];
    let index = 0;
    let previous = null;

    while (index < source.length) {
        const char = source[index];
        if (/[0-9.]/.test(char)) {
            let number = '';
            let dots = 0;
            while (index < source.length && /[0-9.]/.test(source[index])) {
                if (source[index] === '.') dots += 1;
                number += source[index];
                index += 1;
            }
            if (dots > 1 || number === '.') throw new Error(`Invalid number "${number}"`);
            tokens.push({ type: 'number', value: Number(number) });
            previous = 'number';
            continue;
        }
        if (char === '(') {
            tokens.push({ type: 'paren', value: '(' });
            previous = '(';
            index += 1;
            continue;
        }
        if (char === ')') {
            tokens.push({ type: 'paren', value: ')' });
            previous = ')';
            index += 1;
            continue;
        }
        if (['+', '-', '*', '/', '%', '^'].includes(char)) {
            const isUnary = char === '-' && (previous === null || previous === 'operator' || previous === '(');
            tokens.push({ type: 'operator', value: isUnary ? 'u-' : char });
            previous = 'operator';
            index += 1;
            continue;
        }
        if (char === 'x' || char === 'X') {
            tokens.push({ type: 'operator', value: '*' });
            previous = 'operator';
            index += 1;
            continue;
        }
        throw new Error(`Unexpected character "${char}"`);
    }
    return tokens;
}

function toRPN(tokens) {
    const output = [];
    const operators = [];
    for (const token of tokens) {
        if (token.type === 'number') {
            output.push(token);
            continue;
        }
        if (token.type === 'paren') {
            if (token.value === '(') {
                operators.push(token);
            } else {
                while (operators.length > 0 && operators[operators.length - 1].value !== '(') {
                    output.push(operators.pop());
                }
                if (operators.length === 0) throw new Error('Mismatched parentheses');
                operators.pop();
            }
            continue;
        }
        const currentPrecedence = PRECEDENCE.get(token.value);
        while (operators.length > 0) {
            const top = operators[operators.length - 1];
            if (top.type === 'paren') break;
            const topPrecedence = PRECEDENCE.get(top.value);
            if (
                topPrecedence > currentPrecedence ||
                (topPrecedence === currentPrecedence && !RIGHT_ASSOCIATIVE.has(token.value))
            ) {
                output.push(operators.pop());
                continue;
            }
            break;
        }
        operators.push(token);
    }
    while (operators.length > 0) {
        const top = operators.pop();
        if (top.type === 'paren') throw new Error('Mismatched parentheses');
        output.push(top);
    }
    return output;
}

function evaluateRPN(tokens) {
    const stack = [];
    for (const token of tokens) {
        if (token.type === 'number') {
            stack.push(token.value);
            continue;
        }
        if (token.value === 'u-') {
            if (stack.length < 1) throw new Error('Invalid expression');
            stack.push(-stack.pop());
            continue;
        }
        if (stack.length < 2) throw new Error('Invalid expression');
        const right = stack.pop();
        const left = stack.pop();
        let result;
        switch (token.value) {
            case '+':
                result = left + right;
                break;
            case '-':
                result = left - right;
                break;
            case '*':
                result = left * right;
                break;
            case '/':
                if (right === 0) throw new Error('Division by zero');
                result = left / right;
                break;
            case '%':
                if (right === 0) throw new Error('Division by zero');
                result = left % right;
                break;
            case '^':
                result = left ** right;
                break;
            default:
                throw new Error(`Unknown operator "${token.value}"`);
        }
        if (!Number.isFinite(result)) throw new Error('Result is not a finite number');
        stack.push(result);
    }
    if (stack.length !== 1) throw new Error('Invalid expression');
    return stack[0];
}

export function evaluateExpression(input) {
    return evaluateRPN(toRPN(tokenize(input)));
}

/** Minimal, dependency-free CLI argument parsing and validation. */

import { maskPhone } from '../utils/jid.js';

export { maskPhone };

export function parseCliArgs(argv = []) {
    const positional = [];
    const options = {};
    for (let index = 0; index < argv.length; index += 1) {
        const token = argv[index];
        if (token === '--') {
            positional.push(...argv.slice(index + 1));
            break;
        }
        if (token.startsWith('--')) {
            const body = token.slice(2);
            const equals = body.indexOf('=');
            if (equals !== -1) {
                options[body.slice(0, equals)] = body.slice(equals + 1);
                continue;
            }
            const next = argv[index + 1];
            if (next !== undefined && !next.startsWith('--')) {
                options[body] = next;
                index += 1;
            } else {
                options[body] = true;
            }
            continue;
        }
        positional.push(token);
    }
    return {
        command: positional[0] ?? null,
        positional: positional.slice(1),
        options
    };
}

export function requireOption(options, name) {
    const value = options[name];
    if (value === undefined || value === null || value === '' || value === true) {
        throw new Error(`Missing required option --${name}`);
    }
    return String(value);
}

export function optionalOption(options, name, fallback = null) {
    const value = options[name];
    if (value === undefined || value === null || value === true || value === '') return fallback;
    return String(value);
}

export function flag(options, name, fallback = false) {
    if (options[name] === undefined) return fallback;
    return options[name] !== false && options[name] !== 'false' && options[name] !== '0';
}

export function validateSessionId(id) {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id)) {
        throw new Error(
            `Invalid session id "${id}". Use 1-64 characters: letters, digits, dash or underscore.`
        );
    }
    return id;
}

export function printTable(rows, columns) {
    if (rows.length === 0) {
        console.log('(no rows)');
        return;
    }
    const widths = columns.map((column) => column.key.length);
    for (const row of rows) {
        columns.forEach((column, index) => {
            const value = String(column.format ? column.format(row[column.key], row) : row[column.key] ?? '');
            widths[index] = Math.max(widths[index], value.length);
        });
    }
    const line = (cells) => cells.map((cell, index) => cell.padEnd(widths[index])).join('  ').trimEnd();
    console.log(line(columns.map((column) => column.key)));
    console.log(line(columns.map((column, index) => '-'.repeat(widths[index]))));
    for (const row of rows) {
        console.log(
            line(
                columns.map((column) =>
                    String(column.format ? column.format(row[column.key], row) : row[column.key] ?? '')
                )
            )
        );
    }
}

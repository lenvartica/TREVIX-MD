/** Two-player Tic-Tac-Toe rooms, kept in memory. */

import { randomBytes } from 'node:crypto';
import { PairingError } from './pairing-service.js';

const TTL = 60 * 60_000;
const MAX_ROOMS = 500;

export function createRooms() {
    const rooms = new Map();
    const view = (room) => ({ board: room.board, turn: room.turn, full: room.players.length === 2 });
    const get = (id) => {
        const room = rooms.get(id);
        if (!room || Date.now() - room.at > TTL) throw new PairingError('This game has ended. Start a new one.', 404);
        return room;
    };
    const over = (b) =>
        [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]].some(
            ([a, c, d]) => b[a] && b[a] === b[c] && b[a] === b[d]
        );

    return {
        create() {
            for (const [id, room] of rooms) if (Date.now() - room.at > TTL) rooms.delete(id);
            if (rooms.size >= MAX_ROOMS) rooms.delete(rooms.keys().next().value);
            const id = randomBytes(5).toString('hex');
            rooms.set(id, { board: Array(9).fill(''), turn: 'X', players: [], at: Date.now() });
            return { id };
        },
        join(id) {
            const room = get(id);
            if (room.players.length >= 2) throw new PairingError('This game already has two players.', 409);
            const player = { token: randomBytes(9).toString('hex'), mark: room.players.length ? 'O' : 'X' };
            room.players.push(player);
            return { ...view(room), ...player };
        },
        state: (id) => view(get(id)),
        move(id, { token, cell }) {
            const room = get(id);
            const player = room.players.find((p) => p.token === token);
            const legal = player && player.mark === room.turn && room.players.length === 2;
            if (!legal || !Number.isInteger(cell) || cell < 0 || cell > 8 || room.board[cell] || over(room.board)) {
                throw new PairingError('That move is not allowed.', 409);
            }
            room.board[cell] = player.mark;
            room.turn = player.mark === 'X' ? 'O' : 'X';
            room.at = Date.now();
            return view(room);
        }
    };
}

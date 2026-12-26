/**
 * Command execution pipeline.
 *
 * Order of operations matches the documented message pipeline:
 * permission checks -> cooldown -> handler -> statistics/history.
 * Rate limiting runs before permission checks to absorb abuse cheaply.
 */

import { CooldownError, PermissionError, RateLimitError } from '../utils/errors.js';
import { parseCommand } from './parser.js';
import { checkPermission } from './permissions.js';
import { createCommandContext } from './context.js';
import { formatDuration } from '../utils/text.js';

export class CommandExecutor {
    constructor({ config, logger, repository, registry, metrics, cooldowns, rateLimiter, storage }) {
        this.config = config;
        this.logger = logger;
        this.repository = repository;
        this.registry = registry;
        this.metrics = metrics;
        this.cooldowns = cooldowns;
        this.rateLimiter = rateLimiter;
        this.storage = storage;
    }

    /**
     * @returns {Promise<{handled: boolean, success?: boolean, command?: string, unknown?: string, durationMs?: number}>}
     */
    async execute({ session, parsed }) {
        const prefix = await this.repository
            .getPrefix(session.id, this.config.defaultPrefix)
            .catch(() => this.config.defaultPrefix);

        const match = parseCommand({
            text: parsed.text,
            prefixes: [prefix],
            botJid: session.socket?.user?.id ?? null
        });
        if (!match) return { handled: false };

        const command = this.registry.get(match.name);
        if (!command) return { handled: false, unknown: match.name };

        const disabled = await this.repository
            .getDisabledCommands(session.id)
            .catch(() => []);
        if (disabled.includes(command.name)) {
            return { handled: true, success: true, disabled: true, command: command.name };
        }

        const ctx = createCommandContext({
            session,
            manager: session.manager,
            parsed,
            command,
            args: match.args,
            rawArgs: match.rawArgs,
            prefix,
            repository: this.repository,
            logger: this.logger,
            config: this.config,
            metrics: this.metrics,
            storage: this.storage
        });

        const owner = await ctx.isOwner();

        if (!owner) {
            const rate = this.rateLimiter.consume(`${session.id}:${parsed.senderJid}`);
            if (!rate.allowed) {
                this.metrics.increment('command.rate_limited', 1, { sessionId: session.id });
                await ctx
                    .reply(`⏳ You are sending commands too quickly. Try again in ${Math.ceil(rate.remainingMs / 1000)}s.`)
                    .catch(() => {});
                return { handled: true, success: true, rateLimited: true, command: command.name };
            }
        }

        try {
            await checkPermission(command, ctx);
        } catch (error) {
            if (error instanceof PermissionError) {
                this.metrics.increment('command.permission_denied', 1, {
                    sessionId: session.id,
                    command: command.name
                });
                await ctx.reply(`🚫 ${error.message}`).catch(() => {});
                return { handled: true, success: true, permissionDenied: true, command: command.name };
            }
            throw error;
        }

        if (command.groupOnly && !parsed.isGroup) {
            await ctx.reply('🚫 This command only works inside a group.').catch(() => {});
            return { handled: true, success: true, groupOnly: true, command: command.name };
        }

        if (!owner) {
            const cooldown = this.cooldowns.consume({
                sessionId: session.id,
                commandName: command.name,
                senderJid: parsed.senderJid,
                cooldownSeconds: command.cooldown
            });
            if (!cooldown.allowed) {
                this.metrics.increment('command.cooldown', 1, { sessionId: session.id, command: command.name });
                await ctx
                    .reply(`⏳ Please wait ${Math.ceil(cooldown.remainingMs / 1000)}s before using *${command.name}* again.`)
                    .catch(() => {});
                return { handled: true, success: true, cooldown: true, command: command.name };
            }
        }

        const startedAt = Date.now();
        let success = true;
        let errorCode = null;

        try {
            await command.handler(ctx);
        } catch (error) {
            success = false;
            errorCode = error?.code ?? 'E_COMMAND';
            this.logger.error(
                { err: error, sessionId: session.id, command: command.name, senderJid: parsed.senderJid },
                'Command handler failed'
            );
            if (error instanceof PermissionError) {
                await ctx.reply(`🚫 ${error.message}`).catch(() => {});
            } else if (error instanceof RateLimitError) {
                await ctx.reply(`⏳ ${error.message}`).catch(() => {});
            } else if (error instanceof CooldownError) {
                await ctx.reply(`⏳ ${error.message}`).catch(() => {});
            } else if (error?.code && String(error.code).startsWith('E_')) {
                await ctx.reply(`❌ ${error.message}`).catch(() => {});
            } else {
                await ctx.reply('❌ Command failed. Please try again later.').catch(() => {});
            }
        }

        const durationMs = Date.now() - startedAt;

        await this.repository
            .recordCommand({
                sessionId: session.id,
                commandName: command.name,
                senderJid: parsed.senderJid,
                chatJid: parsed.chatJid,
                isGroup: parsed.isGroup,
                success,
                durationMs,
                errorCode
            })
            .catch((error) => this.logger.warn({ err: error }, 'Failed to record command history'));

        await this.repository
            .markMessageCommand(session.id, parsed.messageId, command.name)
            .catch(() => {});

        await this.repository
            .incrementStatistics(session.id, { commands: 1, failed: success ? 0 : 1 })
            .catch(() => {});
        await this.repository
            .incrementCommandCount(session.id, parsed.senderJid)
            .catch(() => {});
        await this.repository.addXp(session.id, parsed.senderJid, 1).catch(() => {});

        this.metrics.increment('command.executed', 1, { sessionId: session.id, command: command.name, success });
        this.metrics.observe('command.duration_ms', durationMs, { command: command.name });

        this.logger.debug(
            { sessionId: session.id, command: command.name, success, duration: formatDuration(durationMs) },
            'Command executed'
        );

        return { handled: true, success, command: command.name, durationMs, errorCode };
    }
}

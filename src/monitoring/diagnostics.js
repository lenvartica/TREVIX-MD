/** Runtime diagnostics exposed to the CLI and owner commands. */

export function collectDiagnostics({ config, metrics, sessionManager = null, storage = null }) {
    const memory = process.memoryUsage();
    const cpu = process.cpuUsage();
    const rssMb = memory.rss / 1_048_576;
    return {
        pid: process.pid,
        platform: `${process.platform} ${process.arch}`,
        nodeVersion: process.version,
        appVersion: config.version,
        uptimeMs: process.uptime() * 1_000,
        memory: {
            rssMb: Math.round(rssMb * 10) / 10,
            heapTotalMb: Math.round((memory.heapTotal / 1_048_576) * 10) / 10,
            heapUsedMb: Math.round((memory.heapUsed / 1_048_576) * 10) / 10,
            externalMb: Math.round((memory.external / 1_048_576) * 10) / 10,
            limitMb: config.memoryLimitMb,
            usagePercent: Math.round((rssMb / config.memoryLimitMb) * 1000) / 10
        },
        cpu: {
            userMs: Math.round(cpu.user / 1_000),
            systemMs: Math.round(cpu.system / 1_000)
        },
        sessions: sessionManager
            ? {
                  active: sessionManager.activeCount,
                  max: config.maxActiveSessions,
                  instanceId: sessionManager.instanceId
              }
            : null,
        metrics: metrics.summary()
    };
}

export async function collectFullDiagnostics(options) {
    const diagnostics = collectDiagnostics(options);
    const storageUsage = options.storage ? await options.storage.usage().catch(() => null) : null;
    const database = options.database ? await options.database.health() : null;
    return { ...diagnostics, storage: storageUsage, database };
}

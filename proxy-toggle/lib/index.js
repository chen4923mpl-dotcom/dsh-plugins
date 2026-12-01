import { createRequire } from 'node:module';
import { installProxyFromEnvironment } from '@deepseek-ai/dsh-http-proxy';
import z from '@deepseek-ai/schemastery';
import { childBypass, directHost } from './routing.js';
import { installWindowsProxy } from './windows-proxy.js';
export const name = 'proxy-toggle';
const defaultProxy = 'http://127.0.0.1:10808';
const prefix = '[proxy-toggle]';
const proxyEnvNames = new Set(['http_proxy', 'https_proxy', 'all_proxy', 'no_proxy']);
export const Config = z.object({
    enabled: z.boolean().default(false).description('Route mainland and local requests directly and other requests through the proxy'),
    proxyUrl: z.string().default(defaultProxy).description('HTTP(S) proxy URL used while enabled'),
    systemProxy: z.boolean().default(false).description('Also publish a Windows system proxy PAC while enabled'),
    selfTest: z.boolean().default(true).description('Check the proxy and mainland routes when enabled'),
});
function parseProxy(input) {
    const url = new URL(input);
    if (!/^https?:\/\//i.test(input) || url.pathname !== '/' || url.search || url.hash) {
        throw new Error('expected an HTTP(S) proxy URL without a path, query or fragment');
    }
    return url;
}
function clearProxyEnv() {
    for (const key of Object.keys(process.env)) {
        if (proxyEnvNames.has(key.toLowerCase()))
            delete process.env[key];
    }
}
function publishChildEnv(proxyUrl) {
    const values = {
        http_proxy: proxyUrl,
        https_proxy: proxyUrl,
        all_proxy: proxyUrl,
        no_proxy: childBypass,
    };
    clearProxyEnv();
    for (const [key, value] of Object.entries(values)) {
        process.env[key] = value;
        process.env[key.toUpperCase()] = value;
    }
}
function errorMessage(error) {
    if (error instanceof AggregateError)
        return error.message + ': ' + error.errors.map(errorMessage).join('; ');
    if (!(error instanceof Error))
        return String(error);
    return error.cause instanceof Error ? error.message + ': ' + errorMessage(error.cause) : error.message;
}
const canaries = [
    { route: 'proxy', url: 'https://raw.githubusercontent.com/chen4923mpl-dotcom/dsh-plugins/main/index.json', expected: 200 },
    { route: 'direct', url: 'https://registry.npmmirror.com/' },
];
async function selfTest(logger, lifetime) {
    await Promise.all(canaries.map(async ({ route, url, expected }) => {
        const label = prefix + ' self-test: ' + route + ' route';
        try {
            const response = await fetch(url, {
                redirect: 'manual',
                signal: AbortSignal.any([lifetime, AbortSignal.timeout(8000)]),
            });
            const { status } = response;
            await response.body?.cancel();
            if (lifetime.aborted)
                return;
            if (expected !== undefined && status !== expected)
                logger.warn(label + ' FAILED (HTTP ' + status + ', expected ' + expected + ')');
            else
                logger.info(label + ' OK (' + status + ')');
        }
        catch (error) {
            if (!lifetime.aborted)
                logger.warn(label + ' FAILED: ' + errorMessage(error));
        }
    }));
}
export function apply(ctx, config) {
    if (!config.enabled)
        return;
    ctx.effect(async () => {
        const logger = ctx.logger;
        const proxyUrl = (config.proxyUrl ?? defaultProxy).trim();
        let proxy;
        try {
            proxy = parseProxy(proxyUrl);
        }
        catch {
            logger.warn(prefix + ' invalid proxyUrl. Proxy requests will fail until an HTTP(S) proxy URL is configured.');
        }
        // Resolve the pinned Undici dependency from the proxy helper's own package.
        // This works with pnpm's strict dependency layout and shares the host API.
        const require = createRequire(import.meta.resolve('@deepseek-ai/dsh-http-proxy'));
        const { Agent, Pool, ProxyAgent, getGlobalDispatcher, setGlobalDispatcher } = require('undici');
        const previous = getGlobalDispatcher();
        const previousEnv = Object.entries(process.env).filter(([key]) => proxyEnvNames.has(key.toLowerCase()));
        const agent = new Agent({
            factory(origin, options) {
                if (directHost(new URL(origin).hostname))
                    return new Pool(origin, options);
                if (!proxy)
                    throw new Error('No valid proxyUrl configured for this request');
                return new ProxyAgent({ ...options, uri: proxy.href, proxyTunnel: true });
            },
        });
        // Suspend the built-in policy so its child environment overlay cannot
        // replace our published values with the launcher environment.
        const resumeHostPolicy = await installProxyFromEnvironment({ get: () => undefined }, message => logger.warn(message));
        if (proxy)
            publishChildEnv(proxyUrl);
        setGlobalDispatcher(agent);
        logger.info(prefix + ' mainland routing enabled');
        const lifetime = new AbortController();
        let restoreWindows;
        if (config.selfTest ?? true) {
            void selfTest(logger, lifetime.signal).catch(error => logger.warn(prefix + ' self-test failed: ' + errorMessage(error)));
        }
        if (config.systemProxy) {
            if (process.platform !== 'win32')
                logger.warn(prefix + ' systemProxy is available only on Windows');
            else if (proxy) {
                try {
                    restoreWindows = await installWindowsProxy(proxy);
                }
                catch (error) {
                    logger.warn(prefix + ' system proxy setup failed: ' + errorMessage(error));
                }
            }
        }
        return async () => {
            lifetime.abort();
            // The host helper can install an intermediate direct dispatcher. Restore
            // both its policy state and the original global dispatcher.
            const resume = resumeHostPolicy();
            setGlobalDispatcher(previous);
            clearProxyEnv();
            for (const [key, value] of previousEnv) {
                if (value !== undefined)
                    process.env[key] = value;
            }
            try {
                await restoreWindows?.();
            }
            catch (error) {
                logger.warn(prefix + ' system proxy restore failed: ' + errorMessage(error));
            }
            finally {
                await Promise.all([resume, agent.close()]);
            }
        };
    }, 'proxy-toggle.install()');
}

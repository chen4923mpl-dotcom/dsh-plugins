/**
 * Runtime outbound-proxy toggle for DeepSeek Harness.
 *
 * The harness launcher resolves one proxy policy from the launch environment
 * and installs it as undici's global dispatcher before any plugin mounts.
 * This plugin re-resolves that policy from its own plugin configuration
 * instead: while it is mounted, the process routes outbound `fetch` (which
 * includes LLM traffic) through the configured proxy, or directly when the
 * toggle is off — regardless of the launch environment.
 *
 * Toggling is a configuration change: the Loader restarts this plugin's
 * fiber, the effect below disposes the previous install (restoring the
 * dispatcher it replaced), and `apply` runs again with the new values, so a
 * change in the Plugins page takes effect without restarting the app. Only
 * requests started after the change see the new route.
 * @module dsh-plugin-proxy-toggle
 */
import { installProxyFromEnvironment } from '@deepseek-ai/dsh-http-proxy';
import z from '@deepseek-ai/schemastery';
export const name = 'proxy-toggle';
export const Config = z.object({
    enabled: z.boolean().default(false).description('Proxy on/off: on routes outbound requests through the proxy below; off connects directly'),
    proxyUrl: z.string().default('http://127.0.0.1:10808').description('Proxy URL (http:// or https://), used while the proxy is on'),
});
/**
 * Build the synthetic environment `installProxyFromEnvironment` resolves
 * from. With a proxy URL, both schemes route through it and loopback stays
 * direct; without one, the lookup is empty and resolution yields the direct
 * policy. Lookup is case-insensitive because resolution asks for the
 * lowercase name first and the uppercase spelling as its fallback.
 * @param proxyUrl - the proxy to route through, or `undefined` for direct.
 * @returns an {@link EnvLookup} over the synthetic values.
 */
function syntheticEnv(proxyUrl) {
    const values = proxyUrl === undefined
        ? {}
        : {
            http_proxy: proxyUrl,
            https_proxy: proxyUrl,
            no_proxy: '127.0.0.1,localhost,::1',
        };
    return {
        get(name) {
            const value = values[name.toLowerCase()];
            return value === undefined ? undefined : { value };
        },
    };
}
/**
 * Mount the configured proxy policy for this fiber's lifetime.
 * @param ctx - the plugin's Cordis context; the install is owned by an
 * effect on it, so fiber disposal or a config-change restart restores the
 * dispatcher and environment the install replaced.
 * @param config - the resolved plugin configuration.
 */
export function apply(ctx, config) {
    ctx.effect(async () => {
        const env = syntheticEnv(config.enabled ? config.proxyUrl : undefined);
        return await installProxyFromEnvironment(env, (message) => {
            ctx.logger.warn(message);
        });
    }, 'proxy-toggle.install()');
}

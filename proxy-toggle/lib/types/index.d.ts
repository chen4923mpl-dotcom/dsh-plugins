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
import type { Context } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
export declare const name = "proxy-toggle";
/** Plugin configuration, as resolved after the {@link Config} defaults apply. */
export interface Config {
    /** Route outbound requests through `proxyUrl` when true; connect directly when false. */
    enabled: boolean;
    /** HTTP(S) proxy URL used while `enabled` is true. SOCKS URLs are not supported. */
    proxyUrl: string;
}
export declare const Config: z<Config>;
/**
 * Mount the configured proxy policy for this fiber's lifetime.
 * @param ctx - the plugin's Cordis context; the install is owned by an
 * effect on it, so fiber disposal or a config-change restart restores the
 * dispatcher and environment the install replaced.
 * @param config - the resolved plugin configuration.
 */
export declare function apply(ctx: Context, config: Config): void;

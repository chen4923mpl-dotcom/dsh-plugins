import type { Context } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
export declare const name = "proxy-toggle";
export interface Config {
    enabled?: boolean;
    proxyUrl?: string;
    systemProxy?: boolean;
    selfTest?: boolean;
}
export declare const Config: z<Config>;
export declare function apply(ctx: Context, config: Config): void;

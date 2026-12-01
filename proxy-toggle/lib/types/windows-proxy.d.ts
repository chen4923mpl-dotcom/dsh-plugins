export declare function servePac(proxy: URL): Promise<{
    url: string;
    close: () => Promise<void>;
}>;
export declare function installWindowsProxy(proxy: URL): Promise<() => Promise<void>>;

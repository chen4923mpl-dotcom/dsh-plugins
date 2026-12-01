import { mainlandIPv4 } from './cn-ipv4.js';
// Editable mainland service suffixes. A suffix matches its apex and subdomains.
export const mainlandDomains = [
    'qq.com', 'weixin.qq.com', 'tencent.com', 'gtimg.com', 'qcloud.com', 'myqcloud.com',
    'weiyun.com', 'taobao.com', 'tmall.com', 'alibaba.com', 'alicdn.com', 'aliyun.com',
    'aliyuncs.com', 'alipay.com', 'alipayobjects.com', 'antgroup.com', 'jd.com', 'jdcloud.com',
    '360buyimg.com', 'baidu.com', 'bdimg.com', 'bdstatic.com', 'bcebos.com', 'bilibili.com',
    'bilivideo.com', 'hdslb.com', '163.com', '126.com', 'netease.com', 'youdao.com',
    'zhihu.com', 'zhimg.com', 'weibo.com', 'sina.com', 'sinaimg.com', 'douyin.com',
    'douyinpic.com', 'bytedance.com', 'feishu.com', 'toutiao.com', 'ixigua.com',
    'npmmirror.com', 'mi.com', 'xiaomi.com', 'huawei.com', 'huaweicloud.com', 'vmall.com',
    'oppo.com', 'vivo.com', 'meituan.com', 'dianping.com', 'pinduoduo.com', 'yangkeduo.com',
    'kuaishou.com', 'ksapisrv.com', 'xiaohongshu.com', 'xhscdn.com', 'amap.com', 'autonavi.com',
    'ctrip.com', 'qunar.com', 'sogou.com', 'sohu.com', 'iqiyi.com', 'youku.com',
    'cctv.com', 'people.com.cn', 'gov.cn', 'chinamobile.com', 'chinatelecom.com.cn',
    'xingchiapi.com',
];
const domainSuffixes = ['localhost', 'cn', 'local', 'lan', 'home', ...mainlandDomains];
const lanIPv4 = ['10.0.0.0/8', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.168.0.0/16'];
// These functions are also emitted into the PAC. Keep their syntax ES5-compatible
// and supply every helper explicitly. Neither route makes a DNS query.
function ipv4Number(host) {
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(host))
        return -1;
    var octets = host.split('.');
    var address = 0;
    for (var i = 0; i < octets.length; i++) {
        var octet = Number(octets[i]);
        if (octet > 255)
            return -1;
        address = address * 256 + octet;
    }
    return address;
}
function ipv6Groups(host) {
    var tail = /[^:]+$/.exec(host);
    if (tail && tail[0].indexOf('.') >= 0) {
        var ipv4 = ipv4Number(tail[0]);
        if (ipv4 < 0)
            return [];
        host = host.slice(0, tail.index) + (ipv4 >>> 16).toString(16) + ':' + (ipv4 & 65535).toString(16);
    }
    var sides = host.split('::');
    var left = sides[0] ? sides[0].split(':') : [];
    var right = sides[1] ? sides[1].split(':') : [];
    if (sides.length > 2 || (sides.length === 2 && left.length + right.length >= 8))
        return [];
    if (sides.length === 2)
        while (left.length + right.length < 8)
            left.push('0');
    var parts = left.concat(right);
    if (parts.length !== 8)
        return [];
    var groups = [];
    for (var i = 0; i < parts.length; i++) {
        if (!/^[0-9a-f]{1,4}$/.test(parts[i]))
            return [];
        groups.push(parseInt(parts[i], 16));
    }
    return groups;
}
function inRanges(address, ranges) {
    var low = 0;
    var high = ranges.length - 1;
    while (low <= high) {
        var middle = (low + high) >>> 1;
        var range = ranges[middle];
        if (address < range[0])
            high = middle - 1;
        else if (address > range[1])
            low = middle + 1;
        else
            return true;
    }
    return false;
}
function isDirect(hostname, lan, mainland, suffixes, matchesSuffix) {
    var host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
    if (host.indexOf(':') >= 0) {
        var groups = ipv6Groups(host);
        if (groups.length === 0)
            return false;
        if ((groups[0] & 0xfe00) === 0xfc00 || (groups[0] & 0xffc0) === 0xfe80)
            return true;
        for (var i = 0; i < 5; i++)
            if (groups[i] !== 0)
                return false;
        if (groups[5] === 0)
            return groups[6] === 0 && groups[7] === 1;
        return groups[5] === 0xffff && inRanges(groups[6] * 65536 + groups[7], lan);
    }
    var address = ipv4Number(host);
    if (address >= 0)
        return inRanges(address, lan) || inRanges(address, mainland);
    for (var j = 0; j < suffixes.length; j++) {
        if (host === suffixes[j] || matchesSuffix(host, '.' + suffixes[j]))
            return true;
    }
    return false;
}
function ranges(prefixes) {
    const sorted = prefixes.map(prefix => {
        const [address, bits] = prefix.split('/');
        const first = ipv4Number(address);
        return [first, first + 2 ** (32 - Number(bits)) - 1];
    }).sort(([a], [b]) => a - b);
    const merged = [];
    for (const range of sorted) {
        const previous = merged.at(-1);
        if (previous && range[0] <= previous[1] + 1)
            previous[1] = Math.max(previous[1], range[1]);
        else
            merged.push(range);
    }
    return merged;
}
const lanRanges = ranges(lanIPv4);
const mainlandRanges = ranges(mainlandIPv4);
export function directHost(host) {
    return isDirect(host, lanRanges, mainlandRanges, domainSuffixes, (name, suffix) => name.endsWith(suffix));
}
export const childBypass = [
    'localhost', '127.0.0.1', '::1', '.cn', '.local', '.lan', '.home',
    ...mainlandDomains
        .filter(domain => !domain.endsWith('.cn') && !mainlandDomains.some(parent => domain.endsWith('.' + parent)))
        .flatMap(domain => [domain, '.' + domain]),
].join(',');
export function createPac(proxy) {
    const port = proxy.port || (proxy.protocol === 'https:' ? '443' : '80');
    const directive = (proxy.protocol === 'https:' ? 'HTTPS ' : 'PROXY ') + proxy.hostname + ':' + port;
    return [
        ipv4Number, ipv6Groups, inRanges, isDirect,
        'var lan = ' + JSON.stringify(lanRanges) + ';',
        'var mainland = ' + JSON.stringify(mainlandRanges) + ';',
        'var suffixes = ' + JSON.stringify(domainSuffixes) + ';',
        'function FindProxyForURL(url, host) {',
        '  return isDirect(host, lan, mainland, suffixes, dnsDomainIs) ? "DIRECT" : ' + JSON.stringify(directive) + ';',
        '}',
    ].join('\n');
}

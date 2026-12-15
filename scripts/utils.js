import path from "path";
import dns from "dns";
import net from "net";
import http from "http";
import https from "https";

export function getArgs() {
    const args = {};
    process.argv.slice(2, process.argv.length).forEach((arg) => {
        // long arg
        if (arg.slice(0, 2) === "--") {
            const longArg = arg.split("=");
            args[longArg[0].slice(2, longArg[0].length)] = longArg[1];
        }
        // flags
        else if (arg[0] === "-") {
            const flags = arg.slice(1, arg.length).split("");
            flags.forEach((flag) => {
                args[flag] = true;
            });
        }
    });
    return args;
}

/**
 * Creates a safe filepath given a trusted rootPath and untrusted singleFileSegment.
 * Prevents directory traversal attacks.
 *
 * @param {string} rootPath Root path - can be relative or absolute
 * @param {string} singleFileSegment A single file or folder segment - it should not have any path information
 * @return {string} A safe to use path combined of rootPath and singleFileSegment
 * @throws {Error} If singleFileSegment contains potentially unsafe directory characters or path information
 */
export function getSafeFilePath(rootPath, singleFileSegment) {
    var filePath = path.join(rootPath, singleFileSegment);
    if (
        (path.dirname(filePath) !== rootPath &&
            path.dirname(filePath) !== rootPath.replace("/", "\\")) ||
        path.basename(filePath) !== singleFileSegment ||
        path.normalize(singleFileSegment) !== singleFileSegment
    ) {
        var errorMessage = "Attempted path traversal attack: ";
        console.log(errorMessage, {
            rootPath: rootPath,
            singleFileSegment: singleFileSegment,
        });
        throw new Error(errorMessage + singleFileSegment);
    }
    return filePath;
}

// Ranges a user supplied webdav server may never point at (SSRF guard).
const BLOCKED_CIDRS = {
    4: [
        "0.0.0.0/8",
        "10.0.0.0/8",
        "100.64.0.0/10",
        "127.0.0.0/8",
        "169.254.0.0/16",
        "172.16.0.0/12",
        "192.0.0.0/24",
        "192.0.2.0/24",
        "192.168.0.0/16",
        "198.18.0.0/15",
        "198.51.100.0/24",
        "203.0.113.0/24",
        "224.0.0.0/4",
        "240.0.0.0/4",
    ],
    6: ["::/128", "::1/128", "fc00::/7", "fe80::/10", "ff00::/12", "::ffff:0:0/96"],
};

function to16BitWords(ip) {
    // ":" separated words, embedded IPv4 ("::ffff:1.2.3.4") expanded to hex words
    const words = ip.split(":").map((word) => {
        if (!word.includes(".")) return word;
        const [a, b, c, d] = word.split(".").map(Number);
        return [((a << 8) | b).toString(16), ((c << 8) | d).toString(16)];
    });
    const flat = words.flat();
    if (ip.includes("::")) {
        const [head, tail] = flat.join(":").split("::");
        const headWords = head ? head.split(":") : [];
        const tailWords = tail ? tail.split(":") : [];
        const padding = Array(Math.max(8 - headWords.length - tailWords.length, 0)).fill("0");
        return headWords.concat(padding, tailWords);
    }
    return flat;
}

function ipToBigInt(ip) {
    if (net.isIPv4(ip)) {
        return ip.split(".").reduce((acc, part) => (acc << 8n) + BigInt(part), 0n);
    }
    return to16BitWords(ip).reduce((acc, word) => (acc << 16n) | BigInt("0x" + (word || "0")), 0n);
}

/**
 * Checks whether an IP address is routable in public space.
 *
 * @param {string} ip IPv4 or IPv6 address
 * @return {boolean} false for loopback, private, CGNAT, link-local, multicast,
 *                   reserved, IPv4-mapped and unparsable addresses
 */
export function isPublicAddress(ip) {
    const version = net.isIP(ip);
    if (!version) return false;
    const value = ipToBigInt(ip);
    const bits = version === 4 ? 32n : 128n;
    for (const cidr of BLOCKED_CIDRS[version]) {
        const [network, prefix] = cidr.split("/");
        const shift = bits - BigInt(prefix);
        if (value >> shift === ipToBigInt(network) >> shift) return false;
    }
    return true;
}

/**
 * Guards a user supplied webdav server url against SSRF: only public http(s)
 * hosts are accepted and the returned agents pin the connection to the
 * validated IP, so the host cannot rebind to a private address afterwards.
 *
 * @param {string} webdavserver untrusted webdav base url
 * @return {Promise<{httpAgent: http.Agent, httpsAgent: https.Agent}>}
 * @throws {Error} if the url is not http(s), does not resolve, or resolves to a
 *                 non public address
 */
export async function createPublicWebdavAgents(webdavserver) {
    let url;
    try {
        url = new URL(webdavserver);
    } catch (e) {
        throw new Error("webdavserver is not a valid url");
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
        throw new Error("webdavserver must use http or https");
    }
    // url.hostname is bracketed for IPv6 hosts, getaddrinfo wants them stripped
    const records = await dns.promises.lookup(url.hostname.replace(/^\[|\]$/g, ""), {
        all: true,
        verbatim: true,
    });
    if (records.length === 0) throw new Error("webdavserver host does not resolve");
    const unsafe = records.find((record) => !isPublicAddress(record.address));
    if (unsafe) throw new Error("webdavserver resolves to a non public address");
    const ip = records[0].address;
    // The url keeps its hostname, so TLS SNI and certificate checks stay intact.
    const lookup = (host, options, callback) => callback(null, ip, net.isIPv6(ip) ? 6 : 4);
    return { httpAgent: new http.Agent({ lookup }), httpsAgent: new https.Agent({ lookup }) };
}

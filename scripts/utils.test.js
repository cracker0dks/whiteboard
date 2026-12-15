import { getSafeFilePath, isPublicAddress, createPublicWebdavAgents } from "./utils.js";

test("getSafeFilePath rejects path traversal", () => {
    expect(getSafeFilePath("public/uploads", "board1")).toBe("public/uploads/board1");
    expect(() => getSafeFilePath("public/uploads", "../private")).toThrow();
    expect(() => getSafeFilePath("public/uploads", "a/b")).toThrow();
});

test("isPublicAddress accepts publicly routable addresses", () => {
    for (const ip of ["8.8.8.8", "93.184.216.34", "2001:4860:4860::8888", "172.32.0.1"]) {
        expect(isPublicAddress(ip)).toBe(true);
    }
});

test("isPublicAddress rejects internal, reserved and invalid addresses", () => {
    for (const ip of [
        "127.0.0.1", // loopback
        "0.0.0.0", // this network
        "10.0.0.5", // private
        "172.16.0.1", // private
        "192.168.9.9", // private
        "169.254.169.254", // link-local, cloud metadata
        "100.64.0.1", // CGNAT
        "192.0.2.1", // documentation
        "224.0.0.1", // multicast
        "255.255.255.255", // broadcast
        "::1", // IPv6 loopback
        "fe80::1", // IPv6 link-local
        "fc00::1", // IPv6 unique local
        "ff02::1", // IPv6 multicast
        "::ffff:127.0.0.1", // IPv4-mapped loopback
        "not-an-ip",
        "",
    ]) {
        expect(isPublicAddress(ip)).toBe(false);
    }
});

test("createPublicWebdavAgents allows public http(s) hosts", async () => {
    const { httpAgent, httpsAgent } = await createPublicWebdavAgents(
        "http://8.8.8.8/remote.php/webdav/",
    );
    expect(httpAgent.constructor.name).toBe("Agent");
    expect(httpsAgent.constructor.name).toBe("Agent");
});

test("createPublicWebdavAgents rejects non http(s) schemes and junk", async () => {
    await expect(createPublicWebdavAgents("ftp://8.8.8.8/")).rejects.toThrow();
    await expect(createPublicWebdavAgents("file:///etc/passwd")).rejects.toThrow();
    await expect(createPublicWebdavAgents("")).rejects.toThrow();
    await expect(createPublicWebdavAgents("not a url")).rejects.toThrow();
});

test("createPublicWebdavAgents rejects internal targets (SSRF)", async () => {
    const internal = [
        "http://169.254.169.254/latest/meta-data/",
        "http://127.0.0.1:8080/",
        "http://10.0.0.5/",
        "http://192.168.1.10/remote.php/webdav/",
        "http://[::1]/",
        "http://[::ffff:127.0.0.1]/",
        "http://localhost/remote.php/webdav/",
    ];
    for (const url of internal) {
        await expect(createPublicWebdavAgents(url)).rejects.toThrow();
    }
});

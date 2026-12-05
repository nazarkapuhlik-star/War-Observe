/*
 * WAR OBSERVE — offline launcher.
 * The full game (dist/) is appended to this executable by packaging/make_payload.mjs.
 * On start it extracts the payload to a temp dir, launches a local static file
 * server on an ephemeral port and opens the default browser.
 *
 * Payload format (appended):
 *   [zip bytes][8-byte little-endian uint64 payload length]
 *   [16-byte magic "WAROBSERVE-PL01\0"]   <- at the very end
 */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <sys/socket.h>
#include <netinet/in.h>
#include <arpa/inet.h>
#include <errno.h>
#include <signal.h>
#include <time.h>

static const char MAGIC[16] = "WAROBSERVE-PL01";

static void die(const char *msg) {
    fprintf(stderr, "[WAR OBSERVE] %s (errno=%d: %s)\n", msg, errno, strerror(errno));
    exit(1);
}

static long long self_size(void) {
    struct stat st;
    if (stat("/proc/self/exe", &st) != 0) die("stat /proc/self/exe");
    return (long long)st.st_size;
}

static void extract_payload(const char *exe, long long offset, long long length, const char *out) {
    int in = open(exe, O_RDONLY);
    if (in < 0) die("open self");
    if (lseek(in, offset, SEEK_SET) < 0) die("lseek payload");
    char buf[1 << 16];
    long long left = length;
    FILE *f = fopen(out, "wb");
    if (!f) die("fopen payload out");
    while (left > 0) {
        ssize_t want = left > (long long)sizeof(buf) ? (ssize_t)sizeof(buf) : (ssize_t)left;
        ssize_t n = read(in, buf, (size_t)want);
        if (n <= 0) die("read payload");
        if (fwrite(buf, 1, (size_t)n, f) != (size_t)n) die("write payload");
        left -= n;
    }
    fclose(f);
    close(in);
}

static int run(const char *cmd) {
    int rc = system(cmd);
    if (rc == -1) return -1;
    if (WIFEXITED(rc)) return WEXITSTATUS(rc);
    return -2;
}

static int free_port(void) {
    int s = socket(AF_INET, SOCK_STREAM, 0);
    if (s < 0) die("socket");
    int one = 1;
    setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));
    struct sockaddr_in a;
    memset(&a, 0, sizeof(a));
    a.sin_family = AF_INET;
    a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    a.sin_port = 0;
    if (bind(s, (struct sockaddr *)&a, sizeof(a)) != 0) die("bind");
    socklen_t len = sizeof(a);
    if (getsockname(s, (struct sockaddr *)&a, &len) != 0) die("getsockname");
    int port = ntohs(a.sin_port);
    close(s);
    return port;
}

/* find a system browser; return 1 if launched */
static int open_browser(const char *url) {
    const char *env = getenv("BROWSER");
    char cmd[2048];
    if (env && *env) {
        snprintf(cmd, sizeof(cmd), "%s '%s' >/dev/null 2>&1 &", env, url);
    } else if (run("command -v xdg-open >/dev/null 2>&1") == 0) {
        snprintf(cmd, sizeof(cmd), "xdg-open '%s' >/dev/null 2>&1 &", url);
    } else if (run("command -v open >/dev/null 2>&1") == 0) {
        snprintf(cmd, sizeof(cmd), "open '%s' >/dev/null 2>&1 &", url);
    } else {
        return 0;
    }
    return system(cmd) != -1;
}

int main(void) {
    char exe[4096];
    ssize_t n = readlink("/proc/self/exe", exe, sizeof(exe) - 1);
    if (n <= 0) die("readlink /proc/self/exe");
    exe[n] = 0;

    long long size = self_size();
    if (size < 32) { fprintf(stderr, "No payload found.\n"); return 1; }
    unsigned char magic[16];
    FILE *f = fopen(exe, "rb");
    if (!f) die("open self rb");
    fseeko(f, size - 16, SEEK_SET);
    if (fread(magic, 1, 16, f) != 16) die("read magic");
    if (memcmp(magic, MAGIC, 16) != 0) {
        fprintf(stderr, "[WAR OBSERVE] This file has no embedded game payload.\n");
        return 1;
    }
    unsigned long long plen = 0;
    fseeko(f, size - 16 - 8, SEEK_SET);
    if (fread(&plen, 1, 8, f) != 8) die("read payload size");
    fclose(f);
    long long offset = size - 16 - 8 - (long long)plen;
    if (offset < 0) { fprintf(stderr, "Corrupted payload.\n"); return 1; }

    /* extraction directory */
    char dir[512];
    const char *tmp = getenv("TMPDIR");
    if (!tmp || !*tmp) tmp = "/tmp";
    snprintf(dir, sizeof(dir), "%s/warobserve-%d", tmp, (int)getpid());
    char cmd[4096];
    snprintf(cmd, sizeof(cmd), "mkdir -p '%s'", dir);
    if (run(cmd) != 0) die("mkdir temp");

    char zip[640];
    snprintf(zip, sizeof(zip), "%s/game.zip", dir);
    extract_payload(exe, offset, (long long)plen, zip);

    if (run("command -v python3 >/dev/null 2>&1") != 0) {
        fprintf(stderr, "[WAR OBSERVE] python3 is required to serve the game locally.\n");
        fprintf(stderr, "The game files are extracted in %s\n", dir);
        return 2;
    }
    snprintf(cmd, sizeof(cmd), "cd '%s' && python3 -c \"import zipfile;zipfile.ZipFile('game.zip').extractall('app')\"", dir);
    if (run(cmd) != 0) die("unzip payload");

    int port = free_port();
    char root[720];
    snprintf(root, sizeof(root), "%s/app", dir);
    /* serve only files, bind to loopback */
    snprintf(cmd, sizeof(cmd),
             "cd '%s' && nohup python3 -m http.server %d --bind 127.0.0.1 >/dev/null 2>&1 &",
             root, port);
    if (run(cmd) != 0) die("start http server");

    /* wait until the server answers */
    char url[128];
    snprintf(url, sizeof(url), "http://127.0.0.1:%d/index.html", port);
    for (int i = 0; i < 100; i++) {
        int s = socket(AF_INET, SOCK_STREAM, 0);
        struct sockaddr_in a;
        memset(&a, 0, sizeof(a));
        a.sin_family = AF_INET;
        a.sin_port = htons(port);
        a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
        int ok = connect(s, (struct sockaddr *)&a, sizeof(a)) == 0;
        close(s);
        if (ok) break;
        usleep(100000);
    }

    fprintf(stdout, "\n  WAR OBSERVE — Операция «МЕРИДИАН»\n");
    fprintf(stdout, "  Игра запущена: %s\n", url);
    fprintf(stdout, "  Чтобы завершить — закройте это окно (Ctrl+C).\n  Данные: %s\n\n", dir);
    fflush(stdout);

    if (!open_browser(url)) {
        fprintf(stdout, "  Откройте ссылку вручную в браузере.\n");
    }

    /* keep the server alive until interrupted */
    signal(SIGINT, SIG_IGN);
    signal(SIGTERM, SIG_IGN);
    for (;;) sleep(3600);
    return 0;
}

#!/usr/bin/env python3
# Minimal, stall-aware TFTP server (RFC1350 octet mode, RFC2347/2348 options).
#
# Why a custom server: the Ralink U-Boot on this board resends a "spurious"
# read request (from a new source port) about once a second EVEN while a
# transfer is progressing fine. A naive server treats each new RRQ as a fresh
# session and spawns parallel senders that fight over the link, so the real
# transfer never completes. This server ignores a new RRQ from an IP that
# already has a healthy, progressing session, and only takes over when the
# active session has stalled for STALL_S seconds.
#
# Reads are served from the images directory. TFTP has no authentication, so
# uploads (e.g. a NAND dump pushed from the device) are refused unless a dumps
# directory is given explicitly; existing files are never overwritten.
#
# Usage:
#   python3 tftp_server.py [bind_ip] [port] [images_dir] [dumps_dir]
#     bind_ip      default 10.10.10.3 (the server address used by U-Boot)
#     port         default 69        (needs admin/root to bind below 1024)
#     images_dir   default ./images  (put the *-initramfs-kernel.bin here)
#     dumps_dir    no default: uploads are disabled without it
import re, socket, struct, sys, os, time, threading

_HERE   = os.path.dirname(os.path.abspath(__file__))
BIND_IP = sys.argv[1] if len(sys.argv) > 1 else "10.10.10.3"
PORT    = int(sys.argv[2]) if len(sys.argv) > 2 else 69
IMAGES  = sys.argv[3] if len(sys.argv) > 3 else os.path.join(_HERE, "images")
DUMPS   = sys.argv[4] if len(sys.argv) > 4 else None
os.makedirs(IMAGES, exist_ok=True)
if DUMPS:
    os.makedirs(DUMPS, exist_ok=True)

MAX_UPLOAD = 256 * 1024 * 1024   # twice the NAND size

OP_RRQ, OP_WRQ, OP_DATA, OP_ACK, OP_ERR, OP_OACK = 1, 2, 3, 4, 5, 6

# A new RRQ from the same IP replaces the active session ONLY if that session
# has not confirmed a block for STALL_S seconds; otherwise the RRQ is ignored
# and the running transfer continues undisturbed.
STALL_S = 20.0
_gen_lock = threading.Lock()
_gen_by_ip = {}       # ip -> current generation
_progress_by_ip = {}  # ip -> timestamp of last acked block

def _note_progress(client_ip):
    with _gen_lock:
        _progress_by_ip[client_ip] = time.monotonic()

def _maybe_take_over(client_ip):
    """Return a new generation if the client has no active session or it has
    stalled for STALL_S seconds; otherwise None (ignore the RRQ)."""
    with _gen_lock:
        last = _progress_by_ip.get(client_ip)
        if client_ip in _gen_by_ip and last is not None and (time.monotonic() - last) < STALL_S:
            return None
        g = _gen_by_ip.get(client_ip, 0) + 1
        _gen_by_ip[client_ip] = g
        _progress_by_ip[client_ip] = time.monotonic()
        return g

def _is_current(client_ip, gen):
    with _gen_lock:
        return _gen_by_ip.get(client_ip) == gen

def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)

def parse_fields(payload):
    parts = payload.split(b"\x00")
    return [p.decode("latin1") for p in parts if p != b""]

def send_err(sock, addr, code, msg):
    sock.sendto(struct.pack("!HH", OP_ERR, code) + msg.encode() + b"\x00", addr)

def safe_path(base, name):
    name = name.replace("\\", "/").split("/")[-1]           # strip any path
    # plain file names only: no "..", no drive or stream ("C:x", "x:y")
    if not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9._+-]*", name):
        return None, name
    full = os.path.join(base, name)
    return full, name

def handle_rrq(fields, cliaddr, gen):
    client_ip = cliaddr[0]
    _handle_rrq_inner(fields, cliaddr, client_ip, gen)

def _handle_rrq_inner(fields, cliaddr, client_ip, gen):
    fname = fields[0]
    opts = {}
    extra = fields[2:]
    for i in range(0, len(extra) - 1, 2):
        opts[extra[i].lower()] = extra[i+1]
    path, nm = safe_path(IMAGES, fname)
    if not path or not os.path.isfile(path):
        log("RRQ", fname, "-> NOT FOUND")
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind((BIND_IP, 0))
        send_err(s, cliaddr, 1, "File not found"); s.close(); return
    size = os.path.getsize(path)
    blksize = 512
    if "blksize" in opts:
        try: blksize = max(8, min(65464, int(opts["blksize"])))
        except: pass
    log("RRQ", nm, f"{size}B blksize={blksize} ->", cliaddr)
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind((BIND_IP, 0)); s.settimeout(0.15)
    with open(path, "rb") as f:
        # OACK if client sent options
        if opts:
            oack = struct.pack("!H", OP_OACK)
            if "blksize" in opts: oack += b"blksize\x00%d\x00" % blksize
            if "tsize"   in opts: oack += b"tsize\x00%d\x00" % size
            for _ in range(40):
                if not _is_current(client_ip, gen):
                    log("  superseded by a newer RRQ (OACK phase) -> stop"); s.close(); return
                s.sendto(oack, cliaddr)
                try:
                    d,_a = s.recvfrom(1024)
                    if len(d) >= 4 and struct.unpack("!H", d[:2])[0] == OP_ACK and struct.unpack("!H", d[2:4])[0] == 0:
                        break
                except socket.timeout: continue
        block = 1
        while True:
            chunk = f.read(blksize)
            pkt = struct.pack("!HH", OP_DATA, block & 0xFFFF) + chunk
            acked = False
            # retransmit every ~0.15s. If a newer RRQ from the same IP arrives
            # meanwhile, this thread stops at once (no parallel senders on the link).
            for _ in range(100):
                if not _is_current(client_ip, gen):
                    log("  superseded by a newer RRQ (block", block, ") -> stop"); s.close(); return
                s.sendto(pkt, cliaddr)
                try:
                    d,_a = s.recvfrom(1024)
                    if len(d) >= 4 and struct.unpack("!H", d[:2])[0] == OP_ACK and struct.unpack("!H", d[2:4])[0] == (block & 0xFFFF):
                        acked = True; break
                    # a different (duplicate) ACK: resend the current block right away
                except socket.timeout: continue
            if not acked:
                log("  timeout on block", block, "-> abort"); s.close(); return
            _note_progress(client_ip)
            block += 1
            if len(chunk) < blksize:
                log("  SEND COMPLETE:", nm); break
    s.close()

def handle_wrq(fields, cliaddr):
    fname = fields[0]
    opts = {}
    extra = fields[2:]
    for i in range(0, len(extra) - 1, 2):
        opts[extra[i].lower()] = extra[i+1]
    path, nm = safe_path(DUMPS, fname) if DUMPS else (None, fname)
    if not path or os.path.exists(path):
        log("WRQ", fname, "-> REFUSED (uploads disabled, bad name or file exists)")
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind((BIND_IP, 0))
        send_err(s, cliaddr, 2, "Access violation"); s.close(); return
    blksize = 512
    if "blksize" in opts:
        try: blksize = max(8, min(65464, int(opts["blksize"])))
        except: pass
    log("WRQ (upload)", nm, f"blksize={blksize} <-", cliaddr)
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind((BIND_IP, 0)); s.settimeout(8)
    if opts:
        oack = struct.pack("!H", OP_OACK)
        if "blksize" in opts: oack += b"blksize\x00%d\x00" % blksize
        s.sendto(oack, cliaddr)
    else:
        s.sendto(struct.pack("!HH", OP_ACK, 0), cliaddr)
    expected = 1; total = 0
    with open(path, "xb") as f:
        while True:
            try:
                d, a = s.recvfrom(blksize + 4)
            except socket.timeout:
                log("  receive timeout -> stop"); break
            if a != cliaddr or len(d) < 4: continue
            op = struct.unpack("!H", d[:2])[0]
            if op != OP_DATA: continue
            blk = struct.unpack("!H", d[2:4])[0]
            if blk == (expected & 0xFFFF):
                data = d[4:]; f.write(data); total += len(data)
                if total > MAX_UPLOAD:
                    log("  upload too large -> stop"); break
                s.sendto(struct.pack("!HH", OP_ACK, blk), a)
                expected += 1
                if len(data) < blksize:
                    log("  RECEIVE COMPLETE:", nm, total, "bytes"); break
            else:
                # re-ack previous
                s.sendto(struct.pack("!HH", OP_ACK, (expected-1) & 0xFFFF), a)
    s.close()

def main():
    srv = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    srv.bind((BIND_IP, PORT))
    log(f"TFTP server listening on {BIND_IP}:{PORT}")
    log(f"  reads  from: {IMAGES}")
    log(f"  writes to  : {DUMPS or 'disabled'}")
    while True:
        data, addr = srv.recvfrom(2048)
        if len(data) < 2: continue
        op = struct.unpack("!H", data[:2])[0]
        fields = parse_fields(data[2:])
        if op == OP_RRQ and fields:
            gen = _maybe_take_over(addr[0])
            if gen is None:
                log("RRQ", fields[0], "ignored (healthy active session for", addr[0], ")")
                continue
            threading.Thread(target=handle_rrq, args=(fields, addr, gen), daemon=True).start()
        elif op == OP_WRQ and fields:
            handle_wrq(fields, addr)

if __name__ == "__main__":
    main()

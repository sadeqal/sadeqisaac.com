#!/usr/bin/env python3
"""UDP <-> WebSocket bridge for MAVLink Live (browsers cannot open UDP sockets).

Run:  python udp2ws.py            then pick "UDP" in the web page and press Connect.
The page tells the bridge which UDP port to open, so you can change it in the UI.
Standard library only. The WebSocket listens on 127.0.0.1 and only accepts pages
served from localhost or sadeqisaac.com (add more with --allow-origin).
"""
import argparse
import asyncio
import base64
import hashlib
import json
import mimetypes
import struct
import webbrowser
from pathlib import Path
from urllib.parse import unquote, urlparse

GUID = b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", "sadeqisaac.com", "www.sadeqisaac.com"}
extra_hosts = set()
allow_file = False
ROOT = Path(__file__).resolve().parent.parent
SERVE_EXT = {".html", ".js", ".css", ".png", ".jpg", ".jpeg", ".webp", ".svg", ".ico", ".glb", ".gltf", ".bin", ".woff", ".woff2", ".ttf"}


def serve_file(writer, request_line):
    """Static files so the page runs from http://localhost (models and Web Serial need it)."""
    try:
        method, target, _ = request_line.split(" ", 2)
        path = unquote(urlparse(target).path)
        f = (ROOT / (path.lstrip("/") or "index.html")).resolve()
        if f.is_dir():
            f = f / "index.html"
        ok = (method == "GET" and ROOT in f.parents and f.is_file() and f.suffix.lower() in SERVE_EXT
              and "credential" not in f.name.lower() and "token" not in f.name.lower())
    except Exception:
        ok = False
    if not ok:
        writer.write(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
        return
    data = f.read_bytes()
    ctype = mimetypes.guess_type(f.name)[0] or "application/octet-stream"
    writer.write(("HTTP/1.1 200 OK\r\nContent-Type: %s\r\nContent-Length: %d\r\nCache-Control: no-store\r\n"
                  "Connection: close\r\n\r\n" % (ctype, len(data))).encode() + data)


class UdpEnd(asyncio.DatagramProtocol):
    def __init__(self, on_data):
        self.on_data = on_data
        self.peer = None

    def datagram_received(self, data, addr):
        self.peer = addr
        self.on_data(data)


def frame(opcode, payload):
    n = len(payload)
    head = bytes([0x80 | opcode])
    if n < 126:
        head += bytes([n])
    elif n < 65536:
        head += bytes([126]) + struct.pack(">H", n)
    else:
        head += bytes([127]) + struct.pack(">Q", n)
    return head + payload


async def read_frame(reader):
    b0, b1 = await reader.readexactly(2)
    n = b1 & 0x7F
    if n == 126:
        n = struct.unpack(">H", await reader.readexactly(2))[0]
    elif n == 127:
        n = struct.unpack(">Q", await reader.readexactly(8))[0]
    mask = await reader.readexactly(4) if b1 & 0x80 else b""
    data = await reader.readexactly(n)
    if mask:
        data = bytes(c ^ mask[i % 4] for i, c in enumerate(data))
    return b0 & 0x0F, data


def origin_ok(origin):
    if origin == "null":  # page opened from file://
        return allow_file
    host = urlparse(origin).hostname or ""
    return host in LOCAL_HOSTS or host in extra_hosts


def parse_remote(text):
    if not text:
        return None
    host, _, port = text.rpartition(":")
    return (host, int(port)) if host and port.isdigit() else None


async def handle(reader, writer):
    transport = None
    try:
        head = (await reader.readuntil(b"\r\n\r\n")).decode("latin1").split("\r\n")
        hdr = {}
        for line in head[1:]:
            if ":" in line:
                k, v = line.split(":", 1)
                hdr[k.strip().lower()] = v.strip()
        if "sec-websocket-key" not in hdr:
            serve_file(writer, head[0])
            await writer.drain()
            return
        if not origin_ok(hdr.get("origin", "")):
            print("Rejected page origin %r. Use --allow-origin HOST (or --allow-file for file:// pages)." % hdr.get("origin", ""))
            writer.write(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n")
            await writer.drain()
            return
        accept = base64.b64encode(hashlib.sha1(hdr["sec-websocket-key"].encode() + GUID).digest()).decode()
        writer.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                      "Sec-WebSocket-Accept: %s\r\n\r\n" % accept).encode())
        await writer.drain()

        proto = None
        remote = None
        loop = asyncio.get_running_loop()
        while True:
            op, data = await read_frame(reader)
            if op == 8:
                break
            if op == 9:
                writer.write(frame(10, data))
            elif op == 1 and transport is None:
                try:
                    cfg = json.loads(data)
                    port = int(cfg["udp"])
                    if not 1 <= port <= 65535:
                        raise ValueError("port out of range")
                    remote = parse_remote(str(cfg.get("remote", "")).strip())
                    transport, proto = await loop.create_datagram_endpoint(
                        lambda: UdpEnd(lambda d: writer.write(frame(2, d))), local_addr=("0.0.0.0", port))
                    writer.write(frame(1, json.dumps({"ok": True, "udp": port}).encode()))
                    print("UDP %d <-> browser (%s)" % (port, "to %s:%d" % remote if remote else "replying to sender"))
                except Exception as e:  # port in use, bad request...
                    writer.write(frame(1, json.dumps({"error": str(e)}).encode()))
                    await writer.drain()
                    break
            elif op == 2 and transport is not None:
                target = remote or proto.peer
                if target:
                    transport.sendto(data, target)
            await writer.drain()
    except (asyncio.IncompleteReadError, ConnectionError):
        pass
    finally:
        if transport:
            transport.close()
            print("UDP closed")
        writer.close()


async def main(args):
    server = await asyncio.start_server(handle, "127.0.0.1", args.ws_port)
    print("MAVLink bridge ready: ws://127.0.0.1:%d  (Ctrl+C to stop)" % args.ws_port)
    if args.open:
        url = "http://localhost:%d/html/mavlink.html" % args.ws_port
        print("Opening", url)
        webbrowser.open(url)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--ws-port", type=int, default=5799, help="WebSocket port the page connects to (default 5799)")
    ap.add_argument("--allow-origin", action="append", default=[], metavar="HOST", help="extra page hostname allowed to connect")
    ap.add_argument("--open", action="store_true", help="open the MAVLink page served by this bridge in the browser")
    ap.add_argument("--allow-file", action="store_true", help="accept pages opened directly from disk (file://)")
    a = ap.parse_args()
    extra_hosts.update(a.allow_origin)
    allow_file = a.allow_file
    try:
        asyncio.run(main(a))
    except OSError as e:
        print("Cannot listen on port %d (%s).\nAnother bridge is probably still open: close it (Ctrl+C) or use --ws-port." % (a.ws_port, e.strerror or e))
    except KeyboardInterrupt:
        pass

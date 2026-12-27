"""Public-only network policy for native downloads and redirected media."""
import base64
import ipaddress
import os
import socket
import subprocess
import sys
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, build_opener

BLOCKED = "Only public HTTP or HTTPS links are supported. Local and private addresses are blocked."


def check_address(value):
    try:
        ip = ipaddress.ip_address(value)
    except ValueError:
        raise PermissionError(BLOCKED) from None
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        elif (ip.sixtofour or ip.teredo or ip in ipaddress.ip_network("64:ff9b::/96")
              or ip in ipaddress.ip_network("2001:db8::/32")):
            raise PermissionError(BLOCKED)
    if not ip.is_global or ip.is_multicast or ip.is_reserved or ip.is_loopback or ip.is_link_local:
        raise PermissionError(BLOCKED)


_resolve = socket.getaddrinfo


def public_addresses(host, *args, **kwargs):
    answers = _resolve(host, *args, **kwargs)
    for answer in answers:
        check_address(answer[4][0])
    return answers


def check_url(url):
    if not isinstance(url, str) or "\\" in url or any(ord(c) <= 32 for c in url):
        raise ValueError(BLOCKED)
    u = urlsplit(url)
    name = (u.hostname or "").lower().rstrip(".")
    if (u.scheme not in ("http", "https") or not name or u.username is not None or
            "%" in name or name.endswith((".localhost", ".local", ".internal", ".home.arpa")) or
            ("." not in name and ":" not in name) or u.port == 0):
        raise ValueError(BLOCKED)
    public_addresses(name, u.port or 443, type=socket.SOCK_STREAM)


def guard(event, args):
    # Check the actual numeric endpoint again on every connection, including
    # extractor requests, redirects, CDN fragments and a second DNS lookup.
    if event in ("socket.connect", "socket.sendto"):
        check_address(args[-1][0])


def protect_network():
    socket.getaddrinfo = public_addresses
    sys.addaudithook(guard)


def local_command(command):
    """yt-dlp may probe, mux and convert local files, never fetch via FFmpeg."""
    if not isinstance(command, (list, tuple)) or not command:
        raise PermissionError(BLOCKED)
    args = list(map(os.fsdecode, command))
    program = os.path.basename(args[0]).lower().removesuffix(".exe")
    if getattr(sys, "frozen", False):
        args[0] = os.path.join(os.path.dirname(sys.executable), program + ".exe")
    if program == "deno":
        if "run" in args:
            args.insert(args.index("run") + 1, "--deny-net")
        return args
    if program not in ("ffmpeg", "ffprobe"):
        raise PermissionError("External downloaders are disabled.")
    for value in args[1:]:
        name = value.removeprefix("file:").replace("\\", "/")
        if name.startswith("//") or "://" in name or value.startswith("-protocol_whitelist"):
            raise PermissionError(BLOCKED)
    # AVOptions apply to the next input only. FFprobe also accepts a bare path.
    result = [args[0]]
    if program == "ffprobe":
        result.extend(["-protocol_whitelist", "file,pipe"])
    for arg in args[1:]:
        if program == "ffmpeg" and arg == "-i":
            result.extend(["-protocol_whitelist", "file,pipe"])
        result.append(arg)
    return result


class LocalProcess(subprocess.Popen):
    def __init__(self, args, *positional, **kwargs):
        if kwargs.get("shell") or kwargs.get("executable"):
            raise PermissionError(BLOCKED)
        super().__init__(local_command(args), *positional, **kwargs)


class Redirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        check_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def image(url, send):
    check_url(url)
    with build_opener(ProxyHandler({}), Redirect()).open(url, timeout=25) as response:
        mime = response.headers.get_content_type()
        if mime not in ("image/jpeg", "image/png", "image/gif", "image/webp", "image/avif"):
            raise ValueError("This link did not return an image.")
        size = 0
        while chunk := response.read(384 * 1024):
            size += len(chunk)
            if size > 48 * 1024 * 1024:
                raise ValueError("Image exceeds 48 MB.")
            send({"chunk": base64.b64encode(chunk).decode("ascii")})
        return {"mime": mime}


def run_guarded():
    # Native socket clients and external media downloaders would bypass the
    # Python connection guard. Keep transfers in the Python HTTP stack.
    sys.modules["curl_cffi"] = None
    protect_network()
    subprocess.Popen = LocalProcess
    import yt_dlp
    from yt_dlp.downloader.external import ExternalFD, FFmpegFD

    def unsupported(*args, **kwargs):
        raise PermissionError("External network downloaders are disabled.")

    ExternalFD.real_download = FFmpegFD.real_download = unsupported
    yt_dlp.main()


if __name__ == "__main__":
    run_guarded()

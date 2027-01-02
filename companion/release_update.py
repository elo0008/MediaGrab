"""Weekly update of the official zip application, never the guard executable."""
import hashlib
import json
import logging
import os
if os.name == "nt":
    import msvcrt
else:
    import fcntl
import re
import subprocess
import time
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, build_opener

WEEK = 7 * 86400
LATEST = "https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest"
MAX_SIZE = 32 * 1024 * 1024


class AssetRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        parsed = urlsplit(newurl)
        if parsed.scheme != "https" or parsed.netloc != "release-assets.githubusercontent.com":
            raise ValueError("Unexpected release redirect")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(url):
    with build_opener(ProxyHandler({}), AssetRedirect()).open(url, timeout=20) as response:
        data = response.read(MAX_SIZE + 1)
        if len(data) > MAX_SIZE:
            raise ValueError("Oversized release")
        return data


def due(root):
    try:
        return time.time() - (root / "update.check").stat().st_mtime >= WEEK
    except FileNotFoundError:
        return True
    except OSError:
        return False


def probe(root, candidate=False):
    args = [root / ("yt-dlp.exe" if os.name == "nt" else "yt-dlp")]
    if candidate:
        args.append("--mediagrab-candidate")
    return subprocess.run([*args, "--ignore-config", "--no-plugin-dirs", "--version"],
                          stdin=subprocess.DEVNULL, capture_output=True, timeout=20,
                          check=True, encoding="utf-8").stdout.strip()


def update(root):
    if not due(root):
        return
    with (root / "update.lock").open("a+b") as lock:
        if os.name == "nt":
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        if not due(root):
            return
        (root / "update.check").touch()
        metadata = json.loads(fetch(LATEST))
        tag = metadata["tag_name"]
        if metadata["draft"] or metadata["prerelease"] or not re.fullmatch(r"\d{4}\.\d{2}\.\d{2}(?:\.\d+)?", tag):
            raise ValueError("Invalid stable release")
        if tuple(map(int, tag.split("."))) <= tuple(map(int, probe(root).split("."))):
            return
        url = f"https://github.com/yt-dlp/yt-dlp/releases/download/{tag}/yt-dlp"
        asset = next(a for a in metadata["assets"] if a["browser_download_url"] == url)
        data = fetch(url)
        if asset["digest"] != "sha256:" + hashlib.sha256(data).hexdigest():
            raise ValueError("Release checksum mismatch")
        stage = root / "candidate.zip"
        try:
            stage.write_bytes(data)
            if probe(root, True) != tag:
                raise ValueError("Release self-test failed")
            # A worker holds its active file open throughout the download.
            # On Windows an in-use file cannot be replaced.
            os.replace(stage, root / "yt-dlp.zip")
            logging.info("Installed yt-dlp %s", tag)
        finally:
            stage.unlink(missing_ok=True)

import math
import tempfile
import threading
import time
import json
import logging
import os
import platform
import re
import shutil
import signal
import struct
import subprocess
import sys
import zipfile
from importlib.util import find_spec
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, build_opener
if os.name == "nt":
    import winreg
if __package__:
    from . import editor_session, public_media
else:
    import editor_session
    import public_media
    import release_update


FROZEN = getattr(sys, "frozen", False)
ROOT = Path(sys.executable).parent
if FROZEN:
    windows = Path(os.environ["SystemRoot"])
    os.environ["PATH"] = os.pathsep.join(map(str, (
        ROOT, windows / "System32", windows, windows / "System32/WindowsPowerShell/v1.0")))
    os.environ["PYTHONIOENCODING"] = "utf-8"


def tool(name):
    if os.name != "nt":
        name = name.removesuffix(".exe")
    return str(ROOT / name) if FROZEN else name


def version(command, field=0):
    try:
        result = subprocess.run(
            command, stdin=subprocess.DEVNULL, capture_output=True,
            timeout=10, check=True, encoding="utf-8", errors="replace",
        )
        return result.stdout.splitlines()[0].split()[field]
    except FileNotFoundError:
        return "Missing"
    except (OSError, subprocess.SubprocessError, IndexError):
        logging.exception("Version check failed for %s", command[0])
        return "Version check failed"


def yt_command():
    if FROZEN:
        return [tool("yt-dlp.exe"), "--no-plugin-dirs", "--proxy", "",
                "--ffmpeg-location", str(ROOT), "--no-js-runtimes",
                "--js-runtimes", "deno:" + tool("deno.exe")]
    if find_spec("yt_dlp") is not None:
        cmd = [sys.executable, str(Path(__file__).with_name("public_media.py")),
               "--no-plugin-dirs", "--proxy", ""]
        deno = shutil.which("deno")
        if deno:
            cmd += ["--no-js-runtimes", "--js-runtimes", "deno:" + deno]
        return cmd
    return []


def versions():
    yt = yt_command()
    return {
        "Python": platform.python_version(),
        "yt-dlp": version([*yt, "--ignore-config", "--version"]) if yt else "Missing",
        "ffmpeg": version([tool("ffmpeg.exe"), "-version"], 2),
        "Deno": version([tool("deno.exe"), "--version"], 1),
    }


def downloads_folder():
    if os.name != "nt":
        if shutil.which("xdg-user-dir"):
            try:
                out = subprocess.run(
                    ["xdg-user-dir", "DOWNLOAD"],
                    stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=5,
                ).stdout.strip()
                if out and Path(out).resolve() != Path.home().resolve():
                    return Path(out)
            except (OSError, subprocess.SubprocessError):
                pass
        return Path.home() / "Downloads"
    key = r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders"
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key) as folders:
            path, _ = winreg.QueryValueEx(folders, "{374DE290-123F-4565-9164-39C4925E467B}")
        return Path(os.path.expandvars(path))
    except FileNotFoundError:
        return Path.home() / "Downloads"


INSTAGRAM = {"www.instagram.com", "instagram.com"}
IG_POST = re.compile(r"/(?:[A-Za-z0-9_.]+/)?(?:p|reels?|tv)/([A-Za-z0-9_-]{1,64})/?")
X_HOSTS = {"x.com", "twitter.com"}
X_POST = re.compile(r"/([A-Za-z0-9_]{1,15}|i/web)/status/([0-9]{1,20})(?:/video/([1-9]))?/?")
REDDIT = {"reddit.com", "www.reddit.com", "old.reddit.com", "v.redd.it", "redd.it"}
NO_VIDEO = "This Reddit post has no downloadable video."
BLOCKED_POST = "Reddit blocked this link. Open the post and use ` + right-click on the video."


def valid_url(url):
    if not isinstance(url, str) or "\\" in url or any(ord(c) <= 32 for c in url):
        return False
    try:
        parsed = urlsplit(url)
        host = parsed.hostname or ""
        return (parsed.scheme in ("http", "https") and parsed.username is None
                and parsed.port in (None, 80, 443)
                and ((host in X_HOSTS and X_POST.fullmatch(parsed.path) is not None)
                     or (host in INSTAGRAM and parsed.scheme == "https" and IG_POST.fullmatch(parsed.path) is not None)
                     or host in REDDIT or host in ("youtube.com", "youtu.be")
                     or host.endswith(".youtube.com")))
    except ValueError:
        return False


def post_id(url):
    parsed = urlsplit(url)
    pattern = (r"/([A-Za-z0-9]+)/?" if parsed.hostname == "redd.it" else
               r"/(?:(?:r|user)/[^/]+/)?comments/([A-Za-z0-9]+)(?:/|$)")
    match = re.match(pattern, parsed.path)
    return match[1] if match else None


class RedditRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not valid_url(newurl) or urlsplit(newurl).hostname not in REDDIT:
            raise ValueError(f"HTTP {code} {msg}: {newurl}")
        if urlsplit(newurl).path.startswith(("/login", "/account/login")):
            raise ValueError(f"HTTP {code} {msg}: {newurl}")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def reddit_source(url):
    parsed = urlsplit(url)
    title = "Reddit video"
    if parsed.hostname == "v.redd.it":
        video_id = parsed.path.split("/")[1] if parsed.path else ""
    else:
        opener = build_opener(RedditRedirect)
        if re.fullmatch(r"/(?:r/[^/]+/)?s/[A-Za-z0-9]+/?", parsed.path):
            with opener.open(url, timeout=30) as response:
                url = response.url
        post = post_id(url)
        if not post:
            raise ValueError("Paste a Reddit video or post link.")
        with opener.open(f"https://www.reddit.com/comments/{post}/.json?raw_json=1", timeout=30) as response:
            data = json.load(response)
        if isinstance(data, dict) and data.get("error"):
            if str(data["error"]) == "403":
                raise ValueError(BLOCKED_POST)
            raise ValueError(json.dumps(data, ensure_ascii=False))
        item = data[0]["data"]["children"][0]["data"]
        title = item.get("title") or title
        for entry in [item, *item.get("crosspost_parent_list", [])]:
            media = entry.get("secure_media") or entry.get("media") or {}
            video = media.get("reddit_video") or {}
            source = video.get("dash_url") or video.get("fallback_url") or entry.get("url")
            if valid_url(source) and urlsplit(source).hostname == "v.redd.it":
                video_id = urlsplit(source).path.strip("/").split("/")[0]
                break
        else:
            raise ValueError(NO_VIDEO)
    if not re.fullmatch("[A-Za-z0-9]+", video_id):
        raise ValueError("Paste a valid v.redd.it video link.")
    return f"https://v.redd.it/{video_id}/DASHPlaylist.mpd", [
        "--use-extractors", "generic$", "--retries", "0", "--fragment-retries", "0",
        "--abort-on-unavailable-fragments",
        "--replace-in-metadata", "id", "^.*$", video_id,
        "--replace-in-metadata", "title", "^.*$", title.replace("\\", "\\\\"),
    ]


_send_lock = threading.Lock()


def send(reply):
    payload = json.dumps(reply, ensure_ascii=False).encode("utf-8")
    with _send_lock:
        sys.stdout.buffer.write(struct.pack("<I", len(payload)) + payload)
        sys.stdout.buffer.flush()


def read_request():
    # Unbuffered reads keep the cancel listener independent of Python's
    # buffered stdin lock during interpreter shutdown.
    def take(count):
        data = bytearray()
        while len(data) < count:
            part = os.read(0, count - len(data))
            if not part:
                raise EOFError
            data.extend(part)
        return data
    size, = struct.unpack("<I", take(4))
    if not 0 < size <= 1024 * 1024:
        raise ValueError("Invalid message size")
    return json.loads(take(size))


cancelled = threading.Event()
report_progress = False


def listen():
    try:
        if read_request().get("action") == "cancel":
            cancelled.set()
    except (EOFError, OSError, ValueError):
        return


def run_yt(args, timeout):
    if cancelled.is_set():
        return subprocess.CompletedProcess(args, 1, "", "Cancelled")
    with tempfile.TemporaryFile() as errors, subprocess.Popen(
            args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
            stderr=errors, encoding="utf-8", errors="replace",
            start_new_session=(os.name != "nt")) as proc:
        def stop_tree():
            if proc.poll() is None:
                if os.name == "nt":
                    try:
                        subprocess.run(["taskkill.exe", "/PID", str(proc.pid), "/T", "/F"],
                                       stdin=subprocess.DEVNULL, capture_output=True, timeout=15, check=True)
                    except (OSError, subprocess.SubprocessError):
                        logging.exception("Failed to stop download tree")
                        proc.kill()
                else:
                    try:
                        os.killpg(proc.pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
                    except OSError:
                        logging.exception("Failed to stop download process group")
                        proc.kill()

        finished = threading.Event()

        def monitor():
            deadline = time.monotonic() + timeout
            while not finished.wait(0.1):
                if cancelled.is_set() or time.monotonic() >= deadline:
                    stop_tree()
                    return

        watcher = threading.Thread(target=monitor)
        watcher.start()
        lines = []
        last = 0
        try:
            for line in proc.stdout:
                if line.startswith("MG_PROGRESS "):
                    now = time.monotonic()
                    if report_progress and now - last >= 0.25:
                        send({"progress": line[12:].strip()})
                        last = now
                else:
                    lines.append(line)
            proc.wait(timeout=15)
        finally:
            finished.set()
            watcher.join()
            stop_tree()
        errors.seek(0)
        return subprocess.CompletedProcess(args, proc.returncode, "".join(lines),
                                           errors.read().decode("utf-8", "replace"))


def resolve_x(url, number=None, media_id=None):
    if not valid_url(url) or urlsplit(url).hostname not in X_HOSTS:
        return {"error": "Paste an X post link."}
    user, post, explicit = X_POST.fullmatch(urlsplit(url).path).groups()
    if number is None:
        number = int(explicit or 1)
    if type(number) is not int or not 1 <= number <= 9:
        return {"error": "Invalid X video number."}
    if media_id is not None and (not isinstance(media_id, str) or not re.fullmatch(r"[\w-]{1,64}", media_id)):
        return {"error": "Invalid X media identifier."}
    yt = yt_command()
    if not yt:
        return {"error": "Install yt-dlp to open X videos."}
    # A numbered permalink indexes all attachments. Unsuffixed posts also
    # expose animated GIFs, which X serves as silent MP4s.
    source = f"https://x.com/{user}/status/{post}"
    if explicit:
        source += f"/video/{explicit}"
    try:
        result = run_yt([
            *yt, "--ignore-config", "--encoding", "utf-8", "--use-extractors", "twitter$",
            "--no-playlist", "--retries", "0", "--extractor-retries", "0",
            "--dump-single-json", "-f", "b[ext=mp4][protocol=https][acodec!=none][vcodec!=none]/b[ext=mp4][protocol=https]",
            "--", source,
        ], timeout=120)
        if result.returncode or re.search(r"HTTP Error (401|403|429)|login required", result.stderr, re.I):
            logging.error("X extraction failed: %s", result.stderr)
            return {"error": download_reason(result.stderr or "No video")}
        data = json.loads(result.stdout)
        entries = data.get("entries", [data])
        index = 0 if explicit else number - 1
        if media_id:
            # Poster IDs remain stable when a post mixes photos and videos.
            pattern = re.compile(r"/(?:ext_tw|amplify|tweet)_video(?:_thumb)?/" +
                                 re.escape(media_id) + r"(?:[/.?]|$)")
            index = next((i for i, entry in enumerate(entries)
                          if str(entry.get("id")) == media_id or
                          any(pattern.search(entry.get(key) or "") for key in ("thumbnail", "url"))), -1)
        if not 0 <= index < len(entries):
            return {"error": "Could not match the clicked video to this X post."}
        entry = entries[index]
        direct = entry.get("url") or ""
        parsed = urlsplit(direct)
        if (parsed.scheme != "https" or parsed.netloc != "video.twimg.com"
                or not parsed.path.lower().endswith(".mp4") or "\\" in direct):
            return {"error": "X did not provide a direct MP4."}
        username = entry.get("uploader_id") or user
        if not re.fullmatch("[A-Za-z0-9_]{1,15}", username):
            return {"error": "Could not identify the X username."}
        return {"url": direct, "name": f"{username}_{post}_{explicit or index + 1}",
                "audio": entry.get("acodec") != "none"}
    except (OSError, subprocess.TimeoutExpired, ValueError, AttributeError, TypeError):
        logging.exception("X extraction failed")
        return {"error": "Could not read X video details. See host.log."}


def instagram_source(url, number):
    if not valid_url(url) or urlsplit(url).hostname not in INSTAGRAM:
        raise ValueError("Invalid Instagram post.")
    parsed = urlsplit(url)
    if number is None:
        number = 1
    if type(number) is not int or not 1 <= number <= 20:
        raise ValueError("Invalid carousel position.")
    code = IG_POST.fullmatch(parsed.path)[1]
    options = ["--use-extractors", "instagram$", "--playlist-items", str(number),
               "--retries", "0", "--extractor-retries", "0", "--fragment-retries", "0"]
    return ("https://www.instagram.com" + parsed.path, options,
            f"instagram_{code}_{number}.%(ext)s")


def resolve_instagram(url, number):
    try:
        source, options, _ = instagram_source(url, number)
        yt = yt_command()
        if not yt:
            return {"error": "Install yt-dlp to open Instagram videos."}
        result = run_yt([*yt, "--ignore-config", "--encoding", "utf-8", *options,
                         "--dump-single-json", "-f", "b[protocol=https][ext=mp4][acodec!=none][vcodec!=none]/b[protocol=https][ext=mp4]",
                         "--", source], 120)
        if result.returncode:
            logging.error("Instagram extraction failed: %s", result.stderr)
            return {"error": download_reason(result.stderr or "Could not read this Instagram video.")}
        data = json.loads(result.stdout)
        entries = data.get("entries") if isinstance(data.get("entries"), list) else [data]
        entry = entries[0] if entries and isinstance(entries[0], dict) else {}
        direct = entry.get("url") or ""
        parsed = urlsplit(direct)
        if (parsed.scheme == "https" and parsed.path.endswith(".mp4") and
                re.fullmatch(r"(?:[\w.-]+\.cdninstagram\.com|(?:instagram|scontent|video)[\w.-]*\.fbcdn\.net)", parsed.netloc)
                and not any(ord(c) <= 32 for c in direct)):
            return {"url": direct, "audio": entry.get("acodec") != "none"}
        return {"error": "Instagram did not provide a direct MP4."}
    except (ValueError, OSError, subprocess.TimeoutExpired) as error:
        return {"error": str(error)}


VIDEO_CODECS = {
    "mp4": ["-c:v", "libx264", "-preset", "veryfast", "-c:a", "aac", "-movflags", "+faststart"],
    "webm": ["-c:v", "libvpx-vp9", "-row-mt", "1", "-cpu-used", "5", "-c:a", "libopus"],
    "mkv": ["-c:v", "libx264", "-preset", "veryfast", "-c:a", "aac"],
}
AUDIO_CODECS = {"mp3": "libmp3lame", "m4a": "aac", "wav": "pcm_s16le"}


def convert(src, fmt, height):
    out = src.with_name("converted." + fmt)
    if fmt in AUDIO_CODECS:
        args = ["-map", "0:a:0", "-vn", "-c:a", AUDIO_CODECS[fmt]]
    else:
        scale = f"scale=-2:trunc(min(ih\\,{height})/2)*2" if height else "scale=trunc(iw/2)*2:trunc(ih/2)*2"
        args = ["-map", "0:v:0", "-map", "0:a:0?", "-vf", scale,
                "-pix_fmt", "yuv420p", *VIDEO_CODECS[fmt]]
    result = run_yt([tool("ffmpeg.exe"), "-nostdin", "-loglevel", "error", "-n", "-protocol_whitelist", "file,pipe", "-i",
                     str(src), *args, str(out)], 24 * 60 * 60)
    if result.returncode:
        logging.error("FFmpeg conversion failed: %s", result.stderr)
        return None
    return out


def show_in_folder(path):
    if os.name == "nt":
        subprocess.run(["explorer.exe", "/select,", str(path)], stdin=subprocess.DEVNULL,
                       capture_output=True, timeout=20)
        return {"shown": True}
    if shutil.which("dbus-send"):
        try:
            res = subprocess.run(
                ["dbus-send", "--session", "--print-reply",
                 "--dest=org.freedesktop.FileManager1",
                 "/org/freedesktop/FileManager1",
                 "org.freedesktop.FileManager1.ShowItems",
                 f"array:string:{path.as_uri()}", "string:"],
                stdin=subprocess.DEVNULL, capture_output=True, timeout=5,
            )
            if res.returncode == 0:
                return {"shown": True}
        except (OSError, subprocess.SubprocessError):
            pass
    if shutil.which("xdg-open"):
        try:
            subprocess.Popen(
                ["xdg-open", str(path.parent)],
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL, start_new_session=True,
            )
            return {"shown": True}
        except OSError:
            pass
    return {"error": "Could not open the folder. Install xdg-utils or open it from your file manager."}


def open_file(path):
    if os.name == "nt":
        try:
            os.startfile(str(path))
            return {"opened": True}
        except OSError as err:
            return {"error": str(err)}
    if shutil.which("xdg-open"):
        try:
            subprocess.Popen(
                ["xdg-open", str(path)],
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL, start_new_session=True,
            )
            return {"opened": True}
        except OSError as err:
            return {"error": str(err)}
    return {"error": "Could not open the file. Install xdg-utils or open it from your file manager."}


def pick_folder():
    if os.name != "nt":
        title = "Choose MediaGrab download folder"
        if shutil.which("zenity"):
            try:
                result = subprocess.run(
                    ["zenity", "--file-selection", "--directory", f"--title={title}"],
                    stdin=subprocess.DEVNULL, capture_output=True, text=True,
                    encoding="utf-8", errors="replace", timeout=120,
                )
                if result.returncode == 0:
                    selected = (result.stdout or "").strip()
                    return {"folder": selected} if selected else {"cancelled": True}
                if result.returncode == 1:
                    return {"cancelled": True}
            except (OSError, subprocess.SubprocessError):
                logging.exception("zenity folder picker failed")
                return {"error": "Could not open the folder picker (zenity)."}
        if shutil.which("kdialog"):
            try:
                result = subprocess.run(
                    ["kdialog", "--getexistingdirectory", str(downloads_folder()), "--title", title],
                    stdin=subprocess.DEVNULL, capture_output=True, text=True,
                    encoding="utf-8", errors="replace", timeout=120,
                )
                if result.returncode == 0:
                    selected = (result.stdout or "").strip()
                    return {"folder": selected} if selected else {"cancelled": True}
                if result.returncode == 1:
                    return {"cancelled": True}
            except (OSError, subprocess.SubprocessError):
                logging.exception("kdialog folder picker failed")
                return {"error": "Could not open the folder picker (kdialog)."}
        return {"error": "No folder picker found. Install zenity or kdialog to browse for a folder."}
    script = (
        "Add-Type -AssemblyName System.Windows.Forms; "
        "$d = New-Object System.Windows.Forms.FolderBrowserDialog; "
        "$d.Description = 'Choose MediaGrab download folder'; "
        "$d.UseDescriptionForTitle = $true; "
        "if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }"
    )
    try:
        result = subprocess.run(
            ["powershell.exe", "-NoProfile", "-STA", "-Command", script],
            stdin=subprocess.DEVNULL, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120,
        )
        selected = (result.stdout or "").strip()
        if selected:
            return {"folder": selected}
        return {"cancelled": True}
    except (OSError, subprocess.SubprocessError):
        logging.exception("Folder picker failed")
        return {"error": "Could not open the Windows folder picker."}


def _is_reserved_name(name):
    return os.name == "nt" and os.path.isreserved(name)


def destination(subfolder):
    base = downloads_folder().resolve()
    if not subfolder:
        return base
    if not isinstance(subfolder, str) or len(subfolder) > 260:
        raise ValueError("Invalid download folder.")
    candidate = Path(subfolder)
    if candidate.is_absolute():
        if ".." in candidate.parts:
            raise ValueError("Invalid download folder.")
        return candidate.resolve()
    for part in subfolder.replace("\\", "/").split("/"):
        if (not part or part.strip() != part or part.endswith(".") or
                re.search(r'[<>:"\\|?*\x00-\x1f]', part) or _is_reserved_name(part)):
            raise ValueError("Invalid download folder.")
    target = (base / subfolder).resolve()
    if not target.is_relative_to(base):
        raise ValueError("Choose a folder inside Downloads.")
    return target


def download_reason(detail):
    """Classify the failure without displaying raw URLs or yt-dlp diagnostics."""
    if public_media.BLOCKED in detail:
        return public_media.BLOCKED
    message = re.sub(r"https?://\S+", "", detail.lower())
    if "instagram sent an empty media response" in message:
        return "Instagram didn't share this post without a login"
    if re.search(r"sign[ -]?in|log[ -]?in|authentication required|http error 401|private video", message):
        return "This media requires login or permission. Only public media is supported."
    if re.search(r"http error (403|429|451)|forbidden|rate.limit|captcha|access denied|geo.restricted|blocked", message):
        return "The site blocked this request or limited access. Try again later."
    if "drm" in message:
        return "This media is protected by DRM and cannot be downloaded."
    if re.search(r"http error (404|410)|not found|has been removed|video unavailable", message):
        return "This media is unavailable. Check the link or whether the post was removed."
    if re.search(r"unsupported url|no suitable extractor|unsupported site", message):
        return "This site or link is unsupported. Try a direct public media link."
    if re.search(r"no video|no media|no formats|requested format is not available", message):
        return "No downloadable media was found for this link or format."
    if re.search(r"network|timed? out|timeout|connection|dns|resolve|name resolution|getaddrinfo|certificate|ssl|http error 5", message):
        return "Network error reaching the site. Check your connection and try again."
    return "Download failed. See companion/host.log for the full error."


def safe_zip_stem(name):
    stem = re.sub(r'[<>:"/\\|?*\x00-\x1f]', " ", str(name or "MediaGrab_post"))
    stem = re.sub(r"\s+", " ", stem).strip().lstrip(". ")[:80].rstrip(". ")
    if not stem or _is_reserved_name(stem):
        stem = "MediaGrab_post"
    return stem


SUPPORTED_HEIGHTS = (144, 240, 360, 480, 720, 1080, 1440, 2160)


def parse_probe_info(data):
    """Extract only real, observed media facts from yt-dlp JSON metadata."""
    if not isinstance(data, dict):
        return None
    info = data
    entries = data.get("entries")
    if isinstance(entries, list):
        first = next((e for e in entries if isinstance(e, dict)), None)
        if not first:
            return None
        info = first
    formats = info.get("formats")
    if not isinstance(formats, list) or not formats:
        formats = [info]
    heights = set()
    has_video = False
    has_audio = False
    for fmt in formats:
        if not isinstance(fmt, dict):
            continue
        vcodec = fmt.get("vcodec")
        acodec = fmt.get("acodec")
        if vcodec not in (None, "none"):
            has_video = True
            h = fmt.get("height")
            if isinstance(h, (int, float)) and not isinstance(h, bool) and h >= 144:
                heights.add(int(h))
        if acodec not in (None, "none"):
            has_audio = True
    if not has_video and not has_audio:
        return None
    sorted_heights = sorted(heights, reverse=True)
    # Match only standard buckets at or below actually observed heights, never inventing higher ones.
    max_h = sorted_heights[0] if sorted_heights else 0
    selectable_heights = [h for h in sorted(SUPPORTED_HEIGHTS, reverse=True) if h in heights]
    if not selectable_heights and has_video and max_h:
        # Preserve the exact observed height when none match standard buckets (no rounding up).
        selectable_heights = [max_h]
    title = str(info.get("title") or "").strip()[:140]
    duration = info.get("duration")
    if not (isinstance(duration, (int, float)) and not isinstance(duration, bool) and duration > 0):
        duration = None
    return {
        "title": title,
        "duration": duration,
        "site": str(info.get("extractor_key") or info.get("extractor") or "").lower(),
        "hasVideo": has_video,
        "hasAudio": has_audio,
        "audioOnly": has_audio and not has_video,
        "heights": sorted_heights,
        "selectableHeights": selectable_heights,
    }


def probe(url, number=None, media_id=None):
    try:
        public_media.check_url(url)
    except (ValueError, PermissionError):
        logging.exception("Rejected media address during probe")
        return {"error": public_media.BLOCKED}
    except OSError:
        logging.exception("Media hostname lookup failed during probe")
        return {"error": download_reason("DNS lookup failed")}
    yt = yt_command()
    if not yt:
        return {"error": "Install yt-dlp to inspect links."}
    general = not valid_url(url)
    host = urlsplit(url).hostname or ""
    options = ["--use-extractors", "youtube$"]
    if general:
        options = ["--playlist-items", "1", "--no-js-runtimes",
                   "--hls-prefer-native", "--retries", "0"]
    elif host in INSTAGRAM:
        try:
            url, options, _ = instagram_source(url, number)
        except ValueError as error:
            return {"error": str(error)}
    elif host in X_HOSTS:
        selected = resolve_x(url, number, media_id)
        if "error" in selected:
            return selected
        url = selected["url"]
        options = ["--use-extractors", "generic$", "--retries", "0"]
    elif host in REDDIT:
        try:
            url, options = reddit_source(url)
        except (HTTPError, URLError, OSError, ValueError) as error:
            logging.exception("Reddit probe request failed")
            if isinstance(error, HTTPError) and error.code == 403:
                return {"error": BLOCKED_POST}
            if isinstance(error, OSError):
                return {"error": download_reason(str(error))}
            return {"error": str(error)}
        except (KeyError, TypeError, IndexError):
            logging.exception("Unexpected Reddit response during probe")
            return {"error": "Could not read the Reddit post."}
    try:
        result = run_yt([
            *yt, "--ignore-config", "--no-playlist", "--no-download",
            "--skip-download", "--encoding", "utf-8", "--retries", "0",
            "--extractor-retries", "0", "--dump-single-json", *options,
            "--", url,
        ], timeout=30)
        if cancelled.is_set():
            return {"error": "Cancelled"}
        if result.returncode != 0:
            logging.error("Probe failed: %s", result.stderr)
            return {"error": download_reason(result.stderr or result.stdout or "No media")}
        data = json.loads(result.stdout)
        parsed = parse_probe_info(data)
        if not parsed:
            return {"error": "No downloadable media was found for this link or format."}
        return {"ok": True, "probe": parsed}
    except subprocess.TimeoutExpired:
        return {"error": "Checking this link timed out. Try again or download directly."}
    except (ValueError, TypeError, KeyError, OSError):
        logging.exception("Probe failed")
        return {"error": download_reason("Could not inspect link")}


def media_duration(path):
    probe_proc = subprocess.run(
        [tool("ffprobe.exe"), "-v", "error", "-protocol_whitelist", "file,pipe",
         "-show_entries", "format=duration", "-of", "json", str(path)],
        stdin=subprocess.DEVNULL, capture_output=True, timeout=30, check=True)
    raw = json.loads(probe_proc.stdout).get("format", {}).get("duration")
    try:
        value = float(raw)
    except (TypeError, ValueError):
        return None
    return value if math.isfinite(value) and value > 0 else None


def validate_trim(start, end, duration=None):
    if (isinstance(start, bool) or isinstance(end, bool)
            or not isinstance(start, (int, float)) or not isinstance(end, (int, float))):
        raise ValueError("Trim start and end must be numbers in seconds.")
    start = float(start)
    end = float(end)
    if not (math.isfinite(start) and math.isfinite(end)):
        raise ValueError("Trim start and end must be valid numbers.")
    if start < 0:
        raise ValueError("Trim start time cannot be negative.")
    if end <= start:
        raise ValueError("Trim end time must be greater than start time.")
    if duration is not None and math.isfinite(duration) and duration > 0:
        if start >= duration:
            raise ValueError("Trim start time is past the end of the media.")
        if end > duration + 0.05:
            raise ValueError("Trim end time exceeds the media duration.")
    return start, end


def trim_media(src, fmt, height, start, end):
    out_ext = src.suffix.lstrip(".").lower() if fmt == "best" else fmt
    if out_ext not in VIDEO_CODECS and out_ext not in AUDIO_CODECS:
        out_ext = "mp4"
    out = src.with_name("trimmed." + out_ext)
    # Place -ss and -to after -i for frame/sample-accurate cuts (never keyframe-snapped stream copy).
    if out_ext in AUDIO_CODECS:
        args = ["-map", "0:a:0", "-vn", "-c:a", AUDIO_CODECS[out_ext]]
    else:
        scale = f"scale=-2:trunc(min(ih\\,{height})/2)*2" if height else "scale=trunc(iw/2)*2:trunc(ih/2)*2"
        args = ["-map", "0:v:0", "-map", "0:a:0?", "-vf", scale,
                "-pix_fmt", "yuv420p", *VIDEO_CODECS[out_ext]]
    result = run_yt([
        tool("ffmpeg.exe"), "-nostdin", "-loglevel", "error", "-n",
        "-protocol_whitelist", "file,pipe",
        "-i", str(src),
        "-ss", f"{start:.3f}", "-to", f"{end:.3f}",
        "-avoid_negative_ts", "make_zero",
        *args, str(out),
    ], 24 * 60 * 60)
    if result.returncode:
        logging.error("FFmpeg trim failed: %s", result.stderr)
        return None, out_ext
    return out, out_ext


def download(url, number=None, media_id=None, fmt="best", height=0, subfolder="", target_dir=None, trim=None, verify_audio=False):
    if (not isinstance(fmt, str) or fmt not in {"best", *VIDEO_CODECS, *AUDIO_CODECS}
            or type(height) is not int or height not in (0, 144, 240, 360, 480, 720, 1080, 1440, 2160)):
        return {"error": "Unsupported format or resolution."}
    trim_range = None
    if trim is not None:
        if not isinstance(trim, dict):
            return {"error": "Invalid trim range."}
        try:
            trim_range = validate_trim(trim.get("start"), trim.get("end"))
        except ValueError as error:
            return {"error": str(error)}
    try:
        public_media.check_url(url)
    except (ValueError, PermissionError):
        logging.exception("Rejected media address")
        return {"error": public_media.BLOCKED}
    except OSError:
        logging.exception("Media hostname lookup failed")
        return {"error": download_reason("DNS lookup failed")}
    general = not valid_url(url)
    yt = yt_command()
    if not yt:
        return {"error": "Install yt-dlp to download videos."}
    if not shutil.which(tool("ffmpeg.exe")):
        return {"error": "Install FFmpeg to combine video and sound."}
    reddit = urlsplit(url).hostname in REDDIT
    reddit_post = reddit and urlsplit(url).hostname != "v.redd.it"
    options = ["--use-extractors", "youtube$"]
    x_post = urlsplit(url).hostname in X_HOSTS
    selector = "bv*+ba/b"
    if fmt in AUDIO_CODECS:
        selector = "ba/b"
    elif (fmt == "best" or fmt in VIDEO_CODECS) and height:
        selector = f"bv*[height<={height}]+ba/b[height<={height}]/bv*+ba/b"
    template = "%(title).100B [%(id)s].%(ext)s"
    instagram = urlsplit(url).hostname in INSTAGRAM
    if general:
        options = ["--playlist-items", "1", "--no-js-runtimes",
                   "--hls-prefer-native", "--retries", "0"]
    elif instagram:
        try:
            url, options, template = instagram_source(url, number)
        except ValueError as error:
            return {"error": str(error)}
    elif x_post:
        selected = resolve_x(url, number, media_id)
        if "error" in selected:
            return selected
        url = selected["url"]
        template = selected["name"] + ".%(ext)s"
        options = ["--use-extractors", "generic$", "--no-overwrites", "--retries", "0"]
    elif reddit:
        try:
            url, options = reddit_source(url)
        except (HTTPError, URLError, OSError, ValueError) as error:
            logging.exception("Reddit request failed")
            if isinstance(error, HTTPError) and error.code == 403:
                return {"error": BLOCKED_POST}
            if isinstance(error, OSError):
                return {"error": download_reason(str(error))}
            return {"error": str(error)}
        except (KeyError, TypeError, IndexError):
            logging.exception("Unexpected Reddit response")
            return {"error": "Could not read the Reddit post."}
    try:
        folder = Path(target_dir).resolve() if target_dir else destination(subfolder)
        folder.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix=".media-grabber-", dir=folder) as staging:
            result = run_yt([
                *yt, "--ignore-config", "--no-playlist", "--windows-filenames", "--trim-filenames", "120",
                "--encoding", "utf-8", *options,
                "-o", template,
                "-f", selector, "-S", "res,vcodec:h264,acodec:aac",
                "--merge-output-format", "mp4", "--print", "after_move:filepath",
                "--progress", "--newline", "--no-colors", "--progress-template",
                "download:MG_PROGRESS %(progress._percent_str)s %(progress._speed_str)s",
                "-P", staging, "--", url,
            ], timeout=24 * 60 * 60)
            path = result.stdout.rstrip("\r\n")
            if cancelled.is_set():
                return {"error": "Cancelled"}
            if result.returncode == 0 and path and Path(path).is_file():
                src = Path(path).resolve()
                if src.parent != Path(staging).resolve():
                    return {"error": "Unexpected download path."}
                if general and src.suffix.lower() not in {
                        ".mp4", ".mkv", ".webm", ".mov", ".avi", ".m4v", ".mp3", ".ogg",
                        ".m4a", ".aac", ".flac", ".opus", ".wav", ".ts", ".flv"}:
                    return {"error": "The link did not return supported media."}
                if verify_audio:
                    try:
                        if not has_sound_and_video(src):
                            return {"error": "This story video has no audio track."}
                    except (OSError, subprocess.SubprocessError, ValueError):
                        logging.exception("Could not verify story video audio track")
                        return {"error": "Could not verify audio for this story video."}
                name = src.name
                if trim_range is not None:
                    try:
                        dur = media_duration(src)
                        start, end = validate_trim(trim_range[0], trim_range[1], dur)
                    except ValueError as error:
                        return {"error": str(error)}
                    except (OSError, subprocess.SubprocessError):
                        logging.exception("Could not read media duration for trim")
                        return {"error": "Could not inspect the downloaded media duration for trimming."}
                    if report_progress:
                        send({"progress": "Trimming..."})
                    trimmed, out_ext = trim_media(src, fmt, height, start, end)
                    if cancelled.is_set():
                        return {"error": "Cancelled"}
                    if not trimmed:
                        return {"error": "Could not trim the file. Check that the source has the requested track."}
                    name = src.with_suffix("." + out_ext).name
                    src = trimmed
                elif fmt != "best":
                    if report_progress:
                        send({"progress": "Converting to " + fmt.upper() + "..."})
                    name = src.with_suffix("." + fmt).name
                    src = convert(src, fmt, height)
                    if cancelled.is_set():
                        return {"error": "Cancelled"}
                    if not src:
                        return {"error": "Could not convert the file. Check that the source has the requested track."}
                dest = folder / name
                counter = 0
                while True:
                    try:
                        src.rename(dest)  # Windows refuses an existing destination.
                        return {"path": str(dest)}
                    except FileExistsError:
                        counter += 1
                        dest = folder / f"{Path(name).stem} ({counter}){Path(name).suffix}"
        logging.error("yt-dlp exited with %s\n%s\n%s", result.returncode,
                      result.stderr, result.stdout)
        if reddit_post and "HTTP Error 403" in result.stderr:
            return {"error": BLOCKED_POST}
        if reddit and "No video formats found" in result.stderr:
            return {"error": NO_VIDEO}
        return {"error": download_reason(result.stderr or result.stdout)}
    except ValueError as error:
        return {"error": str(error)}
    except subprocess.TimeoutExpired as error:
        logging.error("yt-dlp timed out: %s", (error.stderr or b"").decode("utf-8", "replace"))
        return {"error": "The download timed out after 24 hours."}
    except OSError:
        logging.exception("Download failed")
        return {"error": "Could not run yt-dlp or save the video. See host.log for details."}


def has_sound_and_video(path):
    probe = subprocess.run(
        [tool("ffprobe.exe"), "-v", "error", "-protocol_whitelist", "file,pipe",
         "-show_entries", "stream=codec_type:stream_disposition=attached_pic", "-of", "json", str(path)],
        stdin=subprocess.DEVNULL, capture_output=True, timeout=30, check=True)
    streams = json.loads(probe.stdout).get("streams", [])
    return {"audio", "video"} <= {stream.get("codec_type") for stream in streams
                                  if not stream.get("disposition", {}).get("attached_pic")}


def instagram_zip_position(item):
    # Some extractor results retain photos, others list only videos. Refuse
    # ambiguous playlists rather than substituting a different slide.
    url, _, _ = instagram_source(item["url"], item["videoNumber"])
    yt = yt_command()
    if not yt:
        return None
    result = run_yt([*yt, "--ignore-config", "--encoding", "utf-8", "--use-extractors",
                     "instagram$", "--flat-playlist", "--dump-single-json", "--", url], 120)
    if result.returncode:
        logging.warning("Could not identify carousel videos: %s", result.stderr)
        return None
    info = json.loads(result.stdout)
    entries = info.get("entries", [info])
    if len(entries) == item["slideCount"]:
        return item["videoNumber"]
    if len(entries) == item["videoCount"]:
        return item["videoOrdinal"]
    return None


def fetch_zip_item(item, idx, zip_stem, staging_path, subfolder):
    item_url = item.get("url")
    item_type = item.get("type")
    if not isinstance(item_url, str):
        return None, None
    try:
        public_media.check_url(item_url)
    except (ValueError, PermissionError, OSError):
        logging.warning("Skipping blocked/invalid URL in downloadAll item %d", idx)
        return None, None
    if item_type == "image":
        import base64
        chunks = []
        mime_holder = {}
        def sink(msg):
            if "chunk" in msg:
                chunks.append(base64.b64decode(msg["chunk"]))
            if "mime" in msg:
                mime_holder["mime"] = msg["mime"]
        res = public_media.image(item_url, sink)
        if res.get("error") or not chunks:
            return None, None
        mime = res.get("mime") or mime_holder.get("mime", "image/jpeg")
        ext = "jpg" if mime == "image/jpeg" else mime.split("/")[-1].split(";")[0]
        if not re.fullmatch(r"[a-z0-9]{2,5}", ext):
            ext = "jpg"
        return f"{idx:02d}_{zip_stem}.{ext}", b"".join(chunks)
    if item_type == "video":
        instagram = urlsplit(item_url).hostname in INSTAGRAM
        direct = item.get("directVideo")
        sources = []
        if instagram and isinstance(direct, str):
            parsed = urlsplit(direct)
            if parsed.scheme == "https" and re.fullmatch(
                    r"(?:[\w.-]+\.cdninstagram\.com|(?:instagram|scontent|video)[\w.-]*\.fbcdn\.net)", parsed.netloc):
                sources.append(direct)
        sources.append(item_url)
        for source in sources:
            if cancelled.is_set():
                break
            position = None
            if instagram and source == item_url:
                position = instagram_zip_position(item)
                if position is None:
                    continue
            res = download(source, position, item.get("mediaId"), "best", 0, subfolder,
                           target_dir=staging_path)
            if not res.get("path"):
                logging.warning("ZIP video %d failed: %s", idx, res.get("error"))
                continue
            src = Path(res["path"]).resolve()
            if src.parent != staging_path or not src.is_file():
                continue
            try:
                if has_sound_and_video(src):
                    return f"{idx:02d}_{zip_stem}{src.suffix or '.mp4'}", src.read_bytes()
                logging.warning("ZIP video %d lacks audio or video", idx)
            except (ValueError, OSError, subprocess.SubprocessError):
                logging.exception("Could not verify ZIP video %d", idx)
            finally:
                src.unlink(missing_ok=True)
    return None, None


def download_all(items, name="MediaGrab_post", subfolder="", allow_incomplete=False):
    if not isinstance(items, list) or not (2 <= len(items) <= 50):
        return {"error": "Expected between 2 and 50 items to zip."}
    folder = destination(subfolder)
    folder.mkdir(parents=True, exist_ok=True)
    zip_stem = safe_zip_stem(name)
    total = len(items)
    collected = {}
    missing = []
    with tempfile.TemporaryDirectory(prefix=".media-grabber-zip-", dir=folder) as staging:
        staging_path = Path(staging).resolve()
        videos = [i for i, entry in enumerate(items, 1)
                  if isinstance(entry, dict) and entry.get("type") == "video"]
        for idx, item in enumerate(items, start=1):
            if cancelled.is_set():
                return {"error": "Cancelled"}
            if report_progress:
                pct = int(((idx - 1) / total) * 100)
                send({"progress": f"Downloading {idx} of {total} ({pct}%)..."})
            if not isinstance(item, dict):
                missing.append(idx)
                continue
            if idx in videos:
                item = dict(item, videoNumber=idx, videoOrdinal=videos.index(idx) + 1,
                            videoCount=len(videos), slideCount=total)
            entry_name, data = None, None
            for attempt in range(2):
                if cancelled.is_set():
                    return {"error": "Cancelled"}
                try:
                    entry_name, data = fetch_zip_item(item, idx, zip_stem, staging_path, subfolder)
                except Exception:
                    logging.exception("downloadAll item %d attempt %d failed", idx, attempt + 1)
                if entry_name and data:
                    break
                if attempt == 0:
                    time.sleep(0.5)
            if entry_name and data:
                collected[idx] = (entry_name, data)
            else:
                missing.append(idx)

        included = len(collected)
        if included == 0:
            return {"error": "No items could be saved.", "missing": missing, "included": 0, "total": total}
        if missing and not allow_incomplete:
            return {"incomplete": True, "included": included, "total": total, "missing": missing}

        zip_tmp = staging_path / (zip_stem + ".zip")
        with zipfile.ZipFile(zip_tmp, "w", compression=zipfile.ZIP_STORED) as archive:
            for idx in sorted(collected):
                entry_name, data = collected[idx]
                archive.writestr(entry_name, data)
        dest_stem = f"{zip_stem} ({included} of {total})" if missing else zip_stem
        dest = folder / (dest_stem + ".zip")
        counter = 0
        while True:
            try:
                zip_tmp.rename(dest)
                return {"path": str(dest), "included": included, "total": total, "missing": missing}
            except FileExistsError:
                counter += 1
                dest = folder / f"{dest_stem} ({counter}).zip"


def main():
    if os.name == "nt":
        import msvcrt
        for stream in (sys.stdin, sys.stdout):
            msvcrt.setmode(stream.fileno(), os.O_BINARY)

    global report_progress
    public_media.protect_network()
    editor_session.cleanup_stale_sessions()
    try:
        request = read_request()
    except EOFError:
        return
    if isinstance(request, dict) and request.get("action") == "ping":
        reply = {
            "versions": versions(),
            "downloadsRoot": str(downloads_folder()),
            "capabilities": ["downloadAll", "pickFolder", "probe", "trim", "editor", "queue"],
        }
        if FROZEN and release_update.due(ROOT):
            reply["updateDue"] = True
    elif isinstance(request, dict) and request.get("action") == "editSession":
        import sys as _sys
        editor_session.run_edit_session(_sys.modules[__name__], request)
        return
    elif FROZEN and isinstance(request, dict) and request.get("action") == "update":
        try:
            release_update.update(ROOT)
        except Exception:
            logging.exception("Skipped yt-dlp update")
        reply = {}
    elif isinstance(request, dict) and request.get("action") == "probe":
        threading.Thread(target=listen, daemon=True).start()
        reply = probe(request.get("url"), request.get("videoNumber"), request.get("mediaId"))
        if cancelled.is_set() and "probe" not in reply:
            reply = {"error": "Cancelled"}
    elif isinstance(request, dict) and request.get("action") == "downloadAll":
        report_progress = True
        job_id = request.get("id")
        threading.Thread(target=listen, daemon=True).start()
        reply = download_all(
            request.get("items"),
            request.get("name", "MediaGrab_post"),
            request.get("folder", ""),
            bool(request.get("allowIncomplete", False)),
        )
        if cancelled.is_set() and "path" not in reply:
            reply = {"error": "Cancelled"}
        if isinstance(job_id, str) and job_id:
            reply["id"] = job_id
    elif isinstance(request, dict) and request.get("action") == "download":
        report_progress = True
        job_id = request.get("id")
        threading.Thread(target=listen, daemon=True).start()
        reply = download(request.get("url"), request.get("videoNumber"), request.get("mediaId"),
                         request.get("format", "best"), request.get("height", 0), request.get("folder", ""),
                         trim=request.get("trim"), verify_audio=bool(request.get("verifyAudio")))
        if cancelled.is_set() and "path" not in reply:
            reply = {"error": "Cancelled"}
        if isinstance(job_id, str) and job_id:
            reply["id"] = job_id
    elif isinstance(request, dict) and request.get("action") == "publicImage":
        try:
            reply = public_media.image(request.get("url"), send)
        except (OSError, ValueError) as error:
            logging.exception("Could not fetch pasted image")
            reply = {"error": str(error) if isinstance(error, ValueError) else download_reason(str(error))}
    elif isinstance(request, dict) and request.get("action") == "pickFolder":
        reply = pick_folder()
    elif isinstance(request, dict) and request.get("action") == "show":
        path = Path(request.get("path", "")).resolve()
        allowed_roots = [downloads_folder().resolve()]
        if request.get("folder"):
            try:
                allowed_roots.append(destination(request.get("folder")))
            except ValueError:
                pass
        if any(path.is_relative_to(root) for root in allowed_roots) and path.is_file():
            reply = show_in_folder(path)
        else:
            reply = {"error": "File no longer in download folder."}
    elif isinstance(request, dict) and request.get("action") == "resolveInstagram":
        reply = resolve_instagram(request.get("url"), request.get("videoNumber"))
    elif isinstance(request, dict) and request.get("action") == "resolveX":
        reply = resolve_x(request.get("url"), request.get("videoNumber"), request.get("mediaId"))
    else:
        reply = {"error": "Unsupported action"}
    send(reply)


if __name__ == "__main__":
    if FROZEN:
        if Path(sys.executable).name.lower() == "yt-dlp.exe":
            archive = ROOT / "yt-dlp.zip"
            if sys.argv[1:2] == ["--mediagrab-candidate"]:
                sys.argv.pop(1)
                archive = ROOT / "candidate.zip"
            with archive.open("rb"):
                sys.path.insert(0, str(archive))
                public_media.run_guarded()
            sys.exit(0)
        sys.stderr = open(ROOT / "host.log", "a", encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
        logging.basicConfig(stream=sys.stderr, format="%(asctime)s %(message)s")
    else:
        try:
            logging.basicConfig(
                filename=str(Path(__file__).with_name("host.log")),
                encoding="utf-8",
                format="%(asctime)s %(message)s",
            )
        except OSError:
            # Another companion process (e.g. a lingering run_host.bat) holds host.log exclusively;
            # never crash startup just because logging could not open the shared file.
            sys.stderr.reconfigure(encoding="utf-8")
            logging.basicConfig(stream=sys.stderr, format="%(asctime)s %(message)s")
    try:
        main()
    except Exception:
        logging.exception("Native messaging failed")
        sys.exit(1)

import ctypes
import json
import logging
import mimetypes
import os
import re
import secrets
import shutil
import signal
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

SESSION_PREFIX = ".mg-edit-"
PID_FILE = "session.pid"
BROWSER_VIDEO_EXTS = {".mp4", ".webm", ".m4v", ".ogv"}
BROWSER_AUDIO_EXTS = {".mp3", ".m4a", ".wav", ".ogg", ".opus", ".aac", ".flac"}
EDITABLE_EXTS = {
    ".mp4", ".m4v", ".webm", ".mkv", ".mov", ".avi", ".flv", ".wmv", ".ts", ".ogv",
    ".mp3", ".m4a", ".wav", ".ogg", ".opus", ".aac", ".flac", ".wma",
}
BROWSER_VIDEO_CODECS = {"h264", "vp8", "vp9", "av1"}
BROWSER_AUDIO_CODECS = {"aac", "mp3", "opus", "vorbis", "pcm_s16le", "pcm_s24le", "pcm_f32le", "flac"}
MIME_OVERRIDES = {
    ".mp4": "video/mp4",
    ".m4v": "video/mp4",
    ".webm": "video/webm",
    ".mkv": "video/x-matroska",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".opus": "audio/ogg",
    ".flac": "audio/flac",
}


def _pid_alive(pid):
    if not isinstance(pid, int) or pid <= 0:
        return False
    if os.name == "nt":
        PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
        handle = ctypes.windll.kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
        if not handle:
            return False
        try:
            exit_code = ctypes.c_ulong()
            if ctypes.windll.kernel32.GetExitCodeProcess(handle, ctypes.byref(exit_code)):
                return exit_code.value == 259  # STILL_ACTIVE
            return False
        finally:
            ctypes.windll.kernel32.CloseHandle(handle)
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    stat_path = Path(f"/proc/{pid}/stat")
    if stat_path.is_file():
        try:
            text = stat_path.read_text(encoding="utf-8", errors="ignore")
            rparen = text.rfind(")")
            if rparen != -1:
                fields = text[rparen + 2:].split()
                if fields and fields[0] == "Z":
                    return False
        except OSError:
            pass
    return True


def cleanup_stale_sessions(base_dir=None):
    """Remove leftover .mg-edit-* session directories whose owner process is gone."""
    root = Path(base_dir or tempfile.gettempdir())
    removed = 0
    if not root.is_dir():
        return 0
    now = time.time()
    for entry in root.glob(SESSION_PREFIX + "*"):
        if not entry.is_dir():
            continue
        pid_path = entry / PID_FILE
        alive = False
        if pid_path.is_file():
            try:
                pid = int(pid_path.read_text(encoding="utf-8").strip())
                alive = _pid_alive(pid)
            except (ValueError, OSError):
                alive = False
        else:
            try:
                alive = (now - entry.stat().st_mtime) < 60
            except OSError:
                alive = False
        if not alive:
            shutil.rmtree(entry, ignore_errors=True)
            removed += 1
    return removed


def _parse_fps(raw):
    if not raw or not isinstance(raw, str):
        return 0.0
    if "/" in raw:
        num, den = raw.split("/", 1)
        try:
            d = float(den)
            return float(num) / d if d > 0 else 0.0
        except ValueError:
            return 0.0
    try:
        v = float(raw)
        return v if v > 0 else 0.0
    except ValueError:
        return 0.0


def probe_streams(ffprobe_bin, path):
    proc = subprocess.run(
        [ffprobe_bin, "-v", "error", "-protocol_whitelist", "file,pipe",
         "-show_entries", "format=duration:stream=codec_type,codec_name,width,height,r_frame_rate,avg_frame_rate,sample_rate,channels:stream_disposition=attached_pic",
         "-of", "json", str(path)],
        stdin=subprocess.DEVNULL, capture_output=True, timeout=30, check=True,
    )
    info = json.loads(proc.stdout)
    streams = info.get("streams") or []
    fmt = info.get("format") or {}
    video = next((s for s in streams if s.get("codec_type") == "video"
                  and not s.get("disposition", {}).get("attached_pic")), None)
    audio = next((s for s in streams if s.get("codec_type") == "audio"), None)
    try:
        duration = float(fmt.get("duration") or 0)
    except (TypeError, ValueError):
        duration = 0.0
    try:
        file_size = Path(path).stat().st_size
    except OSError:
        file_size = 0
    fps = 0.0
    if video:
        fps = _parse_fps(video.get("avg_frame_rate")) or _parse_fps(video.get("r_frame_rate"))
        if fps <= 0 or fps > 240:
            fps = 0.0
    return {
        "duration": duration if duration > 0 else 0.0,
        "fileSize": file_size,
        "hasVideo": bool(video),
        "hasAudio": bool(audio),
        "audioOnly": bool(audio) and not bool(video),
        "videoCodec": (video or {}).get("codec_name") or "",
        "audioCodec": (audio or {}).get("codec_name") or "",
        "width": int((video or {}).get("width") or 0),
        "height": int((video or {}).get("height") or 0),
        "fps": round(fps, 4) if fps > 0 else 0.0,
        "sampleRate": int((audio or {}).get("sample_rate") or 0),
        "channels": int((audio or {}).get("channels") or 0),
    }


def needs_preview_copy(path, meta):
    ext = Path(path).suffix.lower()
    if meta["hasVideo"]:
        if ext not in BROWSER_VIDEO_EXTS:
            return True
        if meta["videoCodec"] and meta["videoCodec"].lower() not in BROWSER_VIDEO_CODECS:
            return True
        if meta["hasAudio"] and meta["audioCodec"] and meta["audioCodec"].lower() not in BROWSER_AUDIO_CODECS:
            return True
        return False
    if meta["hasAudio"]:
        if ext not in BROWSER_AUDIO_EXTS:
            return True
        if meta["audioCodec"] and meta["audioCodec"].lower() not in BROWSER_AUDIO_CODECS:
            return True
        return False
    return False


def make_preview_copy(ffmpeg_bin, src, dest_dir, meta, run_fn=None):
    if meta["hasVideo"]:
        out = Path(dest_dir) / "preview.mp4"
        cmd = [
            ffmpeg_bin, "-nostdin", "-loglevel", "error", "-y",
            "-protocol_whitelist", "file,pipe",
            "-i", str(src),
            "-map", "0:v:0", "-map", "0:a:0?",
            "-c:v", "libx264", "-preset", "ultrafast", "-crf", "26", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart",
            str(out),
        ]
    else:
        out = Path(dest_dir) / "preview.m4a"
        cmd = [
            ffmpeg_bin, "-nostdin", "-loglevel", "error", "-y",
            "-protocol_whitelist", "file,pipe",
            "-i", str(src),
            "-map", "0:a:0", "-vn",
            "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart",
            str(out),
        ]
    if run_fn:
        res = run_fn(cmd, 600)
    else:
        res = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, timeout=600,
                             encoding="utf-8", errors="replace")
    if res.returncode != 0 or not out.is_file():
        return None
    return out


def make_scrub_preview(ffmpeg_bin, src, dest_dir, meta, run_fn=None):
    """Build a low-resolution, frequent-keyframe preview copy for smooth scrubbing."""
    if not meta["hasVideo"]:
        return None
    out = Path(dest_dir) / "scrub_preview.mp4"
    cmd = [
        ffmpeg_bin, "-nostdin", "-loglevel", "error", "-y",
        "-protocol_whitelist", "file,pipe",
        "-i", str(src),
        "-map", "0:v:0", "-map", "0:a:0?",
        "-vf", "scale=-2:trunc(min(ih\\,360)/2)*2",
        "-c:v", "libx264", "-preset", "ultrafast", "-crf", "28",
        "-g", "6", "-keyint_min", "6", "-sc_threshold", "0",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart",
        str(out),
    ]
    if run_fn:
        res = run_fn(cmd, 600)
    else:
        res = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, timeout=600,
                             encoding="utf-8", errors="replace")
    if res.returncode != 0 or not out.is_file():
        return None
    return out


def compute_waveform(ffmpeg_bin, src, buckets=240):
    """Compute real normalized RMS amplitude peaks from the audio stream via FFmpeg."""
    try:
        proc = subprocess.run(
            [ffmpeg_bin, "-nostdin", "-loglevel", "error",
             "-protocol_whitelist", "file,pipe",
             "-i", str(src), "-map", "0:a:0", "-vn",
             "-ac", "1", "-ar", "4000", "-f", "s16le", "pipe:1"],
            stdin=subprocess.DEVNULL, capture_output=True, timeout=60,
        )
        if proc.returncode != 0 or not proc.stdout:
            return []
        import array
        samples = array.array("h")
        raw = proc.stdout[:len(proc.stdout) - (len(proc.stdout) % 2)]
        samples.frombytes(raw)
        n = len(samples)
        if n == 0:
            return []
        count = max(1, min(buckets, n))
        step = n / count
        peaks = []
        for i in range(count):
            lo = int(i * step)
            hi = int((i + 1) * step) or (lo + 1)
            seg = samples[lo:min(hi, n)]
            if not seg:
                peaks.append(0.0)
                continue
            peak = max(abs(x) for x in seg)
            peaks.append(round(min(1.0, peak / 32768.0), 3))
        top = max(peaks) if peaks else 0.0
        if top > 0:
            peaks = [round(p / top, 3) for p in peaks]
        return peaks
    except (OSError, subprocess.SubprocessError, ValueError):
        return []


def validate_ranges(ranges, duration, validate_one):
    if not isinstance(ranges, list) or not ranges:
        raise ValueError("Keep at least one part to export.")
    if len(ranges) > 100:
        raise ValueError("Too many kept ranges.")
    parsed = []
    for item in ranges:
        if not isinstance(item, dict):
            raise ValueError("Invalid range entry.")
        start, end = validate_one(item.get("start"), item.get("end"), duration)
        parsed.append((start, end))
    parsed.sort(key=lambda r: r[0])
    for i in range(1, len(parsed)):
        if parsed[i][0] < parsed[i - 1][1] - 0.001:
            raise ValueError("Kept ranges must not overlap.")
    return parsed


def export_ranges(host_mod, src, fmt, ranges, meta, out_dir, cancel_event=None, progress_cb=None):
    """Cut and concatenate kept ranges accurately from the original source file."""
    allowed_fmts = {**host_mod.VIDEO_CODECS, **host_mod.AUDIO_CODECS}
    if not isinstance(fmt, str) or fmt not in allowed_fmts:
        return {"error": "Unsupported export format."}
    if fmt in host_mod.VIDEO_CODECS and not meta["hasVideo"]:
        return {"error": "Cannot export video format from an audio-only file."}
    if fmt in host_mod.AUDIO_CODECS and not meta["hasAudio"]:
        return {"error": "This file has no audio track to export."}

    try:
        kept = validate_ranges(ranges, meta["duration"], host_mod.validate_trim)
    except ValueError as err:
        return {"error": str(err)}

    out_dir = Path(out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    stem = Path(src).stem
    base_name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', " ", stem).strip()[:100] or "MediaGrab"
    if base_name.endswith("_trimmed"):
        out_stem = base_name
    else:
        out_stem = base_name + "_trimmed"

    total_kept = sum(e - s for s, e in kept)
    with tempfile.TemporaryDirectory(prefix=".media-grabber-export-", dir=out_dir) as staging:
        tmp_out = Path(staging) / f"export.{fmt}"
        cmd = [
            host_mod.tool("ffmpeg.exe"), "-nostdin", "-loglevel", "error", "-y",
            "-protocol_whitelist", "file,pipe",
            "-i", str(src),
        ]
        if fmt in host_mod.AUDIO_CODECS:
            if len(kept) == 1:
                s, e = kept[0]
                cmd += ["-ss", f"{s:.3f}", "-to", f"{e:.3f}",
                        "-map", "0:a:0", "-vn", "-c:a", host_mod.AUDIO_CODECS[fmt]]
            else:
                parts = []
                inputs = []
                for i, (s, e) in enumerate(kept):
                    parts.append(f"[0:a:0]atrim=start={s:.3f}:end={e:.3f},asetpts=PTS-STARTPTS[a{i}]")
                    inputs.append(f"[a{i}]")
                parts.append("".join(inputs) + f"concat=n={len(kept)}:v=0:a=1[aout]")
                cmd += ["-filter_complex", ";".join(parts), "-map", "[aout]",
                        "-vn", "-c:a", host_mod.AUDIO_CODECS[fmt]]
        else:
            if len(kept) == 1:
                s, e = kept[0]
                cmd += ["-ss", f"{s:.3f}", "-to", f"{e:.3f}",
                        "-avoid_negative_ts", "make_zero",
                        "-map", "0:v:0", "-map", "0:a:0?",
                        "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
                        "-pix_fmt", "yuv420p", *host_mod.VIDEO_CODECS[fmt]]
            else:
                parts = []
                concat_in = []
                has_a = meta["hasAudio"]
                for i, (s, e) in enumerate(kept):
                    parts.append(
                        f"[0:v:0]trim=start={s:.3f}:end={e:.3f},setpts=PTS-STARTPTS,"
                        f"scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p[v{i}]"
                    )
                    concat_in.append(f"[v{i}]")
                    if has_a:
                        parts.append(f"[0:a:0]atrim=start={s:.3f}:end={e:.3f},asetpts=PTS-STARTPTS[a{i}]")
                        concat_in.append(f"[a{i}]")
                if has_a:
                    parts.append("".join(concat_in) + f"concat=n={len(kept)}:v=1:a=1[vout][aout]")
                    cmd += ["-filter_complex", ";".join(parts), "-map", "[vout]", "-map", "[aout]",
                            "-pix_fmt", "yuv420p", *host_mod.VIDEO_CODECS[fmt]]
                else:
                    parts.append("".join(concat_in) + f"concat=n={len(kept)}:v=1:a=0[vout]")
                    cmd += ["-filter_complex", ";".join(parts), "-map", "[vout]",
                            "-pix_fmt", "yuv420p", *host_mod.VIDEO_CODECS[fmt]]

        cmd += ["-progress", "pipe:1", "-nostats", str(tmp_out)]

        with tempfile.TemporaryFile() as errors, subprocess.Popen(
            cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
            stderr=errors, encoding="utf-8", errors="replace",
            start_new_session=(os.name != "nt"),
        ) as proc:
            def stop_tree():
                if proc.poll() is None:
                    if os.name == "nt":
                        try:
                            subprocess.run(["taskkill.exe", "/PID", str(proc.pid), "/T", "/F"],
                                           stdin=subprocess.DEVNULL, capture_output=True, timeout=15, check=True)
                        except (OSError, subprocess.SubprocessError):
                            proc.kill()
                    else:
                        try:
                            os.killpg(proc.pid, signal.SIGKILL)
                        except ProcessLookupError:
                            pass
                        except OSError:
                            proc.kill()

            finished = threading.Event()
            def monitor():
                while not finished.wait(0.1):
                    if cancel_event and cancel_event.is_set():
                        stop_tree()
                        return

            watcher = threading.Thread(target=monitor, daemon=True)
            watcher.start()
            last_report = 0.0
            try:
                for line in proc.stdout:
                    if line.startswith("out_time_us=") and progress_cb and total_kept > 0:
                        now = time.monotonic()
                        if now - last_report >= 0.15:
                            try:
                                us = int(line.split("=", 1)[1].strip())
                                pct = max(0, min(99, int((us / 1_000_000.0) / total_kept * 100)))
                                progress_cb(pct)
                                last_report = now
                            except ValueError:
                                pass
                proc.wait(timeout=15)
            finally:
                finished.set()
                watcher.join()
                stop_tree()

            if cancel_event and cancel_event.is_set():
                return {"cancelled": True}
            if proc.returncode != 0 or not tmp_out.is_file():
                errors.seek(0)
                logging.error("Editor export failed: %s", errors.read().decode("utf-8", "replace"))
                return {"error": "Export failed. Check that the source has the requested track."}

        dest = out_dir / f"{out_stem}.{fmt}"
        counter = 0
        while True:
            try:
                tmp_out.rename(dest)
                break
            except FileExistsError:
                counter += 1
                dest = out_dir / f"{out_stem} ({counter}).{fmt}"

        out_dur = host_mod.media_duration(dest) or total_kept
        out_size = dest.stat().st_size if dest.is_file() else 0
        return {"path": str(dest), "duration": out_dur, "fileSize": out_size}


def start_media_server(serve_path, token, extra_routes=None):
    """Serve strictly explicitly registered files over 127.0.0.1 with random port, token, Host check and Range support."""
    routes = {f"/{token}/media": Path(serve_path).resolve()}
    if isinstance(extra_routes, dict):
        for k, v in extra_routes.items():
            routes[k] = Path(v).resolve()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            return  # Do not log tokens or URLs.

        def _check_access(self):
            expected_host = f"127.0.0.1:{self.server.server_port}"
            if self.headers.get("Host") != expected_host:
                self.send_response(403)
                self.end_headers()
                return None
            path_only = self.path.split("?", 1)[0]
            target = routes.get(path_only)
            if target is None:
                self.send_response(404)
                self.end_headers()
                return None
            return target

        def _send_common_headers(self, status, start, end, total, ctype):
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(end - start + 1))
            if status == 206:
                self.send_header("Content-Range", f"bytes {start}-{end}/{total}")
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            origin = self.headers.get("Origin") or ""
            if origin.startswith(("chrome-extension://", "moz-extension://")):
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
            self.end_headers()

        def _serve(self, head_only=False):
            target = self._check_access()
            if target is None:
                return
            ctype = MIME_OVERRIDES.get(target.suffix.lower()) or mimetypes.guess_type(str(target))[0] or "application/octet-stream"
            try:
                total = target.stat().st_size
            except OSError:
                self.send_response(404)
                self.end_headers()
                return
            if total == 0:
                self._send_common_headers(200, 0, -1, 0, ctype)
                return
            rng = self.headers.get("Range")
            start, end = 0, total - 1
            status = 200
            if rng:
                m = re.fullmatch(r"bytes=(\d*)-(\d*)", rng.strip())
                if not m:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{total}")
                    self.end_headers()
                    return
                rs, re_ = m.groups()
                if rs == "" and re_ == "":
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{total}")
                    self.end_headers()
                    return
                if rs == "":
                    length = int(re_)
                    start = max(0, total - length)
                    end = total - 1
                else:
                    start = int(rs)
                    end = int(re_) if re_ else total - 1
                if start >= total or start > end:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{total}")
                    self.end_headers()
                    return
                end = min(end, total - 1)
                status = 206
            self._send_common_headers(status, start, end, total, ctype)
            if head_only:
                return
            remaining = end - start + 1
            with target.open("rb") as fh:
                fh.seek(start)
                while remaining > 0:
                    chunk = fh.read(min(65536, remaining))
                    if not chunk:
                        break
                    try:
                        self.wfile.write(chunk)
                    except (BrokenPipeError, ConnectionResetError, OSError):
                        break
                    remaining -= len(chunk)

        def do_GET(self):
            self._serve(head_only=False)

        def do_HEAD(self):
            self._serve(head_only=True)

        def do_POST(self):
            self.send_response(405)
            self.end_headers()

        def do_PUT(self):
            self.send_response(405)
            self.end_headers()

        def do_DELETE(self):
            self.send_response(405)
            self.end_headers()

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.daemon_threads = True
    server._mg_routes = routes
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    url = f"http://127.0.0.1:{server.server_port}/{token}/media"
    return server, url


def _frame_timestamp_label(sec):
    sec = max(0.0, float(sec))
    h = int(sec // 3600)
    m = int((sec % 3600) // 60)
    s = int(sec % 60)
    cs = int((sec - int(sec)) * 100)
    if h > 0:
        return f"{h:02d}-{m:02d}-{s:02d}.{cs:02d}"
    return f"{m:02d}-{s:02d}.{cs:02d}"


def extract_frame(host_mod, src, timestamp, meta, out_dir):
    """Extract a full-resolution PNG frame at timestamp from the original source file."""
    if not meta or not meta.get("hasVideo"):
        return {"error": "This file has no video track."}
    if isinstance(timestamp, bool) or not isinstance(timestamp, (int, float)):
        return {"error": "Invalid frame timestamp."}
    import math
    t = float(timestamp)
    if not math.isfinite(t):
        return {"error": "Invalid frame timestamp."}
    duration = float(meta.get("duration") or 0.0)
    if t < 0.0:
        t = 0.0
    if duration > 0.0 and t > duration:
        t = duration

    out_dir = Path(out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    stem = Path(src).stem
    base_name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', " ", stem).strip()[:90] or "MediaGrab"
    ts_label = _frame_timestamp_label(t)
    out_stem = f"{base_name}_frame_{ts_label}"

    ffmpeg_bin = host_mod.tool("ffmpeg.exe")
    with tempfile.TemporaryDirectory(prefix=".media-grabber-frame-", dir=out_dir) as staging:
        tmp_out = Path(staging) / "frame.png"
        def run_ffmpeg(cmd):
            return subprocess.run(
                cmd, stdin=subprocess.DEVNULL, capture_output=True, timeout=60,
                encoding="utf-8", errors="replace",
            )

        res = None
        if duration > 0.0 and t < duration - 0.02:
            # Place -ss after -i for frame-accurate decoding from the original source.
            res = run_ffmpeg([
                ffmpeg_bin, "-nostdin", "-loglevel", "error", "-y",
                "-protocol_whitelist", "file,pipe",
                "-i", str(src),
                "-ss", f"{t:.3f}",
                "-frames:v", "1",
                str(tmp_out),
            ])
        if (res is None or res.returncode != 0 or not tmp_out.is_file() or tmp_out.stat().st_size == 0):
            # At/past EOF (last frame): decode the final ~0.5s with -update 1 so the exact last frame wins.
            if tmp_out.exists():
                tmp_out.unlink(missing_ok=True)
            res = run_ffmpeg([
                ffmpeg_bin, "-nostdin", "-loglevel", "error", "-y",
                "-protocol_whitelist", "file,pipe",
                "-sseof", "-0.5",
                "-i", str(src),
                "-update", "1",
                str(tmp_out),
            ])
        if res.returncode != 0 or not tmp_out.is_file() or tmp_out.stat().st_size == 0:
            logging.error("Frame extraction failed: %s", res.stderr)
            return {"error": "Could not extract this frame from the original video."}

        dest = out_dir / f"{out_stem}.png"
        counter = 0
        while True:
            try:
                tmp_out.rename(dest)
                break
            except FileExistsError:
                counter += 1
                dest = out_dir / f"{out_stem} ({counter}).png"

        return {
            "path": str(dest),
            "width": int(meta.get("width") or 0),
            "height": int(meta.get("height") or 0),
            "timestamp": round(t, 3),
        }


def run_edit_session(host_mod, initial_request):
    """Run an interactive native-messaging edit session until the editor tab closes."""
    def emit(msg):
        host_mod.send(msg)

    cleanup_stale_sessions()
    session_dir = Path(tempfile.mkdtemp(prefix=SESSION_PREFIX))
    (session_dir / PID_FILE).write_text(str(os.getpid()), encoding="utf-8")
    server_holder = {"server": None}
    state_holder = {"source_path": None, "meta": None, "ready": False, "failed": False}
    active_cancel = threading.Event()
    export_thread = None
    prepare_thread = None
    frame_thread = None
    folder = initial_request.get("folder") or ""

    def do_prepare():
        try:
            local_path = initial_request.get("path")
            source_url = initial_request.get("url")
            source_path = None

            if local_path:
                candidate = Path(str(local_path)).resolve()
                allowed_roots = [host_mod.downloads_folder().resolve()]
                if folder:
                    try:
                        allowed_roots.append(host_mod.destination(folder))
                    except ValueError:
                        pass
                if not any(candidate.is_relative_to(r) for r in allowed_roots) or not candidate.is_file():
                    state_holder["failed"] = True
                    emit({"event": "error", "error": "File is no longer in your download folder."})
                    return
                if candidate.suffix.lower() not in EDITABLE_EXTS:
                    state_holder["failed"] = True
                    emit({"event": "error", "error": "Only video and audio files can be trimmed in the editor."})
                    return
                source_path = candidate
            elif source_url:
                emit({"event": "prepareProgress", "progress": "Downloading media for editing..."})
                old_progress = host_mod.report_progress
                host_mod.report_progress = True
                try:
                    res = host_mod.download(
                        source_url,
                        initial_request.get("videoNumber"),
                        initial_request.get("mediaId"),
                        "best",
                        0,
                        "",
                        target_dir=session_dir,
                    )
                finally:
                    host_mod.report_progress = old_progress
                if host_mod.cancelled.is_set() or active_cancel.is_set():
                    state_holder["failed"] = True
                    emit({"event": "cancelled"})
                    return
                if not res.get("path"):
                    state_holder["failed"] = True
                    emit({"event": "error", "error": res.get("error") or "Could not download media for editing."})
                    return
                source_path = Path(res["path"]).resolve()
            else:
                state_holder["failed"] = True
                emit({"event": "error", "error": "No media source provided."})
                return

            meta = probe_streams(host_mod.tool("ffprobe.exe"), source_path)
            if not meta["hasVideo"] and not meta["hasAudio"]:
                state_holder["failed"] = True
                emit({"event": "error", "error": "This file has no editable video or audio stream."})
                return

            serve_path = source_path
            preview_transcoded = False
            if needs_preview_copy(source_path, meta):
                emit({"event": "prepareProgress", "progress": "Preparing browser preview..."})
                preview = make_preview_copy(
                    host_mod.tool("ffmpeg.exe"), source_path, session_dir, meta,
                    run_fn=lambda cmd, timeout: host_mod.run_yt(cmd, timeout),
                )
                if host_mod.cancelled.is_set() or active_cancel.is_set():
                    state_holder["failed"] = True
                    emit({"event": "cancelled"})
                    return
                if preview:
                    serve_path = preview
                    preview_transcoded = True
                else:
                    state_holder["failed"] = True
                    emit({"event": "error", "error": "Could not create a playable preview for this file."})
                    return

            waveform = compute_waveform(host_mod.tool("ffmpeg.exe"), source_path, 240) if meta["hasAudio"] else []
            token = secrets.token_urlsafe(24)
            server, media_url = start_media_server(serve_path, token)
            server_holder["server"] = server
            state_holder["source_path"] = source_path
            state_holder["meta"] = meta
            state_holder["ready"] = True

            emit({
                "event": "ready",
                "session": {
                    "url": media_url,
                    "filename": source_path.name,
                    "duration": meta["duration"],
                    "fileSize": meta["fileSize"],
                    "width": meta["width"],
                    "height": meta["height"],
                    "fps": meta["fps"],
                    "hasVideo": meta["hasVideo"],
                    "hasAudio": meta["hasAudio"],
                    "audioOnly": meta["audioOnly"],
                    "sampleRate": meta["sampleRate"],
                    "channels": meta["channels"],
                    "sourceExt": source_path.suffix.lstrip(".").lower(),
                    "previewTranscoded": preview_transcoded,
                    "waveform": waveform,
                },
            })

            # Build low-res, frequent-keyframe preview copy in the background for smooth scrubbing.
            if meta["hasVideo"]:
                def build_scrub():
                    scrub_path = make_scrub_preview(
                        host_mod.tool("ffmpeg.exe"), source_path, session_dir, meta,
                        run_fn=lambda cmd, timeout: host_mod.run_yt(cmd, timeout),
                    )
                    if scrub_path and not host_mod.cancelled.is_set():
                        scrub_route = f"/{token}/scrub"
                        server._mg_routes[scrub_route] = scrub_path.resolve()
                        scrub_url = f"http://127.0.0.1:{server.server_port}{scrub_route}"
                        emit({"event": "scrubReady", "url": scrub_url})
                threading.Thread(target=build_scrub, daemon=True).start()
        except Exception:
            logging.exception("Edit session prepare failed")
            state_holder["failed"] = True
            emit({"event": "error", "error": "Could not prepare media for editing. See host.log for details."})

    try:
        prepare_thread = threading.Thread(target=do_prepare, daemon=True)
        prepare_thread.start()

        # Keep stdin command loop active from the start so cancel/close works during prepare too.
        while True:
            try:
                cmd = host_mod.read_request()
            except (EOFError, OSError, ValueError):
                break
            if not isinstance(cmd, dict):
                continue
            action = cmd.get("action")
            if action == "close":
                active_cancel.set()
                host_mod.cancelled.set()
                break
            if action == "cancel":
                active_cancel.set()
                if not state_holder["ready"]:
                    host_mod.cancelled.set()
                continue
            if action == "show":
                p = Path(str(cmd.get("path") or "")).resolve()
                allowed_roots = [host_mod.downloads_folder().resolve()]
                if folder:
                    try:
                        allowed_roots.append(host_mod.destination(folder))
                    except ValueError:
                        pass
                if any(p.is_relative_to(r) for r in allowed_roots) and p.is_file():
                    host_mod.show_in_folder(p)
                continue
            if action == "open":
                p = Path(str(cmd.get("path") or "")).resolve()
                allowed_roots = [host_mod.downloads_folder().resolve()]
                if folder:
                    try:
                        allowed_roots.append(host_mod.destination(folder))
                    except ValueError:
                        pass
                if any(p.is_relative_to(r) for r in allowed_roots) and p.is_file():
                    host_mod.open_file(p)
                continue
            if action == "export":
                if not state_holder["ready"]:
                    emit({"event": "exportError", "error": "Media is not ready to export yet."})
                    continue
                if export_thread and export_thread.is_alive():
                    emit({"event": "exportError", "error": "An export is already running."})
                    continue
                active_cancel = threading.Event()
                ranges = cmd.get("ranges")
                fmt = cmd.get("format", "mp4")
                export_folder = cmd.get("folder", folder)
                try:
                    out_dir = host_mod.destination(export_folder)
                except ValueError as err:
                    emit({"event": "exportError", "error": str(err)})
                    continue

                def do_export():
                    result = export_ranges(
                        host_mod, state_holder["source_path"], fmt, ranges, state_holder["meta"], out_dir,
                        cancel_event=active_cancel,
                        progress_cb=lambda pct: emit({"event": "exportProgress", "percent": pct}),
                    )
                    if result.get("cancelled"):
                        emit({"event": "exportCancelled"})
                    elif result.get("path"):
                        emit({
                            "event": "exportDone",
                            "path": result["path"],
                            "duration": result["duration"],
                            "fileSize": result["fileSize"],
                        })
                    else:
                        emit({"event": "exportError", "error": result.get("error") or "Export failed."})

                export_thread = threading.Thread(target=do_export, daemon=True)
                export_thread.start()
            if action == "saveFrame":
                if not state_holder["ready"]:
                    emit({"event": "frameError", "error": "Media is not ready yet."})
                    continue
                if frame_thread and frame_thread.is_alive():
                    emit({"event": "frameError", "error": "A frame save is already running."})
                    continue
                timestamp = cmd.get("timestamp", 0)
                frame_folder = cmd.get("folder", folder)
                try:
                    out_dir = host_mod.destination(frame_folder)
                except ValueError as err:
                    emit({"event": "frameError", "error": str(err)})
                    continue

                def do_save_frame():
                    result = extract_frame(
                        host_mod, state_holder["source_path"], timestamp, state_holder["meta"], out_dir,
                    )
                    if result.get("path"):
                        emit({
                            "event": "frameSaved",
                            "path": result["path"],
                            "width": result.get("width", 0),
                            "height": result.get("height", 0),
                            "timestamp": result.get("timestamp", 0),
                        })
                    else:
                        emit({"event": "frameError", "error": result.get("error") or "Could not save frame."})

                frame_thread = threading.Thread(target=do_save_frame, daemon=True)
                frame_thread.start()
    finally:
        active_cancel.set()
        host_mod.cancelled.set()
        if prepare_thread and prepare_thread.is_alive():
            prepare_thread.join(timeout=5)
        if export_thread and export_thread.is_alive():
            export_thread.join(timeout=5)
        if frame_thread and frame_thread.is_alive():
            frame_thread.join(timeout=5)
        server = server_holder["server"]
        if server:
            try:
                server.shutdown()
                server.server_close()
            except OSError:
                pass
        shutil.rmtree(session_dir, ignore_errors=True)

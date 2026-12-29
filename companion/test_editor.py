import http.client
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from urllib.parse import urlsplit

from companion import editor_session, host


def _has_ffmpeg():
    return shutil.which(host.tool("ffmpeg.exe")) and shutil.which(host.tool("ffprobe.exe"))


class EditorServerTests(unittest.TestCase):
    def test_range_token_host_and_method_checks(self):
        with tempfile.TemporaryDirectory() as tmp:
            media = Path(tmp) / "clip.mp4"
            payload = bytes(range(200))
            media.write_bytes(payload)
            server, url = editor_session.start_media_server(media, "tok_abc123")
            try:
                parsed = urlsplit(url)
                self.assertEqual(parsed.hostname, "127.0.0.1")

                # Full GET
                conn = http.client.HTTPConnection("127.0.0.1", parsed.port, timeout=5)
                conn.request("GET", parsed.path)
                res = conn.getresponse()
                body = res.read()
                self.assertEqual(res.status, 200)
                self.assertEqual(res.getheader("Accept-Ranges"), "bytes")
                self.assertEqual(res.getheader("Cache-Control"), "no-store")
                self.assertEqual(body, payload)
                conn.close()

                # Range GET
                conn = http.client.HTTPConnection("127.0.0.1", parsed.port, timeout=5)
                conn.request("GET", parsed.path, headers={"Range": "bytes=10-29"})
                res = conn.getresponse()
                body = res.read()
                self.assertEqual(res.status, 206)
                self.assertEqual(res.getheader("Content-Range"), "bytes 10-29/200")
                self.assertEqual(body, payload[10:30])
                conn.close()

                # Bad Host -> 403
                conn = http.client.HTTPConnection("127.0.0.1", parsed.port, timeout=5)
                conn.request("GET", parsed.path, headers={"Host": "evil.example"})
                res = conn.getresponse()
                res.read()
                self.assertEqual(res.status, 403)
                conn.close()

                # Wrong token -> 404
                conn = http.client.HTTPConnection("127.0.0.1", parsed.port, timeout=5)
                conn.request("GET", "/wrong/media")
                res = conn.getresponse()
                res.read()
                self.assertEqual(res.status, 404)
                conn.close()

                # Path traversal -> 404
                conn = http.client.HTTPConnection("127.0.0.1", parsed.port, timeout=5)
                conn.request("GET", "/tok_abc123/../secret")
                res = conn.getresponse()
                res.read()
                self.assertEqual(res.status, 404)
                conn.close()

                # Extension CORS origins (Chrome & Firefox allowed, web origins omitted)
                for ext_origin in (
                    "chrome-extension://fiobiginnlmmgbnijjdimhnocnhmehff",
                    "moz-extension://12345678-1234-1234-1234-123456789abc",
                ):
                    conn = http.client.HTTPConnection("127.0.0.1", parsed.port, timeout=5)
                    conn.request("GET", parsed.path, headers={"Origin": ext_origin})
                    res = conn.getresponse()
                    res.read()
                    self.assertEqual(res.status, 200)
                    self.assertEqual(res.getheader("Access-Control-Allow-Origin"), ext_origin)
                    conn.close()

                conn = http.client.HTTPConnection("127.0.0.1", parsed.port, timeout=5)
                conn.request("GET", parsed.path, headers={"Origin": "https://evil.example"})
                res = conn.getresponse()
                res.read()
                self.assertEqual(res.status, 200)
                self.assertIsNone(res.getheader("Access-Control-Allow-Origin"))
                conn.close()

                # POST -> 405
                conn = http.client.HTTPConnection("127.0.0.1", parsed.port, timeout=5)
                conn.request("POST", parsed.path)
                res = conn.getresponse()
                res.read()
                self.assertEqual(res.status, 405)
                conn.close()
            finally:
                server.shutdown()
                server.server_close()

    def test_cleanup_stale_sessions(self):
        with tempfile.TemporaryDirectory() as tmp:
            stale = Path(tmp) / ".mg-edit-stale"
            stale.mkdir()
            (stale / editor_session.PID_FILE).write_text("99999999", encoding="utf-8")

            live = Path(tmp) / ".mg-edit-live"
            live.mkdir()
            (live / editor_session.PID_FILE).write_text(str(os.getpid()), encoding="utf-8")

            removed = editor_session.cleanup_stale_sessions(tmp)
            self.assertEqual(removed, 1)
            self.assertFalse(stale.exists())
            self.assertTrue(live.exists())

    def test_needs_preview_copy(self):
        mp4_ok = {"hasVideo": True, "hasAudio": True, "videoCodec": "h264", "audioCodec": "aac"}
        self.assertFalse(editor_session.needs_preview_copy("a.mp4", mp4_ok))
        self.assertTrue(editor_session.needs_preview_copy("a.mkv", mp4_ok))
        hevc = {"hasVideo": True, "hasAudio": True, "videoCodec": "hevc", "audioCodec": "aac"}
        self.assertTrue(editor_session.needs_preview_copy("a.mp4", hevc))


@unittest.skipUnless(_has_ffmpeg(), "ffmpeg and ffprobe required")
class EditorExportTests(unittest.TestCase):
    def _make_sample(self, directory):
        src = Path(directory) / "source.mp4"
        subprocess.run([
            host.tool("ffmpeg.exe"), "-nostdin", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", "color=c=green:s=320x240:r=25:d=6",
            "-f", "lavfi", "-i", "sine=frequency=523:duration=6",
            "-c:v", "libx264", "-g", "50", "-keyint_min", "50", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-shortest", str(src),
        ], stdin=subprocess.DEVNULL, check=True, timeout=60)
        return src

    def test_multi_range_export_and_waveform(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = self._make_sample(tmp)
            orig_bytes = src.read_bytes()
            meta = editor_session.probe_streams(host.tool("ffprobe.exe"), src)
            self.assertTrue(meta["hasVideo"])
            self.assertTrue(meta["hasAudio"])

            # Waveform returns real normalized peaks
            peaks = editor_session.compute_waveform(host.tool("ffmpeg.exe"), src, 60)
            self.assertEqual(len(peaks), 60)
            self.assertGreater(max(peaks), 0.5)
            self.assertLessEqual(max(peaks), 1.0)

            # Reject unsupported format (mov) and overlapping/empty ranges
            self.assertIn("error", editor_session.export_ranges(
                host, src, "mov", [{"start": 0, "end": 1}], meta, tmp))
            self.assertIn("error", editor_session.export_ranges(
                host, src, "mp4", [], meta, tmp))
            self.assertIn("error", editor_session.export_ranges(
                host, src, "mp4", [{"start": 0, "end": 2}, {"start": 1.5, "end": 3}], meta, tmp))

            # Export 2 kept ranges: [0.5, 1.8] + [3.2, 4.7] = 2.8s in MP4, MKV, MP3
            ranges = [{"start": 0.5, "end": 1.8}, {"start": 3.2, "end": 4.7}]
            for fmt, expect_video in (("mp4", True), ("mkv", True), ("mp3", False)):
                res = editor_session.export_ranges(host, src, fmt, ranges, meta, tmp)
                self.assertIn("path", res, f"export failed for {fmt}: {res}")
                out_path = Path(res["path"])
                self.assertTrue(out_path.is_file())
                self.assertAlmostEqual(res["duration"], 2.8, delta=0.25, msg=f"{fmt} dur={res['duration']}")
                out_meta = editor_session.probe_streams(host.tool("ffprobe.exe"), out_path)
                self.assertTrue(out_meta["hasAudio"])
                self.assertEqual(out_meta["hasVideo"], expect_video)
                self.assertNotEqual(out_path.resolve(), src.resolve())

            # Original file untouched
            self.assertEqual(src.read_bytes(), orig_bytes)


if __name__ == "__main__":
    unittest.main()

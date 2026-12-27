import http.client
import json
import os
import shutil
import struct
import subprocess
import tempfile
import unittest
from pathlib import Path
from urllib.parse import urlsplit

from companion import host

MAX_NATIVE_MESSAGE_BYTES = 1024 * 1024
RUN_HOST_BAT = Path(__file__).with_name("run_host.bat")


def _send(proc, msg):
    raw = json.dumps(msg, ensure_ascii=False).encode("utf-8")
    proc.stdin.write(struct.pack("<I", len(raw)) + raw)
    proc.stdin.flush()


def _recv(proc):
    hdr = proc.stdout.read(4)
    if not hdr:
        return None
    size = struct.unpack("<I", hdr)[0]
    assert 0 < size <= MAX_NATIVE_MESSAGE_BYTES, f"Invalid native frame size: {size}"
    data = bytearray()
    while len(data) < size:
        part = proc.stdout.read(size - len(data))
        if not part:
            raise AssertionError("Truncated native message")
        data.extend(part)
    return json.loads(data.decode("utf-8"))


@unittest.skipUnless(os.name == "nt" and RUN_HOST_BAT.is_file(), "Windows run_host.bat required")
class NativeMessagingEditSessionTests(unittest.TestCase):
    def test_ping_includes_editor_capability(self):
        with subprocess.Popen([str(RUN_HOST_BAT)], stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE) as proc:
            try:
                _send(proc, {"action": "ping"})
                reply = _recv(proc)
                self.assertIsInstance(reply, dict)
                self.assertIn("editor", reply.get("capabilities", []))
            finally:
                proc.stdin.close()
                proc.wait(timeout=15)
        self.assertEqual(proc.returncode, 0)

    def test_edit_session_invalid_url_emits_error_frame(self):
        with subprocess.Popen([str(RUN_HOST_BAT)], stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE) as proc:
            try:
                _send(proc, {"action": "editSession", "url": "http://127.0.0.1/blocked.mp4"})
                seen = []
                while True:
                    msg = _recv(proc)
                    if msg is None:
                        break
                    seen.append(msg)
                    if msg.get("event") in ("ready", "error", "cancelled"):
                        break
                self.assertTrue(seen, "Expected at least one native frame")
                self.assertEqual(seen[-1].get("event"), "error")
                self.assertTrue(seen[-1].get("error"))
                _send(proc, {"action": "close"})
            finally:
                proc.stdin.close()
                proc.wait(timeout=15)
        self.assertEqual(proc.returncode, 0)

    @unittest.skipUnless(shutil.which(host.tool("ffmpeg.exe")), "ffmpeg required")
    def test_edit_session_local_file_preview_range_export_and_cleanup(self):
        dl_root = host.downloads_folder().resolve()
        with tempfile.TemporaryDirectory(prefix=".mg-native-test-", dir=dl_root) as tmp:
            src = Path(tmp) / "clip.mp4"
            subprocess.run([
                host.tool("ffmpeg.exe"), "-nostdin", "-loglevel", "error", "-y",
                "-f", "lavfi", "-i", "color=c=red:s=160x120:r=25:d=3",
                "-f", "lavfi", "-i", "sine=frequency=440:duration=3",
                "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(src),
            ], stdin=subprocess.DEVNULL, check=True, timeout=60)
            rel_folder = Path(tmp).relative_to(dl_root).as_posix()

            with subprocess.Popen([str(RUN_HOST_BAT)], stdin=subprocess.PIPE,
                                  stdout=subprocess.PIPE, stderr=subprocess.PIPE) as proc:
                try:
                    _send(proc, {"action": "editSession", "path": str(src), "folder": rel_folder})
                    ready = None
                    while True:
                        msg = _recv(proc)
                        self.assertIsNotNone(msg, "Host exited before sending ready")
                        if msg.get("event") == "ready":
                            ready = msg["session"]
                            break
                        if msg.get("event") == "error":
                            self.fail(f"Unexpected error: {msg}")
                    self.assertTrue(ready["url"].startswith("http://127.0.0.1:"))
                    self.assertTrue(ready["waveform"])

                    parsed = urlsplit(ready["url"])
                    conn = http.client.HTTPConnection("127.0.0.1", parsed.port, timeout=5)
                    conn.request("GET", parsed.path, headers={"Range": "bytes=0-15"})
                    res = conn.getresponse()
                    self.assertEqual(res.status, 206)
                    self.assertEqual(len(res.read()), 16)
                    conn.close()

                    _send(proc, {
                        "action": "export",
                        "format": "mp4",
                        "ranges": [{"start": 0.5, "end": 1.8}],
                        "folder": rel_folder,
                    })
                    exported = None
                    while True:
                        msg = _recv(proc)
                        self.assertIsNotNone(msg, "Host exited before exportDone")
                        if msg.get("event") == "exportDone":
                            exported = msg
                            break
                        if msg.get("event") == "exportError":
                            self.fail(f"Export failed: {msg}")
                    self.assertTrue(Path(exported["path"]).is_file())
                    self.assertAlmostEqual(exported["duration"], 1.3, delta=0.25)

                    _send(proc, {"action": "close"})
                finally:
                    proc.stdin.close()
                    proc.wait(timeout=15)
                self.assertEqual(proc.returncode, 0)


if __name__ == "__main__":
    unittest.main()

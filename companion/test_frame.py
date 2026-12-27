import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import editor_session  # noqa: E402
import host  # noqa: E402


def _read_png_rgb(ffmpeg_bin, png_path):
    """Decode a PNG to raw RGB24 via FFmpeg and return (width, height, center_rgb)."""
    probe = subprocess.run(
        [host.tool("ffprobe.exe"), "-v", "error", "-select_streams", "v:0",
         "-show_entries", "stream=width,height", "-of", "csv=p=0:s=x", str(png_path)],
        stdin=subprocess.DEVNULL, capture_output=True, text=True, check=True, timeout=15,
    )
    w, h = [int(x) for x in probe.stdout.strip().split("x")]
    raw = subprocess.run(
        [ffmpeg_bin, "-nostdin", "-v", "error", "-i", str(png_path),
         "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"],
        stdin=subprocess.DEVNULL, capture_output=True, check=True, timeout=15,
    ).stdout
    idx = ((h // 2) * w + (w // 2)) * 3
    return w, h, (raw[idx], raw[idx + 1], raw[idx + 2])


class EditorFrameExtractionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ffmpeg = host.tool("ffmpeg.exe")
        cls.ffprobe = host.tool("ffprobe.exe")
        cls.have_tools = bool(shutil.which(cls.ffmpeg) and shutil.which(cls.ffprobe))

    def _make_tricolor_video(self, path):
        # 3 seconds @ 10 fps: [0..1) red, [1..2) green, [2..3) blue
        cmd = [
            self.ffmpeg, "-nostdin", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", "color=c=red:s=640x360:d=1:r=10",
            "-f", "lavfi", "-i", "color=c=green:s=640x360:d=1:r=10",
            "-f", "lavfi", "-i", "color=c=blue:s=640x360:d=1:r=10",
            "-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]",
            "-map", "[v]", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "30",
            str(path),
        ]
        subprocess.run(cmd, stdin=subprocess.DEVNULL, check=True, timeout=30)

    def test_first_middle_last_frames_and_no_overwrite(self):
        if not self.have_tools:
            self.skipTest("ffmpeg/ffprobe not available")
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            video = tmp_path / "tricolor.mp4"
            out_dir = tmp_path / "downloads"
            self._make_tricolor_video(video)
            meta = editor_session.probe_streams(self.ffprobe, video)
            self.assertEqual(meta["width"], 640)
            self.assertEqual(meta["height"], 360)

            # First frame (0.0s -> red)
            r0 = editor_session.extract_frame(host, video, 0.0, meta, out_dir)
            self.assertTrue(r0.get("path"), r0)
            w, h, (r, g, b) = _read_png_rgb(self.ffmpeg, r0["path"])
            self.assertEqual((w, h), (640, 360))
            self.assertGreater(r, 180)
            self.assertLess(g, 80)
            self.assertLess(b, 80)
            self.assertIn("tricolor_frame_00-00.00.png", Path(r0["path"]).name)

            # Middle frame (1.5s -> green, inside GOP to verify non-keyframe accuracy)
            r1 = editor_session.extract_frame(host, video, 1.5, meta, out_dir)
            self.assertTrue(r1.get("path"), r1)
            w, h, (r, g, b) = _read_png_rgb(self.ffmpeg, r1["path"])
            self.assertEqual((w, h), (640, 360))
            self.assertLess(r, 80)
            self.assertGreater(g, 100)
            self.assertLess(b, 80)

            # Last frame (duration -> blue)
            r2 = editor_session.extract_frame(host, video, meta["duration"], meta, out_dir)
            self.assertTrue(r2.get("path"), r2)
            w, h, (r, g, b) = _read_png_rgb(self.ffmpeg, r2["path"])
            self.assertEqual((w, h), (640, 360))
            self.assertLess(r, 80)
            self.assertLess(g, 80)
            self.assertGreater(b, 180)

            # Saving the same timestamp again never overwrites
            r0_dup = editor_session.extract_frame(host, video, 0.0, meta, out_dir)
            self.assertTrue(r0_dup.get("path"), r0_dup)
            self.assertNotEqual(r0["path"], r0_dup["path"])
            self.assertTrue(Path(r0["path"]).is_file())
            self.assertTrue(Path(r0_dup["path"]).is_file())
            self.assertTrue(Path(r0_dup["path"]).name.endswith("(1).png"))

    def test_rejects_audio_only_and_invalid_timestamps(self):
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp) / "downloads"
            src = Path(tmp) / "audio.mp3"
            src.write_bytes(b"")
            res = editor_session.extract_frame(host, src, 0.0, {"hasVideo": False}, out_dir)
            self.assertIn("no video", res.get("error", "").lower())
            for bad in (True, "1.0", float("nan"), float("inf"), None):
                res = editor_session.extract_frame(host, src, bad, {"hasVideo": True, "duration": 3.0}, out_dir)
                self.assertIn("invalid", res.get("error", "").lower())


if __name__ == "__main__":
    unittest.main()

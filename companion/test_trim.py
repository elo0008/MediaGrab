import json
import math
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from companion import host


def _has_ffmpeg():
    return shutil.which(host.tool("ffmpeg.exe")) and shutil.which(host.tool("ffprobe.exe"))


def _streams(path):
    proc = subprocess.run(
        [host.tool("ffprobe.exe"), "-v", "error", "-protocol_whitelist", "file,pipe",
         "-show_entries", "stream=codec_type", "-of", "json", str(path)],
        stdin=subprocess.DEVNULL, capture_output=True, timeout=30, check=True,
    )
    return {s.get("codec_type") for s in json.loads(proc.stdout).get("streams", [])}


class TrimValidationTests(unittest.TestCase):
    def test_valid_range(self):
        self.assertEqual(host.validate_trim(1.5, 4.25, 10.0), (1.5, 4.25))
        self.assertEqual(host.validate_trim(0, 10.02, 10.0), (0.0, 10.02))

    def test_rejects_non_numeric_and_booleans(self):
        for bad in ((True, 2), (0, False), ("0", 2), (0, "2"), (None, 2), (math.nan, 2), (0, math.inf)):
            with self.assertRaises(ValueError):
                host.validate_trim(bad[0], bad[1], 10.0)

    def test_rejects_negative_and_inverted_ranges(self):
        with self.assertRaises(ValueError):
            host.validate_trim(-1, 2, 10.0)
        with self.assertRaises(ValueError):
            host.validate_trim(3, 3, 10.0)
        with self.assertRaises(ValueError):
            host.validate_trim(5, 2, 10.0)

    def test_rejects_past_duration(self):
        with self.assertRaises(ValueError):
            host.validate_trim(11, 12, 10.0)
        with self.assertRaises(ValueError):
            host.validate_trim(1, 10.5, 10.0)

    def test_download_rejects_invalid_trim_before_running(self):
        res = host.download("https://www.youtube.com/watch?v=dQw4w9WgXcQ", trim={"start": 5, "end": 2})
        self.assertIn("error", res)
        self.assertIn("greater than start", res["error"])
        res2 = host.download("https://www.youtube.com/watch?v=dQw4w9WgXcQ", trim="bad")
        self.assertIn("error", res2)


@unittest.skipUnless(_has_ffmpeg(), "ffmpeg and ffprobe required")
class TrimEngineTests(unittest.TestCase):
    def _make_sample(self, directory):
        src = Path(directory) / "sample.mp4"
        # 6s synthetic clip with 2s GOP keyframes so 1.2s-3.7s proves non-keyframe accuracy.
        subprocess.run([
            host.tool("ffmpeg.exe"), "-nostdin", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", "color=c=blue:s=320x240:r=25:d=6",
            "-f", "lavfi", "-i", "sine=frequency=440:duration=6",
            "-c:v", "libx264", "-g", "50", "-keyint_min", "50", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-shortest", str(src),
        ], stdin=subprocess.DEVNULL, check=True, timeout=60)
        return src

    def test_trim_mp4_webm_mp3_accurate(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = self._make_sample(tmp)
            dur = host.media_duration(src)
            self.assertIsNotNone(dur)
            self.assertAlmostEqual(dur, 6.0, delta=0.2)

            for fmt, expect_video in (("mp4", True), ("webm", True), ("mp3", False)):
                out, ext = host.trim_media(src, fmt, 0, 1.2, 3.7)
                self.assertIsNotNone(out, f"trim failed for {fmt}")
                self.assertEqual(ext, fmt)
                self.assertTrue(out.is_file())
                out_dur = host.media_duration(out)
                self.assertIsNotNone(out_dur)
                self.assertAlmostEqual(out_dur, 2.5, delta=0.2, msg=f"inaccurate {fmt} duration: {out_dur}")
                streams = _streams(out)
                self.assertIn("audio", streams)
                if expect_video:
                    self.assertIn("video", streams)
                else:
                    self.assertNotIn("video", streams)
                out.unlink(missing_ok=True)


if __name__ == "__main__":
    unittest.main()

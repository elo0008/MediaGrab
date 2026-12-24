"""Run with MEDIAGRAB_AV_SAMPLE pointing at a local MP4 with sound."""
import json
import os
import shutil
import subprocess
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from companion import host


class Gallery(unittest.TestCase):
    def test_playlist_layouts(self):
        item = dict(url="https://www.instagram.com/p/sample/", videoNumber=4,
                    slideCount=5, videoCount=2, videoOrdinal=2)
        for count, expected in [(5, 4), (2, 2), (3, None)]:
            result = subprocess.CompletedProcess([], 0, json.dumps({"entries": [{}]*count}))
            with patch.object(host, "run_yt", return_value=result), patch.object(host, "yt_command", return_value=["yt"]):
                self.assertEqual(host.instagram_zip_position(item), expected)

    @unittest.skipUnless(os.getenv("MEDIAGRAB_AV_SAMPLE"), "supply an MP4 with audio")
    def test_mixed(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            sample = Path(os.environ["MEDIAGRAB_AV_SAMPLE"])
            silent = root / "silent.mp4"
            subprocess.run(["ffmpeg", "-v", "error", "-protocol_whitelist", "file,pipe",
                            "-i", str(sample), "-map", "0:v:0", "-c", "copy", str(silent)],
                           stdin=subprocess.DEVNULL, capture_output=True, timeout=30, check=True)
            def image(url, sink):
                import base64
                icon = Path("extension/icons/mediagrab-16.png").read_bytes()
                sink({"chunk": base64.b64encode(icon)})
                return {"mime": "image/png"}

            def download(url, *args, target_dir):
                if not source:
                    return {"error": "missing"}
                return {"path": str(shutil.copyfile(source, target_dir / "sample.mp4"))}

            with (patch.object(host, "destination", return_value=root),
                  patch.object(host.public_media, "check_url"),
                  patch.object(host.public_media, "image", side_effect=image),
                  patch.object(host, "download", side_effect=download) as fetch,
                  patch.object(host, "instagram_zip_position", return_value=1)):
                for url in ("https://www.instagram.com/p/sample/", "https://v.redd.it/sample"):
                    photo = dict(type="image", url="https://i.redd.it/photo.png")
                    movie = dict(type="video", url=url, directVideo="https://a.cdninstagram.com/v.mp4")
                    items = [photo, movie, photo]
                    source = sample
                    result = host.download_all(items)
                    self.assertEqual(result["included"], 3)
                    self.assertEqual(fetch.call_args.args[0], movie["directVideo"] if "instagram" in url else url)
                    with zipfile.ZipFile(result["path"]) as z:
                        self.assertEqual(z.namelist(), ["01_MediaGrab_post.png", "02_MediaGrab_post.mp4",
                                                       "03_MediaGrab_post.png"])
                        self.assertTrue(host.has_sound_and_video(z.extract(z.namelist()[1], root)))
                    for source in (silent, None):
                        result = host.download_all(items)
                        self.assertTrue(result["incomplete"])
                        self.assertEqual(result["missing"], [2])
                        self.assertNotIn("path", result)
                    with zipfile.ZipFile(host.download_all(items, allow_incomplete=True)["path"]) as z:
                        self.assertEqual([n[:2] for n in z.namelist()], ["01", "03"])

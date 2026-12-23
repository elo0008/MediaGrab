import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from companion import release_update as updater


class UpdateTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.active = self.root / "yt-dlp.zip"
        self.active.write_bytes(b"working")
        self.data = b"candidate"
        self.release = json.dumps({
            "draft": False, "prerelease": False, "tag_name": "2026.03.01",
            "assets": [{
                "browser_download_url": "https://github.com/yt-dlp/yt-dlp/releases/download/2026.03.01/yt-dlp",
                "digest": "sha256:" + hashlib.sha256(self.data).hexdigest(),
            }],
        })

    def test_publish_once(self):
        with patch.object(updater, "fetch", side_effect=[self.release, self.data]) as fetch, \
                patch.object(updater, "probe", side_effect=["2026.02.01", "2026.03.01"]):
            updater.update(self.root)
            updater.update(self.root)
            self.assertEqual(fetch.call_count, 2)
            self.assertEqual(self.active.read_bytes(), self.data)

    def test_rejected(self):
        for data in (b"bad", self.data):
            (self.root / "update.check").unlink(missing_ok=True)
            with patch.object(updater, "fetch", side_effect=[self.release, data]), \
                    patch.object(updater, "probe", return_value="2026.01.01"):
                with self.assertRaises(ValueError):
                    updater.update(self.root)
                self.assertFalse(updater.due(self.root))
                self.assertEqual(self.active.read_bytes(), b"working")
                self.assertFalse((self.root / "candidate.zip").exists())

    def test_offline(self):
        with patch.object(updater, "fetch", side_effect=OSError):
            with self.assertRaises(OSError):
                updater.update(self.root)
            self.assertFalse(updater.due(self.root))
            self.assertEqual(self.active.read_bytes(), b"working")

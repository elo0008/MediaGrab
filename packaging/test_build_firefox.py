"""Cross-platform tests for Firefox extension packaging and editor server CORS."""
import hashlib
import http.client
import json
from pathlib import Path
import sys
import tempfile
import unittest
from urllib.parse import urlsplit
import zipfile

REPO_ROOT = Path(__file__).resolve().parents[1]
PACKAGING_DIR = Path(__file__).resolve().parent
for _p in (str(REPO_ROOT), str(PACKAGING_DIR)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from companion import editor_session  # noqa: E402
import build_firefox  # noqa: E402


class FirefoxPackagingTests(unittest.TestCase):
    def test_parse_background_scripts_matches_background_js(self):
        scripts = build_firefox.parse_background_scripts(
            build_firefox.DEFAULT_SOURCE / "background.js"
        )
        self.assertEqual(scripts, ["config.js", "media.js", "history.js", "background.js"])

    def test_build_firefox_manifest_strips_chrome_only_keys(self):
        chrome_manifest = json.loads(
            (build_firefox.DEFAULT_SOURCE / "manifest.json").read_text(encoding="utf-8")
        )
        ff = build_firefox.build_firefox_manifest(chrome_manifest)
        self.assertEqual(ff["manifest_version"], 3)
        self.assertNotIn("key", ff)
        self.assertNotIn("options_page", ff)
        self.assertEqual(ff["options_ui"], {"page": "settings.html", "open_in_tab": True})
        self.assertEqual(
            ff["background"],
            {"scripts": ["config.js", "media.js", "history.js", "background.js"]},
        )
        gecko = ff["browser_specific_settings"]["gecko"]
        self.assertEqual(gecko["id"], build_firefox.FIREFOX_EXTENSION_ID)
        self.assertEqual(gecko["data_collection_permissions"], {"required": ["none"]})

    def test_host_manifest_matches_committed_template(self):
        template = json.loads(
            (build_firefox.HERE / "host-firefox.json").read_text(encoding="utf-8")
        )
        self.assertEqual(build_firefox.build_firefox_host_manifest("MediaGrab.exe"), template)

    def test_stage_and_package_xpi_reproducible(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            staged1 = root / "ff1"
            staged2 = root / "ff2"
            xpi1 = root / "a.xpi"
            xpi2 = root / "b.xpi"

            m1 = build_firefox.stage_firefox_extension(build_firefox.DEFAULT_SOURCE, staged1)
            m2 = build_firefox.stage_firefox_extension(build_firefox.DEFAULT_SOURCE, staged2)
            self.assertEqual(m1, m2)

            build_firefox.package_firefox_xpi(staged1, xpi1)
            build_firefox.package_firefox_xpi(staged2, xpi2)
            self.assertEqual(
                hashlib.sha256(xpi1.read_bytes()).hexdigest(),
                hashlib.sha256(xpi2.read_bytes()).hexdigest(),
            )

            with zipfile.ZipFile(xpi1) as zf:
                names = set(zf.namelist())
                self.assertIn("manifest.json", names)
                self.assertIn("background.js", names)
                self.assertIn("icons/mediagrab-128.png", names)
                self.assertTrue(all("\\" not in n for n in names))
                manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
                self.assertEqual(
                    manifest["browser_specific_settings"]["gecko"]["id"],
                    build_firefox.FIREFOX_EXTENSION_ID,
                )


class EditorFirefoxCorsTests(unittest.TestCase):
    def test_editor_server_allows_moz_extension_origin(self):
        with tempfile.TemporaryDirectory() as tmp:
            media = Path(tmp) / "clip.mp4"
            media.write_bytes(b"0123456789")
            server, url = editor_session.start_media_server(media, "tok_ff_test")
            try:
                parsed = urlsplit(url)
                for origin in (
                    "moz-extension://12345678-1234-1234-1234-123456789abc",
                    "chrome-extension://fiobiginnlmmgbnijjdimhnocnhmehff",
                ):
                    conn = http.client.HTTPConnection("127.0.0.1", parsed.port, timeout=5)
                    conn.request("GET", parsed.path, headers={"Origin": origin})
                    res = conn.getresponse()
                    res.read()
                    self.assertEqual(res.status, 200)
                    self.assertEqual(res.getheader("Access-Control-Allow-Origin"), origin)
                    conn.close()

                conn = http.client.HTTPConnection("127.0.0.1", parsed.port, timeout=5)
                conn.request("GET", parsed.path, headers={"Origin": "https://evil.example"})
                res = conn.getresponse()
                res.read()
                self.assertEqual(res.status, 200)
                self.assertIsNone(res.getheader("Access-Control-Allow-Origin"))
                conn.close()
            finally:
                server.shutdown()
                server.server_close()


if __name__ == "__main__":
    unittest.main()

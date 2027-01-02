"""Regression test verifying every file in the .deb has explicit parent directory entries."""
import io
from pathlib import Path
import tarfile
import unittest

DEB_PATH = Path(__file__).resolve().parent / "output" / "mediagrab_1.6.0_amd64.deb"


def _read_ar_members(deb_bytes):
    assert deb_bytes.startswith(b"!<arch>\n"), "Not a valid ar archive"
    pos = 8
    members = {}
    while pos < len(deb_bytes):
        hdr = deb_bytes[pos:pos + 60].decode("ascii")
        name = hdr[:16].strip()
        size = int(hdr[48:58].strip())
        members[name] = deb_bytes[pos + 60:pos + 60 + size]
        pos += 60 + size + (size % 2)
    return members


class DebStructureTests(unittest.TestCase):
    @unittest.skipUnless(DEB_PATH.is_file(), f"Build {DEB_PATH.name} first")
    def test_data_tar_has_all_parent_dirs_before_files(self):
        members = _read_ar_members(DEB_PATH.read_bytes())
        self.assertIn("debian-binary", members)
        self.assertIn("control.tar.gz", members)
        self.assertIn("data.tar.gz", members)

        with tarfile.open(fileobj=io.BytesIO(members["data.tar.gz"]), mode="r:gz") as tf:
            infos = tf.getmembers()
            self.assertGreater(len(infos), 0)

            seen_dirs = set()
            prev_name = None
            for info in infos:
                if prev_name is not None:
                    self.assertLessEqual(prev_name, info.name, f"Out of order: {prev_name} > {info.name}")
                prev_name = info.name
                self.assertEqual(info.uid, 0, info.name)
                self.assertEqual(info.gid, 0, info.name)
                self.assertEqual(info.uname, "root", info.name)
                self.assertEqual(info.gname, "root", info.name)

                if info.isdir():
                    self.assertEqual(info.mode, 0o755, info.name)
                    seen_dirs.add(info.name if info.name.endswith("/") else info.name + "/")
                elif info.isfile():
                    parts = info.name.split("/")
                    for i in range(1, len(parts)):
                        parent = "./" if i == 1 else "/".join(parts[:i]) + "/"
                        self.assertIn(
                            parent,
                            seen_dirs,
                            f"Missing parent directory {parent!r} before file {info.name!r}",
                        )

            self.assertIn("./etc/chromium/native-messaging-hosts/", seen_dirs)
            self.assertIn("./etc/opt/chrome/native-messaging-hosts/", seen_dirs)
            self.assertIn("./usr/lib/mozilla/native-messaging-hosts/", seen_dirs)

    @unittest.skipUnless(DEB_PATH.is_file(), f"Build {DEB_PATH.name} first")
    def test_control_scripts_executable(self):
        members = _read_ar_members(DEB_PATH.read_bytes())
        with tarfile.open(fileobj=io.BytesIO(members["control.tar.gz"]), mode="r:gz") as tf:
            by_name = {m.name: m for m in tf.getmembers()}
            self.assertIn("./control", by_name)
            for script in ("./postinst", "./prerm"):
                self.assertIn(script, by_name)
                self.assertEqual(by_name[script].mode, 0o755)
                content = tf.extractfile(by_name[script]).read().decode("utf-8")
                self.assertTrue(content.startswith("#!/bin/sh\n"))
                self.assertNotIn("\r\n", content)


if __name__ == "__main__":
    unittest.main()

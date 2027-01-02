"""Build deterministic MediaGrab-linux-x86_64-<version>.tar.gz (no PyInstaller, no .deb)."""
import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path
import tarfile

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parent
DEFAULT_OUTPUT = HERE / "output"
FIXED_MTIME = 1767225600  # 2026-01-01T00:00:00Z
COMPANION_FILES = ("host.py", "editor_session.py", "public_media.py", "release_update.py")
IGNORED_NAMES = {".DS_Store", "Thumbs.db", "__pycache__"}


def add_bytes(tf, arcname, data, mode=0o644):
    info = tarfile.TarInfo(name=arcname)
    info.size = len(data)
    info.mtime = FIXED_MTIME
    info.mode = mode
    info.uid = 0
    info.gid = 0
    info.uname = ""
    info.gname = ""
    tf.addfile(info, io.BytesIO(data))


def read_lf(path):
    return path.read_bytes().replace(b"\r\n", b"\n")


def build_tarball(version=None, out_dir=DEFAULT_OUTPUT):
    manifest = json.loads((REPO_ROOT / "extension" / "manifest.json").read_text(encoding="utf-8"))
    ver = version or manifest["version"]
    prefix = f"MediaGrab-linux-x86_64-{ver}"
    out_path = Path(out_dir) / f"{prefix}.tar.gz"
    out_path.parent.mkdir(parents=True, exist_ok=True)

    entries = []
    # Companion source
    for name in sorted(COMPANION_FILES):
        p = REPO_ROOT / "companion" / name
        entries.append((f"{prefix}/companion/{name}", read_lf(p), 0o644))

    # Scripts at root of archive (LF enforced, executable)
    entries.append((f"{prefix}/install.sh", read_lf(REPO_ROOT / "companion" / "install.sh"), 0o755))
    entries.append((f"{prefix}/uninstall.sh", read_lf(REPO_ROOT / "companion" / "uninstall.sh"), 0o755))
    entries.append((f"{prefix}/README-LINUX.md", read_lf(REPO_ROOT / "README-LINUX.md"), 0o644))

    # Unpacked Chrome extension
    ext_root = REPO_ROOT / "extension"
    for item in sorted(ext_root.rglob("*")):
        if not item.is_file():
            continue
        rel = item.relative_to(ext_root)
        if any(part in IGNORED_NAMES for part in rel.parts):
            continue
        entries.append((f"{prefix}/extension/{rel.as_posix()}", item.read_bytes(), 0o644))

    entries.sort(key=lambda e: e[0])

    with out_path.open("wb") as raw:
        with gzip.GzipFile(filename="", mode="wb", fileobj=raw, compresslevel=9, mtime=0) as gz:
            with tarfile.open(fileobj=gz, mode="w", format=tarfile.GNU_FORMAT) as tf:
                for arcname, data, mode in entries:
                    add_bytes(tf, arcname, data, mode=mode)

    digest = hashlib.sha256(out_path.read_bytes()).hexdigest()
    return out_path, len(entries), out_path.stat().st_size, digest


def main():
    parser = argparse.ArgumentParser(description="Build deterministic Linux x86_64 tarball.")
    parser.add_argument("--version", type=str, default=None)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()
    out_path, count, size, digest = build_tarball(args.version, args.out_dir)
    print(f"Built {out_path} ({count} files, {size} bytes)")
    print(f"SHA-256: {digest}")


if __name__ == "__main__":
    main()

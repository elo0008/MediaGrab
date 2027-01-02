"""Build deterministic mediagrab_<version>_amd64.deb (Ubuntu 24.04 & 26.04) in pure Python."""
import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path
import tarfile
import urllib.request
import zipfile

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parent
CACHE = HERE / ".build"
DEFAULT_OUTPUT = HERE / "output"
FIXED_MTIME = 1767225600  # 2026-01-01T00:00:00Z

YTDLP_VERSION = "2026.12.12"
YTDLP_SHA256 = "64dc23fcd1838b1c085d20b4e60c63add7d8847f93348f58f28dc91ddf9a07cf"

DENO_VERSION = "v2.9.10"
DENO_ZIP_NAME = "deno-x86_64-unknown-linux-gnu.zip"
DENO_ZIP_URL = f"https://github.com/denoland/deno/releases/download/{DENO_VERSION}/{DENO_ZIP_NAME}"
DENO_ZIP_SHA256 = "8ce63c0f2940d01c56d01c24669876398f2308ace98791f0648e882e09cb2b63"

HOST_NAME = "com.media_grabber.host"
CHROME_ORIGIN = "chrome-extension://fiobiginnlmmgbnijjdimhnocnhmehff/"
FIREFOX_ID = "mediagrab@elo0008.github.io"
COMPANION_FILES = ("host.py", "editor_session.py", "public_media.py", "release_update.py")
IGNORED_NAMES = {".DS_Store", "Thumbs.db", "__pycache__"}


def _sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


def _ensure_cached_tools():
    CACHE.mkdir(parents=True, exist_ok=True)
    ytdlp_path = CACHE / "yt-dlp"
    if not ytdlp_path.is_file() or _sha256_bytes(ytdlp_path.read_bytes()) != YTDLP_SHA256:
        raise RuntimeError(
            f"Missing or invalid cached yt-dlp ({YTDLP_VERSION}) at {ytdlp_path}. "
            f"Expected SHA-256 {YTDLP_SHA256}."
        )
    deno_zip = CACHE / DENO_ZIP_NAME
    if not deno_zip.is_file() or _sha256_bytes(deno_zip.read_bytes()) != DENO_ZIP_SHA256:
        print(f"Downloading {DENO_ZIP_URL}...")
        tmp = deno_zip.with_suffix(".download")
        with urllib.request.urlopen(DENO_ZIP_URL, timeout=120) as resp:
            tmp.write_bytes(resp.read())
        if _sha256_bytes(tmp.read_bytes()) != DENO_ZIP_SHA256:
            tmp.unlink(missing_ok=True)
            raise RuntimeError(f"SHA-256 mismatch for {DENO_ZIP_NAME}")
        tmp.replace(deno_zip)
    with zipfile.ZipFile(deno_zip) as zf:
        deno_bytes = zf.read("deno")
    return ytdlp_path.read_bytes(), deno_bytes


def _read_lf(path):
    return path.read_bytes().replace(b"\r\n", b"\n")


def _tar_gz_bytes(entries):
    """Create deterministic .tar.gz bytes with explicit parent directory entries."""
    dirs = set()
    file_map = {}
    for arcname, data, mode in entries:
        # Normalize to ./path form expected by dpkg
        clean = arcname if arcname.startswith("./") else "./" + arcname.lstrip("/")
        file_map[clean] = (data, mode)
        parts = clean.split("/")
        # Emit ./ and every ancestor directory (e.g. ./etc/, ./etc/chromium/, ...)
        for i in range(1, len(parts)):
            if i == 1:
                dirs.add("./")
            else:
                dirs.add("/".join(parts[:i]) + "/")

    all_items = []
    for d in sorted(dirs):
        all_items.append((d, None, 0o755, tarfile.DIRTYPE))
    for path in sorted(file_map):
        data, mode = file_map[path]
        all_items.append((path, data, mode, tarfile.REGTYPE))
    # Sort so every parent directory strictly precedes its children
    all_items.sort(key=lambda item: item[0])

    buf = io.BytesIO()
    with gzip.GzipFile(filename="", mode="wb", fileobj=buf, compresslevel=9, mtime=0) as gz:
        with tarfile.open(fileobj=gz, mode="w", format=tarfile.GNU_FORMAT) as tf:
            for name, data, mode, ttype in all_items:
                info = tarfile.TarInfo(name=name)
                info.type = ttype
                info.mtime = FIXED_MTIME
                info.mode = mode
                info.uid = 0
                info.gid = 0
                info.uname = "root"
                info.gname = "root"
                if ttype == tarfile.DIRTYPE:
                    info.size = 0
                    tf.addfile(info)
                else:
                    info.size = len(data)
                    tf.addfile(info, io.BytesIO(data))
    return buf.getvalue()


def _ar_deb_bytes(members):
    """Create deterministic Debian ar archive from [(name, data_bytes), ...]."""
    out = bytearray(b"!<arch>\n")
    for name, data in members:
        header = (
            f"{name:<16}"
            f"{FIXED_MTIME:<12}"
            f"{0:<6}"
            f"{0:<6}"
            f"{'100644':<8}"
            f"{len(data):<10}"
            f"`\n"
        ).encode("ascii")
        assert len(header) == 60
        out += header
        out += data
        if len(data) % 2 == 1:
            out += b"\n"
    return bytes(out)


def _control_text(version, installed_size_kb):
    return (
        f"Package: mediagrab\n"
        f"Version: {version}\n"
        f"Section: web\n"
        f"Priority: optional\n"
        f"Architecture: amd64\n"
        f"Maintainer: MediaGrab <noreply@example.com>\n"
        f"Depends: python3 (>= 3.12), ffmpeg, zenity, xdg-utils, python3-gi, gir1.2-gtk-4.0, gir1.2-webkit-6.0\n"
        f"Installed-Size: {installed_size_kb}\n"
        f"Homepage: https://github.com/elo0008/MediaGrab\n"
        f"Description: MediaGrab local companion and browser extension (Linux Beta)\n"
        f" Saves public videos, audio, and images from supported sites via a local\n"
        f" native-messaging companion. Bundles pinned yt-dlp ({YTDLP_VERSION}) and\n"
        f" Deno ({DENO_VERSION}). Supports Chrome (.deb), Chromium (.deb), and Firefox.\n"
        f" Flatpak browsers and Snap Chromium are unsupported.\n"
    ).encode("utf-8")


def _postinst_script():
    return (
        "#!/bin/sh\n"
        "set -e\n"
        "\n"
        "# Detect legacy tar.gz per-user installs that override system-wide manifests\n"
        "found_legacy=0\n"
        "for home_dir in /home/* /root; do\n"
        "  if [ -d \"$home_dir/.local/share/mediagrab\" ]; then\n"
        "    if [ \"$found_legacy\" -eq 0 ]; then\n"
        "      echo \"\"\n"
        "      echo \"WARNING: Per-user MediaGrab files from the tar.gz install were detected.\"\n"
        "      echo \"They override the system-wide .deb native messaging manifests.\"\n"
        "      found_legacy=1\n"
        "    fi\n"
        "    echo \"  Run as that user: $home_dir/.local/share/mediagrab/uninstall.sh\"\n"
        "  fi\n"
        "done\n"
        "\n"
        "echo \"\"\n"
        "echo \"MediaGrab installed.\"\n"
        "echo \"  Chrome / Chromium (.deb): load unpacked from /usr/share/mediagrab/extension\"\n"
        "echo \"  Firefox (.deb & Snap):    install the signed .xpi from GitHub Releases\"\n"
        "echo \"  Setup Guide:              open 'MediaGrab Setup Guide' from your app menu\"\n"
        "\n"
        "if command -v update-desktop-database >/dev/null 2>&1; then\n"
        "  update-desktop-database -q /usr/share/applications || true\n"
        "fi\n"
        "if command -v gtk-update-icon-cache >/dev/null 2>&1; then\n"
        "  gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true\n"
        "fi\n"
        "\n"
        "# First install only ($2 is empty): try to open Setup Guide as the logged-in desktop user.\n"
        "# Never run as root; fail silently so installation never fails.\n"
        "if [ \"$1\" = \"configure\" ] && [ -z \"${2:-}\" ] && [ -x /usr/bin/mediagrab-setup-guide ]; then\n"
        "  (\n"
        "    set +e\n"
        "    target_user=\"\"\n"
        "    if [ -n \"${SUDO_USER:-}\" ] && [ \"$SUDO_USER\" != \"root\" ]; then\n"
        "      target_user=\"$SUDO_USER\"\n"
        "    elif [ -n \"${PKEXEC_UID:-}\" ] && [ \"$PKEXEC_UID\" != \"0\" ]; then\n"
        "      target_user=\"$(id -nu \"$PKEXEC_UID\" 2>/dev/null || true)\"\n"
        "    elif command -v loginctl >/dev/null 2>&1; then\n"
        "      while read -r sid uid user seat _rest; do\n"
        "        [ -n \"$uid\" ] && [ \"$uid\" -ge 1000 ] 2>/dev/null || continue\n"
        "        stype=\"$(loginctl show-session \"$sid\" -p Type --value 2>/dev/null || true)\"\n"
        "        sactive=\"$(loginctl show-session \"$sid\" -p Active --value 2>/dev/null || true)\"\n"
        "        if [ \"$sactive\" = \"yes\" ] && { [ \"$stype\" = \"wayland\" ] || [ \"$stype\" = \"x11\" ]; }; then\n"
        "          target_user=\"$user\"\n"
        "          break\n"
        "        fi\n"
        "      done <<EOF\n"
        "$(loginctl list-sessions --no-legend 2>/dev/null || true)\n"
        "EOF\n"
        "    fi\n"
        "    [ -n \"$target_user\" ] && [ \"$target_user\" != \"root\" ] || exit 0\n"
        "    target_uid=\"$(id -u \"$target_user\" 2>/dev/null || true)\"\n"
        "    [ -n \"$target_uid\" ] || exit 0\n"
        "    runtime_dir=\"/run/user/$target_uid\"\n"
        "    [ -d \"$runtime_dir\" ] || exit 0\n"
        "    env_args=\"XDG_RUNTIME_DIR=$runtime_dir DBUS_SESSION_BUS_ADDRESS=unix:path=$runtime_dir/bus\"\n"
        "    if [ -S \"$runtime_dir/wayland-0\" ]; then\n"
        "      env_args=\"$env_args WAYLAND_DISPLAY=wayland-0\"\n"
        "    fi\n"
        "    if [ -n \"${DISPLAY:-}\" ]; then\n"
        "      env_args=\"$env_args DISPLAY=$DISPLAY\"\n"
        "    elif [ -S /tmp/.X11-unix/X0 ]; then\n"
        "      env_args=\"$env_args DISPLAY=:0\"\n"
        "    fi\n"
        "    if command -v runuser >/dev/null 2>&1; then\n"
        "      runuser -u \"$target_user\" -- env $env_args nohup /usr/bin/mediagrab-setup-guide >/dev/null 2>&1 &\n"
        "    fi\n"
        "  ) || true\n"
        "fi\n"
        "exit 0\n"
    ).encode("utf-8")


def _prerm_script():
    return (
        "#!/bin/sh\n"
        "set -e\n"
        "# Downloads and browser extension profiles are intentionally left untouched.\n"
        "exit 0\n"
    ).encode("utf-8")


def _run_host_script():
    return (
        "#!/usr/bin/env bash\n"
        "set -euo pipefail\n"
        "export PATH=\"/usr/lib/mediagrab/bin:$PATH\"\n"
        "export PYTHONPATH=\"/usr/lib/mediagrab/bin/yt-dlp${PYTHONPATH:+:$PYTHONPATH}\"\n"
        "export PYTHONIOENCODING=\"utf-8\"\n"
        "exec /usr/bin/python3 /usr/lib/mediagrab/companion/host.py\n"
    ).encode("utf-8")


def _desktop_entry():
    return (
        "[Desktop Entry]\n"
        "Version=1.0\n"
        "Type=Application\n"
        "Name=MediaGrab Setup Guide\n"
        "Comment=Instructions to finish setting up MediaGrab in Chrome, Chromium, or Firefox\n"
        "Exec=/usr/bin/mediagrab-setup-guide\n"
        "Icon=mediagrab\n"
        "Terminal=false\n"
        "Categories=Network;Utility;\n"
    ).encode("utf-8")


def _chrome_manifest_json():
    return (json.dumps({
        "name": HOST_NAME,
        "description": "MediaGrab companion",
        "path": "/usr/lib/mediagrab/run-host.sh",
        "type": "stdio",
        "allowed_origins": [CHROME_ORIGIN],
    }, indent=2) + "\n").encode("utf-8")


def _firefox_manifest_json():
    return (json.dumps({
        "name": HOST_NAME,
        "description": "MediaGrab companion",
        "path": "/usr/lib/mediagrab/run-host.sh",
        "type": "stdio",
        "allowed_extensions": [FIREFOX_ID],
    }, indent=2) + "\n").encode("utf-8")


def build_deb(version=None, out_dir=DEFAULT_OUTPUT):
    manifest = json.loads((REPO_ROOT / "extension" / "manifest.json").read_text(encoding="utf-8"))
    ver = version or manifest["version"]
    out_path = Path(out_dir) / f"mediagrab_{ver}_amd64.deb"
    out_path.parent.mkdir(parents=True, exist_ok=True)

    ytdlp_bytes, deno_bytes = _ensure_cached_tools()

    data_entries = []
    # Companion source
    for name in sorted(COMPANION_FILES):
        data_entries.append((f"./usr/lib/mediagrab/companion/{name}", _read_lf(REPO_ROOT / "companion" / name), 0o644))

    # Pinned verified binaries
    data_entries.append(("./usr/lib/mediagrab/bin/yt-dlp", ytdlp_bytes, 0o755))
    data_entries.append(("./usr/lib/mediagrab/bin/deno", deno_bytes, 0o755))
    data_entries.append(("./usr/lib/mediagrab/run-host.sh", _run_host_script(), 0o755))
    data_entries.append(("./usr/bin/mediagrab-setup-guide", _read_lf(HERE / "linux" / "setup-guide.py"), 0o755))

    # Native messaging manifests (system-wide for .deb browsers)
    chrome_json = _chrome_manifest_json()
    firefox_json = _firefox_manifest_json()
    data_entries.append(("./etc/opt/chrome/native-messaging-hosts/com.media_grabber.host.json", chrome_json, 0o644))
    data_entries.append(("./etc/chromium/native-messaging-hosts/com.media_grabber.host.json", chrome_json, 0o644))
    data_entries.append(("./usr/lib/mozilla/native-messaging-hosts/com.media_grabber.host.json", firefox_json, 0o644))

    # Offline HTML setup guide + .desktop entry
    data_entries.append(("./usr/share/mediagrab/setup-guide.html", _read_lf(HERE / "linux" / "setup-guide.html"), 0o644))
    data_entries.append(("./usr/share/applications/mediagrab-setup-guide.desktop", _desktop_entry(), 0o644))

    # Unpacked Chrome/Chromium extension
    ext_root = REPO_ROOT / "extension"
    for item in sorted(ext_root.rglob("*")):
        if not item.is_file():
            continue
        rel = item.relative_to(ext_root)
        if any(part in IGNORED_NAMES for part in rel.parts):
            continue
        data_entries.append((f"./usr/share/mediagrab/extension/{rel.as_posix()}", item.read_bytes(), 0o644))

    # App icons for desktop entry
    for size in (16, 32, 48, 128):
        icon_p = ext_root / "icons" / f"mediagrab-{size}.png"
        data_entries.append((f"./usr/share/icons/hicolor/{size}x{size}/apps/mediagrab.png", icon_p.read_bytes(), 0o644))

    # Licenses
    data_entries.append(("./usr/share/doc/mediagrab/MediaGrab-MIT.txt", _read_lf(REPO_ROOT / "LICENSE"), 0o644))
    for lic in ("yt-dlp-LICENSE.txt", "deno-LICENSE.txt", "ejs-LICENSE.txt"):
        data_entries.append((f"./usr/share/doc/mediagrab/{lic}", _read_lf(CACHE / lic), 0o644))

    total_bytes = sum(len(d) for _, d, _ in data_entries)
    installed_size_kb = max(1, (total_bytes + 1023) // 1024)

    control_entries = [
        ("./control", _control_text(ver, installed_size_kb), 0o644),
        ("./postinst", _postinst_script(), 0o755),
        ("./prerm", _prerm_script(), 0o755),
    ]

    debian_binary = b"2.0\n"
    control_tar_gz = _tar_gz_bytes(control_entries)
    data_tar_gz = _tar_gz_bytes(data_entries)
    deb_bytes = _ar_deb_bytes([
        ("debian-binary", debian_binary),
        ("control.tar.gz", control_tar_gz),
        ("data.tar.gz", data_tar_gz),
    ])
    out_path.write_bytes(deb_bytes)
    digest = _sha256_bytes(deb_bytes)
    return out_path, len(data_entries), len(deb_bytes), digest


def main():
    parser = argparse.ArgumentParser(description="Build deterministic mediagrab amd64 .deb package.")
    parser.add_argument("--version", type=str, default=None)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()
    out_path, count, size, digest = build_deb(args.version, args.out_dir)
    print(f"Built {out_path} ({count} data files, {size} bytes)")
    print(f"SHA-256: {digest}")


if __name__ == "__main__":
    main()

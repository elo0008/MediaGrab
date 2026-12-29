"""Build the Firefox MV3 extension folder and XPI package from extension/."""
import argparse
import copy
import hashlib
import json
from pathlib import Path
import re
import shutil
import zipfile

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parent
DEFAULT_SOURCE = REPO_ROOT / "extension"
DEFAULT_OUTPUT = HERE / "output"

FIREFOX_EXTENSION_ID = "mediagrab@elo0008.github.io"
FIREFOX_MIN_VERSION = "140.0"
NATIVE_HOST_NAME = "com.media_grabber.host"

IGNORED_NAMES = {
    "manifest.json",
    "manifest.firefox.json",
    ".DS_Store",
    "Thumbs.db",
    "__pycache__",
}


def parse_background_scripts(background_js_path):
    """Extract ordered background scripts matching importScripts(...) in background.js."""
    text = Path(background_js_path).read_text(encoding="utf-8")
    match = re.search(r"importScripts\s*\(([^)]*)\)", text)
    scripts = []
    if match:
        for item in re.findall(r'["\']([^"\']+)["\']', match.group(1)):
            if item not in scripts:
                scripts.append(item)
    if "background.js" not in scripts:
        scripts.append("background.js")
    return scripts


def build_firefox_manifest(chrome_manifest, background_scripts=None):
    """Transform the Chrome MV3 manifest into a Firefox MV3 manifest."""
    manifest = copy.deepcopy(chrome_manifest)
    manifest.pop("key", None)

    scripts = list(background_scripts) if background_scripts else [
        "config.js",
        "media.js",
        "history.js",
        "background.js",
    ]
    manifest["background"] = {"scripts": scripts}

    options_page = manifest.pop("options_page", None)
    if options_page and "options_ui" not in manifest:
        manifest["options_ui"] = {
            "page": options_page,
            "open_in_tab": True,
        }

    manifest["browser_specific_settings"] = {
        "gecko": {
            "id": FIREFOX_EXTENSION_ID,
            "strict_min_version": FIREFOX_MIN_VERSION,
            "data_collection_permissions": {
                "required": ["none"],
            },
        },
        "gecko_android": {
            "strict_min_version": "142.0",
        },
    }
    return manifest


def build_firefox_host_manifest(host_path="MediaGrab.exe"):
    """Build the Firefox native messaging host manifest."""
    return {
        "name": NATIVE_HOST_NAME,
        "description": "MediaGrab companion",
        "path": host_path,
        "type": "stdio",
        "allowed_extensions": [FIREFOX_EXTENSION_ID],
    }


def stage_firefox_extension(source_dir=DEFAULT_SOURCE, output_dir=None):
    """Copy shared extension assets and emit the generated Firefox manifest.json."""
    src = Path(source_dir).resolve()
    dst = Path(output_dir or (DEFAULT_OUTPUT / "firefox")).resolve()
    chrome_manifest_path = src / "manifest.json"
    if not chrome_manifest_path.is_file():
        raise FileNotFoundError(f"Missing source manifest: {chrome_manifest_path}")

    chrome_manifest = json.loads(chrome_manifest_path.read_text(encoding="utf-8"))
    bg_scripts = parse_background_scripts(src / "background.js")
    for script_name in bg_scripts:
        if not (src / script_name).is_file():
            raise FileNotFoundError(f"Missing background script: {src / script_name}")

    firefox_manifest = build_firefox_manifest(chrome_manifest, bg_scripts)

    if dst.exists():
        shutil.rmtree(dst)
    dst.mkdir(parents=True, exist_ok=True)

    for item in sorted(src.rglob("*")):
        rel = item.relative_to(src)
        if any(part in IGNORED_NAMES for part in rel.parts):
            continue
        target = dst / rel
        if item.is_dir():
            target.mkdir(parents=True, exist_ok=True)
        elif item.is_file():
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(item, target)

    (dst / "manifest.json").write_text(
        json.dumps(firefox_manifest, indent=2) + "\n",
        encoding="utf-8",
    )
    return firefox_manifest


def package_firefox_xpi(staged_dir, xpi_path):
    """Create a deterministic Firefox .xpi (ZIP) archive from a staged extension directory."""
    src = Path(staged_dir).resolve()
    out = Path(xpi_path).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)

    files = sorted(p for p in src.rglob("*") if p.is_file())
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for file_path in files:
            arcname = file_path.relative_to(src).as_posix()
            info = zipfile.ZipInfo(arcname, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            archive.writestr(info, file_path.read_bytes())
    return out


def main(argv=None):
    parser = argparse.ArgumentParser(description="Build the Firefox MV3 extension and XPI archive.")
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE, help="Path to extension/ directory")
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUTPUT / "firefox",
                        help="Destination folder for the staged Firefox extension")
    parser.add_argument("--xpi", type=Path, default=None,
                        help="Output .xpi path (default: packaging/output/MediaGrab-firefox-<version>.xpi)")
    parser.add_argument("--no-xpi", action="store_true", help="Skip creating the .xpi archive")
    args = parser.parse_args(argv)

    manifest = stage_firefox_extension(args.source, args.out_dir)
    print(f"Staged Firefox extension (v{manifest['version']}) -> {args.out_dir.resolve()}")

    if not args.no_xpi:
        xpi_target = args.xpi or (DEFAULT_OUTPUT / f"MediaGrab-firefox-{manifest['version']}.xpi")
        xpi_path = package_firefox_xpi(args.out_dir, xpi_target)
        digest = hashlib.sha256(xpi_path.read_bytes()).hexdigest()
        print(f"Packaged XPI -> {xpi_path}")
        print(f"SHA-256: {digest}")


if __name__ == "__main__":
    main()

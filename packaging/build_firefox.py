"""Build the Windows-desktop Firefox MV3 extension folder and AMO-uploadable XPI from extension/."""
import argparse
import copy
import hashlib
import json
from pathlib import Path
import shutil
import zipfile

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parent
DEFAULT_SOURCE = REPO_ROOT / "extension"
DEFAULT_OUTPUT = HERE / "output"

FIREFOX_EXTENSION_ID = "mediagrab@elo0008.github.io"
FIREFOX_MIN_VERSION = "140.0"
NATIVE_HOST_NAME = "com.media_grabber.host"
BACKGROUND_SCRIPTS = ["config.js", "media.js", "history.js", "background.js"]
IGNORED_NAMES = {"manifest.json", ".DS_Store", "Thumbs.db", "__pycache__"}


def build_firefox_manifest(chrome_manifest, version_override=None):
    manifest = copy.deepcopy(chrome_manifest)
    if version_override:
        manifest["version"] = version_override
    manifest.pop("key", None)
    manifest["background"] = {"scripts": list(BACKGROUND_SCRIPTS)}

    options_page = manifest.pop("options_page", None)
    if options_page and "options_ui" not in manifest:
        manifest["options_ui"] = {"page": options_page, "open_in_tab": True}

    manifest["browser_specific_settings"] = {
        "gecko": {
            "id": FIREFOX_EXTENSION_ID,
            "strict_min_version": FIREFOX_MIN_VERSION,
            "data_collection_permissions": {
                "required": ["browsingActivity", "websiteContent"],
            },
        }
    }
    return manifest


def build_firefox_host_manifest(host_path="MediaGrab.exe"):
    return {
        "name": NATIVE_HOST_NAME,
        "description": "MediaGrab companion",
        "path": host_path,
        "type": "stdio",
        "allowed_extensions": [FIREFOX_EXTENSION_ID],
    }


def stage_firefox_extension(source_dir=DEFAULT_SOURCE, output_dir=None, version_override=None):
    src = Path(source_dir).resolve()
    dst = Path(output_dir or (DEFAULT_OUTPUT / "firefox")).resolve()
    chrome_manifest = json.loads((src / "manifest.json").read_text(encoding="utf-8"))
    for script in BACKGROUND_SCRIPTS:
        if not (src / script).is_file():
            raise FileNotFoundError(f"Missing background script: {src / script}")

    ff_manifest = build_firefox_manifest(chrome_manifest, version_override=version_override)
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

    (dst / "manifest.json").write_text(json.dumps(ff_manifest, indent=2) + "\n", encoding="utf-8")
    return ff_manifest


def package_firefox_xpi(staged_dir, xpi_path):
    src = Path(staged_dir).resolve()
    out = Path(xpi_path).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    files = sorted(p for p in src.rglob("*") if p.is_file())
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for file_path in files:
            arcname = file_path.relative_to(src).as_posix()
            info = zipfile.ZipInfo(arcname, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            zf.writestr(info, file_path.read_bytes())
    return out


def main(argv=None):
    parser = argparse.ArgumentParser(description="Build Firefox MV3 folder and XPI for AMO signing.")
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUTPUT / "firefox")
    parser.add_argument("--xpi", type=Path, default=None)
    parser.add_argument("--version", type=str, default=None)
    parser.add_argument("--no-xpi", action="store_true")
    args = parser.parse_args(argv)

    manifest = stage_firefox_extension(args.source, args.out_dir, version_override=args.version)
    print(f"Staged Firefox extension (v{manifest['version']}) -> {args.out_dir.resolve()}")
    if not args.no_xpi:
        xpi_target = args.xpi or (DEFAULT_OUTPUT / f"MediaGrab-firefox-{manifest['version']}.xpi")
        xpi_path = package_firefox_xpi(args.out_dir, xpi_target)
        digest = hashlib.sha256(xpi_path.read_bytes()).hexdigest()
        print(f"Packaged XPI (for AMO signing) -> {xpi_path}")
        print(f"SHA-256: {digest}")


if __name__ == "__main__":
    main()

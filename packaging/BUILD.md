# Building MediaGrabSetup.exe

Use Windows x64 with CPython 3.14.3 x64 and Windows curl. The setup guide is compiled with the Windows .NET Framework 4.x C# compiler and WPF. From the repository
root run `python packaging/build.py`. The build creates an isolated environment,
installs the pinned PyInstaller dependencies there, checks the release hashes,
skips the setup-only FFmpeg archive, and installs Inno Setup 6.7.4 for the build user if absent. It expects the
per-user compiler in LocalAppData/Programs/Inno Setup 6. Build artifacts go
under packaging/.build and packaging/output. The installer includes the extension. Release the installer, clean source ZIP
and checksums. Keep the build environment and tool caches local.

The two executable entry points share a frozen Python runtime. The yt-dlp.exe
entry point runs the official cross-platform yt-dlp release as a zipapp under
the existing connection and subprocess restrictions. Using the standalone
upstream Windows executable would bypass those in-process protections.
The Windows registry points Chrome to `host.json` and Firefox to `host-firefox.json`
next to `MediaGrab.exe`.

## Building the Firefox extension only

To generate just the Firefox MV3 extension folder and `.xpi` archive on Windows,
Linux or macOS (Python 3 stdlib only), run from the repository root:

```bash
python packaging/build_firefox.py
```

This writes `packaging/output/firefox/` and
`packaging/output/MediaGrab-firefox-<version>.xpi` from `extension/` without
duplicating source files. You can validate the output with Mozilla's linter:

```bash
npx addons-linter packaging/output/MediaGrab-firefox-<version>.xpi
```

Windows setup requires internet access and Windows tar.exe. Test a failed download before releasing.

Run `python -m unittest companion.test_public_media` with yt-dlp available
to the development interpreter. For release testing use a clean Windows user,
install the EXE, launch Chrome without developer tools on PATH, check the
reported versions, test video and MP3, cancel, and verify that removing the
companion leaves downloaded files intact. See SOURCES.md before distributing.

# FFmpeg download and notices

The Windows installer and MediaGrab release archives omit FFmpeg binaries.
Setup fetches the exact archive pinned in tools.json from Gyan's GitHub
release, verifies its SHA-256 before extraction and installs only FFmpeg,
FFprobe and their original license and build notices. See SOURCES.md.

For a new pin, verify the distributor release digest, update the expected
archive layout and sizes in setup.iss and review the source links and notices.
Do not add locally installed tools or the distributor ZIP to the release.

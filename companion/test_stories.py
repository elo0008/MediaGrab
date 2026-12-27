import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import host  # noqa: E402


class StoryAudioVerificationTests(unittest.TestCase):
    def _run_download(self, has_audio_result):
        with tempfile.TemporaryDirectory() as tmp:
            dest_dir = Path(tmp) / "downloads"
            dest_dir.mkdir()

            def fake_run_yt(args, timeout):
                out_dir = Path(args[args.index("-P") + 1])
                video = out_dir / "story_123.mp4"
                video.write_bytes(b"fake-mp4")
                return mock.Mock(returncode=0, stdout=str(video) + "\n", stderr="")

            with mock.patch.object(host, "destination", return_value=dest_dir), \
                    mock.patch.object(host.public_media, "check_url", return_value=None), \
                    mock.patch.object(host, "yt_command", return_value=["yt-dlp"]), \
                    mock.patch.object(host.shutil, "which", return_value="ffmpeg.exe"), \
                    mock.patch.object(host, "run_yt", side_effect=fake_run_yt), \
                    mock.patch.object(host, "has_sound_and_video", return_value=has_audio_result) as probe_mock:
                reply = host.download(
                    "https://instagram.fxxx.fbcdn.net/v/story_123.mp4",
                    verify_audio=True,
                )
                saved_files = list(dest_dir.glob("*.mp4"))
                return reply, saved_files, probe_mock

    def test_rejects_silent_story_video(self):
        reply, saved_files, probe_mock = self._run_download(False)
        self.assertIn("no audio", reply.get("error", "").lower())
        self.assertEqual(saved_files, [])
        probe_mock.assert_called_once()

    def test_accepts_story_video_with_audio(self):
        reply, saved_files, probe_mock = self._run_download(True)
        self.assertTrue(reply.get("path"))
        self.assertEqual(len(saved_files), 1)
        probe_mock.assert_called_once()


if __name__ == "__main__":
    unittest.main()

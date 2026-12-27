import unittest

from companion import host


class ProbeParsingTests(unittest.TestCase):
    def test_video_and_audio_formats(self):
        sample = {
            "title": "Sample Video",
            "duration": 125.4,
            "extractor_key": "Youtube",
            "formats": [
                {"vcodec": "avc1", "acodec": "none", "height": 1080},
                {"vcodec": "avc1", "acodec": "none", "height": 720},
                {"vcodec": "avc1", "acodec": "none", "height": 360},
                {"vcodec": "none", "acodec": "mp4a.40.2", "height": None},
            ],
        }
        parsed = host.parse_probe_info(sample)
        self.assertEqual(parsed["title"], "Sample Video")
        self.assertEqual(parsed["duration"], 125.4)
        self.assertEqual(parsed["site"], "youtube")
        self.assertTrue(parsed["hasVideo"])
        self.assertTrue(parsed["hasAudio"])
        self.assertFalse(parsed["audioOnly"])
        self.assertEqual(parsed["heights"], [1080, 720, 360])
        self.assertEqual(parsed["selectableHeights"], [1080, 720, 360])

    def test_audio_only(self):
        sample = {
            "title": "Podcast Episode",
            "duration": 60,
            "extractor": "generic",
            "formats": [
                {"vcodec": "none", "acodec": "opus"},
                {"vcodec": "none", "acodec": "mp3"},
            ],
        }
        parsed = host.parse_probe_info(sample)
        self.assertFalse(parsed["hasVideo"])
        self.assertTrue(parsed["hasAudio"])
        self.assertTrue(parsed["audioOnly"])
        self.assertEqual(parsed["heights"], [])
        self.assertEqual(parsed["selectableHeights"], [])

    def test_non_standard_height_does_not_round_up(self):
        sample = {
            "title": "Wide Clip",
            "formats": [
                {"vcodec": "h264", "acodec": "aac", "height": 816},
            ],
        }
        parsed = host.parse_probe_info(sample)
        self.assertEqual(parsed["heights"], [816])
        self.assertEqual(parsed["selectableHeights"], [816])

    def test_playlist_uses_first_entry_only(self):
        sample = {
            "entries": [
                {"title": "First", "formats": [{"vcodec": "h264", "acodec": "aac", "height": 480}]},
                {"title": "Second", "formats": [{"vcodec": "h264", "acodec": "aac", "height": 2160}]},
            ]
        }
        parsed = host.parse_probe_info(sample)
        self.assertEqual(parsed["title"], "First")
        self.assertEqual(parsed["heights"], [480])

    def test_invalid_or_empty_returns_none(self):
        self.assertIsNone(host.parse_probe_info(None))
        self.assertIsNone(host.parse_probe_info({}))
        self.assertIsNone(host.parse_probe_info({"formats": [{"vcodec": "none", "acodec": "none"}]}))
        self.assertIsNone(host.parse_probe_info({"entries": []}))

    def test_ignores_bool_height_and_truncates_title(self):
        sample = {
            "title": "A" * 200,
            "duration": False,
            "formats": [
                {"vcodec": "h264", "acodec": "aac", "height": True},
                {"vcodec": "h264", "acodec": "aac", "height": 720},
            ],
        }
        parsed = host.parse_probe_info(sample)
        self.assertEqual(len(parsed["title"]), 140)
        self.assertIsNone(parsed["duration"])
        self.assertEqual(parsed["heights"], [720])


if __name__ == "__main__":
    unittest.main()

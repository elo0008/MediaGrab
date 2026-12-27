"""Offline checks. No fixture can open a real network connection."""
import os
import socket
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from companion import public_media as policy


class PublicMediaTests(unittest.TestCase):
    def test_download_reasons(self):
        from companion.host import download_reason
        for detail, expected in [
            ("Unsupported URL: https://example.org/login", "unsupported"),
            ("Sign in to view", "login"),
            ("HTTP Error 403: Forbidden", "blocked"),
            ("HTTP Error 429", "blocked"),
            ("getaddrinfo failed", "Network"),
            ("No video formats found!", "No downloadable"),
            (policy.BLOCKED, policy.BLOCKED),
        ]:
            self.assertIn(expected, download_reason(detail))

    def test_addresses(self):
        for address in ("127.0.0.1", "192.168.1.10", "169.254.169.254", "100.64.1.1",
                        "10.0.0.1", "::1", "::ffff:127.0.0.1", "fc00::1", "fe80::1"):
            with self.assertRaises(PermissionError):
                policy.guard("socket.connect", (None, (address, 443)))

    def test_mixed_dns(self):
        answers = [(2, 1, 0, "", (ip, 80)) for ip in ("8.8.8.8", "10.0.0.1")]
        with patch.object(policy, "_resolve", return_value=answers), self.assertRaises(PermissionError):
            policy.check_url("https://example.org/video")

    def test_local_tools(self):
        cmd = policy.local_command(["ffmpeg", "-i", "file:v.mp4", "-i", "file:a.m4a", "file:out.mp4"])
        self.assertEqual(cmd.count("file,pipe"), 2)
        self.assertIn("file,pipe", policy.local_command(["ffprobe", "file:v.mp4"]))
        for tool in ("ffmpeg", "ffprobe"):
            with self.assertRaises(PermissionError):
                policy.local_command([tool, "-i", "http://127.0.0.1/test"])

    def test_extractor(self):
        # Replace only the public HTTP transport. Let yt-dlp follow redirects
        # and parse video tags normally. The policy must reject the next DNS answer.
        script = """
import io, os, runpy, socket, sys
from companion import public_media as policy
payload = os.environ["RESPONSE"].encode()
def resolve(name, port, *args, **kwargs):
    target = "8.8.8.8" if name == "example.org" else "127.0.0.1"
    print("resolve",name,file=sys.stderr)
    return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (target, port))]
class Stub(socket.socket):
    def connect(self, addr):
        if addr[0] != "8.8.8.8":
            raise AssertionError("private connect attempted")
    def sendall(self,*args,**kwargs): pass
    def makefile(self,*args,**kwargs): return io.BytesIO(payload)
socket.socket = Stub
socket.getaddrinfo = resolve
sys.argv = ["public_media.py","--ignore-config","--no-plugin-dirs","--proxy","","--simulate",
            "--retries","0","--","http://example.org/sample"]
runpy.run_path(policy.__file__,run_name="__main__")
"""
        for response, destination in [
            ("302 Found\r\nLocation: http://127.0.0.1/test.mp4\r\n\r\n", "127.0.0.1"),
            ('200 OK\r\nContent-Type: text/html\r\n\r\n<html><video src="http://cdn.example.org/test.m3u8"></video></html>', "cdn.example.org"),
        ]:
            result = subprocess.run([sys.executable, "-B", "-c", script],
                                    env={**os.environ, "RESPONSE": "HTTP/1.1 " + response},
                                    stdin=subprocess.DEVNULL, capture_output=True, text=True,
                                    cwd=Path(__file__).resolve().parents[1], timeout=20)
            self.assertIn("resolve " + destination, result.stderr)
            self.assertIn("private addresses are blocked", result.stderr)
            self.assertNotIn("private connect attempted", result.stderr)
            self.assertNotEqual(result.returncode, 0)

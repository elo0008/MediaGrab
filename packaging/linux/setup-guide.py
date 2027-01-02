#!/usr/bin/env python3
"""Standalone GTK4 + WebKitGTK 6 window for the offline MediaGrab Setup Guide."""
import os
from pathlib import Path
import sys
import gi

gi.require_version("Gtk", "4.0")
gi.require_version("WebKit", "6.0")
from gi.repository import Gdk, Gio, GLib, Gtk, WebKit  # noqa: E402

INSTALLED_HTML = Path("/usr/share/mediagrab/setup-guide.html")
LOCAL_HTML = Path(__file__).resolve().with_name("setup-guide.html")


class SetupGuideWindow(Gtk.ApplicationWindow):
    def __init__(self, app):
        super().__init__(application=app, title="MediaGrab Setup Guide")
        self.set_default_size(740, 820)
        self.set_size_request(480, 420)

        ucm = WebKit.UserContentManager()
        ucm.register_script_message_handler("mediagrabCopy")
        ucm.connect("script-message-received::mediagrabCopy", self._on_copy_message)

        settings = WebKit.Settings()
        settings.set_enable_javascript(True)
        settings.set_enable_developer_extras(False)

        self.webview = WebKit.WebView(user_content_manager=ucm, settings=settings)
        self.webview.connect("decide-policy", self._on_decide_policy)
        self.webview.connect("create", self._on_create_window)
        self.set_child(self.webview)

        html_path = INSTALLED_HTML if INSTALLED_HTML.is_file() else LOCAL_HTML
        self.webview.load_uri(html_path.as_uri() + "?app=1")

    def _on_copy_message(self, _ucm, result):
        try:
            text = result.to_string()
            display = Gdk.Display.get_default()
            if display is not None:
                display.get_clipboard().set(text)
        except Exception:
            pass

    def _open_external(self, uri):
        if not uri or not uri.startswith(("https://", "http://")):
            return
        try:
            launcher = Gtk.UriLauncher.new(uri)
            launcher.launch(self, None, None, None)
        except Exception:
            try:
                Gio.AppInfo.launch_default_for_uri(uri, None)
            except Exception:
                pass

    def _on_decide_policy(self, _webview, decision, decision_type):
        if decision_type in (
            WebKit.PolicyDecisionType.NAVIGATION_ACTION,
            WebKit.PolicyDecisionType.NEW_WINDOW_ACTION,
        ):
            nav = decision.get_navigation_action()
            req = nav.get_request() if nav else None
            uri = req.get_uri() if req else ""
            if uri.startswith(("http://", "https://")):
                decision.ignore()
                self._open_external(uri)
                return True
        return False

    def _on_create_window(self, _webview, navigation_action):
        req = navigation_action.get_request()
        uri = req.get_uri() if req else ""
        self._open_external(uri)
        return None


class SetupGuideApp(Gtk.Application):
    def __init__(self):
        super().__init__(application_id="io.github.elo0008.MediaGrabSetupGuide")

    def do_activate(self):
        win = self.props.active_window
        if not win:
            win = SetupGuideWindow(self)
        win.present()


def main():
    app = SetupGuideApp()
    return app.run(sys.argv)


if __name__ == "__main__":
    raise SystemExit(main())

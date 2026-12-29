using System;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Threading;

internal static class SetupGuide
{
    private static readonly SolidColorBrush ActiveBg = new SolidColorBrush(Color.FromRgb(0x50, 0x46, 0xE5));
    private static readonly SolidColorBrush ActiveFg = Brushes.White;
    private static readonly SolidColorBrush InactiveBg = new SolidColorBrush(Color.FromRgb(0xE5, 0xE4, 0xF3));
    private static readonly SolidColorBrush InactiveFg = new SolidColorBrush(Color.FromRgb(0x23, 0x22, 0x38));

    [STAThread]
    private static void Main(string[] args)
    {
        var app = new Application();
        Window window;
        using (var layout = Assembly.GetExecutingAssembly().GetManifestResourceStream("SetupGuide.xaml"))
            window = (Window)XamlReader.Load(layout);

        var baseDir = AppDomain.CurrentDomain.BaseDirectory;
        var chromeFolder = Path.Combine(baseDir, "extension");
        var firefoxManifest = Path.Combine(Path.Combine(baseDir, "extension-firefox"), "manifest.json");
        var firefoxXpi = Path.Combine(baseDir, "MediaGrab-firefox.xpi");

        window.MaxHeight = SystemParameters.WorkArea.Height;
        window.Width = Math.Min(window.Width, SystemParameters.WorkArea.Width);

        if (Array.IndexOf(args, "--upgrade") < 0)
        {
            ((FrameworkElement)window.FindName("UpdateNoteChrome")).Visibility = Visibility.Collapsed;
            ((FrameworkElement)window.FindName("UpdateNoteFirefox")).Visibility = Visibility.Collapsed;
        }

        var titleText = (TextBlock)window.FindName("TitleText");
        var tabChrome = (Button)window.FindName("TabChrome");
        var tabFirefox = (Button)window.FindName("TabFirefox");
        var chromePanel = (FrameworkElement)window.FindName("ChromePanel");
        var firefoxPanel = (FrameworkElement)window.FindName("FirefoxPanel");

        Action<bool> selectFirefox = delegate(bool isFirefox) {
            chromePanel.Visibility = isFirefox ? Visibility.Collapsed : Visibility.Visible;
            firefoxPanel.Visibility = isFirefox ? Visibility.Visible : Visibility.Collapsed;
            titleText.Text = isFirefox ? "One more step in Firefox" : "One more step in Chrome";
            tabChrome.Background = isFirefox ? InactiveBg : ActiveBg;
            tabChrome.Foreground = isFirefox ? InactiveFg : ActiveFg;
            tabFirefox.Background = isFirefox ? ActiveBg : InactiveBg;
            tabFirefox.Foreground = isFirefox ? ActiveFg : InactiveFg;
        };

        tabChrome.Click += delegate { selectFirefox(false); };
        tabFirefox.Click += delegate { selectFirefox(true); };
        selectFirefox(Array.IndexOf(args, "--firefox") >= 0);

        ConnectCopy((Button)window.FindName("Address"), "chrome://extensions");
        ConnectCopy((Button)window.FindName("Folder"), chromeFolder);
        ConnectCopy((Button)window.FindName("FirefoxAddress"), "about:debugging#/runtime/this-firefox");
        ConnectCopy((Button)window.FindName("FirefoxManifest"), firefoxManifest);
        ConnectCopy((Button)window.FindName("FirefoxXpi"), firefoxXpi);
        ((Button)window.FindName("Done")).Click += delegate { window.Close(); };
        app.Run(window);
    }

    private static void ConnectCopy(Button button, string value)
    {
        var label = button.Content;
        var reset = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
        reset.Tick += delegate { reset.Stop(); button.Content = label; };
        button.Click += delegate {
            reset.Stop();
            try {
                Clipboard.SetText(value);
                button.Content = "Copied!";
            } catch (ExternalException) {
                button.Content = "Could not copy. Try again.";
            }
            reset.Start();
        };
    }
}

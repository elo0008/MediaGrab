using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Threading;
using Microsoft.Win32;

internal static class SetupGuide
{
    private const string ThemeRegPath = @"Software\MediaGrab\SetupGuide";
    private const string ThemeRegName = "Theme";
    private const string ReleasesUrl = "https://github.com/elo0008/MediaGrab/releases/latest";

    private static readonly Color AccentColor = Color.FromRgb(0x63, 0x66, 0xF1);
    private static readonly Color CopiedColor = Color.FromRgb(0x10, 0xB9, 0x81);
    private static readonly Color ErrorColor = Color.FromRgb(0xEF, 0x44, 0x44);
    private static readonly Color EmeraldDotColor = Color.FromRgb(0x34, 0xD3, 0x99);
    private static readonly Color ErrorDotColor = Color.FromRgb(0xF8, 0x71, 0x71);

    private static bool _isDark = true;
    private static bool _isFirefox = false;
    private static readonly HashSet<string> CompletedSteps = new HashSet<string>();
    private static DispatcherTimer _toastTimer;

    [STAThread]
    private static void Main(string[] args)
    {
        var app = new Application();
        Window window;
        using (var layout = Assembly.GetExecutingAssembly().GetManifestResourceStream("SetupGuide.xaml"))
            window = (Window)XamlReader.Load(layout);

        string screenshotPath = GetArgValue(args, "--screenshot");
        bool forceLight = Array.IndexOf(args, "--light") >= 0;
        bool forceDark = Array.IndexOf(args, "--dark") >= 0;
        bool isUpgrade = Array.IndexOf(args, "--upgrade") >= 0;
        bool startFirefox = Array.IndexOf(args, "--firefox") >= 0;
        string maxHArg = GetArgValue(args, "--maxheight");

        double workW = SystemParameters.WorkArea.Width;
        double workH = SystemParameters.WorkArea.Height;
        window.Width = Math.Min(680, Math.Max(440, workW - 16));
        window.MaxWidth = Math.Max(440, workW - 16);
        window.MaxHeight = Math.Max(340, workH - 16);
        if (!string.IsNullOrEmpty(maxHArg))
        {
            double parsedH;
            if (double.TryParse(maxHArg, out parsedH) && parsedH >= 340)
            {
                window.MaxHeight = parsedH;
            }
        }

        // Theme init: default dark, remembered via HKCU registry unless overridden by CLI flag.
        if (forceLight)
            _isDark = false;
        else if (forceDark)
            _isDark = true;
        else
            _isDark = LoadSavedThemeIsDark();

        ApplyTheme(window, _isDark);

        // Runtime extension folder path (never hardcoded).
        var folder = System.IO.Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "extension");
        var folderText = (TextBlock)window.FindName("ChromeFolderText");
        folderText.Text = folder;
        folderText.ToolTip = folder;

        // Show contextual banner only on upgrades (unless capturing screenshot with --upgrade).
        var updateBanner = (Border)window.FindName("UpdateBanner");
        if (!isUpgrade)
            updateBanner.Visibility = Visibility.Collapsed;

        // Wire browser tabs.
        var tabChrome = (Button)window.FindName("TabChrome");
        var tabFirefox = (Button)window.FindName("TabFirefox");
        tabChrome.Click += delegate { SwitchBrowser(window, false, true); };
        tabFirefox.Click += delegate { SwitchBrowser(window, true, true); };

        // Wire theme toggle.
        var themeToggleBtn = (Button)window.FindName("ThemeToggleBtn");
        themeToggleBtn.Click += delegate
        {
            _isDark = !_isDark;
            ApplyTheme(window, _isDark);
            SaveTheme(_isDark);
        };

        // Wire clickable step badges (only clicking the badge toggles completion).
        WireStepBadge(window, "BadgeChrome1", "chrome-1", "1");
        WireStepBadge(window, "BadgeChrome2", "chrome-2", "2");
        WireStepBadge(window, "BadgeChrome3", "chrome-3", "3");
        WireStepBadge(window, "BadgeFirefox1", "firefox-1", "1");
        WireStepBadge(window, "BadgeFirefox2", "firefox-2", "2");
        WireStepBadge(window, "BadgeFirefox3", "firefox-3", "3");

        // Wire copy buttons (copying does NOT mark a step done).
        WireCopyButton(window, "CopyChromeUrl", "CopyChromeUrlIcon", "CopyChromeUrlCheck", "CopyChromeUrlLabel",
            "chrome://extensions", "chrome://extensions");
        WireCopyButton(window, "CopyChromeFolder", "CopyChromeFolderIcon", "CopyChromeFolderCheck", "CopyChromeFolderLabel",
            folder, "extension folder path");
        WireCopyButton(window, "CopyFirefoxUrl", "CopyFirefoxUrlIcon", "CopyFirefoxUrlCheck", "CopyFirefoxUrlLabel",
            "about:addons", "about:addons");

        // Wire Firefox releases page button.
        var openReleasesBtn = (Button)window.FindName("OpenReleasesBtn");
        openReleasesBtn.Click += delegate
        {
            try
            {
                var psi = new ProcessStartInfo(ReleasesUrl);
                psi.UseShellExecute = true;
                Process.Start(psi);
            }
            catch (Exception)
            {
                ShowToast(window, "Could not open releases page", true);
            }
        };

        // Wire Done button.
        ((Button)window.FindName("DoneBtn")).Click += delegate { window.Close(); };

        // Initial browser selection without slide animation.
        SwitchBrowser(window, startFirefox, false);

        if (!string.IsNullOrEmpty(screenshotPath))
        {
            RenderScreenshot(window, screenshotPath);
            return;
        }

        app.Run(window);
    }

    private static string GetArgValue(string[] args, string key)
    {
        for (int i = 0; i < args.Length - 1; i++)
        {
            if (string.Equals(args[i], key, StringComparison.OrdinalIgnoreCase))
                return args[i + 1];
        }
        return null;
    }

    private static bool LoadSavedThemeIsDark()
    {
        try
        {
            using (var key = Registry.CurrentUser.OpenSubKey(ThemeRegPath))
            {
                if (key == null) return true;
                var val = key.GetValue(ThemeRegName) as string;
                if (string.Equals(val, "light", StringComparison.OrdinalIgnoreCase))
                    return false;
            }
        }
        catch (Exception)
        {
        }
        return true;
    }

    private static void SaveTheme(bool isDark)
    {
        try
        {
            using (var key = Registry.CurrentUser.CreateSubKey(ThemeRegPath))
            {
                if (key != null)
                    key.SetValue(ThemeRegName, isDark ? "dark" : "light", RegistryValueKind.String);
            }
        }
        catch (Exception)
        {
        }
    }

    private static void SetBrush(Window w, string key, string hex)
    {
        var color = (Color)ColorConverter.ConvertFromString(hex);
        w.Resources[key] = new SolidColorBrush(color);
    }

    private static void ApplyTheme(Window w, bool isDark)
    {
        if (isDark)
        {
            SetBrush(w, "WinBg", "#14161E");
            SetBrush(w, "WinBorder", "#14FFFFFF");
            SetBrush(w, "HeaderBg", "#CC11131A");
            SetBrush(w, "FooterBg", "#8011131A");
            SetBrush(w, "Divider", "#12FFFFFF");
            SetBrush(w, "CardBg", "#171A24");
            SetBrush(w, "CardHoverBg", "#191D28");
            SetBrush(w, "CardBorder", "#13FFFFFF");
            SetBrush(w, "CardHoverBorder", "#24FFFFFF");
            SetBrush(w, "SnippetBg", "#0F1118");
            SetBrush(w, "SnippetBorder", "#11FFFFFF");
            SetBrush(w, "TrackBg", "#0F1118");
            SetBrush(w, "TrackBorder", "#12FFFFFF");
            SetBrush(w, "TextPrimary", "#F1F5F9");
            SetBrush(w, "TextHeading", "#FFFFFF");
            SetBrush(w, "TextSecondary", "#94A3B8");
            SetBrush(w, "TextBody", "#CBD5E1");
            SetBrush(w, "TextCode", "#E2E8F0");
            SetBrush(w, "TextMuted", "#64748B");
            SetBrush(w, "TabInactiveFg", "#94A3B8");
            SetBrush(w, "TabInactiveHoverFg", "#F1F5F9");
            SetBrush(w, "TabInactiveHoverBg", "#0DFFFFFF");
            SetBrush(w, "ToggleBg", "#171A24");
            SetBrush(w, "ToggleHoverBg", "#1E2230");
            SetBrush(w, "ToggleBorder", "#17FFFFFF");
            SetBrush(w, "ToggleFg", "#D4D4D8");
            SetBrush(w, "ToggleHoverFg", "#FFFFFF");
            SetBrush(w, "BannerBg", "#176366F1");
            SetBrush(w, "BannerBorder", "#33818CF8");
            SetBrush(w, "BannerIcon", "#818CF8");
            SetBrush(w, "BadgeBg", "#266366F1");
            SetBrush(w, "BadgeBorder", "#40818CF8");
            SetBrush(w, "BadgeFg", "#818CF8");
            SetBrush(w, "DoneBadgeBg", "#2610B981");
            SetBrush(w, "DoneBadgeBorder", "#4D34D399");
            SetBrush(w, "DoneBadgeFg", "#34D399");
            SetBrush(w, "DoneBtnBg", "#F1F5F9");
            SetBrush(w, "DoneBtnHoverBg", "#FFFFFF");
            SetBrush(w, "DoneBtnFg", "#020617");
            SetBrush(w, "PillBg", "#0F1118");
            SetBrush(w, "PillBorder", "#12FFFFFF");
            SetBrush(w, "PillText", "#CBD5E1");
            SetBrush(w, "ToastBg", "#161924");
            SetBrush(w, "ToastBorder", "#1AFFFFFF");
            SetBrush(w, "ToastFg", "#F1F5F9");
            SetBrush(w, "ScrollThumb", "#33FFFFFF");
        }
        else
        {
            SetBrush(w, "WinBg", "#FFFFFF");
            SetBrush(w, "WinBorder", "#170F172A");
            SetBrush(w, "HeaderBg", "#B3F8FAFC");
            SetBrush(w, "FooterBg", "#80F8FAFC");
            SetBrush(w, "Divider", "#CCE2E8F0");
            SetBrush(w, "CardBg", "#FFFFFF");
            SetBrush(w, "CardHoverBg", "#FFFFFF");
            SetBrush(w, "CardBorder", "#140F172A");
            SetBrush(w, "CardHoverBorder", "#476366F1");
            SetBrush(w, "SnippetBg", "#F8FAFC");
            SetBrush(w, "SnippetBorder", "#140F172A");
            SetBrush(w, "TrackBg", "#F1F5F9");
            SetBrush(w, "TrackBorder", "#120F172A");
            SetBrush(w, "TextPrimary", "#0F172A");
            SetBrush(w, "TextHeading", "#0F172A");
            SetBrush(w, "TextSecondary", "#475569");
            SetBrush(w, "TextBody", "#334155");
            SetBrush(w, "TextCode", "#334155");
            SetBrush(w, "TextMuted", "#94A3B8");
            SetBrush(w, "TabInactiveFg", "#475569");
            SetBrush(w, "TabInactiveHoverFg", "#0F172A");
            SetBrush(w, "TabInactiveHoverBg", "#0A0F172A");
            SetBrush(w, "ToggleBg", "#FFFFFF");
            SetBrush(w, "ToggleHoverBg", "#F1F5F9");
            SetBrush(w, "ToggleBorder", "#E6E2E8F0");
            SetBrush(w, "ToggleFg", "#52525B");
            SetBrush(w, "ToggleHoverFg", "#18181B");
            SetBrush(w, "BannerBg", "#E6EEF2FF");
            SetBrush(w, "BannerBorder", "#CCC7D2FE");
            SetBrush(w, "BannerIcon", "#4F46E5");
            SetBrush(w, "BadgeBg", "#EEF2FF");
            SetBrush(w, "BadgeBorder", "#CCC7D2FE");
            SetBrush(w, "BadgeFg", "#4F46E5");
            SetBrush(w, "DoneBadgeBg", "#ECFDF5");
            SetBrush(w, "DoneBadgeBorder", "#A7F3D0");
            SetBrush(w, "DoneBadgeFg", "#059669");
            SetBrush(w, "DoneBtnBg", "#0F172A");
            SetBrush(w, "DoneBtnHoverBg", "#1E293B");
            SetBrush(w, "DoneBtnFg", "#FFFFFF");
            SetBrush(w, "PillBg", "#E6F1F5F9");
            SetBrush(w, "PillBorder", "#CCE2E8F0");
            SetBrush(w, "PillText", "#475569");
            SetBrush(w, "ToastBg", "#0F172A");
            SetBrush(w, "ToastBorder", "#1E293B");
            SetBrush(w, "ToastFg", "#F1F5F9");
            SetBrush(w, "ScrollThumb", "#330F172A");
        }

        var sun = (UIElement)w.FindName("SunIcon");
        var moon = (UIElement)w.FindName("MoonIcon");
        sun.Visibility = isDark ? Visibility.Visible : Visibility.Collapsed;
        moon.Visibility = isDark ? Visibility.Collapsed : Visibility.Visible;

        var toggle = (Button)w.FindName("ThemeToggleBtn");
        toggle.ToolTip = isDark ? "Switch to light theme" : "Switch to dark theme";

        UpdateTabStyles(w, _isFirefox);
    }

    private static void UpdateTabStyles(Window w, bool isFirefox)
    {
        var tabChrome = (Button)w.FindName("TabChrome");
        var tabFirefox = (Button)w.FindName("TabFirefox");
        var activeBg = new SolidColorBrush(AccentColor);
        var activeFg = Brushes.White;
        var inactiveBg = Brushes.Transparent;
        var inactiveFg = (Brush)w.Resources["TabInactiveFg"];

        tabChrome.Background = isFirefox ? inactiveBg : activeBg;
        tabChrome.Foreground = isFirefox ? inactiveFg : activeFg;
        tabFirefox.Background = isFirefox ? activeBg : inactiveBg;
        tabFirefox.Foreground = isFirefox ? activeFg : inactiveFg;
    }

    private static void SwitchBrowser(Window w, bool isFirefox, bool animate)
    {
        _isFirefox = isFirefox;
        UpdateTabStyles(w, isFirefox);

        var titleText = (TextBlock)w.FindName("TitleText");
        titleText.Text = isFirefox ? "One more step in Firefox" : "One more step in Chrome";

        var bannerText = (TextBlock)w.FindName("BannerText");
        bannerText.Inlines.Clear();
        var boldRun = new Run("Already added MediaGrab?");
        boldRun.FontWeight = FontWeights.SemiBold;
        boldRun.SetResourceReference(TextElement.ForegroundProperty, "TextHeading");
        bannerText.Inlines.Add(boldRun);
        bannerText.Inlines.Add(new Run(isFirefox
            ? " Install the latest signed MediaGrab release in Firefox, then refresh your open tabs."
            : " Follow step 1, click Reload on MediaGrab, then refresh your open tabs. You can skip steps 2 and 3."));

        var chromePanel = (StackPanel)w.FindName("ChromePanel");
        var firefoxPanel = (StackPanel)w.FindName("FirefoxPanel");
        chromePanel.Visibility = isFirefox ? Visibility.Collapsed : Visibility.Visible;
        firefoxPanel.Visibility = isFirefox ? Visibility.Visible : Visibility.Collapsed;

        if (animate)
        {
            var activePanel = isFirefox ? firefoxPanel : chromePanel;
            var slide = (TranslateTransform)w.FindName(isFirefox ? "FirefoxSlide" : "ChromeSlide");
            var ease = new CubicEase { EasingMode = EasingMode.EaseOut };

            var fade = new DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(170));
            fade.EasingFunction = ease;
            activePanel.BeginAnimation(UIElement.OpacityProperty, fade);

            var move = new DoubleAnimation(5, 0, TimeSpan.FromMilliseconds(170));
            move.EasingFunction = ease;
            slide.BeginAnimation(TranslateTransform.YProperty, move);
        }
    }

    private static void WireStepBadge(Window w, string btnName, string stepId, string numberText)
    {
        var btn = (Button)w.FindName(btnName);
        btn.Click += delegate
        {
            bool nowDone = !CompletedSteps.Contains(stepId);
            if (nowDone)
            {
                CompletedSteps.Add(stepId);
                btn.SetResourceReference(Control.BackgroundProperty, "DoneBadgeBg");
                btn.SetResourceReference(Control.BorderBrushProperty, "DoneBadgeBorder");
                btn.SetResourceReference(Control.ForegroundProperty, "DoneBadgeFg");
                btn.ToolTip = "Step completed (click to undo)";

                var scale = new ScaleTransform(1, 1);
                var canvas = new Canvas { Width = 24, Height = 24 };
                var path = new System.Windows.Shapes.Path
                {
                    Data = Geometry.Parse("M20,6 L9,17 L4,12"),
                    StrokeThickness = 2.75,
                    StrokeStartLineCap = PenLineCap.Round,
                    StrokeEndLineCap = PenLineCap.Round,
                    StrokeLineJoin = PenLineJoin.Round
                };
                path.SetResourceReference(Shape.StrokeProperty, "DoneBadgeFg");
                canvas.Children.Add(path);

                var viewbox = new Viewbox
                {
                    Width = 16,
                    Height = 16,
                    Child = canvas,
                    RenderTransformOrigin = new Point(0.5, 0.5),
                    RenderTransform = scale
                };
                btn.Content = viewbox;

                var ease = new CubicEase { EasingMode = EasingMode.EaseOut };
                var pop = new DoubleAnimation(0.75, 1.0, TimeSpan.FromMilliseconds(220)) { EasingFunction = ease };
                var fade = new DoubleAnimation(0.0, 1.0, TimeSpan.FromMilliseconds(220)) { EasingFunction = ease };
                scale.BeginAnimation(ScaleTransform.ScaleXProperty, pop);
                scale.BeginAnimation(ScaleTransform.ScaleYProperty, pop);
                viewbox.BeginAnimation(UIElement.OpacityProperty, fade);
            }
            else
            {
                CompletedSteps.Remove(stepId);
                btn.SetResourceReference(Control.BackgroundProperty, "BadgeBg");
                btn.SetResourceReference(Control.BorderBrushProperty, "BadgeBorder");
                btn.SetResourceReference(Control.ForegroundProperty, "BadgeFg");
                btn.ToolTip = "Mark step as done";
                btn.Content = numberText;
            }
        };
    }

    private static void WireCopyButton(Window w, string btnName, string iconName, string checkName, string labelName, string value, string toastLabel)
    {
        var btn = (Button)w.FindName(btnName);
        var copyIcon = (UIElement)w.FindName(iconName);
        var checkIcon = (UIElement)w.FindName(checkName);
        var label = (TextBlock)w.FindName(labelName);
        var reset = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };

        reset.Tick += delegate
        {
            reset.Stop();
            btn.Background = new SolidColorBrush(AccentColor);
            copyIcon.Visibility = Visibility.Visible;
            checkIcon.Visibility = Visibility.Collapsed;
            label.Text = "Copy";
        };

        btn.Click += delegate
        {
            reset.Stop();
            bool ok = false;
            try
            {
                Clipboard.SetText(value);
                ok = true;
            }
            catch (Exception)
            {
                ok = false;
            }

            if (ok)
            {
                btn.Background = new SolidColorBrush(CopiedColor);
                copyIcon.Visibility = Visibility.Collapsed;
                checkIcon.Visibility = Visibility.Visible;
                label.Text = "Copied";
                ShowToast(w, "Copied " + toastLabel, false);
            }
            else
            {
                btn.Background = new SolidColorBrush(ErrorColor);
                copyIcon.Visibility = Visibility.Visible;
                checkIcon.Visibility = Visibility.Collapsed;
                label.Text = "Failed";
                ShowToast(w, "Could not copy. Try again.", true);
            }
            reset.Start();
        };
    }

    private static void ShowToast(Window w, string message, bool isError)
    {
        var toast = (Border)w.FindName("Toast");
        var slide = (TranslateTransform)w.FindName("ToastSlide");
        var dot = (Ellipse)w.FindName("ToastDot");
        var text = (TextBlock)w.FindName("ToastText");

        text.Text = message;
        dot.Fill = new SolidColorBrush(isError ? ErrorDotColor : EmeraldDotColor);

        var ease = new CubicEase { EasingMode = EasingMode.EaseOut };
        toast.BeginAnimation(UIElement.OpacityProperty, new DoubleAnimation(1.0, TimeSpan.FromMilliseconds(180)) { EasingFunction = ease });
        slide.BeginAnimation(TranslateTransform.YProperty, new DoubleAnimation(0.0, TimeSpan.FromMilliseconds(180)) { EasingFunction = ease });

        if (_toastTimer == null)
        {
            _toastTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(2200) };
            _toastTimer.Tick += delegate
            {
                _toastTimer.Stop();
                toast.BeginAnimation(UIElement.OpacityProperty, new DoubleAnimation(0.0, TimeSpan.FromMilliseconds(180)));
                slide.BeginAnimation(TranslateTransform.YProperty, new DoubleAnimation(12.0, TimeSpan.FromMilliseconds(180)));
            };
        }
        _toastTimer.Stop();
        _toastTimer.Start();
    }

    private static void RenderScreenshot(Window window, string outputPath)
    {
        var root = (FrameworkElement)window.Content;
        double width = window.Width;
        root.Measure(new Size(width, double.PositiveInfinity));
        double desiredH = root.DesiredSize.Height;
        double height = Math.Min(desiredH, window.MaxHeight);
        root.Measure(new Size(width, height));
        root.Arrange(new Rect(0, 0, width, height));
        root.UpdateLayout();

        int pxW = (int)Math.Ceiling(width);
        int pxH = (int)Math.Ceiling(height);
        var rtb = new RenderTargetBitmap(pxW, pxH, 96, 96, PixelFormats.Pbgra32);
        rtb.Render(root);

        var encoder = new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(rtb));
        using (var fs = File.Create(outputPath))
            encoder.Save(fs);
    }
}

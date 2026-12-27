using System;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Threading;

internal static class SetupGuide
{
    [STAThread]
    private static void Main(string[] args)
    {
        var app = new Application();
        Window window;
        using (var layout = Assembly.GetExecutingAssembly().GetManifestResourceStream("SetupGuide.xaml"))
            window = (Window)XamlReader.Load(layout);

        var folder = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "extension");
        window.MaxHeight = SystemParameters.WorkArea.Height;
        window.Width = Math.Min(window.Width, SystemParameters.WorkArea.Width);
        if (Array.IndexOf(args, "--upgrade") < 0)
            ((FrameworkElement)window.FindName("UpdateNote")).Visibility = Visibility.Collapsed;

        ConnectCopy((Button)window.FindName("Address"), "chrome://extensions");
        ConnectCopy((Button)window.FindName("Folder"), folder);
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

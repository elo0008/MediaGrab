#include ".build\ffmpeg.iss"
#define ToolDir "ffmpeg-9.1-essentials_build"
[Setup]
AppId=MediaGrab.Companion
AppName=MediaGrab Companion
AppVersion=1.0.0
DefaultDirName={localappdata}\MediaGrab\Companion
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UsePreviousAppDir=yes
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
DisableFinishedPage=no
UninstallDisplayIcon={app}\MediaGrab.exe
OutputDir=output
OutputBaseFilename=MediaGrabSetup
Compression=lzma2/fast
SolidCompression=no

[Messages]
UninstalledAll=MediaGrab has been uninstalled. Open chrome://extensions and click Remove on MediaGrab to finish removing it from Chrome. Your downloads are unchanged.

[Files]
Source: "..\extension\*"; DestDir: "{app}\extension"; Flags: ignoreversion recursesubdirs
Source: ".build\dist\MediaGrab\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs

Source: "{tmp}\{#ToolDir}\bin\ffmpeg.exe"; DestDir: "{app}"; ExternalSize: 110590976; Flags: external ignoreversion
Source: "{tmp}\{#ToolDir}\bin\ffprobe.exe"; DestDir: "{app}"; ExternalSize: 110374912; Flags: external ignoreversion
Source: "{tmp}\{#ToolDir}\LICENSE"; DestDir: "{app}\licenses"; DestName: "ffmpeg-LICENSE"; ExternalSize: 35147; Flags: external ignoreversion
Source: "{tmp}\{#ToolDir}\README.txt"; DestDir: "{app}\licenses"; DestName: "ffmpeg-README.txt"; ExternalSize: 43002; Flags: external ignoreversion

[Registry]
Root: HKCU; Subkey: "Software\Google\Chrome\NativeMessagingHosts\com.media_grabber.host"; ValueType: string; ValueData: "{app}\host.json"; Flags: uninsdeletekeyifempty uninsdeletevalue

[UninstallDelete]
Type: files; Name: "{app}\host.log"
Type: files; Name: "{app}\update.check"
Type: files; Name: "{app}\update.lock"
Type: files; Name: "{app}\candidate.zip"

[Code]
var
  DownloadPage: TDownloadWizardPage;
  IsUpgrade: Boolean;
  FolderEdit: TNewEdit;
  CopyButton: TNewButton;

procedure CopyFolder(Sender: TObject);
begin
  FolderEdit.SelectAll;
  SendMessage(FolderEdit.Handle, $0301, 0, 0);  { WM_COPY }
  CopyButton.Caption := 'Copied';
end;

procedure CurPageChanged(CurPageID: Integer);
var
  Y: Integer;
  Steps: String;
begin
  if CurPageID <> wpFinished then Exit;
  WizardForm.FinishedHeadingLabel.Caption := 'Finish setting up MediaGrab in Chrome';
  Steps := '1. Open chrome://extensions and turn on Developer mode.' + #13#10 +
    '2. Click Load unpacked and select the folder below.' + #13#10 +
    '3. Pin MediaGrab and click Check companion.';
  if IsUpgrade then
    Steps := 'Open chrome://extensions, click Reload on MediaGrab and refresh open tabs. The extension folder has not moved.' + #13#10#13#10 +
      'If you have not loaded it yet:' + #13#10 + Steps;
  WizardForm.FinishedLabel.Caption := Steps;
  WizardForm.FinishedLabel.AdjustHeight;
  Y := WizardForm.FinishedLabel.Top + WizardForm.FinishedLabel.Height + ScaleY(14);
  FolderEdit.Text := ExpandConstant('{app}\extension');
  FolderEdit.SetBounds(WizardForm.FinishedLabel.Left, Y,
    WizardForm.FinishedLabel.Width - ScaleX(76), ScaleY(23));
  CopyButton.SetBounds(FolderEdit.Left + FolderEdit.Width + ScaleX(6), Y - ScaleY(1),
    ScaleX(70), ScaleY(24));
end;


procedure InitializeWizard;
begin
  FolderEdit := TNewEdit.Create(WizardForm);
  FolderEdit.Parent := WizardForm.FinishedPage;
  FolderEdit.ReadOnly := True;
  CopyButton := TNewButton.Create(WizardForm);
  CopyButton.Parent := WizardForm.FinishedPage;
  CopyButton.Caption := 'Copy';
  CopyButton.OnClick := @CopyFolder;
  DownloadPage := CreateDownloadPage('Getting FFmpeg and FFprobe',
    'Downloading the 9.1 essentials ZIP from Gyan on GitHub (114 MiB) and checking its SHA-256.', nil);
  DownloadPage.ShowBaseNameInsteadOfUrl := True;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ExitCode: Integer;
  Failure: String;
begin
  IsUpgrade := FileExists(ExpandConstant('{app}\extension\manifest.json'));
  Result := '';
  repeat
    DownloadPage.Clear;
    DownloadPage.Add('{#ToolsUrl}', 'tools.zip', '{#ToolsHash}');
    DownloadPage.Show;
    try
      try
        DownloadPage.Download;
        DownloadPage.SetText('Extracting verified tools and notices...', '');
        if not Exec(ExpandConstant('{sys}\tar.exe'),
          '-xf tools.zip {#ToolDir}/bin/ffmpeg.exe {#ToolDir}/bin/ffprobe.exe {#ToolDir}/LICENSE {#ToolDir}/README.txt',
          ExpandConstant('{tmp}'), SW_HIDE, ewWaitUntilTerminated, ExitCode) or
          (ExitCode <> 0) then
          RaiseException('Windows could not extract FFmpeg. Check available disk space and Windows tar.exe.');
        Exit;
      except
        Failure := GetExceptionMessage;
        Log('FFmpeg setup failed: ' + Failure);
      end;
    finally
      DownloadPage.Hide;
    end;
    if DownloadPage.AbortedByUser or WizardSilent then Break;
  until MsgBox('Could not get verified FFmpeg tools.' + #13#10 + Failure + #13#10#13#10 +
    'Check your connection and choose Retry, or cancel setup.',
    mbError, MB_RETRYCANCEL) <> IDRETRY;
  Result := 'FFmpeg setup did not finish. ' + Failure;
end;

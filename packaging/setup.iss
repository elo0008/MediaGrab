#include ".build\ffmpeg.iss"
#define ToolDir "ffmpeg-9.1-essentials_build"
[Setup]
AppId=MediaGrab.Companion
AppName=MediaGrab Companion
AppVersion=1.5.1
DefaultDirName={localappdata}\MediaGrab\Companion
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UsePreviousAppDir=yes
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
; The installed guide is the final screen and can also run independently.
DisableFinishedPage=yes
UninstallDisplayIcon={app}\MediaGrab.exe
OutputDir=output
OutputBaseFilename=MediaGrabSetup
Compression=lzma2/fast
SolidCompression=no

[Messages]
UninstalledAll=MediaGrab has been uninstalled. Remove MediaGrab from chrome://extensions (Chrome) or about:addons (Firefox) to finish removing it from your browser. Your downloads are unchanged.

[Files]
Source: "..\extension\*"; DestDir: "{app}\extension"; Flags: ignoreversion recursesubdirs
Source: ".build\dist\MediaGrab\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs

Source: "{tmp}\{#ToolDir}\bin\ffmpeg.exe"; DestDir: "{app}"; ExternalSize: 110590976; Flags: external ignoreversion
Source: "{tmp}\{#ToolDir}\bin\ffprobe.exe"; DestDir: "{app}"; ExternalSize: 110374912; Flags: external ignoreversion
Source: "{tmp}\{#ToolDir}\LICENSE"; DestDir: "{app}\licenses"; DestName: "ffmpeg-LICENSE"; ExternalSize: 35147; Flags: external ignoreversion
Source: "{tmp}\{#ToolDir}\README.txt"; DestDir: "{app}\licenses"; DestName: "ffmpeg-README.txt"; ExternalSize: 43002; Flags: external ignoreversion

[Icons]
Name: "{userprograms}\MediaGrab setup guide"; Filename: "{app}\SetupGuide.exe"; WorkingDir: "{app}"

[Run]
Filename: "{app}\SetupGuide.exe"; Parameters: "{code:GuideArguments}"; Flags: nowait skipifsilent

[Registry]
Root: HKCU; Subkey: "Software\Google\Chrome\NativeMessagingHosts\com.media_grabber.host"; ValueType: string; ValueData: "{app}\host.json"; Flags: uninsdeletekeyifempty uninsdeletevalue
Root: HKCU; Subkey: "Software\Mozilla\NativeMessagingHosts\com.media_grabber.host"; ValueType: string; ValueData: "{app}\host-firefox.json"; Flags: uninsdeletekeyifempty uninsdeletevalue

[UninstallDelete]
Type: files; Name: "{app}\host.log"
Type: files; Name: "{app}\update.check"
Type: files; Name: "{app}\update.lock"
Type: files; Name: "{app}\candidate.zip"

[Code]
var
  DownloadPage: TDownloadWizardPage;
  IsUpgrade: Boolean;

function GuideArguments(Param: String): String;
begin
  if IsUpgrade then Result := '--upgrade' else Result := '';
end;

procedure InitializeWizard;
begin
  DownloadPage := CreateDownloadPage('Getting FFmpeg and FFprobe',
    'Downloading the 9.1 essentials ZIP from Gyan on GitHub (114 MiB) and checking its SHA-256.', nil);
  DownloadPage.ShowBaseNameInsteadOfUrl := True;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then
  begin
    RegDeleteValue(HKEY_CURRENT_USER, 'Software\MediaGrab\SetupGuide', 'Theme');
    RegDeleteKeyIfEmpty(HKEY_CURRENT_USER, 'Software\MediaGrab\SetupGuide');
    RegDeleteKeyIfEmpty(HKEY_CURRENT_USER, 'Software\MediaGrab');
  end;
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

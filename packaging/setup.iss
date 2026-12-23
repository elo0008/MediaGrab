[Setup]
AppId=MediaGrab.Companion
AppName=MediaGrab Companion
AppVersion=1.0.0
DefaultDirName={localappdata}\MediaGrab\Companion
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UsePreviousAppDir=no
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
DisableFinishedPage=yes
UninstallDisplayIcon={app}\MediaGrab.exe
OutputDir=output
OutputBaseFilename=MediaGrabSetup
Compression=lzma2/fast
SolidCompression=no

[Files]
Source: ".build\dist\MediaGrab\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs

[Registry]
Root: HKCU; Subkey: "Software\Google\Chrome\NativeMessagingHosts\com.media_grabber.host"; ValueType: string; ValueData: "{app}\host.json"; Flags: uninsdeletekeyifempty uninsdeletevalue

[UninstallDelete]
Type: files; Name: "{app}\host.log"
Type: files; Name: "{app}\update.check"
Type: files; Name: "{app}\update.lock"
Type: files; Name: "{app}\candidate.zip"

; Build with scripts/build-installer.ps1. Install only the runtime allowlist.
#ifndef AppVersion
  #define AppVersion "0.1.0"
#endif
#ifndef PackageDir
  #error PackageDir is required
#endif
#ifndef OutputDir
  #error OutputDir is required
#endif

[Setup]
AppId={{7E4C2B9A-31D5-4F6E-9A27-5C8B1D0E3F42}
AppName=Pairy
AppVersion={#AppVersion}
AppPublisher=Pairy contributors
AppPublisherURL=https://github.com/yeshwanthkumardomala/pairy
AppSupportURL=https://github.com/yeshwanthkumardomala/pairy/issues
DefaultDirName={localappdata}\Programs\Pairy
DefaultGroupName=Pairy
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
WizardStyle=modern dark
SetupIconFile=..\tray\Assets\WinDock.ico
UninstallDisplayIcon={app}\WinDockTray.exe
UninstallDisplayName=Pairy
OutputDir={#OutputDir}
OutputBaseFilename=PairySetup
Compression=lzma2
SolidCompression=yes
SetupMutex=Local\Pairy.Setup
AppMutex=Local\WinDock.Tray
CloseApplications=yes
RestartApplications=no
VersionInfoVersion={#AppVersion}
VersionInfoDescription=Pairy Setup

[Tasks]
Name: desktopicon; Description: "Create a desktop shortcut"; Flags: unchecked
Name: autostart; Description: "Start Pairy when I sign in to Windows"; Flags: unchecked

[Files]
Source: "{#PackageDir}\WinDockTray.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#PackageDir}\WinDockHelper.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#PackageDir}\node.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#PackageDir}\server.js"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#PackageDir}\package.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#PackageDir}\package-lock.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#PackageDir}\scripts\create-local-tls.ps1"; DestDir: "{app}\scripts"; Flags: ignoreversion
Source: "{#PackageDir}\docs\PLAY_RELEASE.md"; DestDir: "{app}\docs"; Flags: ignoreversion
Source: "{#PackageDir}\docs\SECURE_CONNECTIONS.md"; DestDir: "{app}\docs"; Flags: ignoreversion
Source: "{#PackageDir}\src\*"; DestDir: "{app}\src"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "config.json,*.log,*.pdb"
Source: "{#PackageDir}\public\*"; DestDir: "{app}\public"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "*.apk,config.json,*.log,*.pdb"
; build-windows.ps1 stages only production dependencies, including managed TLS and QR.
Source: "{#PackageDir}\node_modules\*"; DestDir: "{app}\node_modules"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "*.log,*.pdb"

[Icons]
Name: "{autoprograms}\Pairy"; Filename: "{app}\WinDockTray.exe"; WorkingDir: "{app}"
Name: "{autodesktop}\Pairy"; Filename: "{app}\WinDockTray.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "WinDock"; ValueData: """{app}\WinDockTray.exe"""; Flags: uninsdeletevalue; Tasks: autostart
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueName: "WinDock"; Flags: deletevalue; Tasks: not autostart

[Run]
Filename: "{app}\WinDockTray.exe"; Description: "Open WinDock"; WorkingDir: "{app}"; Flags: nowait postinstall skipifsilent

[Messages]
FinishedHeadingLabel=WinDock is ready.
FinishedLabel=Find WinDock in your Windows system tray and choose Pair a phone securely. Allow its bundled runtime on your trusted Private network if Windows asks. If the phone cannot connect, choose Connection help and paired phones in the pairing window, then Check connection.

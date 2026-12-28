param([string]$Output = (Join-Path $PSScriptRoot 'out'))
$ErrorActionPreference='Stop'
$Output=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
if (Test-Path -LiteralPath $Output) { throw 'Choose a new output directory.' }
$null=New-Item -ItemType Directory -Path $Output
$csc="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$fw=Split-Path $csc
$references=@('System.Runtime.WindowsRuntime','System.Runtime','System.Runtime.InteropServices.WindowsRuntime','System.Runtime.InteropServices','System.Threading.Tasks','System.Collections') | ForEach-Object { "/r:$fw\$_.dll" }
$references+=@('Devices','Foundation','Storage','Networking','Security','System') | ForEach-Object { "/r:$env:WINDIR\System32\WinMetadata\Windows.$_.winmd" }
$references+='/r:System.Web.Extensions.dll'
$core=@('Ble','Engine','Usb','Hotspot','Keys','Pace','App','Profile','Recovery','PadInput','TextBridge','ClipboardLink') | ForEach-Object { Join-Path $PSScriptRoot "$_.cs" }
Push-Location -LiteralPath $Output
try {
 foreach ($test in @('Tests','KeyboardTests','ClipboardTests','ResidentTests')) {
  $entry=if ($test -eq 'Tests') {'Tests'} elseif ($test -eq 'ResidentTests') {'CrossMouse.Cable'} elseif ($test -eq 'ClipboardTests') {'ClipboardTests'} else {'Tests2'}
  & $csc /nologo /codepage:65001 /optimize+ @references "/main:$entry" "/out:$test.exe" @core "$PSScriptRoot\$test.cs"
  if ($LASTEXITCODE) { throw "Compile $test" }
  & ".\$test.exe" | Select-Object -Last 1
  if ($LASTEXITCODE) { throw "Failed $test" }
 }
 & $csc /nologo /codepage:65001 /optimize+ /out:Icon.exe "$PSScriptRoot\MakeIcon.cs"
 if ($LASTEXITCODE) { throw 'Icon compilation failed' }
 & .\Icon.exe
 if ($LASTEXITCODE) { throw 'Icon creation failed' }
 & $csc /nologo /codepage:65001 /optimize+ /target:winexe /win32icon:pointer.ico /out:Pointer.exe @references @core
 if ($LASTEXITCODE) { throw 'Pointer compilation failed' }
 $null=New-Item -ItemType Directory -Path 'exchange'
 foreach($file in 'link.cjs','clip.cjs'){Copy-Item -LiteralPath "$PSScriptRoot\..\exchange\$file" -Destination 'exchange'}
 Copy-Item -LiteralPath "$PSScriptRoot\motion.py" -Destination .
 Get-Item -LiteralPath 'Pointer.exe'   | Select-Object FullName,Length
} finally { Pop-Location }

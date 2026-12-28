param([string]$Studio=$env:DEVECO_STUDIO_HOME,[string]$Output=(Join-Path $PSScriptRoot 'out'))
$ErrorActionPreference='Stop'
if (!$Studio) {throw 'Supply -Studio with the DevEco Studio directory.'}
$Studio=(Resolve-Path -LiteralPath $Studio).Path
$ndk=Join-Path $Studio 'sdk\default\openharmony\native'
$Output=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
if ((Test-Path -LiteralPath $Output) -or $Output.StartsWith("$PSScriptRoot\lab\",[System.StringComparison]::OrdinalIgnoreCase)){throw 'Choose an unused build directory outside lab.'}
function Confirm-NpuBuildStep {if($LASTEXITCODE){throw "Build command failed ($LASTEXITCODE)"}}
$null=New-Item -ItemType Directory -Path $Output
$project=Join-Path $Output 'project'
$sources = @(
  'AppScope/app.json5'
  'AppScope/resources/base/element/string.json'
  'AppScope/resources/base/media/icon.svg'
  'build-profile.json5'
  'entry/build-profile.json5'
  'entry/hvigorfile.ts'
  'entry/oh-package.json5'
  'entry/src/main/cpp/module.c'
  'entry/src/main/cpp/probe.c'
  'entry/src/main/cpp/types/libduonnrt/Index.d.ts'
  'entry/src/main/cpp/types/libduonnrt/oh-package.json5'
  'entry/src/main/ets/entryability/EntryAbility.ets'
  'entry/src/main/ets/pages/Index.ets'
  'entry/src/main/module.json5'
  'entry/src/main/resources/base/element/color.json'
  'entry/src/main/resources/base/profile/main_pages.json'
  'hvigor/hvigor-config.json5'
  'hvigorfile.ts'
  'oh-package.json5'
)
foreach ($file in $sources) {
  $dest=Join-Path $project $file
  $null=New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest)
  Copy-Item -LiteralPath (Join-Path "$PSScriptRoot/lab" $file) -Destination $dest
}
$conf=Get-Content -LiteralPath "$project\build-profile.json5" -Raw -Encoding utf8|ConvertFrom-Json
if($conf.app.signingConfigs.Count){throw 'This build only produces unsigned diagnostics.'}
$cpp="$project\entry\src\main\cpp"
$null=New-Item -ItemType Directory -Path "$project\entry\libs\arm64-v8a"
$null=New-Item -ItemType Directory -Path "$project\entry\oh_modules"
Copy-Item -LiteralPath "$cpp\types\libduonnrt" -Destination "$project\entry\oh_modules\libduonnrt.so" -Recurse
$lib="$project\entry\libs\arm64-v8a\libduonnrt.so"
& "$ndk\llvm\bin\clang.exe" --target=aarch64-linux-ohos "--sysroot=$ndk\sysroot" -O2 -fPIC -shared "-Wl,-soname,libduonnrt.so" -Wall -Wextra -Werror "-Wl,-z,relro,-z,now" -std=c11 "-Wl,-s" -o $lib "$cpp/probe.c" "$cpp/module.c" "-lace_napi.z" -lneural_network_runtime -lneural_network_core -lm
Confirm-NpuBuildStep
$names=@('DEVECO_STUDIO_HOME','DEVECO_SDK_HOME','JAVA_HOME','PATH','DEVECO_CLI_DISABLE_TELEMETRY','DEVECO_CLI_DISABLE_UPDATE','HVIGOR_TELEMETRY_DISABLED','OHPM_TELEMETRY','npm_config_offline','npm_config_update_notifier')
$old=@{}
foreach($key in $names){$old[$key]=[Environment]::GetEnvironmentVariable($key)}
Push-Location -LiteralPath $project
try {
  $env:DEVECO_STUDIO_HOME=$Studio
  $env:DEVECO_SDK_HOME="$Studio\sdk"
  $env:JAVA_HOME="$Studio\jbr"
  $env:PATH="$Studio\tools\node;$Studio\tools\ohpm\bin;$Studio\jbr\bin;$env:PATH"
  $env:DEVECO_CLI_DISABLE_TELEMETRY='1'
  $env:DEVECO_CLI_DISABLE_UPDATE='all'
  $env:HVIGOR_TELEMETRY_DISABLED='true'
  $env:OHPM_TELEMETRY='false'
  $env:npm_config_offline='true'
  $env:npm_config_update_notifier='false'
  & "$Studio\tools\node\node.exe" "$Studio\tools\hvigor\bin\hvigorw.js" --mode module -p product=default -p module=entry@default -p buildMode=debug assembleHap --no-daemon --offline
  Confirm-NpuBuildStep
  Copy-Item -LiteralPath "$project\entry\build\default\outputs\default\entry-default-unsigned.hap" -Destination "$Output\NpuLab.hap"
  Get-FileHash -LiteralPath "$Output\NpuLab.hap"
}finally{
  Pop-Location
  foreach($key in $names){[Environment]::SetEnvironmentVariable($key,$old[$key])}
}

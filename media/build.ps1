param([string]$Studio=$env:DEVECO_STUDIO_HOME,[string]$Output=(Join-Path $PSScriptRoot 'out'))
$ErrorActionPreference='Stop'
if (!$Studio) {throw 'Supply -Studio with the DevEco Studio directory.'}
$Studio=(Resolve-Path -LiteralPath $Studio).Path
$ndk=Join-Path $Studio 'sdk\default\openharmony\native'
$Output=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
if ((Test-Path -LiteralPath $Output) -or $Output.StartsWith("$PSScriptRoot\lab\",[System.StringComparison]::OrdinalIgnoreCase)){throw 'Choose an unused build directory outside lab.'}
function Confirm-MediaBuildStep {if($LASTEXITCODE){throw "Build command failed ($LASTEXITCODE)"}}
$null=New-Item -ItemType Directory -Path $Output
$project=Join-Path $Output 'project'
Copy-Item -LiteralPath "$PSScriptRoot\lab" -Destination $project -Recurse
$conf=Get-Content -LiteralPath "$project\build-profile.json5" -Raw -Encoding utf8|ConvertFrom-Json
if($conf.app.signingConfigs.Count){throw 'This build only produces unsigned diagnostics.'}
$cpp="$project\entry\src\main\cpp"
$null=New-Item -ItemType Directory -Path "$project\entry\libs\arm64-v8a"
$null=New-Item -ItemType Directory -Path "$project\entry\oh_modules"
Copy-Item -LiteralPath "$cpp\types\liblab" -Destination "$project\entry\oh_modules\liblab.so" -Recurse
python -I -B -X utf8 "$PSScriptRoot\reference.py" $project
Confirm-MediaBuildStep
$lib="$project\entry\libs\arm64-v8a\liblab.so"
& "$ndk\llvm\bin\clang.exe" --target=aarch64-linux-ohos "--sysroot=$ndk\sysroot" -O2 -fPIC -shared "-Wl,-soname,liblab.so" -Wall -Wextra -Werror "-Wl,-z,relro,-z,now" -o $lib "$cpp\lab.c" "-lace_napi.z" -lEGL -lGLESv2 -lnative_media_core -lnative_media_codecbase -lnative_media_venc -lnative_media_vdec
Confirm-MediaBuildStep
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
  Confirm-MediaBuildStep
  Copy-Item -LiteralPath "$project\entry\build\default\outputs\default\entry-default-unsigned.hap" -Destination "$Output\MediaLab.hap"
  Get-FileHash -LiteralPath "$Output\MediaLab.hap"
}finally{
  Pop-Location
  foreach($key in $names){[Environment]::SetEnvironmentVariable($key,$old[$key])}
}

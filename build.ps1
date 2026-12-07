$ErrorActionPreference = "Stop"

# ------------------------------------------------------------------
# 抖音平板版 全新构建脚本
# 产物: dist\DouyinPad-1.0.0.apk  (com.dypad.tablet)
# ------------------------------------------------------------------

$root = $PSScriptRoot
$sdk = Join-Path $root "tools\sdk"
$bt = Join-Path $sdk "build-tools"
$androidJar = Join-Path $sdk "platforms\android-35\android.jar"
$app = Join-Path $root "app"
$build = Join-Path $root "build"
$dist = Join-Path $root "dist"

$env:JAVA_HOME = "C:\Program Files\Java\jdk-21"
$javac = Join-Path $env:JAVA_HOME "bin\javac.exe"
$keytool = Join-Path $env:JAVA_HOME "bin\keytool.exe"

$webkitJar = Join-Path $root "tools\webkit-classes.jar"
$annotationJar = Join-Path $root "tools\annotation.jar"

foreach ($path in @($javac, $androidJar, $webkitJar, $annotationJar)) {
    if (-not (Test-Path $path)) { throw "missing build dependency: $path" }
}

# 找到解压后的 build-tools 目录
$btDir = Get-ChildItem $bt -Directory | Where-Object { Test-Path (Join-Path $_.FullName "aapt2.exe") } |
    Sort-Object Name -Descending | Select-Object -First 1
if ($null -eq $btDir) { throw "aapt2 not found under $bt" }
$bt = $btDir.FullName
Write-Host "build-tools: $bt"

New-Item -ItemType Directory -Force -Path $build, $dist | Out-Null
Remove-Item -Recurse -Force "$build\classes", "$build\dex", "$build\gen", "$build\res.zip",
    "$build\base.apk", "$build\with-dex.apk", "$build\aligned.apk" -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path "$build\gen" | Out-Null

Write-Host "==> aapt2 compile"
& "$bt\aapt2.exe" compile --dir "$app\res" -o "$build\res.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }

Write-Host "==> aapt2 link"
& "$bt\aapt2.exe" link -o "$build\base.apk" `
    -I $androidJar `
    --manifest "$app\AndroidManifest.xml" `
    -A "$app\assets" `
    --java "$build\gen" `
    --min-sdk-version 29 `
    --target-sdk-version 35 `
    --version-code 10 `
    --version-name "1.0.9" `
    "$build\res.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

Write-Host "==> javac"
$sources = @(Get-ChildItem "$app\java" -Recurse -Filter *.java | ForEach-Object { $_.FullName })
$sources += @(Get-ChildItem "$build\gen" -Recurse -Filter *.java | ForEach-Object { $_.FullName })
$classpath = "$androidJar;$webkitJar;$annotationJar"
& $javac -encoding UTF-8 -source 11 -target 11 -Xlint:-options -classpath $classpath `
    -d "$build\classes" $sources
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

Write-Host "==> d8"
New-Item -ItemType Directory -Force -Path "$build\dex" | Out-Null
$classes = Get-ChildItem "$build\classes" -Recurse -Filter *.class | ForEach-Object { $_.FullName }
& "$bt\d8.bat" --release --min-api 29 --lib $androidJar --output "$build\dex" $classes $webkitJar $annotationJar
if ($LASTEXITCODE -ne 0) { throw "d8 failed" }

Write-Host "==> package classes.dex"
python (Join-Path $root "tools\add_dex.py") "$build\base.apk" "$build\dex\classes.dex" "$build\with-dex.apk"
if ($LASTEXITCODE -ne 0) { throw "packaging failed" }

Write-Host "==> zipalign"
& "$bt\zipalign.exe" -f -p 4 "$build\with-dex.apk" "$build\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }

$keystore = Join-Path $root "tools\release.jks"
# 签名口令可由环境变量覆盖；默认值仅供本地自用构建，发布前请更换为自己的密钥
$storePass = if ($env:DYPAD_STORE_PASS) { $env:DYPAD_STORE_PASS } else { "dypad-2026-secret" }
$keyPass = if ($env:DYPAD_KEY_PASS) { $env:DYPAD_KEY_PASS } else { $storePass }
$alias = "dypad"
if (-not (Test-Path $keystore)) {
    Write-Host "==> generate new signing key"
    & $keytool -genkeypair -keystore $keystore -storepass $storePass -keypass $keyPass `
        -alias $alias -keyalg RSA -keysize 2048 -validity 10000 -noprompt `
        -dname "CN=DouyinPad, OU=Personal, O=TraeStudio, L=Beijing, ST=Beijing, C=CN"
    if ($LASTEXITCODE -ne 0) { throw "keytool failed" }
}

$outputApk = Join-Path $dist "DouyinPad-1.0.9.apk"
Write-Host "==> apksigner"
& "$bt\apksigner.bat" sign --ks $keystore --ks-key-alias $alias `
    --ks-pass "pass:$storePass" --key-pass "pass:$keyPass" `
    --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true `
    --out $outputApk "$build\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "apksigner failed" }

Write-Host "==> verify"
& "$bt\apksigner.bat" verify --print-certs $outputApk
if ($LASTEXITCODE -ne 0) { throw "apksigner verify failed" }

& "$bt\aapt2.exe" dump badging $outputApk | Select-Object -First 8

$hash = (Get-FileHash $outputApk -Algorithm SHA256).Hash
$size = (Get-Item $outputApk).Length
Write-Host ""
Write-Host "APK: $outputApk"
Write-Host "SIZE: $size bytes"
Write-Host "SHA256: $hash"

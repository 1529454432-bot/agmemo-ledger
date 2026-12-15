#Requires -Version 7.2
[CmdletBinding()]
param([switch]$InstallIfMissing)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).ProviderPath
$runtime=Join-Path $root 'runtime'
function Test-AgentMemoryRuntime([string]$Base){
  $required=[ordered]@{
    'model.onnx'='15b717c382bcb518ba457b93ea6850ede7f4f1cd8937454aa06972366cd19bcc'
    'vocab.txt'='45bbac6b341c319adc98a532532882e91a9cefc0329aa57bac9ae761c27b291c'
    'node_modules\onnxruntime-node\bin\napi-v6\win32\x64\onnxruntime.dll'='beb6e1edba0e74c132453fe4df113da2ea2b99ef8ea7dfc25696a872efd11c45'
    'node_modules\onnxruntime-node\bin\napi-v6\win32\x64\onnxruntime_binding.node'='8d9f996ff7dcc60c4899aa87aa7abe07d806f9c314882f44a001d0fd8a23d16f'
  }
  foreach($key in $required.Keys) {
    if ((Get-FileHash -LiteralPath (Join-Path $Base $key) -Algorithm SHA256).Hash -ne $required[$key]) {throw "Hash mismatch $key"}
  }
  foreach($name in @('onnxruntime-common','onnxruntime-node')){
    $file=Join-Path $Base "node_modules\$name\package.json"
    if ((Get-Content -LiteralPath $file -Raw -Encoding utf8 |ConvertFrom-Json).version -ne '1.31.1') {throw "Version mismatch $name"}
  }
  Write-Output 'Runtime file checks passed'
}
if (Test-Path -LiteralPath $runtime) {
  Test-AgentMemoryRuntime $runtime
  return
}
if (-not $InstallIfMissing){throw 'No runtime directory. Use -InstallIfMissing only for a new installation.'}
if (-not $IsWindows -or [Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString() -ne 'X64'){throw 'This bundle supports Windows x64 only.'}
function Save-AgentMemoryDownload([string]$Url,[string]$To,[string]$Digest){
  & curl.exe --proto '=https' --proto-redir '=https' --fail --silent --show-error --location --max-time 300 --retry 2 --output $To $Url
  if ($LASTEXITCODE -ne 0){throw 'Download failed'}
  if ($Digest.StartsWith('sha512-')) {
    $bytes=[Convert]::FromHexString((Get-FileHash -LiteralPath $To -Algorithm SHA512).Hash)
    if(('sha512-'+[Convert]::ToBase64String($bytes)) -cne $Digest){throw 'Package integrity mismatch'}
  } elseif ((Get-FileHash -LiteralPath $To -Algorithm SHA256).Hash -ne $Digest){throw 'Model hash mismatch'}
}
$work=Join-Path $root ('runtime-install-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
$to=Join-Path $work 'runtime'
$binding=Join-Path $to 'node_modules\onnxruntime-node'
$common=Join-Path $to 'node_modules\onnxruntime-common'
New-Item -ItemType Directory -Path $binding,$common |Out-Null
$hf='https://huggingface.co/Xenova/bge-small-zh-v1.5/resolve/75c43b069aac4d136ba6bc1122f995fedcfd2781'
Save-AgentMemoryDownload "$hf/onnx/model_quantized.onnx" (Join-Path $to 'model.onnx') '15b717c382bcb518ba457b93ea6850ede7f4f1cd8937454aa06972366cd19bcc'
Save-AgentMemoryDownload "$hf/vocab.txt" (Join-Path $to 'vocab.txt') '45bbac6b341c319adc98a532532882e91a9cefc0329aa57bac9ae761c27b291c'
$nodeTar=Join-Path $work 'ort-node.tgz'
$commonTar=Join-Path $work 'ort-common.tgz'
Save-AgentMemoryDownload 'https://registry.npmjs.org/onnxruntime-node/-/onnxruntime-node-1.31.1.tgz' $nodeTar 'sha512-ijnSghbDHVWaQ2nDPmVccPlCHI8kH1Mx1aJ4a/qzRP16bBcVs4E3EqZQKZCkhWnbqN1tuQWxagimFtDpbPYYQw=='
Save-AgentMemoryDownload 'https://registry.npmjs.org/onnxruntime-common/-/onnxruntime-common-1.31.1.tgz' $commonTar 'sha512-F+nnYNiQtmNJ95V6R/isBJqiVpdANCrsMEg1OaF+Bkbl3GAtzWLR7Ng17Ld0QtYtYJyotOHPJzOQn1Y6PLZjpg=='
& tar.exe -xzf $nodeTar -C $binding --strip-components 1 package/package.json package/dist/backend.js package/dist/binding.js package/dist/index.js package/dist/version.js package/bin/napi-v6/win32/x64/onnxruntime.dll package/bin/napi-v6/win32/x64/onnxruntime_binding.node
if ($LASTEXITCODE -ne 0){throw 'Node runtime extraction failed'}
& tar.exe -xzf $commonTar -C $common --strip-components 1 package/package.json package/dist/cjs
if ($LASTEXITCODE -ne 0){throw 'Common runtime extraction failed'}
Test-AgentMemoryRuntime $to
if((Resolve-Path -LiteralPath $to).ProviderPath -ne $to -or (Split-Path $work -Parent) -ne $root -or (Get-Item -LiteralPath $work).LinkType -or (Get-Item -LiteralPath $to).LinkType -or (Test-Path -LiteralPath $runtime)){throw 'Unexpected installation path'}
Move-Item -LiteralPath $to -Destination $runtime
Remove-Item -LiteralPath $nodeTar,$commonTar
Remove-Item -LiteralPath $work

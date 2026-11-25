param([Parameter(Mandatory = $true)][string]$ImagePath)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$convertTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetGenericArguments().Count -eq 1 -and
    $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
function Wait-Operation($operation, [Type]$resultType) {
    $task = $convertTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
    $task.GetAwaiter().GetResult()
}
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (-not $engine) { throw 'OCR_LANGUAGE_UNAVAILABLE' }
$file = Wait-Operation ([Windows.Storage.StorageFile]::GetFileFromPathAsync($ImagePath)) ([Windows.Storage.StorageFile])
$stream = Wait-Operation ($file.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType,Windows.Storage.Streams,ContentType=WindowsRuntime])
try {
    $decoder = Wait-Operation ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $width = $decoder.PixelWidth
    $height = $decoder.PixelHeight
    if ($width * [long]$height -gt 40000000) { throw 'IMAGE_TOO_LARGE' }
    $transform = New-Object Windows.Graphics.Imaging.BitmapTransform
    $ratio = [Math]::Min(1, [Windows.Media.Ocr.OcrEngine]::MaxImageDimension / [double]([Math]::Max($width,$height)))
    $transform.ScaledWidth = [uint32][Math]::Max(1, [Math]::Floor($width * $ratio))
    $transform.ScaledHeight = [uint32][Math]::Max(1, [Math]::Floor($height * $ratio))
    $operation = $decoder.GetSoftwareBitmapAsync('Bgra8','Ignore',$transform,'RespectExifOrientation','DoNotColorManage')
    $bitmap = Wait-Operation $operation ([Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime])
    try {
        $result = Wait-Operation ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime])
        [Console]::Write(($result.Lines | ForEach-Object Text) -join [Environment]::NewLine)
    } finally { $bitmap.Dispose() }
} finally { $stream.Dispose() }

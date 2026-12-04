param(
  [int]$Port = 8080
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$envFile = Join-Path $root ".env"
$logoPath = Join-Path $root "backend\assets\heosl-logo.png"

# Parse .env key=value pairs
$envMap = @{}
if (Test-Path $envFile) {
  Get-Content $envFile | ForEach-Object {
    $line = $_.Trim()
    if ($line -and -not $line.StartsWith("#") -and $line.Contains("=")) {
      $idx = $line.IndexOf("=")
      $k = $line.Substring(0, $idx).Trim()
      $v = $line.Substring($idx + 1).Trim().Trim('"').Trim("'")
      $envMap[$k] = $v
    }
  }
}

$smtpHost     = if ($envMap["SMTP_HOST"]) { $envMap["SMTP_HOST"] } else { "smtp.gmail.com" }
$smtpPort     = if ($envMap["SMTP_PORT"]) { [int]$envMap["SMTP_PORT"] } else { 587 }
$smtpUser     = $envMap["SMTP_USER"]
$smtpPass     = ($envMap["SMTP_PASS"] -replace '\s+', '')
$smtpFromName = if ($envMap["SMTP_FROM_NAME"]) { $envMap["SMTP_FROM_NAME"] } else { "HERITAGE (HEOSL) File Share" }
$smtpFromAddr = if ($envMap["SMTP_FROM_EMAIL"]) { $envMap["SMTP_FROM_EMAIL"] } else { $smtpUser }

function Send-RealSmtpEmail {
  param(
    [string]$To,
    [string]$Subject,
    [string]$HtmlBody,
    [string]$TextBody
  )

  if (-not $smtpUser -or -not $smtpPass) {
    throw "SMTP_USER or SMTP_PASS is missing in .env"
  }

  $msg = New-Object System.Net.Mail.MailMessage
  $msg.From = New-Object System.Net.Mail.MailAddress($smtpFromAddr, $smtpFromName, [System.Text.Encoding]::UTF8)
  $msg.To.Add($To)
  $msg.Subject = $Subject
  $msg.SubjectEncoding = [System.Text.Encoding]::UTF8

  # Plain-text fallback view
  $plainView = [System.Net.Mail.AlternateView]::CreateAlternateViewFromString($TextBody, [System.Text.Encoding]::UTF8, "text/plain")
  $msg.AlternateViews.Add($plainView)

  # Branded HTML view with inline CID HEOSL logo
  $htmlView = [System.Net.Mail.AlternateView]::CreateAlternateViewFromString($HtmlBody, [System.Text.Encoding]::UTF8, "text/html")
  if (Test-Path $logoPath) {
    $logoRes = New-Object System.Net.Mail.LinkedResource($logoPath, "image/png")
    $logoRes.ContentId = "heosl-logo@heritage"
    $logoRes.TransferEncoding = [System.Net.Mime.TransferEncoding]::Base64
    $htmlView.LinkedResources.Add($logoRes)
  }
  $msg.AlternateViews.Add($htmlView)

  $client = New-Object System.Net.Mail.SmtpClient($smtpHost, $smtpPort)
  $client.EnableSsl = $true
  $client.UseDefaultCredentials = $false
  $client.Credentials = New-Object System.Net.NetworkCredential($smtpUser, $smtpPass)
  $client.Timeout = 20000

  try {
    $client.Send($msg)
  } finally {
    $msg.Dispose()
    $client.Dispose()
  }
}

$mimeTypes = @{
  ".html" = "text/html; charset=utf-8"
  ".png"  = "image/png"
  ".jpg"  = "image/jpeg"
  ".svg"  = "image/svg+xml"
  ".css"  = "text/css"
  ".js"   = "application/javascript"
  ".ico"  = "image/x-icon"
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Start()
Write-Output "HEOSL Local Server listening at http://localhost:$Port/ (Live SMTP: $smtpHost via $smtpFromAddr)"

try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $req = $ctx.Request
    $res = $ctx.Response
    $reqPath = $req.Url.LocalPath

    try {
      if ($req.HttpMethod -eq "POST" -and $reqPath -eq "/api/local-mail/send") {
        $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
        $bodyText = $reader.ReadToEnd()
        $reader.Close()
        $payload = $bodyText | ConvertFrom-Json

        $results = @()
        $messages = if ($payload.messages) { $payload.messages } else { @($payload) }

        foreach ($m in $messages) {
          try {
            Send-RealSmtpEmail -To $m.to -Subject $m.subject -HtmlBody $m.html -TextBody $m.text
            Write-Output "[SMTP OK] To=$($m.to) Subject=$($m.subject)"
            $results += @{ to = $m.to; subject = $m.subject; ok = $true }
          } catch {
            $errMsg = $_.Exception.Message
            if ($_.Exception.InnerException) { $errMsg += " | " + $_.Exception.InnerException.Message }
            Write-Output "[SMTP ERR] To=$($m.to) Error=$errMsg"
            $results += @{ to = $m.to; subject = $m.subject; ok = $false; error = $errMsg }
          }
        }

        $allOk = ($results | Where-Object { -not $_.ok }).Count -eq 0
        $json = @{ ok = $allOk; results = $results } | ConvertTo-Json -Depth 5 -Compress
        $outBytes = [System.Text.Encoding]::UTF8.GetBytes($json)
        $res.StatusCode = if ($allOk) { 200 } else { 207 }
        $res.ContentType = "application/json; charset=utf-8"
        $res.ContentLength64 = $outBytes.Length
        $res.OutputStream.Write($outBytes, 0, $outBytes.Length)
      } else {
        if ($reqPath -eq "/" -or $reqPath -eq "" -or $reqPath.StartsWith("/d/")) {
          $reqPath = "/preview.html"
        }
        $rel = $reqPath.TrimStart("/").Replace("/", "\")
        $full = [System.IO.Path]::GetFullPath((Join-Path $root $rel))
        if ($full.StartsWith($root) -and (Test-Path $full -PathType Leaf)) {
          $ext = [System.IO.Path]::GetExtension($full).ToLower()
          $res.ContentType = if ($mimeTypes.ContainsKey($ext)) { $mimeTypes[$ext] } else { "application/octet-stream" }
          $res.Headers.Add("Cache-Control", "no-store")
          $bytes = [System.IO.File]::ReadAllBytes($full)
          $res.ContentLength64 = $bytes.Length
          $res.OutputStream.Write($bytes, 0, $bytes.Length)
        } else {
          $res.StatusCode = 404
        }
      }
    } catch {
      $errJson = @{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress
      $errBytes = [System.Text.Encoding]::UTF8.GetBytes($errJson)
      $res.StatusCode = 500
      $res.ContentType = "application/json; charset=utf-8"
      $res.ContentLength64 = $errBytes.Length
      $res.OutputStream.Write($errBytes, 0, $errBytes.Length)
    } finally {
      $res.OutputStream.Close()
    }
  }
} finally {
  $listener.Stop()
}

param(
    [int]$Port = 8068,
    [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$PublicDir = Join-Path $PSScriptRoot "public"
$ConfigIniPath = Join-Path $PSScriptRoot "config.ini"

$MimeTypes = @{
    ".html" = "text/html; charset=utf-8"
    ".css"  = "text/css; charset=utf-8"
    ".js"   = "application/javascript; charset=utf-8"
    ".json" = "application/json; charset=utf-8"
    ".svg"  = "image/svg+xml"
    ".png"  = "image/png"
    ".ico"  = "image/x-icon"
}

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
try {
    $Listener.Start()
} catch {
    Write-Host "ERROR: No se pudo iniciar el servidor en http://127.0.0.1:$Port/ : $_" -ForegroundColor Red
    exit 1
}

$Url = "http://127.0.0.1:$Port/"
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  FastERP - Interfaz 100% Teclado (Odoo & FacturaScripts)" -ForegroundColor Cyan
Write-Host "  URL: $Url" -ForegroundColor Green
Write-Host "  Proxy Odoo JSON-RPC:  ${Url}api/odoo/jsonrpc" -ForegroundColor Gray
Write-Host "  Proxy Odoo JSON-2:    ${Url}api/odoo/json2" -ForegroundColor Gray
Write-Host "  Proxy FacturaScripts: ${Url}api/facturascripts/request" -ForegroundColor Gray
Write-Host "  Pulsa Ctrl+C para detener el servidor." -ForegroundColor Yellow
Write-Host "==========================================================" -ForegroundColor Cyan

if (-not $NoBrowser) {
    Start-Process $Url
}

function Write-HttpResponse {
    param(
        $Stream,
        [int]$StatusCode,
        [string]$StatusText,
        [string]$ContentType,
        [byte[]]$BodyBytes
    )
    $Header = "HTTP/1.1 $StatusCode $StatusText`r`n" +
              "Content-Type: $ContentType`r`n" +
              "Content-Length: $($BodyBytes.Length)`r`n" +
              "Cache-Control: no-cache`r`n" +
              "Connection: close`r`n`r`n"
    $HeaderBytes = [System.Text.Encoding]::ASCII.GetBytes($Header)
    $Stream.Write($HeaderBytes, 0, $HeaderBytes.Length)
    if ($BodyBytes.Length -gt 0) {
        $Stream.Write($BodyBytes, 0, $BodyBytes.Length)
    }
    $Stream.Flush()
}

function Invoke-HttpForward {
    param(
        [string]$TargetUrl,
        [string]$Method = "POST",
        [string]$BodyText = "",
        [string]$ContentType = "application/json; charset=utf-8",
        [hashtable]$ExtraHeaders = @{}
    )
    $WebReq = [System.Net.HttpWebRequest]::Create($TargetUrl)
    $WebReq.Method = $Method
    $WebReq.Timeout = 25000
    foreach ($k in $ExtraHeaders.Keys) {
        $WebReq.Headers.Add($k, $ExtraHeaders[$k])
    }
    if ($Method -in @("POST", "PUT", "PATCH")) {
        $WebReq.ContentType = $ContentType
        $PostBytes = [System.Text.Encoding]::UTF8.GetBytes($BodyText)
        $WebReq.ContentLength = $PostBytes.Length
        $ReqStream = $WebReq.GetRequestStream()
        $ReqStream.Write($PostBytes, 0, $PostBytes.Length)
        $ReqStream.Close()
    }

    try {
        $WebResp = $WebReq.GetResponse()
        $RespReader = New-Object System.IO.StreamReader($WebResp.GetResponseStream(), [System.Text.Encoding]::UTF8)
        $RespText = $RespReader.ReadToEnd()
        $RespReader.Close()
        $StatusCode = [int]$WebResp.StatusCode
        $WebResp.Close()
        return @{ Status = $StatusCode; Body = $RespText }
    } catch [System.Net.WebException] {
        $ErrStatus = 502
        $ErrText = ""
        if ($_.Exception.Response) {
            try {
                $ErrStatus = [int]$_.Exception.Response.StatusCode
                $ErrReader = New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream(), [System.Text.Encoding]::UTF8)
                $ErrText = $ErrReader.ReadToEnd()
                $ErrReader.Close()
            } catch {}
        }
        if ([string]::IsNullOrWhiteSpace($ErrText)) {
            $ErrText = (@{ error = @{ message = "Error conectando con ($TargetUrl): $($_.Exception.Message)" } } | ConvertTo-Json -Compress)
        }
        return @{ Status = $ErrStatus; Body = $ErrText }
    }
}

function Invoke-OdooForward {
    param(
        [string]$TargetUrl,
        [string]$JsonBody,
        [hashtable]$ExtraHeaders = @{}
    )
    return Invoke-HttpForward -TargetUrl $TargetUrl -Method "POST" -BodyText $JsonBody -ContentType "application/json; charset=utf-8" -ExtraHeaders $ExtraHeaders
}

function Read-HttpRequest {
    param($Stream)
    $Buffer = New-Object System.Collections.Generic.List[byte]
    $Chunk = New-Object byte[] 4096
    $HeaderEnd = -1

    while ($HeaderEnd -lt 0) {
        $Read = $Stream.Read($Chunk, 0, $Chunk.Length)
        if ($Read -le 0) { return $null }
        for ($i = 0; $i -lt $Read; $i++) { $Buffer.Add($Chunk[$i]) }
        $Arr = $Buffer.ToArray()
        for ($i = 0; $i -le $Arr.Length - 4; $i++) {
            if ($Arr[$i] -eq 13 -and $Arr[$i+1] -eq 10 -and $Arr[$i+2] -eq 13 -and $Arr[$i+3] -eq 10) {
                $HeaderEnd = $i
                break
            }
        }
        if ($Buffer.Count -gt 131072) { break }
    }
    if ($HeaderEnd -lt 0) { return $null }

    $AllBytes = $Buffer.ToArray()
    $HeaderText = [System.Text.Encoding]::ASCII.GetString($AllBytes, 0, $HeaderEnd)
    $Lines = $HeaderText -split "`r`n"
    $ReqParts = $Lines[0] -split " "
    $Method = $ReqParts[0]
    $RawUrl = if ($ReqParts.Length -gt 1) { $ReqParts[1] } else { "/" }
    $Path = ($RawUrl -split "\?")[0]

    $Headers = @{}
    for ($i = 1; $i -lt $Lines.Length; $i++) {
        $Idx = $Lines[$i].IndexOf(":")
        if ($Idx -gt 0) {
            $k = $Lines[$i].Substring(0, $Idx).Trim().ToLower()
            $v = $Lines[$i].Substring($Idx + 1).Trim()
            $Headers[$k] = $v
        }
    }

    $ContentLength = if ($Headers.ContainsKey("content-length")) { [int]$Headers["content-length"] } else { 0 }
    $BodyStart = $HeaderEnd + 4
    $BodyList = New-Object System.Collections.Generic.List[byte]
    for ($i = $BodyStart; $i -lt $AllBytes.Length; $i++) { $BodyList.Add($AllBytes[$i]) }

    while ($BodyList.Count -lt $ContentLength) {
        $Remaining = $ContentLength - $BodyList.Count
        $ToRead = [Math]::Min($Chunk.Length, $Remaining)
        $Read = $Stream.Read($Chunk, 0, $ToRead)
        if ($Read -le 0) { break }
        for ($i = 0; $i -lt $Read; $i++) { $BodyList.Add($Chunk[$i]) }
    }

    $BodyText = if ($BodyList.Count -gt 0) { [System.Text.Encoding]::UTF8.GetString($BodyList.ToArray()) } else { "" }
    return @{ Method = $Method; Path = $Path; Headers = $Headers; Body = $BodyText }
}

try {
    while ($true) {
        if (-not $Listener.Pending()) {
            Start-Sleep -Milliseconds 15
            continue
        }
        $Client = $Listener.AcceptTcpClient()
        try {
            $Client.ReceiveTimeout = 10000
            $Client.SendTimeout = 20000
            $Stream = $Client.GetStream()
            $Req = Read-HttpRequest $Stream
            if ($null -eq $Req) { continue }

            $Path = $Req.Path

            if ($Path -eq "/api/health") {
                $Bytes = [System.Text.Encoding]::UTF8.GetBytes('{"ok":true,"runtime":"powershell-tcp","odoo19":true,"facturascripts":true}')
                Write-HttpResponse $Stream 200 "OK" "application/json; charset=utf-8" $Bytes
                continue
            }

            if ($Path -eq "/api/config/ini" -and $Req.Method -eq "GET") {
                try {
                    $Exists = Test-Path $ConfigIniPath -PathType Leaf
                    $IniText = if ($Exists) { [System.IO.File]::ReadAllText($ConfigIniPath, [System.Text.Encoding]::UTF8) } else { "" }
                    $OutJson = (@{ exists = [bool]$Exists; path = $ConfigIniPath; content = $IniText } | ConvertTo-Json -Compress)
                    Write-HttpResponse $Stream 200 "OK" "application/json; charset=utf-8" ([System.Text.Encoding]::UTF8.GetBytes($OutJson))
                } catch {
                    $ErrJson = (@{ error = @{ message = "Error leyendo config.ini: $($_.Exception.Message)" } } | ConvertTo-Json -Compress)
                    Write-HttpResponse $Stream 500 "Internal Server Error" "application/json; charset=utf-8" ([System.Text.Encoding]::UTF8.GetBytes($ErrJson))
                }
                continue
            }

            if ($Path -eq "/api/config/ini" -and $Req.Method -eq "POST") {
                try {
                    $Payload = $Req.Body | ConvertFrom-Json
                    $IniContent = if ($null -ne $Payload.content) { [string]$Payload.content } else { "" }
                    $Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
                    [System.IO.File]::WriteAllText($ConfigIniPath, $IniContent, $Utf8NoBom)
                    $OutJson = (@{ ok = $true; path = $ConfigIniPath } | ConvertTo-Json -Compress)
                    Write-HttpResponse $Stream 200 "OK" "application/json; charset=utf-8" ([System.Text.Encoding]::UTF8.GetBytes($OutJson))
                } catch {
                    $ErrJson = (@{ error = @{ message = "Error guardando config.ini: $($_.Exception.Message)" } } | ConvertTo-Json -Compress)
                    Write-HttpResponse $Stream 500 "Internal Server Error" "application/json; charset=utf-8" ([System.Text.Encoding]::UTF8.GetBytes($ErrJson))
                }
                continue
            }

            if ($Path -eq "/api/odoo/jsonrpc" -and $Req.Method -eq "POST") {
                try {
                    $Payload = $Req.Body | ConvertFrom-Json
                    $OdooUrl = ($Payload.odooUrl -as [string]).TrimEnd("/")
                    if ([string]::IsNullOrWhiteSpace($OdooUrl)) {
                        $ErrBytes = [System.Text.Encoding]::UTF8.GetBytes('{"error":{"message":"Falta odooUrl"}}')
                        Write-HttpResponse $Stream 400 "Bad Request" "application/json; charset=utf-8" $ErrBytes
                        continue
                    }

                    $RpcBodyObj = @{
                        jsonrpc = "2.0"
                        method  = "call"
                        params  = $Payload.params
                        id      = if ($Payload.id) { $Payload.id } else { [int](Get-Random -Maximum 999999) }
                    }
                    $RpcJson = $RpcBodyObj | ConvertTo-Json -Depth 20 -Compress
                    $Result = Invoke-OdooForward -TargetUrl "$OdooUrl/jsonrpc" -JsonBody $RpcJson
                    $RespBytes = [System.Text.Encoding]::UTF8.GetBytes($Result.Body)
                    Write-HttpResponse $Stream $Result.Status "OK" "application/json; charset=utf-8" $RespBytes
                } catch {
                    $SafeErr = (@{ error = @{ message = "Error proxy JSON-RPC: $($_.Exception.Message)" } } | ConvertTo-Json -Compress)
                    $ErrBytes = [System.Text.Encoding]::UTF8.GetBytes($SafeErr)
                    Write-HttpResponse $Stream 502 "Bad Gateway" "application/json; charset=utf-8" $ErrBytes
                }
                continue
            }

            # Proxy nativo para API JSON-2 de Odoo 19 (/json/2/<model>/<method>)
            if ($Path -eq "/api/odoo/json2" -and $Req.Method -eq "POST") {
                try {
                    $Payload = $Req.Body | ConvertFrom-Json
                    $OdooUrl = ($Payload.odooUrl -as [string]).TrimEnd("/")
                    $Model = ($Payload.model -as [string]).Trim()
                    $Method = ($Payload.method -as [string]).Trim()
                    $Db = ($Payload.db -as [string]).Trim()
                    $ApiKey = ($Payload.apiKey -as [string]).Trim()

                    if ([string]::IsNullOrWhiteSpace($OdooUrl) -or [string]::IsNullOrWhiteSpace($Model) -or [string]::IsNullOrWhiteSpace($Method)) {
                        $ErrBytes = [System.Text.Encoding]::UTF8.GetBytes('{"message":"Faltan parametros odooUrl, model o method"}')
                        Write-HttpResponse $Stream 400 "Bad Request" "application/json; charset=utf-8" $ErrBytes
                        continue
                    }

                    $Extra = @{ "Authorization" = "bearer $ApiKey" }
                    if (-not [string]::IsNullOrWhiteSpace($Db)) {
                        $Extra["X-Odoo-Database"] = $Db
                    }
                    $BodyJson = if ($null -ne $Payload.body) { ($Payload.body | ConvertTo-Json -Depth 20 -Compress) } else { "{}" }
                    $Result = Invoke-OdooForward -TargetUrl "$OdooUrl/json/2/$Model/$Method" -JsonBody $BodyJson -ExtraHeaders $Extra
                    $RespBytes = [System.Text.Encoding]::UTF8.GetBytes($Result.Body)
                    Write-HttpResponse $Stream $Result.Status "OK" "application/json; charset=utf-8" $RespBytes
                } catch {
                    $SafeErr = (@{ message = "Error proxy Odoo 19 JSON-2: $($_.Exception.Message)" } | ConvertTo-Json -Compress)
                    $ErrBytes = [System.Text.Encoding]::UTF8.GetBytes($SafeErr)
                    Write-HttpResponse $Stream 502 "Bad Gateway" "application/json; charset=utf-8" $ErrBytes
                }
                continue
            }

            # Proxy nativo para API REST v3 de FacturaScripts (/api/3/<endpoint>)
            if ($Path -eq "/api/facturascripts/request" -and $Req.Method -eq "POST") {
                try {
                    $Payload = $Req.Body | ConvertFrom-Json
                    $FsUrl = (($Payload.fsUrl -as [string]) + "").Trim().TrimEnd("/")
                    if ($FsUrl.EndsWith("/api/3")) { $FsUrl = $FsUrl.Substring(0, $FsUrl.Length - 6).TrimEnd("/") }
                    $Endpoint = (($Payload.endpoint -as [string]) + "").Trim().TrimStart("/")
                    $HttpMethod = if ($Payload.method) { ($Payload.method -as [string]).Trim().ToUpper() } else { "GET" }
                    $ApiKey = if ($Payload.apiKey) { ($Payload.apiKey -as [string]).Trim() } else { "" }

                    if ([string]::IsNullOrWhiteSpace($FsUrl) -or [string]::IsNullOrWhiteSpace($Endpoint)) {
                        $ErrBytes = [System.Text.Encoding]::UTF8.GetBytes('{"error":{"message":"Faltan parametros fsUrl o endpoint"}}')
                        Write-HttpResponse $Stream 400 "Bad Request" "application/json; charset=utf-8" $ErrBytes
                        continue
                    }

                    $TargetUrl = "$FsUrl/api/3/$Endpoint"
                    if ($null -ne $Payload.query) {
                        $QParts = New-Object System.Collections.Generic.List[string]
                        foreach ($prop in $Payload.query.PSObject.Properties) {
                            if ($null -eq $prop.Value) { continue }
                            $valStr = if ($prop.Value -is [string] -or $prop.Value -is [ValueType]) {
                                [string]$prop.Value
                            } else {
                                $prop.Value | ConvertTo-Json -Depth 20 -Compress
                            }
                            $QParts.Add("$([Uri]::EscapeDataString($prop.Name))=$([Uri]::EscapeDataString($valStr))")
                        }
                        if ($QParts.Count -gt 0) {
                            $TargetUrl = $TargetUrl + "?" + ($QParts -join "&")
                        }
                    }

                    $FormEncoded = ""
                    if ($HttpMethod -in @("POST", "PUT", "PATCH") -and $null -ne $Payload.form) {
                        $FParts = New-Object System.Collections.Generic.List[string]
                        foreach ($prop in $Payload.form.PSObject.Properties) {
                            if ($null -eq $prop.Value) { continue }
                            $valStr = if ($prop.Value -is [bool]) {
                                if ($prop.Value) { "1" } else { "0" }
                            } elseif ($prop.Value -is [string] -or $prop.Value -is [ValueType]) {
                                [string]$prop.Value
                            } else {
                                $prop.Value | ConvertTo-Json -Depth 20 -Compress
                            }
                            $FParts.Add("$([Uri]::EscapeDataString($prop.Name))=$([Uri]::EscapeDataString($valStr))")
                        }
                        $FormEncoded = $FParts -join "&"
                    }

                    $Extra = @{ "Token" = $ApiKey; "Accept" = "application/json" }
                    $Result = Invoke-HttpForward -TargetUrl $TargetUrl -Method $HttpMethod -BodyText $FormEncoded -ContentType "application/x-www-form-urlencoded; charset=utf-8" -ExtraHeaders $Extra
                    $RespBytes = [System.Text.Encoding]::UTF8.GetBytes($Result.Body)
                    Write-HttpResponse $Stream $Result.Status "OK" "application/json; charset=utf-8" $RespBytes
                } catch {
                    $SafeErr = (@{ error = @{ message = "Error proxy FacturaScripts: $($_.Exception.Message)" } } | ConvertTo-Json -Compress)
                    $ErrBytes = [System.Text.Encoding]::UTF8.GetBytes($SafeErr)
                    Write-HttpResponse $Stream 502 "Bad Gateway" "application/json; charset=utf-8" $ErrBytes
                }
                continue
            }

            # Proxy de exportación PDF binario desde FacturaScripts (/api/3/exportar*Cliente/{id})
            if ($Path -eq "/api/facturascripts/export" -and $Req.Method -eq "POST") {
                try {
                    $Payload = $Req.Body | ConvertFrom-Json
                    $FsUrl = (($Payload.fsUrl -as [string]) + "").Trim().TrimEnd("/")
                    if ($FsUrl.EndsWith("/api/3")) { $FsUrl = $FsUrl.Substring(0, $FsUrl.Length - 6).TrimEnd("/") }
                    $Endpoint = (($Payload.endpoint -as [string]) + "").Trim().TrimStart("/")
                    $ApiKey = if ($Payload.apiKey) { ($Payload.apiKey -as [string]).Trim() } else { "" }

                    if ([string]::IsNullOrWhiteSpace($FsUrl) -or [string]::IsNullOrWhiteSpace($Endpoint)) {
                        $ErrBytes = [System.Text.Encoding]::UTF8.GetBytes('{"error":{"message":"Faltan parametros fsUrl o endpoint"}}')
                        Write-HttpResponse $Stream 400 "Bad Request" "application/json; charset=utf-8" $ErrBytes
                        continue
                    }

                    $TargetUrl = "$FsUrl/api/3/$Endpoint"
                    if ($null -ne $Payload.query) {
                        $QParts = New-Object System.Collections.Generic.List[string]
                        foreach ($prop in $Payload.query.PSObject.Properties) {
                            if ($null -eq $prop.Value) { continue }
                            $valStr = if ($prop.Value -is [string] -or $prop.Value -is [ValueType]) { [string]$prop.Value } else { $prop.Value | ConvertTo-Json -Depth 20 -Compress }
                            $QParts.Add("$([Uri]::EscapeDataString($prop.Name))=$([Uri]::EscapeDataString($valStr))")
                        }
                        if ($QParts.Count -gt 0) {
                            $TargetUrl = $TargetUrl + "?" + ($QParts -join "&")
                        }
                    }

                    $WebReq = [System.Net.HttpWebRequest]::Create($TargetUrl)
                    $WebReq.Method = "GET"
                    $WebReq.Timeout = 25000
                    $WebReq.Headers.Add("Token", $ApiKey)

                    try {
                        $WebResp = $WebReq.GetResponse()
                        $RespStream = $WebResp.GetResponseStream()
                        $Mem = New-Object System.IO.MemoryStream
                        $RespStream.CopyTo($Mem)
                        $RespStream.Close()
                        $Ct = if ($WebResp.ContentType) { $WebResp.ContentType } else { "application/pdf" }
                        $WebResp.Close()
                        $OutJson = (@{ contentType = $Ct; base64 = [Convert]::ToBase64String($Mem.ToArray()) } | ConvertTo-Json -Compress)
                        $Mem.Dispose()
                        $OutBytes = [System.Text.Encoding]::UTF8.GetBytes($OutJson)
                        Write-HttpResponse $Stream 200 "OK" "application/json; charset=utf-8" $OutBytes
                    } catch [System.Net.WebException] {
                        $ErrStatus = 502
                        $ErrText = ""
                        if ($_.Exception.Response) {
                            try {
                                $ErrStatus = [int]$_.Exception.Response.StatusCode
                                $ErrReader = New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream(), [System.Text.Encoding]::UTF8)
                                $ErrText = $ErrReader.ReadToEnd()
                                $ErrReader.Close()
                            } catch {}
                        }
                        if ([string]::IsNullOrWhiteSpace($ErrText)) {
                            $ErrText = (@{ error = @{ message = "Error descargando PDF ($TargetUrl): $($_.Exception.Message)" } } | ConvertTo-Json -Compress)
                        }
                        Write-HttpResponse $Stream $ErrStatus "Error" "application/json; charset=utf-8" ([System.Text.Encoding]::UTF8.GetBytes($ErrText))
                    }
                } catch {
                    $SafeErr = (@{ error = @{ message = "Error proxy export FacturaScripts: $($_.Exception.Message)" } } | ConvertTo-Json -Compress)
                    Write-HttpResponse $Stream 502 "Bad Gateway" "application/json; charset=utf-8" ([System.Text.Encoding]::UTF8.GetBytes($SafeErr))
                }
                continue
            }

            # Archivos estáticos
            if ($Path -eq "/") { $RelPath = "index.html" }
            else { $RelPath = [Uri]::UnescapeDataString($Path.TrimStart("/")).Replace("/", "\") }

            $FilePath = Join-Path $PublicDir $RelPath
            $FullPublic = [System.IO.Path]::GetFullPath($PublicDir)
            $FullTarget = [System.IO.Path]::GetFullPath($FilePath)

            if (-not $FullTarget.StartsWith($FullPublic) -or -not (Test-Path $FullTarget -PathType Leaf)) {
                $NotFound = [System.Text.Encoding]::UTF8.GetBytes("404 Not Found")
                Write-HttpResponse $Stream 404 "Not Found" "text/plain; charset=utf-8" $NotFound
                continue
            }

            $Ext = [System.IO.Path]::GetExtension($FullTarget).ToLower()
            $Mime = if ($MimeTypes.ContainsKey($Ext)) { $MimeTypes[$Ext] } else { "application/octet-stream" }
            $FileBytes = [System.IO.File]::ReadAllBytes($FullTarget)
            Write-HttpResponse $Stream 200 "OK" $Mime $FileBytes
        } catch {
            # Ignorar desconexiones abruptas del navegador
        } finally {
            $Client.Close()
        }
    }
} finally {
    $Listener.Stop()
}

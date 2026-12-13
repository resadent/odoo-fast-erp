using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace OdooFastErp
{
    internal static class Program
    {
        private static string _publicDir;
        private static readonly Dictionary<string, string> MimeTypes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            { ".html", "text/html; charset=utf-8" },
            { ".css",  "text/css; charset=utf-8" },
            { ".js",   "application/javascript; charset=utf-8" },
            { ".json", "application/json; charset=utf-8" },
            { ".svg",  "image/svg+xml" },
            { ".png",  "image/png" },
            { ".ico",  "image/x-icon" }
        };

        private static void Main(string[] args)
        {
            int port = 8068;
            bool noBrowser = false;

            for (int i = 0; i < args.Length; i++)
            {
                if (args[i].Equals("--port", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
                {
                    int parsed;
                    if (int.TryParse(args[i + 1], out parsed)) port = parsed;
                    i++;
                }
                else if (args[i].Equals("--no-browser", StringComparison.OrdinalIgnoreCase))
                {
                    noBrowser = true;
                }
            }

            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            _publicDir = Path.GetFullPath(Path.Combine(baseDir, "public"));

            ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | SecurityProtocolType.Tls12;
            ServicePointManager.DefaultConnectionLimit = 64;
            ServicePointManager.Expect100Continue = false;

            var listener = new TcpListener(IPAddress.Loopback, port);
            listener.Start(128);

            string url = "http://127.0.0.1:" + port + "/";
            Console.WriteLine("==========================================================");
            Console.WriteLine("  FastERP - Servidor Nativo C# Multihilo (Odoo & FacturaScripts)");
            Console.WriteLine("  URL: " + url);
            Console.WriteLine("  Proxy Odoo JSON-RPC:  " + url + "api/odoo/jsonrpc");
            Console.WriteLine("  Proxy Odoo JSON-2:    " + url + "api/odoo/json2");
            Console.WriteLine("  Proxy FacturaScripts: " + url + "api/facturascripts/request");
            Console.WriteLine("  Pulsa Ctrl+C para detener.");
            Console.WriteLine("==========================================================");

            if (!noBrowser)
            {
                try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); } catch { }
            }

            while (true)
            {
                try
                {
                    TcpClient client = listener.AcceptTcpClient();
                    client.NoDelay = true;
                    ThreadPool.QueueUserWorkItem(HandleClient, client);
                }
                catch (SocketException)
                {
                    break;
                }
                catch { }
            }
        }

        private static void HandleClient(object state)
        {
            var client = (TcpClient)state;
            try
            {
                client.ReceiveTimeout = 15000;
                client.SendTimeout = 25000;
                using (NetworkStream stream = client.GetStream())
                {
                    HttpRequestData req = ReadRequest(stream);
                    if (req == null) return;

                    if (req.Path == "/api/health")
                    {
                        WriteResponse(stream, 200, "OK", "application/json; charset=utf-8",
                            Encoding.UTF8.GetBytes("{\"ok\":true,\"runtime\":\"csharp-multithreaded\",\"odoo19\":true,\"facturascripts\":true}"));
                        return;
                    }

                    if (req.Path == "/api/odoo/jsonrpc" && req.Method == "POST")
                    {
                        HandleJsonRpcProxy(stream, req.Body);
                        return;
                    }

                    if (req.Path == "/api/odoo/json2" && req.Method == "POST")
                    {
                        HandleJson2Proxy(stream, req.Body);
                        return;
                    }

                    if (req.Path == "/api/facturascripts/request" && req.Method == "POST")
                    {
                        HandleFacturaScriptsProxy(stream, req.Body);
                        return;
                    }

                    if (req.Path == "/api/facturascripts/export" && req.Method == "POST")
                    {
                        HandleFacturaScriptsExportProxy(stream, req.Body);
                        return;
                    }

                    ServeStaticFile(stream, req.Path);
                }
            }
            catch { }
            finally
            {
                try { client.Close(); } catch { }
            }
        }

        private static void HandleJsonRpcProxy(NetworkStream stream, string body)
        {
            var serializer = new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };
            try
            {
                var payload = serializer.Deserialize<Dictionary<string, object>>(body);
                string odooUrl = payload != null && payload.ContainsKey("odooUrl")
                    ? Convert.ToString(payload["odooUrl"]).TrimEnd('/')
                    : "";

                if (string.IsNullOrWhiteSpace(odooUrl))
                {
                    WriteJsonError(stream, 400, "Falta odooUrl");
                    return;
                }

                object rpcId = payload.ContainsKey("id") && payload["id"] != null
                    ? payload["id"]
                    : new Random().Next(1, 999999);

                var rpcBody = new Dictionary<string, object>
                {
                    { "jsonrpc", "2.0" },
                    { "method", "call" },
                    { "params", payload.ContainsKey("params") ? payload["params"] : new Dictionary<string, object>() },
                    { "id", rpcId }
                };

                string rpcJson = serializer.Serialize(rpcBody);
                ForwardResult res = ForwardPost(odooUrl + "/jsonrpc", rpcJson, null);
                WriteResponse(stream, res.StatusCode, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(res.Body));
            }
            catch (Exception ex)
            {
                WriteJsonError(stream, 502, "Error proxy JSON-RPC: " + ex.Message);
            }
        }

        private static void HandleJson2Proxy(NetworkStream stream, string body)
        {
            var serializer = new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };
            try
            {
                var payload = serializer.Deserialize<Dictionary<string, object>>(body);
                string odooUrl = payload != null && payload.ContainsKey("odooUrl") ? Convert.ToString(payload["odooUrl"]).TrimEnd('/') : "";
                string model = payload != null && payload.ContainsKey("model") ? Convert.ToString(payload["model"]).Trim() : "";
                string method = payload != null && payload.ContainsKey("method") ? Convert.ToString(payload["method"]).Trim() : "";
                string db = payload != null && payload.ContainsKey("db") ? Convert.ToString(payload["db"]).Trim() : "";
                string apiKey = payload != null && payload.ContainsKey("apiKey") ? Convert.ToString(payload["apiKey"]).Trim() : "";

                if (string.IsNullOrWhiteSpace(odooUrl) || string.IsNullOrWhiteSpace(model) || string.IsNullOrWhiteSpace(method))
                {
                    WriteJsonError(stream, 400, "Faltan odooUrl, model o method");
                    return;
                }

                var headers = new Dictionary<string, string>
                {
                    { "Authorization", "bearer " + apiKey }
                };
                if (!string.IsNullOrWhiteSpace(db)) headers["X-Odoo-Database"] = db;

                object innerBody = payload.ContainsKey("body") && payload["body"] != null
                    ? payload["body"]
                    : new Dictionary<string, object>();
                string jsonBody = serializer.Serialize(innerBody);

                ForwardResult res = ForwardPost(odooUrl + "/json/2/" + model + "/" + method, jsonBody, headers);
                WriteResponse(stream, res.StatusCode, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(res.Body));
            }
            catch (Exception ex)
            {
                WriteJsonError(stream, 502, "Error proxy Odoo 19 JSON-2: " + ex.Message);
            }
        }

        private static void HandleFacturaScriptsProxy(NetworkStream stream, string body)
        {
            var serializer = new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };
            try
            {
                var payload = serializer.Deserialize<Dictionary<string, object>>(body);
                string fsUrl = payload != null && payload.ContainsKey("fsUrl") ? Convert.ToString(payload["fsUrl"]).Trim().TrimEnd('/') : "";
                if (fsUrl.EndsWith("/api/3", StringComparison.OrdinalIgnoreCase))
                {
                    fsUrl = fsUrl.Substring(0, fsUrl.Length - 6).TrimEnd('/');
                }
                string endpoint = payload != null && payload.ContainsKey("endpoint") ? Convert.ToString(payload["endpoint"]).Trim().TrimStart('/') : "";
                string httpMethod = payload != null && payload.ContainsKey("method") ? Convert.ToString(payload["method"]).Trim().ToUpperInvariant() : "GET";
                if (string.IsNullOrWhiteSpace(httpMethod)) httpMethod = "GET";
                string apiKey = payload != null && payload.ContainsKey("apiKey") ? Convert.ToString(payload["apiKey"]).Trim() : "";

                if (string.IsNullOrWhiteSpace(fsUrl) || string.IsNullOrWhiteSpace(endpoint))
                {
                    WriteJsonError(stream, 400, "Faltan fsUrl o endpoint");
                    return;
                }

                string targetUrl = fsUrl + "/api/3/" + endpoint;
                if (payload.ContainsKey("query") && payload["query"] is Dictionary<string, object>)
                {
                    string q = BuildUrlEncodedPairs((Dictionary<string, object>)payload["query"], serializer);
                    if (!string.IsNullOrEmpty(q)) targetUrl += "?" + q;
                }

                string formBody = "";
                if ((httpMethod == "POST" || httpMethod == "PUT" || httpMethod == "PATCH") &&
                    payload.ContainsKey("form") && payload["form"] is Dictionary<string, object>)
                {
                    formBody = BuildUrlEncodedPairs((Dictionary<string, object>)payload["form"], serializer);
                }

                var headers = new Dictionary<string, string>
                {
                    { "Token", apiKey },
                    { "Accept", "application/json" }
                };

                ForwardResult res = ForwardRequest(targetUrl, httpMethod, formBody, "application/x-www-form-urlencoded; charset=utf-8", headers);
                WriteResponse(stream, res.StatusCode, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(res.Body));
            }
            catch (Exception ex)
            {
                WriteJsonError(stream, 502, "Error proxy FacturaScripts: " + ex.Message);
            }
        }

        private static void HandleFacturaScriptsExportProxy(NetworkStream stream, string body)
        {
            var serializer = new JavaScriptSerializer { MaxJsonLength = 64 * 1024 * 1024 };
            try
            {
                var payload = serializer.Deserialize<Dictionary<string, object>>(body);
                string fsUrl = payload != null && payload.ContainsKey("fsUrl") ? Convert.ToString(payload["fsUrl"]).Trim().TrimEnd('/') : "";
                if (fsUrl.EndsWith("/api/3", StringComparison.OrdinalIgnoreCase))
                {
                    fsUrl = fsUrl.Substring(0, fsUrl.Length - 6).TrimEnd('/');
                }
                string endpoint = payload != null && payload.ContainsKey("endpoint") ? Convert.ToString(payload["endpoint"]).Trim().TrimStart('/') : "";
                string apiKey = payload != null && payload.ContainsKey("apiKey") ? Convert.ToString(payload["apiKey"]).Trim() : "";

                if (string.IsNullOrWhiteSpace(fsUrl) || string.IsNullOrWhiteSpace(endpoint))
                {
                    WriteJsonError(stream, 400, "Faltan fsUrl o endpoint");
                    return;
                }

                string targetUrl = fsUrl + "/api/3/" + endpoint;
                if (payload.ContainsKey("query") && payload["query"] is Dictionary<string, object>)
                {
                    string q = BuildUrlEncodedPairs((Dictionary<string, object>)payload["query"], serializer);
                    if (!string.IsNullOrEmpty(q)) targetUrl += "?" + q;
                }

                var req = (HttpWebRequest)WebRequest.Create(targetUrl);
                req.Method = "GET";
                req.KeepAlive = true;
                req.Timeout = 25000;
                req.Headers["Token"] = apiKey;

                try
                {
                    using (var resp = (HttpWebResponse)req.GetResponse())
                    using (var respStream = resp.GetResponseStream())
                    using (var ms = new MemoryStream())
                    {
                        respStream.CopyTo(ms);
                        string ct = string.IsNullOrWhiteSpace(resp.ContentType) ? "application/pdf" : resp.ContentType;
                        string json = serializer.Serialize(new Dictionary<string, object>
                        {
                            { "contentType", ct },
                            { "base64", Convert.ToBase64String(ms.ToArray()) }
                        });
                        WriteResponse(stream, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(json));
                    }
                }
                catch (WebException wex)
                {
                    int status = 502;
                    string errText = "";
                    if (wex.Response != null)
                    {
                        var httpResp = wex.Response as HttpWebResponse;
                        if (httpResp != null) status = (int)httpResp.StatusCode;
                        try
                        {
                            using (var reader = new StreamReader(wex.Response.GetResponseStream(), Encoding.UTF8))
                            {
                                errText = reader.ReadToEnd();
                            }
                        }
                        catch { }
                    }
                    if (string.IsNullOrWhiteSpace(errText))
                    {
                        WriteJsonError(stream, status, "Error descargando PDF (" + targetUrl + "): " + wex.Message);
                    }
                    else
                    {
                        WriteResponse(stream, status, "Error", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(errText));
                    }
                }
            }
            catch (Exception ex)
            {
                WriteJsonError(stream, 502, "Error proxy export FacturaScripts: " + ex.Message);
            }
        }

        private static string BuildUrlEncodedPairs(Dictionary<string, object> dict, JavaScriptSerializer serializer)
        {
            var parts = new List<string>();
            foreach (var kv in dict)
            {
                if (kv.Value == null) continue;
                string valStr;
                if (kv.Value is bool)
                {
                    valStr = ((bool)kv.Value) ? "1" : "0";
                }
                else if (kv.Value is string || kv.Value.GetType().IsPrimitive || kv.Value is decimal)
                {
                    valStr = Convert.ToString(kv.Value, System.Globalization.CultureInfo.InvariantCulture);
                }
                else
                {
                    valStr = serializer.Serialize(kv.Value);
                }
                parts.Add(Uri.EscapeDataString(kv.Key) + "=" + Uri.EscapeDataString(valStr ?? ""));
            }
            return string.Join("&", parts);
        }

        private static ForwardResult ForwardPost(string targetUrl, string jsonBody, Dictionary<string, string> extraHeaders)
        {
            return ForwardRequest(targetUrl, "POST", jsonBody, "application/json; charset=utf-8", extraHeaders);
        }

        private static ForwardResult ForwardRequest(string targetUrl, string method, string bodyText, string contentType, Dictionary<string, string> extraHeaders)
        {
            var req = (HttpWebRequest)WebRequest.Create(targetUrl);
            req.Method = method;
            req.KeepAlive = true;
            req.Timeout = 25000;
            req.AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate;

            if (extraHeaders != null)
            {
                foreach (var kv in extraHeaders)
                {
                    req.Headers[kv.Key] = kv.Value;
                }
            }

            if (method == "POST" || method == "PUT" || method == "PATCH")
            {
                req.ContentType = contentType;
                byte[] data = Encoding.UTF8.GetBytes(bodyText ?? "");
                req.ContentLength = data.Length;
                using (Stream reqStream = req.GetRequestStream())
                {
                    reqStream.Write(data, 0, data.Length);
                }
            }

            try
            {
                using (var resp = (HttpWebResponse)req.GetResponse())
                using (var reader = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                {
                    return new ForwardResult { StatusCode = (int)resp.StatusCode, Body = reader.ReadToEnd() };
                }
            }
            catch (WebException wex)
            {
                int status = 502;
                string errText = "";
                if (wex.Response != null)
                {
                    var httpResp = wex.Response as HttpWebResponse;
                    if (httpResp != null) status = (int)httpResp.StatusCode;
                    try
                    {
                        using (var reader = new StreamReader(wex.Response.GetResponseStream(), Encoding.UTF8))
                        {
                            errText = reader.ReadToEnd();
                        }
                    }
                    catch { }
                }
                if (string.IsNullOrWhiteSpace(errText))
                {
                    var ser = new JavaScriptSerializer();
                    errText = ser.Serialize(new Dictionary<string, object>
                    {
                        { "error", new Dictionary<string, object> { { "message", "Error conectando con (" + targetUrl + "): " + wex.Message } } }
                    });
                }
                return new ForwardResult { StatusCode = status, Body = errText };
            }
        }

        private static void ServeStaticFile(NetworkStream stream, string path)
        {
            string rel = path == "/" ? "index.html" : Uri.UnescapeDataString(path.TrimStart('/')).Replace('/', Path.DirectorySeparatorChar);
            string fullTarget = Path.GetFullPath(Path.Combine(_publicDir, rel));

            if (!fullTarget.StartsWith(_publicDir, StringComparison.OrdinalIgnoreCase) || !File.Exists(fullTarget))
            {
                WriteResponse(stream, 404, "Not Found", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("404 Not Found"));
                return;
            }

            string ext = Path.GetExtension(fullTarget);
            string mime;
            if (!MimeTypes.TryGetValue(ext, out mime)) mime = "application/octet-stream";
            byte[] bytes = File.ReadAllBytes(fullTarget);
            WriteResponse(stream, 200, "OK", mime, bytes);
        }

        private static void WriteJsonError(NetworkStream stream, int statusCode, string message)
        {
            var ser = new JavaScriptSerializer();
            string json = ser.Serialize(new Dictionary<string, object>
            {
                { "error", new Dictionary<string, object> { { "message", message } } }
            });
            WriteResponse(stream, statusCode, "Error", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(json));
        }

        private static void WriteResponse(NetworkStream stream, int statusCode, string statusText, string contentType, byte[] body)
        {
            string headers = "HTTP/1.1 " + statusCode + " " + statusText + "\r\n" +
                             "Content-Type: " + contentType + "\r\n" +
                             "Content-Length: " + body.Length + "\r\n" +
                             "Cache-Control: no-cache\r\n" +
                             "Connection: close\r\n\r\n";
            byte[] hBytes = Encoding.ASCII.GetBytes(headers);
            stream.Write(hBytes, 0, hBytes.Length);
            if (body.Length > 0) stream.Write(body, 0, body.Length);
            stream.Flush();
        }

        private static HttpRequestData ReadRequest(NetworkStream stream)
        {
            var ms = new MemoryStream();
            byte[] chunk = new byte[8192];
            int headerEnd = -1;

            while (headerEnd < 0)
            {
                int read = stream.Read(chunk, 0, chunk.Length);
                if (read <= 0) return null;
                ms.Write(chunk, 0, read);

                byte[] buf = ms.GetBuffer();
                int len = (int)ms.Length;
                for (int i = Math.Max(0, len - read - 3); i <= len - 4; i++)
                {
                    if (buf[i] == 13 && buf[i + 1] == 10 && buf[i + 2] == 13 && buf[i + 3] == 10)
                    {
                        headerEnd = i;
                        break;
                    }
                }
                if (len > 131072) return null;
            }

            byte[] all = ms.ToArray();
            string headerText = Encoding.ASCII.GetString(all, 0, headerEnd);
            string[] lines = headerText.Split(new[] { "\r\n" }, StringSplitOptions.None);
            if (lines.Length == 0) return null;

            string[] reqParts = lines[0].Split(' ');
            string method = reqParts.Length > 0 ? reqParts[0] : "GET";
            string rawUrl = reqParts.Length > 1 ? reqParts[1] : "/";
            int qIdx = rawUrl.IndexOf('?');
            string path = qIdx >= 0 ? rawUrl.Substring(0, qIdx) : rawUrl;

            int contentLength = 0;
            for (int i = 1; i < lines.Length; i++)
            {
                int colon = lines[i].IndexOf(':');
                if (colon > 0)
                {
                    string k = lines[i].Substring(0, colon).Trim();
                    if (k.Equals("Content-Length", StringComparison.OrdinalIgnoreCase))
                    {
                        int.TryParse(lines[i].Substring(colon + 1).Trim(), out contentLength);
                    }
                }
            }

            int bodyStart = headerEnd + 4;
            int alreadyRead = all.Length - bodyStart;
            byte[] bodyBytes = new byte[contentLength];
            if (alreadyRead > 0 && contentLength > 0)
            {
                Buffer.BlockCopy(all, bodyStart, bodyBytes, 0, Math.Min(alreadyRead, contentLength));
            }

            int offset = Math.Min(alreadyRead, contentLength);
            while (offset < contentLength)
            {
                int read = stream.Read(bodyBytes, offset, contentLength - offset);
                if (read <= 0) break;
                offset += read;
            }

            return new HttpRequestData
            {
                Method = method,
                Path = path,
                Body = contentLength > 0 ? Encoding.UTF8.GetString(bodyBytes, 0, offset) : ""
            };
        }

        private class HttpRequestData
        {
            public string Method;
            public string Path;
            public string Body;
        }

        private class ForwardResult
        {
            public int StatusCode;
            public string Body;
        }
    }
}

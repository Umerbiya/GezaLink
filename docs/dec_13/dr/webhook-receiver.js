const http = require("http"), fs = require("fs");
http.createServer((req, res) => {
  let b = ""; req.on("data", c => b += c);
  req.on("end", () => {
    const line = JSON.stringify({ at: new Date().toISOString(), method: req.method, url: req.url, body: b });
    fs.appendFileSync("/data/webhook-deliveries.log", line + "\n"); console.log(line);
    res.writeHead(200, {"content-type":"application/json"}); res.end("{\"ok\":true}");
  });
}).listen(8080);

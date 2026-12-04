// Local echo server for e2e tests. Records every request (including CORS
// preflights and WebSocket upgrades) with its headers.
import http from "node:http";
import crypto from "node:crypto";

export async function startServer() {
  const requests = [];
  const page = `<!doctype html><title>e2e</title><p>e2e page</p>`;
  const server = http.createServer((req, res) => {
    requests.push({ method: req.method, path: req.url, headers: req.headers, kind: req.method === "OPTIONS" ? "preflight" : "http" });
    const origin = req.headers.origin;
    const cors = origin
      ? {
          "access-control-allow-origin": origin,
          "access-control-allow-methods": "GET, PUT",
          "access-control-allow-headers": "X-Page",
        }
      : {};
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors).end();
      return;
    }
    const isPage = req.url.startsWith("/page");
    res.writeHead(200, { "content-type": isPage ? "text/html" : "text/plain", ...cors }).end(isPage ? page : "ok");
  });
  server.on("upgrade", (req, socket) => {
    requests.push({ method: req.method, path: req.url, headers: req.headers, kind: "websocket" });
    const accept = crypto
      .createHash("sha1")
      .update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest("base64");
    socket.on("error", () => {});
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  return {
    requests,
    port,
    origin: `http://localhost:${port}`, // the page's origin
    cross: `http://127.0.0.1:${port}`, // a different origin on the same server
    find: (pred) => requests.filter(pred),
    clear: () => requests.splice(0),
    close: () => new Promise((r) => server.close(r)),
  };
}

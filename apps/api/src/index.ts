import { createServer } from "node:http";
import { criarApp } from "./app.js";
import { agendarExpurgo } from "./lgpd.js";
import { conectarSocket } from "./socket.js";

const port = Number(process.env.PORT ?? 3001);
const origin = process.env.WEB_ORIGIN ?? process.env.RENDER_EXTERNAL_URL ?? "http://localhost:5173";

const httpServer = createServer(criarApp());
conectarSocket(httpServer, origin);
agendarExpurgo();
httpServer.listen(port, () => {
  console.log(`Syncra API em http://localhost:${port}`);
});

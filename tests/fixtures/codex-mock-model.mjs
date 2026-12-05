// TEST ONLY: a stand-in for OpenAI's Responses API, so Codex's real `exec` runs one shell command with no model call
// (Codex was out of usage until 10 Dec 2026 when her lane's walls were proven). Turn 1 asks Codex to run `cmd` through
// its exec_command tool; turn 2 ends. Used by tests/noelleCodex.test.ts on her Mac.
//   node codex-mock-model.mjs <port> <cmd>
import http from "node:http";

const [port, cmd] = process.argv.slice(2);
http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (!req.url.includes("/responses")) { res.writeHead(404); res.end(); return; }
    const answered = body.includes("call_1");
    const item = answered
      ? { type: "message", id: "msg_1", role: "assistant", content: [{ type: "output_text", text: "TEST done" }] }
      : { type: "custom_tool_call", id: "ctc_1", call_id: "call_1", name: "exec", input: `const r = await tools.exec_command({ cmd: ${JSON.stringify(cmd)} }); text(r);` };
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const e of [{ type: "response.created", response: { id: "resp_1" } }, { type: "response.output_item.done", item },
      { type: "response.completed", response: { id: "resp_1", usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } }]) {
      res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    }
    res.end();
  });
}).listen(Number(port), "127.0.0.1", () => process.stdout.write("LISTENING\n"));

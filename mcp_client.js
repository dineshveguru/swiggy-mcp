import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const transport = new StdioClientTransport({
  command: "node",
  args: ["./mcp_server.js"],
});

const client = new Client({
  name: "playground-client",
  version: "1.0.0",
});

await client.connect(transport);

const tools = await client.listTools();
console.log("Tools available: ", tools);

const res = await client.callTool({
  name: "add",
  arguments: { a: 4, b: 9 },
});

console.log("res: ", res.content[0].text);

await client.close();

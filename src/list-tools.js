// list-tools.js
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { getAccessToken } from "./swiggy-auth.js";

const SWIGGY_SERVERS = {
  food: "https://mcp.swiggy.com/food",
  instamart: "https://mcp.swiggy.com/im",
  dineout: "https://mcp.swiggy.com/dineout",
};

async function listTools(server, accessToken) {
  const transport = new StreamableHTTPClientTransport(
    new URL(SWIGGY_SERVERS[server]),
    {
      requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
    },
  );

  const client = new Client(
    { name: "swiggy-mcp-explorer", version: "0.1.0" },
    { capabilities: {} },
  );
  await client.connect(transport);

  const { tools } = await client.listTools();
  console.log(`\n=== ${server.toUpperCase()} (${tools.length} tools) ===`);
  tools.forEach((t) =>
    console.log(`- ${t.name}: ${t.description?.slice(0, 90)}`),
  );

  await client.close();
}

async function main() {
  const accessToken = await getAccessToken(); // one login covers all 3 servers
  for (const server of Object.keys(SWIGGY_SERVERS)) {
    await listTools(server, accessToken);
  }
}

main().catch(console.error);

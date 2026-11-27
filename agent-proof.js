// this is just for testing the copilot-sdk no needed anyomre for teh project 
import { fileURLToPath } from "node:url";
import { CopilotClient, RuntimeConnection } from "@microsoft/copilot-sdk";

const client = new CopilotClient({
  mode: "coding-agent",
  runtime: RuntimeConnection.forInProcess({
    baseDirectory: fileURLToPath(new URL(".copilot-runtime/", import.meta.url)),
  }),
});

try {
  await client.start();
  const auth = await client.getAuthStatus();
  if (!auth.isAuthenticated) {
    throw new Error("Copilot is not signed in.");
  }

  const session = await client.createSession({
    model: "auto",
    tools: { availableTools: [] },
    skills: { enabled: false },
    instructions: { skipCustomInstructions: true },
    hooks: { enableRepositoryHooks: false },
  });
  const response = await session.sendAndWait({
    prompt: "Explain the C++ while loop in a few sentences.",
  });

  if (!response?.data.content) {
    throw new Error("Copilot returned no response.");
  }

  console.log(response.data.content);
} finally {
  await client.stop();
}

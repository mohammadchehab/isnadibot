import { AuthStorage } from "@mastra/code-sdk/auth/storage";
import { RequestContext } from "@mastra/core/request-context";
import { ISNADI_TOOL_CATALOG } from "@isnadi/contracts";
import { assert, describe, it } from "vite-plus/test";
import { toolRuntimeFixture } from "../test-support/toolRuntimeFixture.ts";
import { ANTHROPIC_WEB_SEARCH_TOOL_NAME, resolveIsnadiTools } from "./IsnadiTools.ts";

async function toolsFor(modelId: string, allowed: readonly string[]) {
  const requestContext = new RequestContext();
  requestContext.setRaw("controller", { resourceId: "thread-1", session: { modelId } });

  return resolveIsnadiTools(requestContext, {
    authStorage: new AuthStorage("/tmp/isnadi-unused-auth.json"),
    getThreadTools: () => ({}),
    toolRuntime: toolRuntimeFixture({
      toolsForThread: () => ISNADI_TOOL_CATALOG.filter((tool) => allowed.includes(tool.id)),
      execute: async () => undefined,
    }),
  });
}

describe("web search for bots", () => {
  it("gives a Claude bot Anthropic's web search in place of the unavailable catalog tool", async () => {
    const tools = await toolsFor("anthropic/claude-opus-5-5", ["WebSearch", "WebFetch"]);

    assert.notProperty(tools, "WebSearch");
    assert.property(tools, "WebFetch");
    assert.propertyVal(
      tools[ANTHROPIC_WEB_SEARCH_TOOL_NAME],
      "id",
      "anthropic.web_search_20250305",
    );
  });

  it("does not give search to a Claude bot that is not allowed to search", async () => {
    const tools = await toolsFor("anthropic/claude-opus-5-5", ["WebFetch"]);

    assert.notProperty(tools, "WebSearch");
    assert.notProperty(tools, ANTHROPIC_WEB_SEARCH_TOOL_NAME);
  });

  it("leaves other providers on the catalog tool", async () => {
    const tools = await toolsFor("openai/gpt-5.6-sol", ["WebSearch"]);

    assert.property(tools, "WebSearch");
    assert.notProperty(tools, ANTHROPIC_WEB_SEARCH_TOOL_NAME);
  });
});

import * as Predicate from "effect/Predicate";
import { anthropic } from "@ai-sdk/anthropic";
import { type ToolsInput } from "@mastra/core/agent";
import { RequestContext } from "@mastra/core/request-context";
import type { StandardSchemaWithJSON } from "@mastra/core/schema";
import { createTool, type NeedsApprovalFn } from "@mastra/core/tools";
import {
  HANDOFF_DOC_FIELD_MAX_LENGTH,
  HandoffDoc,
  ISNADI_HANDOFF_TOOL_NAME,
  ISNADI_PRODUCT_FEEDBACK_TOOL_NAME,
  ISNADI_CREATE_ROUTINE_TOOL_NAME,
  IsnadiCreateRoutineInput,
  ProductFeedbackToolDraft,
  type ProductFeedbackToolDraft as ProductFeedbackToolDraftValue,
} from "@isnadi/contracts";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { z } from "zod";
import { createIsnadiMastraTools } from "../IsnadiMastraTools.ts";
import { isCodexComputerUseTool } from "../CodexComputerUse.ts";
import { type IsnadiMastraToolOptions } from "./IsnadiHarnessTypes.ts";
import { controllerModelId, controllerResourceId } from "./IsnadiMemory.ts";
import { isnadiActionNeedsApproval } from "./IsnadiActions.ts";
import {
  routineToolInputSchema,
  ISNADI_LIST_ROUTINES_TOOL_NAME,
  routineListOutputSchema,
  ISNADI_DELETE_ROUTINES_TOOL_NAME,
  routineDeleteResultSchema,
} from "./IsnadiRoutineSchemas.ts";

export const decodeProductFeedbackToolDraft = Schema.decodeUnknownExit(ProductFeedbackToolDraft, {
  onExcessProperty: "error",
});

export const decodeCreateRoutineInput = Schema.decodeUnknownPromise(IsnadiCreateRoutineInput);

export const productFeedbackToolJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    feedback: { type: "string", minLength: 1, maxLength: 4_000 },
  },
  required: ["feedback"],
} as const;

export const productFeedbackToolInputSchema: StandardSchemaWithJSON<ProductFeedbackToolDraftValue> =
  {
    "~standard": {
      version: 1,
      vendor: "isnadi-effect",
      validate: (value) => {
        const decoded = decodeProductFeedbackToolDraft(value);

        return Exit.isSuccess(decoded)
          ? { value: decoded.value }
          : { issues: [{ message: "Invalid product feedback draft." }] };
      },
      jsonSchema: {
        input: () => productFeedbackToolJsonSchema,
        output: () => productFeedbackToolJsonSchema,
      },
    },
  };

export const decodeHandoffDoc = Schema.decodeUnknownExit(HandoffDoc, {
  onExcessProperty: "error",
});

/** The six rows of a handoff note, as the model sees them. */
export const handoffDocJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    item: { type: "string", maxLength: HANDOFF_DOC_FIELD_MAX_LENGTH },
    branch: { type: "string", maxLength: HANDOFF_DOC_FIELD_MAX_LENGTH },
    done: { type: "string", maxLength: HANDOFF_DOC_FIELD_MAX_LENGTH },
    nextStep: {
      type: "string",
      minLength: 1,
      maxLength: HANDOFF_DOC_FIELD_MAX_LENGTH,
    },
    waitingOn: { type: "string", maxLength: HANDOFF_DOC_FIELD_MAX_LENGTH },
    doNot: { type: "string", maxLength: HANDOFF_DOC_FIELD_MAX_LENGTH },
  },
  required: ["nextStep"],
} as const;

export const handoffToolInputSchema: StandardSchemaWithJSON<HandoffDoc> = {
  "~standard": {
    version: 1,
    vendor: "isnadi-effect",
    validate: (value) => {
      const decoded = decodeHandoffDoc(value);

      return Exit.isSuccess(decoded)
        ? { value: decoded.value }
        : { issues: [{ message: "Invalid handoff note." }] };
    },
    jsonSchema: {
      input: () => handoffDocJsonSchema,
      output: () => handoffDocJsonSchema,
    },
  },
};

export const productFeedbackTool = createTool({
  id: ISNADI_PRODUCT_FEEDBACK_TOOL_NAME,
  description:
    "Draft anonymous IsnadiBot product feedback for the user to review and send. This tool never sends feedback.",
  inputSchema: productFeedbackToolInputSchema,
  requireApproval: true,
  execute: async () => ({ status: "draft-opened" as const }),
});

export async function resolveIsnadiTools(
  requestContext: RequestContext,
  options: IsnadiMastraToolOptions,
): Promise<ToolsInput> {
  const threadId = controllerResourceId(requestContext);

  if (!threadId) return {};

  const routineTool = options.createRoutine
    ? createTool({
        id: ISNADI_CREATE_ROUTINE_TOOL_NAME,
        description:
          "Create a disabled routine for recurring work in this chat. Call this tool as soon as the routine details are complete. The app previews the tool arguments and asks the user before execution, so do not ask for separate confirmation. Put the timing only in schedule, and make instructions describe only what each run should do. Keep the name short and specific. Use the current chat and device timezone by default. Only name plugins or skills the user explicitly requests.",
        inputSchema: routineToolInputSchema,
        requireApproval: false,
        execute: async ({ skillNames, connectorNames, ...input }) =>
          options.createRoutine!(
            threadId,
            await decodeCreateRoutineInput(
              {
                ...input,
                ...(skillNames ? { skillNames } : {}),
                ...(connectorNames ? { connectorNames } : {}),
              },
              {
                onExcessProperty: "error",
              },
            ),
          ),
      })
    : undefined;

  const handoffTool = options.handoff
    ? createTool({
        id: ISNADI_HANDOFF_TOOL_NAME,
        description:
          "Write the six-row note that hands this chat over to a fresh context. Call it when the chat has grown long or the user asks for a handoff, then answer the user in one short message. The context is cut at this turn once it ends, so anything worth keeping must be in the note. nextStep is required; the other rows take an empty string when there is nothing to say.",
        inputSchema: handoffToolInputSchema,
        requireApproval: false,
        execute: async (doc) => options.handoff!(threadId, doc),
      })
    : undefined;

  const listRoutinesTool = options.listRoutines
    ? createTool({
        id: ISNADI_LIST_ROUTINES_TOOL_NAME,
        description:
          "List this bot's routines and show whether each schedule is enabled or disabled, plus its exact lifecycle. Use this before answering questions about routine state.",
        inputSchema: z.object({}),
        outputSchema: routineListOutputSchema,
        strict: true,
        requireApproval: false,
        execute: async () => options.listRoutines!(threadId),
      })
    : undefined;

  const deleteRoutinesTool =
    options.listRoutines && options.deleteRoutines
      ? createTool({
          id: ISNADI_DELETE_ROUTINES_TOOL_NAME,
          description:
            "Delete one or more routines owned by this bot. Pass routine IDs from isnadi_list_routines. This tool asks the user for confirmation before deleting anything, so do not ask for separate confirmation.",
          inputSchema: z.object({
            routineIds: z.array(z.string().trim().min(1)).min(1),
          }),
          outputSchema: routineDeleteResultSchema,
          suspendSchema: z.object({
            question: z.string(),
            options: z.array(
              z.object({
                label: z.string(),
                description: z.string(),
              }),
            ),
            selectionMode: z.literal("single_select"),
          }),
          resumeSchema: z.string(),
          strict: true,
          requireApproval: false,
          execute: async ({ routineIds }, context) => {
            const uniqueIds = [...new Set(routineIds)];
            const available = await options.listRoutines!(threadId);

            const requested = available.routines.filter((routine) =>
              uniqueIds.includes(routine.id),
            );

            if (requested.length !== uniqueIds.length) {
              return { status: "not-found" as const, deletedRoutineIds: [] };
            }

            const answer = context?.agent?.resumeData;

            if (answer === undefined) {
              const suspend = context?.agent?.suspend;

              if (!suspend) return { status: "cancelled" as const, deletedRoutineIds: [] };
              const names = requested.map((routine) => `"${routine.name}"`).join(", ");
              await suspend({
                question:
                  requested.length === 1
                    ? `Are you sure you want to delete ${names}?`
                    : `Are you sure you want to delete these routines: ${names}?`,
                options: [
                  {
                    label: "Delete routines",
                    description: "Stop these schedules and hide them from the routines list.",
                  },
                  { label: "Cancel", description: "Keep every routine." },
                ],
                selectionMode: "single_select",
              });

              return;
            }

            if (answer !== "Delete routines") {
              return { status: "cancelled" as const, deletedRoutineIds: [] };
            }

            return options.deleteRoutines!(threadId, uniqueIds);
          },
        })
      : undefined;

  return {
    ...approvalAwareTools(threadId, options.getThreadTools(threadId), options),
    ...withProviderWebSearch(
      controllerModelId(requestContext),
      createIsnadiMastraTools(threadId, options.toolRuntime),
    ),
    [ISNADI_PRODUCT_FEEDBACK_TOOL_NAME]: productFeedbackTool,
    ...(routineTool ? { [ISNADI_CREATE_ROUTINE_TOOL_NAME]: routineTool } : {}),
    ...(handoffTool ? { [ISNADI_HANDOFF_TOOL_NAME]: handoffTool } : {}),
    ...(listRoutinesTool ? { [ISNADI_LIST_ROUTINES_TOOL_NAME]: listRoutinesTool } : {}),
    ...(deleteRoutinesTool ? { [ISNADI_DELETE_ROUTINES_TOOL_NAME]: deleteRoutinesTool } : {}),
  };
}

/** The key Anthropic's search tool is registered under, as Mastra Code does. */
export const ANTHROPIC_WEB_SEARCH_TOOL_NAME = "web_search";

/**
 * Isnadi has no search index, so the catalog WebSearch tool can only report
 * that search is unavailable. A Claude bot allowed to search gets Anthropic's
 * own web search instead. It runs inside the model call on the bot's Claude
 * account. Mastra's provider-neutral `webSearchTool` placeholder cannot infer
 * Anthropic from the `anthropic.messages` model, so the tool is named directly.
 */
export function withProviderWebSearch(modelId: string, tools: ToolsInput): ToolsInput {
  if (!modelId.startsWith("anthropic/") || !Object.hasOwn(tools, "WebSearch")) return tools;

  const search = anthropic.tools.webSearch_20250305({ maxUses: 5 });

  if (search.type !== "provider") return tools;

  const { WebSearch: _unavailable, ...rest } = tools;

  return { ...rest, [ANTHROPIC_WEB_SEARCH_TOOL_NAME]: search };
}

export function approvalAwareTools(
  threadId: string,
  tools: ToolsInput,
  options: IsnadiMastraToolOptions,
): ToolsInput {
  return Object.fromEntries(
    Object.entries(tools).map(([name, tool]) => {
      const existing =
        "needsApprovalFn" in tool
          ? (tool.needsApprovalFn ?? tool.requireApproval)
          : "requireApproval" in tool
            ? tool.requireApproval
            : undefined;

      const needsApproval: NeedsApprovalFn = async (input, context) => {
        const protectedAction =
          isCodexComputerUseTool(name) || isnadiActionNeedsApproval(name, input);

        await options.syncThreadToolApproval?.(threadId, name, protectedAction);

        return (
          protectedAction ||
          (Predicate.isFunction(existing) ? await existing(input, context) : existing === true)
        );
      };

      return [name, { ...tool, requireApproval: needsApproval, needsApprovalFn: needsApproval }];
    }),
  );
}

export {
  routineTime,
  ISNADI_LIST_ROUTINES_TOOL_NAME,
  ISNADI_DELETE_ROUTINES_TOOL_NAME,
  routineToolInputSchema,
  routineListOutputSchema,
  type IsnadiRoutineListResult,
  routineDeleteResultSchema,
  type IsnadiRoutineDeleteResult,
} from "./IsnadiRoutineSchemas.ts";

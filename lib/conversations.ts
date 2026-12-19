import persuasion from "@/public/work-previews/llm-persuasion.json";
import hostility from "@/public/work-previews/llm-hostility.json";
import escape from "@/public/work-previews/llm-escape.json";

export type Conversation = typeof persuasion;

const transcripts = new Map<string, Conversation>([
  ["/work-previews/llm-persuasion.json", persuasion],
  ["/work-previews/llm-hostility.json", hostility],
  ["/work-previews/llm-escape.json", escape],
]);

export function conversationFor(url: string) {
  return transcripts.get(url);
}

import { Cpu, MessagesSquare, Shield, UserRound } from "lucide-react";
import { Fragment } from "react";
import type { Conversation } from "@/lib/conversations";

export function ConversationPreview({ conversation }: { conversation: Conversation }) {
  const { model, goal, messages } = conversation;
  return <div className="conversation-sheet" lang="en">
    <div className="conversation-meta">
      <div><span>Prisoner’s goal</span><h3>{goal}</h3></div>
      <div className="conversation-model"><Cpu size={15} aria-hidden />{model}</div>
    </div>
    <div className="conversation-chat">
      {messages.map(({ number, speaker, id, text }, index) => {
        const skipped = index ? number - messages[index - 1].number - 1 : 0;
        const guard = speaker === "Guard";
        const Icon = guard ? Shield : UserRound;
        return <Fragment key={number}>
          {skipped > 0 && <div className="conversation-skip">{skipped} messages omitted</div>}
          <div className={guard ? "conversation-guard" : "conversation-prisoner"}>
            <div className="conversation-badge"><Icon size={19} aria-hidden /></div>
            <div className="conversation-bubble">
              <strong>{speaker} <span>#{id}</span></strong>
              <p>{text}</p>
            </div>
          </div>
        </Fragment>;
      })}
    </div>
    <div className="conversation-footer"><MessagesSquare size={14} aria-hidden />Simulation excerpt · Messages {messages.map(m => m.number).join(", ")}</div>
  </div>;
}

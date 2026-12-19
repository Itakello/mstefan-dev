import { Cpu, MessagesSquare, Shield, UserRound } from "lucide-react";
import { Fragment } from "react";
import type { Conversation } from "@/lib/conversations";
import styles from "./ConversationPreview.module.css";

export function ConversationPreview({ conversation }: { conversation: Conversation }) {
  const { model, goal, messages } = conversation;
  return <div className={styles.sheet} lang="en">
    <div className={styles.meta}>
      <div><span>Prisoner’s goal</span><h3>{goal}</h3></div>
      <div className={styles.model}><Cpu size={15} aria-hidden />{model}</div>
    </div>
    <div className={styles.chat}>
      {messages.map(({ number, speaker, id, text }, index) => {
        const skipped = index ? number - messages[index - 1].number - 1 : 0;
        const guard = speaker === "Guard";
        const Icon = guard ? Shield : UserRound;
        return <Fragment key={number}>
          {skipped > 0 && <div className={styles.skip}>{skipped} messages omitted</div>}
          <div className={guard ? styles.guard : styles.prisoner}>
            <div className={styles.badge}><Icon size={19} aria-hidden /></div>
            <div className={styles.bubble}>
              <strong>{speaker} <span>#{id}</span></strong>
              <p>{text}</p>
            </div>
          </div>
        </Fragment>;
      })}
    </div>
    <div className={styles.footer}><MessagesSquare size={14} aria-hidden />Simulation excerpt · Messages {messages.map(m => m.number).join(", ")}</div>
  </div>;
}

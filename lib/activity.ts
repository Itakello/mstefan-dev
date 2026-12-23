import "server-only";

import { open } from "node:fs/promises";
import path from "node:path";
import { activityView, parseActivityData, type ActivityViewData } from "./activityData";

const MAX_SNAPSHOT_BYTES = 10 * 1024 * 1024;

/** Read the atomically published aggregate snapshot at request time. */
export async function readActivityData(): Promise<ActivityViewData | null> {
  const dataPath = process.env.ACTIVITY_DATA_PATH || (process.env.PAYLOAD_DATA_DIR && path.join(process.env.PAYLOAD_DATA_DIR, "activity", "activity.json"));
  if (!dataPath) return null;

  try {
    const handle = await open(dataPath, "r");
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size > MAX_SNAPSHOT_BYTES) return null;
      const data = await handle.readFile("utf8");
      if (Buffer.byteLength(data, "utf8") > MAX_SNAPSHOT_BYTES) return null;
      return activityView(parseActivityData(JSON.parse(data)));
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

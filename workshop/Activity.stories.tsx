import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { ActivityContent } from "@/components/ActivityContent";
import { activityView, type ActivityData } from "@/lib/activityData";

// Synthetic activity values exercise component states without personal telemetry.
const data: ActivityData = {
  version: 1,
  generatedAt: "2026-12-23T06:00:00Z",
  historicalThrough: "2026-11-30",
  through: "2026-12-22",
  engineering: ["2026-10", "2026-11", "2026-12"].map((month, index) => ({
    month,
    opened: 12 + index,
    merged: 8 + index * 3,
    publicMerged: 4,
    additions: 1200 + index * 200,
    deletions: 400,
  })),
  agents: ["2026-10", "2026-11", "2026-12"].map((month, index) => ({
    month,
    codexTokens: 2000000 + index * 3000000,
    claudeTokens: index === 0 ? null : 1500000,
    mainThreads: 8,
    agentThreads: index * 5,
    claudeSessions: index === 0 ? null : 3,
    model: index < 2 ? "Model-A" : "Model-B",
  })),
  unallocatedCodexTokens: 15000,
  recentCodex: { tokens: 3500000, observedAt: "2026-12-23T06:00:00Z" },
  services: {
    website: {
      providerMonths: [
        { month: "2026-11", ready: 12, failed: 2, canceled: 1 },
        { month: "2026-12", ready: 18, failed: 1, canceled: 0 },
      ],
      daily: Array.from({ length: 10 }, (_, index) => ({
        date: `2026-12-${String(index + 13).padStart(2, "0")}`,
        observedDays: 30,
        deployments: index === 4 ? null : 10 + index,
        changes: 20 + index,
        frequencyPerDay: index === 4 ? null : (10 + index) / 30,
        leadTimeSeconds: index === 4 ? null : 800 - index * 30,
        classified: 0,
        changeFailureRate: null,
        recoveryTimeSeconds: null,
      })),
      current90: null,
    },
    notion: {
      providerMonths: [{ month: "2026-12", ready: 3, failed: 0, canceled: 0 }],
      daily: [
        {
          date: "2026-12-22",
          observedDays: 30,
          deployments: 3,
          changes: 4,
          frequencyPerDay: 0.1,
          leadTimeSeconds: 240,
          classified: 3,
          changeFailureRate: 0,
          recoveryTimeSeconds: null,
        },
      ],
      current90: null,
    },
  },
};
const meta = {
  title: "Workshop/Activity",
  component: ActivityContent,
  args: { data: activityView(data), locale: "en", now: "2026-12-23T12:00:00Z" },
} satisfies Meta<typeof ActivityContent>;
export default meta;
type Story = StoryObj<typeof meta>;
export const English: Story = {};
export const Italian: Story = { args: { locale: "it" } };
export const MissingSources: Story = {
  args: {
    data: {
      ...activityView(data),
      recentCodex: null,
      agents: [],
      engineering: [],
      services: {
        website: { providerMonths: [], daily: [], current90: null },
        notion: { providerMonths: [], daily: [], current90: null },
      },
    },
  },
};
export const MultipleYears: Story = {
  args: {
    now: "2027-01-04T12:00:00Z",
    data: {
      ...activityView(data),
      services: {
        ...activityView(data).services,
        website: {
          ...activityView(data).services.website,
          providerMonths: [
            ...data.services.website.providerMonths,
            { month: "2027-01", ready: 4, failed: 1, canceled: 0 },
          ],
          daily: [
            ...activityView(data).services.website.daily,
            {
              date: "2027-01-03",
              observedDays: 30,
              deployments: 4,
              frequencyPerDay: 4 / 30,
              classified: 4,
              changeFailureRate: 0,
              recoveryTimeSeconds: null,
            },
          ],
        },
      },
      through: "2027-01-03",
      generatedAt: "2027-01-04T06:00:00Z",
    },
  },
};
export const ClassifiedOutcomes: Story = {
  args: {
    data: {
      ...activityView(data),
      services: {
        ...activityView(data).services,
        website: {
          ...activityView(data).services.website,
          daily: activityView(data).services.website.daily.map((point) => ({
            ...point,
            classified: 4,
            classifiedChangeFailureRate: 0.25,
            recoveries: 1,
            recoveryTimeSeconds: 180,
          })),
        },
      },
    },
  },
};

import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { HomeContent } from "@/components/cms/HomeContent";
import { getCopy } from "@/lib/i18n/copy";

const meta = {
  title: "Workshop/HomeContent", component: HomeContent,
  args: { content: getCopy("it").home, locale: "it", current: null, selectedWork: null },
} satisfies Meta<typeof HomeContent>;
export default meta;

export const Contact: StoryObj<typeof meta> = {
  play: ({ canvasElement }) => canvasElement.querySelector<HTMLButtonElement>("button[aria-expanded=false]")?.click(),
};

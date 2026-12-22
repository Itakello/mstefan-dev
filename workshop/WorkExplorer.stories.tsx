import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { REC_COMPARISON_URL } from "@/components/HighlightingComparison";
import { WorkExplorer } from "@/components/WorkExplorer";
import { missingStack, readyStack, sampleMediaWork, sampleWork } from "./fixtures";
import { PROJECT_TYPES } from "@/lib/projectPublication";

const meta = {
  title: "Workshop/WorkExplorer", component: WorkExplorer,
  args: { locale: "en", items: sampleWork, stackCatalog: readyStack },
} satisfies Meta<typeof WorkExplorer>;
export default meta;
type Story = StoryObj<typeof meta>;

export const PopulatedSelection: Story = {};
export const MissingStack: Story = { args: { stackCatalog: missingStack } };
export const ResearchMedia: Story = {
  args: { items: sampleMediaWork },
  argTypes: {
    items: { mapping: { comparison: [{
      ...sampleMediaWork[0],
      previewImages: [
        { url: REC_COMPARISON_URL, label: "Five ways to show CLIP the same bus" },
        ...sampleMediaWork[0].previewImages!,
      ],
    }] } },
  },
};
export const Categories: Story = { args: { items: PROJECT_TYPES.map((type, index) => ({ ...sampleWork[0], id: `category-${index}`, name: `${type} project`, type })) } };

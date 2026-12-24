import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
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

const denseEntries = [
  ...readyStack.entries,
  ...["React Native", "React Native Web"].map(name => ({ name, category: "Frameworks & Runtimes", iconKey: "logos:react" })),
  ...["React Is", "React Refresh", "React Reconciler", "React Server DOM", "React Compiler Runtime"].map(name => ({
    name, category: "Libraries", iconKey: "logos:react",
  })),
];

export const PopulatedSelection: Story = {
  argTypes: {
    items: { mapping: { dense: [{ ...sampleWork[0], tags: denseEntries.map(entry => entry.name) }] } },
    stackCatalog: { mapping: { dense: { ...readyStack, entries: denseEntries } } },
  },
};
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

async function waitForDocumentPaint(canvasElement: HTMLElement) {
  await waitFor(() => {
    const content = canvasElement.querySelector("[data-document-stage] [data-media-content]");
    expect(content).toBeVisible();
    expect(getComputedStyle(content!).opacity).toBe("1");
  });
}

export const SelectedPaper: Story = {
  args: { items: sampleMediaWork },
  parameters: { chromatic: { cropToViewport: true } },
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("button", { name: "Paper" }));
    await waitFor(() => expect(canvasElement.querySelector("[data-document-stage]")).toHaveAttribute("aria-busy", "false"));
    await waitFor(() => expect(canvasElement.querySelector("[data-document-text]")).toHaveTextContent("Research paper first page"));
    await waitForDocumentPaint(canvasElement);
  },
};

export const PaperSecondPage: Story = {
  ...SelectedPaper,
  play: async (context) => {
    await SelectedPaper.play!(context);
    await userEvent.click(within(context.canvasElement).getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(context.canvasElement.querySelector("[data-document-stage]")).toHaveAttribute("aria-busy", "false"));
    await waitFor(() => expect(context.canvasElement.querySelector("[data-document-text]")).toHaveTextContent("Research paper second page"));
    await waitForDocumentPaint(context.canvasElement);
  },
};

export const EnlargedPaper: Story = {
  ...SelectedPaper,
  play: async (context) => {
    await SelectedPaper.play!(context);
    await userEvent.click(within(context.canvasElement).getByRole("button", { name: "Enlarge preview" }));
    await waitFor(() => expect(context.canvasElement.querySelector("[data-media-preview]")).toHaveAttribute("data-media-expanded", "true"));
    await waitFor(() => expect(context.canvasElement.querySelector("[data-document-stage]")).toHaveAttribute("aria-busy", "false"));
    await waitFor(() => expect(within(context.canvasElement).getByRole("button", { name: "Close preview" })).toHaveFocus());
    await waitForDocumentPaint(context.canvasElement);
  },
};

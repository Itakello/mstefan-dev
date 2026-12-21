import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { JourneyRelationLink } from "@/components/JourneyRelationLink";

const meta = {
  title: "Workshop/JourneyRelationLink",
  component: JourneyRelationLink,
  args: { href: "/en/about?project=sample-research", title: "Physical reasoning benchmark", kind: "experience" },
} satisfies Meta<typeof JourneyRelationLink>;
export default meta;
type Story = StoryObj<typeof meta>;

export const RelatedEntries: Story = {
  render: () => <div className="w-full max-w-xl space-y-6">
    <section className="text-sm">
      <h3 className="mb-1 font-semibold">Projects and experiences</h3>
      <ul className="divide-y divide-[var(--surface-border)]">
        <li><JourneyRelationLink href="/en/about?project=sample-research" title="Physical reasoning benchmark" kind="experience" context="Master’s thesis research" color="#f4a55d" /></li>
        <li><JourneyRelationLink href="/en/about?project=sample-language-tool" title="Cooperative agents in a simulated environment" kind="project" context="Research" color="#bf8a2b" /></li>
      </ul>
    </section>
    <section className="text-sm">
      <h3 className="mb-1 font-semibold">Origin experience</h3>
      <JourneyRelationLink href="/en/about?experience=sample-degree" title="Master’s in Artificial Intelligence" kind="experience" context="Sample University" color="#bf8a2b" />
    </section>
  </div>,
};

import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useState } from "react";
import { JourneyTree, journeyJobKey } from "@/components/JourneyTree";
import { sampleCareer, sampleNow, sampleWork } from "./fixtures";

function FilteredJourney({ search }: { search: string }) {
  const jobs = sampleCareer.jobs ?? [];
  const [selected, setSelected] = useState(journeyJobKey(jobs[1], 1));
  const [expanded, setExpanded] = useState(true);
  return <div className="journey-layout" data-expanded={expanded}>
    <JourneyTree jobs={jobs} projects={sampleWork} locale="en" now={sampleNow} home={false} filter={null}
      selected={selected} onSelect={setSelected} expanded={expanded} setExpanded={setExpanded} search={search} />
  </div>;
}

const meta = {
  title: "Workshop/JourneyTree", component: FilteredJourney,
  args: { search: "research" },
} satisfies Meta<typeof FilteredJourney>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Filtered: Story = {};

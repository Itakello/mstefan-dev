import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, waitFor } from "storybook/test";
import { useState } from "react";
import { sampleCareer, sampleNow, sampleWork } from "./fixtures";
import { JourneyTree, journeyJobKey } from "@/components/JourneyTree";

const meta = {
  title: "Workshop/JourneyTree", component: JourneyTree,
  args: {
    expanded: true, setExpanded: () => {}, filter: null, locale: "it", home: false,
    selected: "job:internship", onSelect: () => {}, now: Date.UTC(2025, 0, 1),
    jobs: [
      { id: "degree", branchName: "education/trento-master", role: "Laurea magistrale", company: "Università di Trento", startDate: "2022-09-01", endDate: "2024-12-01", color: "#79c991" },
      { id: "internship", branchName: "research/mobs-fbk", parentBranchName: "education/trento-master", role: "Tirocinio di ricerca", company: "MobS · FBK", startDate: "2024-05-01", endDate: "2024-07-31", color: "#f4a55d" },
    ],
    projects: [
      { id: "co-voyager", name: "Co-Voyager", experienceBranch: "education/trento-master", type: "Research", year: "2024", timelineDate: "2024-07-08", description: "", preview: false },
      { id: "rec", name: "Referring Expression Comprehension", experienceBranch: "education/trento-master", type: "Research", year: "2024", timelineDate: "2024-07-04", description: "", preview: false },
      { id: "same-date", name: "Coincident project", experienceBranch: "education/trento-master", type: "Research", year: "2024", timelineDate: "2024-07-01", description: "", preview: false },
    ],
  },
} satisfies Meta<typeof JourneyTree>;
export default meta;
type Story = StoryObj<typeof meta>;

export const ResearchJunction: Story = {
  play: async ({ canvasElement }) => {
    await waitFor(() => {
      const center = (selector: string) => {
        const { top, height } = canvasElement.querySelector(selector)!.getBoundingClientRect();
        return top + height / 2;
      };
      for (const row of canvasElement.querySelectorAll("li button")) {
        if (!row.querySelector(".career-tag")) {
          expect(row.querySelector("img, svg")).toBeNull();
          expect(getComputedStyle(row).paddingLeft).toBe(getComputedStyle(row).paddingRight);
          continue;
        }
        const visible = Array.from(row.querySelectorAll("img")).find(node => node.getBoundingClientRect().width);
        expect(visible).toBeDefined();
        const bounds = row.getBoundingClientRect();
        const mark = visible!.getBoundingClientRect();
        const slot = visible!.parentElement!.getBoundingClientRect();
        expect(slot.width).toBe(24);
        expect(slot.height).toBe(24);
        expect(mark.width).toBe(visible!.getAttribute("src") === "/journey/fbk.png" ? 22 : 20);
        expect(mark.left + mark.width / 2).toBeCloseTo(slot.left + slot.width / 2);
        expect(row.querySelector("strong")!.getBoundingClientRect().left - slot.right).toBeCloseTo(8);
        expect(mark.top + mark.height / 2).toBeCloseTo(bounds.top + bounds.height / 2, 0);
        if (visible instanceof HTMLImageElement) expect(visible.naturalWidth).toBeGreaterThan(0);
      }
      const merge = center('[data-career-branch="internship"] [data-career-head]');
      const coVoyager = center('[data-project-dot="project:co-voyager"]');
      const rec = center('[data-project-dot="project:rec"]');
      const sameDate = center('[data-project-dot="project:same-date"]');
      const junction = canvasElement.querySelector('[data-career-branch="internship"] [data-career-head]')!.getBoundingClientRect();
      const branchX = junction.x + junction.width / 2;
      for (const dot of canvasElement.querySelectorAll("[data-project-dot]")) {
        const { x, width } = dot.getBoundingClientRect();
        expect(x + width / 2).toBeCloseTo(branchX);
      }
      expect(coVoyager).toBeLessThan(rec);
      expect(merge - rec).toBeGreaterThan(10);
      expect(sameDate - merge).toBeGreaterThan(10);
    });
  },
};

function FilteredJourney({ search = "research" }: { search?: string }) {
  const jobs = sampleCareer.jobs ?? [];
  const [selected, setSelected] = useState(journeyJobKey(jobs[1], 1));
  const [expanded, setExpanded] = useState(true);
  return <div className="journey-layout" data-expanded={expanded}>
    <JourneyTree jobs={jobs} projects={sampleWork} locale="en" now={sampleNow} home={false} filter={null}
      selected={selected} onSelect={setSelected} expanded={expanded} setExpanded={setExpanded} search={search} />
  </div>;
}

export const Filtered: Story = {
  args: { search: "research" },
  render: ({ search }) => <FilteredJourney search={search} />,
};
